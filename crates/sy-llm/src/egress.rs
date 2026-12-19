//! Garde-fou réseau (P1) à l'exécution. **Toute** requête HTTP de l'app passe
//! par [`GuardedHttp`] :
//! * liste blanche d'hôtes dérivée des fournisseurs déclarés dans le profil ;
//! * HTTPS obligatoire, sauf boucle locale (127.0.0.1 / ::1 / localhost) ;
//! * aucune redirection automatique, chaque saut autorisé est contrôlé ;
//! * résolution DNS filtrée : un hôte distant ne peut pas résoudre vers une
//!   adresse privée/locale (anti DNS-rebinding) et un fournisseur local ne
//!   peut résoudre que vers la boucle locale ;
//! * pas de proxy implicite (variables d'environnement ignorées) ;
//! * chaque tentative (autorisée ou refusée) est remise à un [`EgressSink`]
//!   pour l'écran Audit — hash du payload uniquement, jamais le contenu.

#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use sha2::{Digest, Sha256};
use std::net::{IpAddr, SocketAddr, ToSocketAddrs};
use std::sync::Arc;
use std::time::Duration;
use sy_config::{Profile, ProviderCfg};
use sy_types::{now_iso, EgressRecord, ProviderKind, SyError, SyResult};
use ureq::OrAnyStatus;
use url::Url;

pub trait EgressSink: Send + Sync {
    fn record(&self, r: EgressRecord);
}

/// Puits qui ne garde rien (tests).
pub struct NullSink;
impl EgressSink for NullSink {
    fn record(&self, _r: EgressRecord) {}
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AllowedHost {
    pub provider: String,
    pub scheme: String,
    pub host: String,
    pub port: u16,
    pub loopback: bool,
}

/// Hôte par défaut d'une API connue (si `base_url` n'est pas donnée).
pub fn default_base_url(flavor: &str) -> Option<&'static str> {
    Some(match flavor {
        "anthropic" => "https://api.anthropic.com",
        "openai" => "https://api.openai.com/v1",
        "mistral" => "https://api.mistral.ai/v1",
        "groq" => "https://api.groq.com/openai/v1",
        "openrouter" => "https://openrouter.ai/api/v1",
        "ollama" => "http://127.0.0.1:11434",
        _ => return None,
    })
}

pub fn base_url_of(p: &ProviderCfg) -> SyResult<String> {
    if let Some(u) = &p.base_url {
        return Ok(u.trim_end_matches('/').to_string());
    }
    let flavor = p.flavor.as_deref().unwrap_or("");
    default_base_url(flavor)
        .map(String::from)
        .ok_or_else(|| SyError::Config(format!("{} : base_url manquante (flavor « {flavor} » inconnu)", p.id)))
}

fn is_loopback_host(h: &str) -> bool {
    let h = h.trim_start_matches('[').trim_end_matches(']');
    h == "localhost"
        || h.parse::<IpAddr>()
            .map(|ip| match ip {
                IpAddr::V4(v4) => v4.is_loopback(),
                IpAddr::V6(v6) => v6.is_loopback() || v6.to_ipv4_mapped().is_some_and(|v4| v4.is_loopback()),
            })
            .unwrap_or(false)
}

fn is_private(ip: &IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => {
            let o = v.octets();
            v.is_private()
                || v.is_loopback()
                || v.is_link_local()
                || v.is_unspecified()
                || v.is_broadcast()
                || v.is_multicast()
                || o[0] == 0
                || o[0] >= 240
                || (o[0] == 100 && (o[1] & 0xC0) == 64)
                || (o[0] == 198 && (o[1] & 0xfe) == 18)
        }
        IpAddr::V6(v) => {
            if let Some(v4) = v.to_ipv4_mapped().or_else(|| v.to_ipv4()) {
                return is_private(&IpAddr::V4(v4));
            }
            let seg = v.segments();
            if seg[0] == 0x0064 && seg[1] == 0xff9b && seg[2..6] == [0, 0, 0, 0] {
                let v4 = std::net::Ipv4Addr::new((seg[6] >> 8) as u8, (seg[6] & 0xff) as u8, (seg[7] >> 8) as u8, (seg[7] & 0xff) as u8);
                return is_private(&IpAddr::V4(v4));
            }
            v.is_loopback()
                || v.is_unspecified()
                || v.is_multicast()
                || (seg[0] & 0xfe00) == 0xfc00
                || (seg[0] & 0xffc0) == 0xfe80
                || (seg[0] & 0xffc0) == 0xfec0
        }
    }
}

