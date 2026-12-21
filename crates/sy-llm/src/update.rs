//! Mises à jour de l'app (T-003, ADR 0009) : seule sortie réseau d'un updater, et elle passe ici.
//!
//! * Manifeste unique figé à la compilation ([`MANIFEST_URL`]), HTTPS obligatoire.
//! * Liste blanche d'hôtes fixe ([`UPDATE_HOSTS`]) vérifiée à **chaque** redirection (max 5),
//!   résolution DNS filtrée (aucune adresse privée), aucune URL fournie par l'interface.
//! * Taille plafonnée, chaque requête (autorisée ou refusée) inscrite dans l'audit réseau
//!   (`provider = "updater"`).
//! * Signature minisign du manifeste et de l'installeur avec la clé embarquée
//!   ([`UPDATE_PUBKEY`]). Tant qu'elle est vide, seule la consultation est possible.

use crate::egress::{is_redirect, validate_public_url, AllowedHost, EgressGuard, EgressSink, GuardedHttp};
use base64::Engine as _;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::Read;
use std::sync::Arc;
use std::time::Duration;
use sy_types::{now_iso, EgressRecord, SyError, SyResult, UpdateInfo};
use ureq::OrAnyStatus;
use url::Url;

/// Manifeste des releases (produit par `synapse-release.yml`).
pub const MANIFEST_URL: &str = "https://github.com/9Chrk/synapse/releases/latest/download/latest.json";
/// Hôtes autorisés pour le manifeste et les installeurs (GitHub et son stockage d'assets).
pub const UPDATE_HOSTS: &[&str] = &["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"];
/// Clé publique minisign (format `tauri signer`, base64) ; vide tant que le développeur ne l'a pas générée.
pub const UPDATE_PUBKEY: &str = include_str!("../update.pub");

const MANIFEST_MAX_BYTES: usize = 256 * 1024;
const INSTALLER_MAX_BYTES: usize = 512 * 1024 * 1024;
const MAX_REDIRECTS: usize = 5;
const TIMEOUT: Duration = Duration::from_secs(120);

/// Installeur d'une plateforme dans le manifeste.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct PlatformAsset {
    pub url: String,
    /// Signature minisign (contenu du `.sig`, base64 ou texte).
    pub signature: String,
}

/// Manifeste `latest.json` (format proche de celui de Tauri).
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct UpdateManifest {
    pub version: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub pub_date: Option<String>,
    pub platforms: BTreeMap<String, PlatformAsset>,
}

/// Clé de plateforme de la machine courante (`darwin-aarch64`, `windows-x86_64`…).
pub fn platform_key() -> String {
    let os = match std::env::consts::OS {
        "macos" => "darwin",
        other => other,
    };
    format!("{os}-{}", std::env::consts::ARCH)
}

/// Analyse le manifeste (JSON strict, version non vide).
pub fn parse_manifest(text: &str) -> SyResult<UpdateManifest> {
    let m: UpdateManifest = serde_json::from_str(text).map_err(|e| SyError::Other(format!("manifeste de mise à jour invalide : {e}")))?;
    if parse_version(&m.version).is_none() {
        return Err(SyError::Other(format!("version invalide dans le manifeste : {}", m.version)));
    }
    Ok(m)
}

/// `1.2.3` (préfixe `v` toléré, suffixe `-…` ignoré) → triplet numérique.
fn parse_version(v: &str) -> Option<(u64, u64, u64)> {
    let core = v.trim().trim_start_matches('v').split(['-', '+']).next()?;
    let mut it = core.split('.').map(|p| p.parse::<u64>().ok());
    let t = (it.next()??, it.next().unwrap_or(Some(0))?, it.next().unwrap_or(Some(0))?);
    it.next().is_none().then_some(t)
}

/// `latest` est-elle strictement plus récente que `current` ?
pub fn is_newer(current: &str, latest: &str) -> bool {
    matches!((parse_version(current), parse_version(latest)), (Some(c), Some(l)) if l > c)
}

/// Texte d'un bloc minisign, qu'il soit fourni brut ou encodé en base64 (format `tauri signer`).
fn minisign_text(raw: &str) -> String {
    let raw = raw.trim();
    if raw.contains('\n') {
        return raw.to_string();
    }
    base64::engine::general_purpose::STANDARD.decode(raw).ok().and_then(|b| String::from_utf8(b).ok()).unwrap_or_else(|| raw.to_string())
}

/// Clé publique embarquée configurée ?
pub fn pubkey_configured(pubkey: &str) -> bool {
    pubkey.lines().any(|l| !l.trim().is_empty() && !l.trim_start().starts_with('#'))
}