const WEB_CLIP_TIMEOUT: Duration = Duration::from_secs(15);
const WEB_CLIP_MAX_BYTES: usize = 5 * 1024 * 1024;
const WEB_CLIP_MAX_REDIRECTS: usize = 5;

pub(crate) fn validate_public_url(raw_url: &str) -> SyResult<(Url, AllowedHost)> {
    let u = Url::parse(raw_url.trim()).map_err(|e| SyError::Egress(format!("URL invalide : {e}")))?;
    if u.scheme() != "https" {
        return Err(SyError::Egress("capture web : HTTPS obligatoire".into()));
    }
    if !u.username().is_empty() || u.password().is_some() {
        return Err(SyError::Egress("capture web : identifiants dans l'URL refusés".into()));
    }
    let host = u.host_str().filter(|h| !h.is_empty()).ok_or_else(|| SyError::Egress("hôte manquant".into()))?;
    if is_loopback_host(host) {
        return Err(SyError::Egress("capture web : hôte local interdit".into()));
    }
    let stripped = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = stripped.parse::<IpAddr>() {
        if is_private(&ip) {
            return Err(SyError::Egress("capture web : adresse IP privée ou réservée interdite".into()));
        }
    }
    let port = u.port_or_known_default().unwrap_or(443);
    let allowed_host =
        AllowedHost { provider: "web-clipper".into(), scheme: "https".into(), host: host.to_string(), port, loopback: false };
    Ok((u, allowed_host))
}

/// Seules les redirections de GET explicites donnent lieu à un nouveau contrôle de destination.
pub(crate) fn is_redirect(status: u16) -> bool {
    matches!(status, 301 | 302 | 303 | 307 | 308)
}

fn resolve_redirect_target(current: &Url, location: &str) -> SyResult<(Url, AllowedHost)> {
    let next = current.join(location.trim()).map_err(|e| SyError::Egress(format!("redirection invalide : {e}")))?;
    validate_public_url(next.as_str())
}

fn read_bounded_body<R: std::io::Read>(reader: R, max_bytes: usize) -> SyResult<String> {
    use std::io::Read;
    let mut buf = Vec::new();
    reader.take(max_bytes as u64 + 1).read_to_end(&mut buf).map_err(|e| SyError::Other(format!("lecture web : {e}")))?;
    if buf.len() > max_bytes {
        return Err(SyError::Egress(format!("capture web : réponse trop volumineuse (> {max_bytes} octets)")));
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

fn record_web_clip(sink: &Arc<dyn EgressSink>, host: &str, bytes_in: u64, sha: &str, allowed: bool, reason: &str) {
    sink.record(EgressRecord {
        at: now_iso(),
        provider: "web-clipper".into(),
        host: host.to_string(),
        bytes_out: 0,
        bytes_in,
        tokens: 0,
        payload_sha256: sha.to_string(),
        allowed,
        reason: reason.to_string(),
    });
}

#[derive(Debug, Clone, Default)]
pub struct EgressGuard {
    allowed: Vec<AllowedHost>,
}

impl EgressGuard {
    /// Liste blanche construite **uniquement** à partir des fournisseurs
    /// `api` et `local` du profil (les agents CLI gèrent leur propre réseau).
    pub fn from_profile(p: &Profile) -> SyResult<Self> {
        let mut allowed = vec![];
        for pc in &p.providers {
            if pc.kind == ProviderKind::Agent {
                continue;
            }
            let base = base_url_of(pc)?;
            let u = Url::parse(&base).map_err(|e| SyError::Config(format!("{} : URL invalide ({e})", pc.id)))?;
            let host = u.host_str().unwrap_or("").to_string();
            let loopback = is_loopback_host(&host);
            if pc.kind == ProviderKind::Local && !loopback {
                return Err(SyError::Config(format!("{} : fournisseur local hors boucle locale", pc.id)));
            }
            if !loopback && u.scheme() != "https" {
                return Err(SyError::Config(format!("{} : HTTPS obligatoire pour un hôte distant", pc.id)));
            }
            allowed.push(AllowedHost {
                provider: pc.id.clone(),
                scheme: u.scheme().into(),
                host,
                port: u.port_or_known_default().unwrap_or(443),
                loopback,
            });
        }
        Ok(Self { allowed })
    }

    pub fn hosts(&self) -> &[AllowedHost] {
        &self.allowed
    }

    /// Vérifie qu'une URL est autorisée **pour ce fournisseur**.
    pub fn check(&self, provider: &str, url: &str) -> SyResult<AllowedHost> {
        let u = Url::parse(url).map_err(|e| SyError::Egress(format!("URL invalide : {e}")))?;
        if !u.username().is_empty() || u.password().is_some() {
            return Err(SyError::Egress("identifiants dans l'URL refusés".into()));
        }
        let host = u.host_str().unwrap_or("").to_string();
        let port = u.port_or_known_default().unwrap_or(0);
        let a = self
            .allowed
            .iter()
            .find(|a| a.provider == provider && a.host.eq_ignore_ascii_case(&host) && a.port == port && a.scheme == u.scheme())
            .ok_or_else(|| SyError::Egress(format!("{host}:{port} non déclaré pour {provider}")))?;
        if !a.loopback && u.scheme() != "https" {
            return Err(SyError::Egress("HTTPS obligatoire".into()));
        }
        Ok(a.clone())
    }
}

/// Résolveur DNS filtré (anti-rebinding).
struct GuardedResolver {
    loopback_only: bool,
}

impl ureq::Resolver for GuardedResolver {
    fn resolve(&self, netloc: &str) -> std::io::Result<Vec<SocketAddr>> {
        let addrs: Vec<SocketAddr> = netloc.to_socket_addrs()?.collect();
        let ok: Vec<SocketAddr> =
            addrs.into_iter().filter(|a| if self.loopback_only { a.ip().is_loopback() } else { !is_private(&a.ip()) }).collect();
        if ok.is_empty() {
            return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "résolution DNS vers une adresse interdite"));
        }
        Ok(ok)
    }
}

/// Client HTTP gardé. Le seul objet de l'app capable d'ouvrir une socket.
#[derive(Clone)]
pub struct GuardedHttp {
    guard: Arc<EgressGuard>,
    sink: Arc<dyn EgressSink>,
    /// Cache d'agents `ureq` (clé = `(loopback_only, timeout_secs)`) pour réutiliser les sessions TLS / keep-alive.
    agents: Arc<std::sync::Mutex<std::collections::BTreeMap<(bool, u64), ureq::Agent>>>,
}

pub struct HttpResponse {
    pub status: u16,
    pub body: String,
}

impl GuardedHttp {
    pub fn new(guard: EgressGuard, sink: Arc<dyn EgressSink>) -> Self {
        Self { guard: Arc::new(guard), sink, agents: Arc::new(std::sync::Mutex::new(std::collections::BTreeMap::new())) }
    }

    pub fn guard(&self) -> &EgressGuard {
        &self.guard
    }

    pub(crate) fn agent(&self, a: &AllowedHost, timeout: Duration) -> ureq::Agent {
        let key = (a.loopback, timeout.as_secs());
        let mut cache = self.agents.lock().unwrap_or_else(|p| p.into_inner());
        cache
            .entry(key)
            .or_insert_with(|| {
                ureq::AgentBuilder::new()
                    .redirects(0)
                    .timeout_connect(timeout.min(Duration::from_secs(10)))
                    .timeout(timeout)
                    .user_agent("synapse")
                    .resolver(GuardedResolver { loopback_only: a.loopback })
                    .build()
            })
            .clone()
    }