/// Vérifie la signature minisign de `data` avec la clé `pubkey` (base64 ou texte).
pub fn verify_signature(pubkey: &str, signature: &str, data: &[u8]) -> SyResult<()> {
    let key_text: String = pubkey.lines().filter(|l| !l.trim_start().starts_with('#')).collect::<Vec<_>>().join("\n");
    let pk = minisign_verify::PublicKey::decode(&minisign_text(&key_text))
        .or_else(|_| minisign_verify::PublicKey::from_base64(key_text.trim()))
        .map_err(|e| SyError::Other(format!("clé publique de mise à jour invalide : {e}")))?;
    let sig = minisign_verify::Signature::decode(&minisign_text(signature))
        .map_err(|e| SyError::Other(format!("signature de mise à jour illisible : {e}")))?;
    pk.verify(data, &sig, false).map_err(|e| SyError::Egress(format!("signature de mise à jour refusée : {e}")))
}

/// URL d'une étape de téléchargement : HTTPS public **et** hôte de la liste blanche.
fn check_update_url(url: &str) -> SyResult<(Url, AllowedHost)> {
    let (u, mut host) = validate_public_url(url)?;
    if host.port != 443 || !UPDATE_HOSTS.contains(&host.host.as_str()) {
        return Err(SyError::Egress(format!("mise à jour : hôte non autorisé ({})", host.host)));
    }
    host.provider = "updater".into();
    Ok((u, host))
}

/// Inscrit une requête de l'updater dans l'audit réseau.
fn record(sink: &Arc<dyn EgressSink>, host: &str, bytes_in: u64, sha: &str, allowed: bool, reason: &str) {
    sink.record(EgressRecord {
        at: now_iso(),
        provider: "updater".into(),
        host: host.to_string(),
        bytes_out: 0,
        bytes_in,
        tokens: 0,
        payload_sha256: sha.to_string(),
        allowed,
        reason: reason.to_string(),
    });
}

/// Lit au plus `max` octets (erreur au-delà).
fn read_bounded(reader: impl Read, max: usize) -> SyResult<Vec<u8>> {
    let mut buf = Vec::new();
    reader.take(max as u64 + 1).read_to_end(&mut buf).map_err(|e| SyError::Other(format!("lecture mise à jour : {e}")))?;
    if buf.len() > max {
        return Err(SyError::Egress(format!("mise à jour : réponse trop volumineuse (> {max} octets)")));
    }
    Ok(buf)
}

/// GET gardé avec redirections revalidées à chaque saut (hôtes de [`UPDATE_HOSTS`] seulement).
pub fn fetch_update_bytes(sink: Arc<dyn EgressSink>, url: &str, max: usize) -> SyResult<Vec<u8>> {
    let http = GuardedHttp::new(EgressGuard::default(), sink.clone());
    fetch_with(sink, url, max, |host, current| {
        http.agent(host, TIMEOUT).get(current.as_str()).set("user-agent", "Synapse-updater").call().or_any_status().map_err(|t| t.kind())
    })
}

/// Rejoue également le trajet du manifeste hors ligne avec un transport de test.
fn fetch_with(
    sink: Arc<dyn EgressSink>,
    url: &str,
    max: usize,
    mut request: impl FnMut(&AllowedHost, &Url) -> Result<ureq::Response, ureq::ErrorKind>,
) -> SyResult<Vec<u8>> {
    let sha = hex::encode(Sha256::digest(url.as_bytes()));
    let (mut current, mut host) = check_update_url(url).inspect_err(|e| record(&sink, "", 0, &sha, false, &e.to_string()))?;
    let mut visited = std::collections::HashSet::new();
    current.set_fragment(None);
    visited.insert(current.clone());
    for hop in 0..=MAX_REDIRECTS {
        match request(&host, &current) {
            Ok(r) if r.status() == 200 => {
                let body = read_bounded(r.into_reader(), max).inspect_err(|e| record(&sink, &host.host, 0, &sha, false, &e.to_string()))?;
                record(&sink, &host.host, body.len() as u64, &sha, true, "ok");
                return Ok(body);
            }
            Ok(r) if is_redirect(r.status()) => {
                let (u, h) = checked_redirect(&current, &r, hop, &mut visited)
                    .inspect_err(|e| record(&sink, &host.host, 0, &sha, false, &e.to_string()))?;
                record(&sink, &host.host, 0, &sha, true, &format!("redirect {}", r.status()));
                current = u;
                host = h;
            }
            Ok(r) => {
                let st = r.status();
                record(&sink, &host.host, 0, &sha, false, &format!("HTTP {st}"));
                return Err(SyError::Egress(format!("mise à jour : HTTP {st}")));
            }
            Err(t) => {
                // L’erreur complète peut contenir l’URL temporaire de l’asset.
                let reason = format!("mise à jour : réseau indisponible ({t:?})");
                record(&sink, &host.host, 0, &sha, false, &reason);
                return Err(SyError::Other(reason));
            }
        }
    }
    Err(SyError::Egress("mise à jour : trop de redirections".into()))
}

/// Vérifie chaque destination avant toute connexion, y compris les liens relatifs.
fn checked_redirect(
    current: &Url,
    response: &ureq::Response,
    hop: usize,
    visited: &mut std::collections::HashSet<Url>,
) -> SyResult<(Url, AllowedHost)> {
    if hop >= MAX_REDIRECTS {
        return Err(SyError::Egress("mise à jour : trop de redirections".into()));
    }
    let location = response
        .header("location")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| SyError::Egress("mise à jour : redirection sans destination".into()))?;
    let mut next = current.join(location).map_err(|_| SyError::Egress("mise à jour : redirection invalide".into()))?;
    next.set_fragment(None);
    let checked = check_update_url(next.as_str())?;
    if !visited.insert(next) {
        return Err(SyError::Egress("mise à jour : boucle de redirection".into()));
    }
    Ok(checked)
}

/// Compare le manifeste à la version courante et décrit l'état (pur, testable).
pub fn describe(current: &str, m: &UpdateManifest, pubkey: &str) -> UpdateInfo {
    let available = is_newer(current, &m.version);
    let asset = m.platforms.get(&platform_key());
    let can_install = available && asset.is_some() && pubkey_configured(pubkey);
    let detail = match (available, asset.is_some(), pubkey_configured(pubkey)) {
        (false, _, _) => format!("Synapse {current} est à jour"),
        (true, false, _) => format!("Synapse {} est publiée, mais pas encore pour cette plateforme ({})", m.version, platform_key()),
        (true, true, false) => {
            format!("Synapse {} est publiée ; installation désactivée : clé de signature non configurée dans ce build", m.version)
        }
        (true, true, true) => format!("Synapse {} est disponible", m.version),
    };
    let notes: String = m.notes.chars().take(2000).collect();
    UpdateInfo {
        current_version: current.into(),
        latest_version: Some(m.version.clone()),
        available,
        can_install,
        notes,
        published_at: m.pub_date.clone(),
        detail,
        download_only: UpdateInfo::DOWNLOAD_ONLY,
    }
}

/// Authentifie la version, les notes et les liens avant d'afficher une offre installable.
fn verified_manifest(raw: &[u8], signature: &[u8], public: &str) -> SyResult<UpdateManifest> {
    let signature = std::str::from_utf8(signature).map_err(|_| SyError::Other("signature du manifeste illisible".into()))?;
    verify_signature(public, signature, raw)?;
    parse_manifest(std::str::from_utf8(raw).map_err(|_| SyError::Other("encodage du manifeste invalide".into()))?)
}

/// Vérifie en ligne la dernière version publiée.
pub fn check(sink: Arc<dyn EgressSink>, current: &str) -> SyResult<(UpdateInfo, UpdateManifest)> {
    let raw = fetch_update_bytes(sink.clone(), MANIFEST_URL, MANIFEST_MAX_BYTES)?;
    let m = if pubkey_configured(UPDATE_PUBKEY) {
        let signature = fetch_update_bytes(sink, &format!("{MANIFEST_URL}.sig"), 32768)?;
        verified_manifest(&raw, &signature, UPDATE_PUBKEY)?
    } else {
        parse_manifest(std::str::from_utf8(&raw).map_err(|_| SyError::Other("encodage du manifeste invalide".into()))?)?
    };
    Ok((describe(current, &m, UPDATE_PUBKEY), m))
}

/// Télécharge l'installeur de cette plateforme et vérifie sa signature. Renvoie `(nom, octets)`.
pub fn download_verified(sink: Arc<dyn EgressSink>, m: &UpdateManifest) -> SyResult<(String, Vec<u8>)> {
    if !pubkey_configured(UPDATE_PUBKEY) {
        return Err(SyError::Other("installation refusée : clé publique de mise à jour non configurée dans ce build".into()));
    }
    let asset = m.platforms.get(&platform_key()).ok_or_else(|| SyError::Other(format!("aucun installeur pour {}", platform_key())))?;
    let bytes = fetch_update_bytes(sink, &asset.url, INSTALLER_MAX_BYTES)?;
    verify_signature(UPDATE_PUBKEY, &asset.signature, &bytes)?;
    let name = Url::parse(&asset.url)
        .ok()
        .and_then(|u| u.path_segments().and_then(|mut s| s.next_back().map(str::to_string)))
        .filter(|n| !n.is_empty())
        .unwrap_or_else(|| format!("Synapse-{}", m.version));
    Ok((name, bytes))
}

#[cfg(test)]
#[path = "update_tests.rs"]
mod tests;