    /// POST JSON. `headers` peut contenir la clé API (jamais journalisée).
    pub fn post_json(
        &self,
        provider: &str,
        url: &str,
        headers: &[(&str, String)],
        body: &serde_json::Value,
        timeout: Duration,
    ) -> SyResult<HttpResponse> {
        let payload = serde_json::to_string(body).map_err(|e| SyError::Other(e.to_string()))?;
        let sha = hex::encode(Sha256::digest(payload.as_bytes()));
        let host_for_audit = Url::parse(url).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
        let a = match self.guard.check(provider, url) {
            Ok(a) => a,
            Err(e) => {
                self.sink.record(EgressRecord {
                    at: now_iso(),
                    provider: provider.into(),
                    host: host_for_audit,
                    bytes_out: 0,
                    bytes_in: 0,
                    tokens: 0,
                    payload_sha256: sha,
                    allowed: false,
                    reason: e.to_string(),
                });
                return Err(e);
            }
        };
        let mut req = self.agent(&a, timeout).post(url).timeout(timeout).set("content-type", "application/json");
        for (k, v) in headers {
            req = req.set(k, v);
        }
        let (status, text, reason) = match req.send_string(&payload).or_any_status() {
            Ok(r) if (300..400).contains(&r.status()) => (r.status(), String::new(), "redirection refusée".to_string()),
            Ok(r) => {
                let st = r.status();
                let reason = if (200..300).contains(&st) { "ok".to_string() } else { format!("HTTP {st}") };
                (st, r.into_string().unwrap_or_default(), reason)
            }
            Err(t) => {
                let msg = format!("transport : {:?}", t.kind());
                self.sink.record(EgressRecord {
                    at: now_iso(),
                    provider: provider.into(),
                    host: a.host.clone(),
                    bytes_out: payload.len() as u64,
                    bytes_in: 0,
                    tokens: 0,
                    payload_sha256: sha,
                    allowed: true,
                    reason: msg.clone(),
                });
                return Err(if t.kind() == ureq::ErrorKind::ConnectionFailed {
                    SyError::ProviderUnreachable { provider: provider.into(), detail: msg }
                } else {
                    SyError::Other(msg)
                });
            }
        };
        self.sink.record(EgressRecord {
            at: now_iso(),
            provider: provider.into(),
            host: a.host.clone(),
            bytes_out: payload.len() as u64,
            bytes_in: text.len() as u64,
            tokens: 0,
            payload_sha256: sha,
            allowed: !(300..400).contains(&status),
            reason: reason.clone(),
        });
        if (300..400).contains(&status) {
            return Err(SyError::Egress(format!("redirection refusée (HTTP {status})")));
        }
        Ok(HttpResponse { status, body: text })
    }

    /// Capture Web opt-in strictement auditée : HTTPS uniquement, aucun identifiant dans l'URL,
    /// résolution DNS et IP littérales filtrées contre le SSRF / DNS-rebinding (refuse privé/loopback/
    /// link-local/metadata/CGNAT/multicast/ULA), redirections validées à chaque saut (max 5),
    /// taille plafonnée à 5 Mio et timeout à 15 s. Retourne `(url_finale, corps)`.
    pub fn fetch_public_url_with_final(sink: Arc<dyn EgressSink>, url: &str) -> SyResult<(String, String)> {
        let http = GuardedHttp::new(EgressGuard::default(), sink.clone());
        Self::fetch_public_with(sink, url, |host, current| {
            http.agent(host, WEB_CLIP_TIMEOUT)
                .get(current.as_str())
                .timeout(WEB_CLIP_TIMEOUT)
                .set("user-agent", "Synapse/0.1 (local-note-clipper)")
                .call()
                .or_any_status()
                .map_err(|t| t.kind())
        })
    }

    /// Vérifie les réponses réelles et simulées avec les mêmes limites à chaque saut.
    fn fetch_public_with(
        sink: Arc<dyn EgressSink>,
        url: &str,
        mut request: impl FnMut(&AllowedHost, &Url) -> Result<ureq::Response, ureq::ErrorKind>,
    ) -> SyResult<(String, String)> {
        let sha = hex::encode(Sha256::digest(url.as_bytes()));
        let (mut current_url, mut allowed_host) = match validate_public_url(url) {
            Ok(v) => v,
            Err(err) => {
                let host = Url::parse(url.trim()).ok().and_then(|u| u.host_str().map(String::from)).unwrap_or_default();
                record_web_clip(&sink, &host, 0, &sha, false, &err.to_string());
                return Err(err);
            }
        };

        let mut visited = std::collections::HashSet::new();
        visited.insert(current_url.as_str().to_string());

        for hop in 0..=WEB_CLIP_MAX_REDIRECTS {
            match request(&allowed_host, &current_url) {
                Ok(r) if r.status() == 200 => {
                    if let Some(cl) = r.header("content-length").and_then(|v| v.trim().parse::<usize>().ok()) {
                        if cl > WEB_CLIP_MAX_BYTES {
                            let msg = format!("capture web : réponse trop volumineuse ({cl} octets > {WEB_CLIP_MAX_BYTES})");
                            record_web_clip(&sink, &allowed_host.host, 0, &sha, false, &msg);
                            return Err(SyError::Egress(msg));
                        }
                    }
                    let body = match read_bounded_body(r.into_reader(), WEB_CLIP_MAX_BYTES) {
                        Ok(b) => b,
                        Err(err) => {
                            record_web_clip(&sink, &allowed_host.host, 0, &sha, false, &err.to_string());
                            return Err(err);
                        }
                    };
                    record_web_clip(&sink, &allowed_host.host, body.len() as u64, &sha, true, "ok");
                    return Ok((current_url.to_string(), body));
                }
                Ok(r) if is_redirect(r.status()) => {
                    let st = r.status();
                    if hop == WEB_CLIP_MAX_REDIRECTS {
                        let msg = "capture web : trop de redirections".to_string();
                        record_web_clip(&sink, &allowed_host.host, 0, &sha, false, &msg);
                        return Err(SyError::Egress(msg));
                    }
                    let Some(loc) = r.header("location").map(str::trim).filter(|s| !s.is_empty()) else {
                        let msg = format!("capture web : redirection HTTP {st} sans en-tête Location");
                        record_web_clip(&sink, &allowed_host.host, 0, &sha, false, &msg);
                        return Err(SyError::Egress(msg));
                    };
                    let (next_url, next_host) = match resolve_redirect_target(&current_url, loc) {
                        Ok(v) => v,
                        Err(err) => {
                            let target_host = current_url
                                .join(loc)
                                .ok()
                                .and_then(|u| u.host_str().map(String::from))
                                .unwrap_or_else(|| allowed_host.host.clone());
                            record_web_clip(&sink, &target_host, 0, &sha, false, &err.to_string());
                            return Err(err);
                        }
                    };
                    if !visited.insert(next_url.as_str().to_string()) {
                        let msg = "capture web : boucle de redirection détectée".to_string();
                        record_web_clip(&sink, &next_host.host, 0, &sha, false, &msg);
                        return Err(SyError::Egress(msg));
                    }
                    record_web_clip(&sink, &allowed_host.host, 0, &sha, true, &format!("redirect {st}"));
                    current_url = next_url;
                    allowed_host = next_host;
                }
                Ok(r) => {
                    let st = r.status();
                    let reason = format!("HTTP {st}");
                    record_web_clip(&sink, &allowed_host.host, 0, &sha, false, &reason);
                    return Err(SyError::Egress(format!("capture web refusée ({reason})")));
                }
                Err(t) => {
                    let msg = format!("transport : {t:?}");
                    record_web_clip(&sink, &allowed_host.host, 0, &sha, false, &msg);
                    return Err(SyError::Other(msg));
                }
            }
        }
        Err(SyError::Egress("capture web : trop de redirections".into()))
    }

    /// Capture Web opt-in strictement auditée : voir [`Self::fetch_public_url_with_final`].
    pub fn fetch_public_url(sink: Arc<dyn EgressSink>, url: &str) -> SyResult<String> {
        Self::fetch_public_url_with_final(sink, url).map(|(_, body)| body)
    }

    /// Embeddings 100 % locaux via Ollama (`/api/embeddings`, boucle locale uniquement).
    pub fn embed_local_ollama(&self, provider: &str, base_url: &str, model: &str, text: &str) -> SyResult<Vec<f32>> {
        let u = Url::parse(base_url).map_err(|e| SyError::Config(format!("URL Ollama invalide : {e}")))?;
        let host = u.host_str().unwrap_or("");
        if !is_loopback_host(host) {
            return Err(SyError::Egress("embeddings : boucle locale uniquement".into()));
        }
        let endpoint = format!("{}/api/embeddings", base_url.trim_end_matches('/'));
        let prompt: String = text.chars().take(4_000).collect();
        let body = serde_json::json!({ "model": model, "prompt": prompt });
        let resp = self.post_json(provider, &endpoint, &[], &body, Duration::from_secs(20))?;
        if resp.status != 200 {
            return Err(SyError::Other(format!("Ollama embeddings HTTP {}", resp.status)));
        }
        let v: serde_json::Value = serde_json::from_str(&resp.body).map_err(|e| SyError::Other(format!("JSON embeddings : {e}")))?;
        let arr = v.get("embedding").and_then(|x| x.as_array()).ok_or_else(|| SyError::Other("champ embedding manquant".into()))?;
        let vec: Vec<f32> = arr.iter().filter_map(|x| x.as_f64().map(|f| f as f32)).collect();
        if vec.is_empty() {
            return Err(SyError::Other("vecteur d'embedding vide".into()));
        }
        Ok(vec)
    }

    /// Lecture best-effort du `digest` d'un modèle Ollama local (`/api/tags`, boucle locale
    /// uniquement, délai court). Renvoie `None` si l'URL n'est pas en boucle locale, si le
    /// modèle/champ est absent ou en cas d'erreur réseau/JSON — sans jamais faire échouer l'appelant.
    pub fn ollama_model_digest(&self, base_url: &str, model: &str) -> Option<String> {
        use std::io::Read;
        let model = model.trim();
        if model.is_empty() {
            return None;
        }
        let u = Url::parse(base_url.trim()).ok()?;
        if u.scheme() != "http" && u.scheme() != "https" {
            return None;
        }
        if !u.username().is_empty() || u.password().is_some() {
            return None;
        }
        let host = u.host_str().filter(|h| !h.is_empty())?;
        if !is_loopback_host(host) {
            return None;
        }
        let mut tags_url = u.clone();
        tags_url.set_query(None);
        tags_url.set_fragment(None);
        let path = format!("{}/api/tags", u.path().trim_end_matches('/'));
        tags_url.set_path(&path);

        let allowed_host = AllowedHost {
            provider: "ollama-digest".into(),
            scheme: u.scheme().into(),
            host: host.to_string(),
            port: u.port_or_known_default().unwrap_or(11434),
            loopback: true,
        };
        let timeout = Duration::from_secs(2);
        let resp = self.agent(&allowed_host, timeout).get(tags_url.as_str()).timeout(timeout).call().ok()?;
        if resp.status() != 200 {
            return None;
        }
        let mut buf = Vec::new();
        resp.into_reader().take(2 * 1024 * 1024).read_to_end(&mut buf).ok()?;
        let v: serde_json::Value = serde_json::from_slice(&buf).ok()?;
        let models = v.get("models")?.as_array()?;
        let fallback_name = (!model.contains(':')).then(|| format!("{model}:latest"));
        let matches_name = |entry: &serde_json::Value, target: &str| {
            entry.get("name").and_then(|x| x.as_str()) == Some(target) || entry.get("model").and_then(|x| x.as_str()) == Some(target)
        };
        let found = models
            .iter()
            .find(|m| matches_name(m, model))
            .or_else(|| fallback_name.as_deref().and_then(|alt| models.iter().find(|m| matches_name(m, alt))))?;
        found.get("digest").and_then(|d| d.as_str()).map(str::trim).filter(|s| !s.is_empty()).map(String::from)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    fn profile() -> Profile {
        Profile::parse(
            r#"
version = 1
[[providers]]
id = "anthropic"
kind = "api"
flavor = "anthropic"
[[providers]]
id = "ollama"
kind = "local"
base_url = "http://127.0.0.1:11434"
[[providers]]
id = "claude"
kind = "agent"
command = "claude"
"#,
        )
        .unwrap()
    }

    #[test]
    fn allowlist_from_profile() {
        let g = EgressGuard::from_profile(&profile()).unwrap();
        assert_eq!(g.hosts().len(), 2, "les agents CLI ne sont pas dans la liste");
        g.check("anthropic", "https://api.anthropic.com/v1/messages").unwrap();
        g.check("ollama", "http://127.0.0.1:11434/api/chat").unwrap();
    }

    #[test]
    fn denies_everything_else() {
        let g = EgressGuard::from_profile(&profile()).unwrap();
        for (p, u) in [
            ("anthropic", "http://api.anthropic.com/v1/messages"),          // pas HTTPS
            ("anthropic", "https://api.anthropic.com.evil.com/x"),          // suffixe
            ("anthropic", "https://evil.com/?h=api.anthropic.com"),         // autre hôte
            ("anthropic", "https://api.anthropic.com:8443/x"),              // autre port
            ("ollama", "https://api.anthropic.com/v1/messages"),            // hôte d'un autre fournisseur
            ("ollama", "http://127.0.0.1:9999/x"),                          // autre port local
            ("inconnu", "https://api.anthropic.com/v1/messages"),           // fournisseur non déclaré
            ("anthropic", "https://user:pw@api.anthropic.com/v1/messages"), // identifiants dans l'URL
            ("anthropic", "file:///etc/passwd"),
        ] {
            assert!(g.check(p, u).is_err(), "{p} {u} aurait dû être refusé");
        }
    }

    #[test]
    fn private_ranges() {
        for ip in [
            "10.0.0.1",
            "192.168.1.1",
            "172.16.0.1",
            "127.0.0.1",
            "169.254.169.254",
            "100.64.0.1",
            "::1",
            "fd00::1",
            "fe80::1",
            "0.0.0.0",
            // SY-81 : IPv4-mapped / compatible, NAT64, special-use & multicast
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "::ffff:10.0.0.1",
            "::ffff:192.168.1.1",
            "::127.0.0.1",
            "64:ff9b::127.0.0.1",
            "64:ff9b::10.0.0.1",
            "0.1.2.3",
            "224.0.0.1",
            "ff02::1",
            "fec0::1",
            "198.18.0.1",
            "198.19.255.254",
            "240.0.0.1",
        ] {
            assert!(is_private(&ip.parse().unwrap()), "{ip} should be private/blocked");
        }
        for pub_ip in ["1.1.1.1", "8.8.8.8", "2606:4700:4700::1111", "::ffff:1.1.1.1", "64:ff9b::1.1.1.1"] {
            assert!(!is_private(&pub_ip.parse().unwrap()), "{pub_ip} should be public");
        }
    }

    #[test]
    fn ipv4_mapped_loopback_and_resolver_are_blocked() {
        use ureq::Resolver;
        assert!(is_loopback_host("127.0.0.1"));
        assert!(is_loopback_host("::1"));
        assert!(is_loopback_host("[::1]"));
        assert!(is_loopback_host("::ffff:127.0.0.1"));
        assert!(is_loopback_host("[::ffff:127.0.0.1]"));
        assert!(is_loopback_host("[::ffff:7f00:1]"));
        assert!(!is_loopback_host("::ffff:1.1.1.1"));

        let resolver = GuardedResolver { loopback_only: false };
        assert!(resolver.resolve("[::ffff:127.0.0.1]:443").is_err());
        assert!(resolver.resolve("[::ffff:169.254.169.254]:443").is_err());
        assert!(resolver.resolve("[64:ff9b::127.0.0.1]:443").is_err());

        assert!(GuardedHttp::fetch_public_url(Arc::new(NullSink), "https://[::ffff:127.0.0.1]/").is_err());
        assert!(GuardedHttp::fetch_public_url(Arc::new(NullSink), "https://[::ffff:169.254.169.254]/").is_err());
    }

    #[test]
    fn empty_profile_allows_nothing() {
        let g = EgressGuard::from_profile(&Profile::default()).unwrap();
        assert!(g.hosts().is_empty());
        assert!(g.check("x", "https://example.com").is_err());
    }

    fn stub_http(status: u16, body: &'static str) -> String {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}", l.local_addr().unwrap());
        std::thread::spawn(move || {
            for mut s in l.incoming().flatten() {
                let mut buf = [0u8; 2048];
                let _ = s.read(&mut buf);
                let _ = write!(
                    s,
                    "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                    body.len()
                );
            }
        });
        url
    }

    #[test]
    fn ollama_model_digest_extracts_and_handles_missing_or_error() {
        let http = GuardedHttp::new(EgressGuard::default(), Arc::new(NullSink));

        let url = stub_http(
            200,
            r#"{"models":[{"name":"llama3.2:latest","digest":"sha256:abc123"},{"name":"qwen2.5:7b","digest":"sha256:def456"},{"name":"nodigest:latest"}]}"#,
        );
        assert_eq!(http.ollama_model_digest(&url, "qwen2.5:7b").as_deref(), Some("sha256:def456"));
        assert_eq!(http.ollama_model_digest(&url, "llama3.2").as_deref(), Some("sha256:abc123"));
        assert_eq!(http.ollama_model_digest(&url, "nodigest:latest"), None);
        assert_eq!(http.ollama_model_digest(&url, "absent-model"), None);
        assert_eq!(http.ollama_model_digest(&url, "   "), None);

        let err_url = stub_http(500, r#"{"error":"boom"}"#);
        assert_eq!(http.ollama_model_digest(&err_url, "llama3.2"), None);

        let bad_json_url = stub_http(200, "not-json");
        assert_eq!(http.ollama_model_digest(&bad_json_url, "llama3.2"), None);

        // Non-loopback or invalid URLs must gracefully return None without failing.
        assert_eq!(http.ollama_model_digest("https://example.com", "llama3.2"), None);
        assert_eq!(http.ollama_model_digest("http://192.168.1.10:11434", "llama3.2"), None);
        assert_eq!(http.ollama_model_digest("http://user:pass@127.0.0.1:11434", "llama3.2"), None);
        assert_eq!(http.ollama_model_digest("not a url", "llama3.2"), None);
    }

    struct RecordingSink(std::sync::Mutex<Vec<EgressRecord>>);
    impl EgressSink for RecordingSink {
        fn record(&self, r: EgressRecord) {
            self.0.lock().unwrap().push(r);
        }
    }

    /// La capture rend le corps final et contrôle la nouvelle adresse avant tout second GET.
    #[test]
    fn web_clip_reads_only_the_checked_redirect_destination() {
        let sink = Arc::new(RecordingSink(std::sync::Mutex::new(Vec::new())));
        let (url, body) = GuardedHttp::fetch_public_with(sink.clone(), "https://example.org/a", |_, url| {
            Ok(match url.path() {
                "/a" => "HTTP/1.1 301 Moved\r\nLocation: /b\r\n\r\nredirection".parse().unwrap(),
                "/b" => ureq::Response::new(200, "OK", "article").unwrap(),
                _ => panic!("destination inattendue"),
            })
        })
        .unwrap();
        assert_eq!(url, "https://example.org/b");
        assert_eq!(body, "article");
        let mut calls = 0;
        let refused = GuardedHttp::fetch_public_with(sink.clone(), "https://example.org/a", |_, _| {
            calls += 1;
            Ok("HTTP/1.1 302 Found\r\nLocation: https://localhost/b\r\n\r\n".parse().unwrap())
        });
        assert!(refused.is_err());
        assert_eq!(calls, 1);
        let events = sink.0.lock().unwrap();
        assert_eq!(events[0].reason, "redirect 301");
        assert_eq!(events[1].reason, "ok");
        assert!(!events[2].allowed);
    }

    #[test]
    fn t012_web_clip_ssrf_guard_rejects_schemes_private_ips_redirects_and_oversize() {
        assert_eq!(WEB_CLIP_MAX_BYTES, 5 * 1024 * 1024);
        assert_eq!(WEB_CLIP_TIMEOUT, Duration::from_secs(15));

        let sink = Arc::new(RecordingSink(std::sync::Mutex::new(vec![])));
        let rejected = [
            "http://example.com/article",
            "file:///etc/passwd",
            "ftp://example.com/a",
            "https://user:pass@example.com/article",
            "https://localhost/admin",
            "https://127.0.0.1/admin",
            "https://10.0.0.1/internal",
            "https://172.16.0.1/internal",
            "https://192.168.1.1/router",
            "https://169.254.169.254/latest/meta-data/",
            "https://100.64.0.1/cgnat",
            "https://[::1]/",
            "https://[fc00::1]/",
            "https://[fe80::1]/",
            "https://[::ffff:169.254.169.254]/",
        ];
        for url in rejected {
            let res = GuardedHttp::fetch_public_url(sink.clone(), url);
            assert!(res.is_err(), "{url} doit être refusée par le garde-fou SSRF");
        }

        let records = sink.0.lock().unwrap();
        assert_eq!(records.len(), rejected.len());
        assert!(records.iter().all(|r| r.provider == "web-clipper" && !r.allowed));

        // Validation de redirections
        let origin = Url::parse("https://example.com/posts/start").unwrap();
        let (rel_url, rel_host) = resolve_redirect_target(&origin, "/posts/final").unwrap();
        assert_eq!(rel_url.as_str(), "https://example.com/posts/final");
        assert_eq!(rel_host.host, "example.com");

        for bad_target in [
            "http://example.com/downgrade",
            "https://127.0.0.1/secret",
            "https://169.254.169.254/latest/meta-data/",
            "https://10.0.0.5/",
            "https://[::1]/",
            "//192.168.1.1/admin",
        ] {
            assert!(resolve_redirect_target(&origin, bad_target).is_err(), "redirection vers {bad_target} interdite");
        }

        // Lecture bornée : <= cap OK, > cap Err
        let ok = read_bounded_body(std::io::Cursor::new(vec![b'a'; 16]), 16).unwrap();
        assert_eq!(ok.len(), 16);
        assert!(read_bounded_body(std::io::Cursor::new(vec![b'a'; 17]), 16).is_err());
    }
}
