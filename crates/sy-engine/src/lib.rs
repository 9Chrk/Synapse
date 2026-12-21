//! Orchestrateur : pipeline par étapes, file, pause à 3 niveaux, budgets,
//! bus d'événements. Le même cœur sert l'app Tauri et la CLI `sy`.
//!
//! Ce crate ne fait **ni réseau ni écriture directe** : il délègue à
//! `sy-llm` (réseau), `sy-agents` (sous-process), `sy-vault` (coffres) et
//! `sy-queue` (base interne).

pub mod actions;
pub mod backup;
pub mod budget;
pub mod capture;
pub mod classify;
pub mod context;
pub mod courses;
pub mod graph;
pub mod history;
pub mod mcp;
mod ocr;
pub mod pipeline;
pub mod prompts;
mod review;
pub mod search;
pub mod thermal;
pub mod tray;
pub mod updates;

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, RwLock};
use std::time::{Duration, Instant};
use sy_config::{AppPaths, Profile};
use sy_ingest::{redact::Redactor, Registry};
use sy_llm::{EgressGuard, EgressSink, GuardedHttp, Pricing};
use sy_queue::Queue;
use sy_secrets::SecretStore;
use sy_types::provider::{CancelToken, Provider};
use sy_types::*;
use sy_vault::Vault;

pub use courses::SyncReport;
pub use graph::{CortexGraphData, CortexNoteEdge, CortexNoteNode, CortexVaultInfo};
pub use pipeline::{PipelineCfg, PipelineOutput};
pub use review::{EditedReview, ReviewTarget};

const MAX_LOG_BYTES: u64 = 2 * 1024 * 1024;
const SECRET_PRESENCE_TTL: Duration = Duration::from_secs(5);
const WORKER_ERR_LOG_INTERVAL: Duration = Duration::from_secs(60);

/// Diffuseur d'événements (UI, CLI `--follow`) avec journalisation disque rotative (2 Mio, masquée).
#[derive(Default)]
pub struct EventHub {
    subs: Mutex<Vec<mpsc::Sender<Event>>>,
    log_path: RwLock<Option<PathBuf>>,
    log_lock: Mutex<()>,
}

impl EventHub {
    pub fn set_log_file(&self, path: PathBuf) {
        *self.log_path.write().unwrap_or_else(|p| p.into_inner()) = Some(path);
    }

    fn write_log_line(&self, level: &str, message: &str) {
        let Some(path) = self.log_path.read().unwrap_or_else(|p| p.into_inner()).clone() else {
            return;
        };
        let _guard = self.log_lock.lock().unwrap_or_else(|p| p.into_inner());
        let clean = Redactor::default().scrub(message);
        let line = format!("{} [{}] {}", now_iso(), level.to_uppercase(), clean.replace(['\n', '\r'], " "));
        sy_queue::append_rotating_log(&path, MAX_LOG_BYTES, &line);
    }

    pub fn subscribe(&self) -> mpsc::Receiver<Event> {
        let (tx, rx) = mpsc::channel();
        self.subs.lock().unwrap_or_else(|p| p.into_inner()).push(tx);
        rx
    }
    pub fn emit(&self, e: Event) {
        self.subs.lock().unwrap_or_else(|p| p.into_inner()).retain(|s| s.send(e.clone()).is_ok());
    }
    pub fn log(&self, level: &str, message: impl Into<String>) {
        let msg = message.into();
        self.write_log_line(level, &msg);
        self.emit(Event::Log { level: level.into(), message: msg });
    }
}

/// Puits d'audit réseau : base interne + événement UI (SY-32 : compte et logue les erreurs).
struct AuditSink {
    queue: Arc<Queue>,
    hub: Arc<EventHub>,
    audit_errors: Arc<AtomicU64>,
}

impl EgressSink for AuditSink {
    fn record(&self, r: EgressRecord) {
        if let Err(err) = self.queue.record_egress(&r) {
            self.audit_errors.fetch_add(1, Ordering::Relaxed);
            self.hub.log("error", format!("audit réseau non enregistré : {err}"));
        }
        self.hub.emit(Event::Egress { record: r });
    }
}

#[derive(Debug, Default)]
struct WorkerHealth {
    last_error: Option<String>,
    consecutive_errors: u32,
    last_ok_at: Option<String>,
    last_logged_error: Option<(String, Instant)>,
}

/// Liaison capturée à l'émission d'un événement watcher (SY-70) pour revalider avant lecture et mise en file.
#[derive(Debug, Clone)]
pub(crate) struct WatchedBinding {
    pub watcher_id: String,
    pub root: PathBuf,
    pub vault: String,
    pub pipeline: String,
    pub mirror: bool,
    #[allow(dead_code)]
    pub profile_rev: u64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ProviderStatus {
    pub id: String,
    pub kind: ProviderKind,
    pub model: String,
    pub paused: bool,
    /// `false` = désactivé dans le profil (ignoré par la sélection).
    pub enabled: bool,
    /// Plus petit = essayé d'abord, à type égal.
    pub priority: i32,
    pub has_key: bool,
    /// Erreur trousseau OS lors de la vérification de la clé (SY-37).
    #[serde(default)]
    pub key_error: Option<String>,
    /// `true` si l'origine ou le protocole du fournisseur a changé depuis l'enregistrement de la clé (SY-48).
    #[serde(default)]
    pub key_needs_confirm: bool,
    pub tokens_today: u64,
    pub cost_today: f64,
    pub tokens_month: u64,
    pub cost_month: f64,
    pub calls_today: u64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct Status {
    pub counts: BTreeMap<String, u64>,
    pub pending_jobs: u64,
    pub pending_tokens: u64,
    pub paused: Vec<PauseScope>,
    pub providers: Vec<ProviderStatus>,
    pub vaults: Vec<(String, String, bool)>,
    pub allowed_hosts: Vec<(String, String)>,
    pub profile_errors: Vec<String>,
    /// Échecs non acquittés (notifications ouvertes).
    #[serde(default)]
    pub failed_open: u64,
    /// Échecs non acquittés modifiés après l'horizon « lu ».
    #[serde(default)]
    pub failed_unseen: u64,
    /// Horizon « lu » des notifications (date ISO).
    #[serde(default)]
    pub notif_seen_at: Option<String>,
    /// Dernière erreur persistante du worker démon (SY-03).
    #[serde(default)]
    pub worker_error: Option<String>,
    /// Erreurs par watcher (démarrage, scan partiel, backend notify) (SY-04 / SY-23).
    #[serde(default)]
    pub watcher_errors: BTreeMap<String, String>,
    /// Nombre d'erreurs d'écriture de l'audit réseau (SY-32).
    #[serde(default)]
    pub audit_errors: u64,
    /// Nombre de jobs ignorés faute d'outil local (`tesseract`, `whisper`) (SY-08).
    #[serde(default)]
    pub tool_missing: u64,
    /// Ventilation des coûts et tokens (30 derniers jours + prévision fin de mois) (T-014).
    #[serde(default)]
    pub usage_breakdown: UsageBreakdown,
}

pub struct Engine {
    pub paths: AppPaths,
    /// Presets livrés avec l'app (les presets utilisateur sont prioritaires).
    pub presets_dir: PathBuf,
    profile: RwLock<Profile>,
    /// Empreinte SHA-256 du fichier `profile.toml` chargé/écrit pour CAS (SY-31).
    profile_hash: RwLock<String>,
    /// Révision monotone du profil en mémoire (incrémentée à chaque commit/reload).
    profile_rev: AtomicU64,
    pub queue: Arc<Queue>,
    pub hub: Arc<EventHub>,
    registry: Registry,
    pricing: RwLock<Arc<Pricing>>,
    http: RwLock<GuardedHttp>,
    /// Cache compilé du masqueur de secrets (invalidé dans `commit_profile`).
    redactor_cache: RwLock<Arc<Redactor>>,
    secrets: Arc<dyn SecretStore>,
    /// Cache TTL (5 s) de présence de clé API (ne met jamais en cache une erreur trousseau) (SY-37).
    secret_presence: Mutex<BTreeMap<String, (bool, Instant)>>,
    overrides: RwLock<BTreeMap<String, Arc<dyn Provider>>>,
    cancel_global: RwLock<CancelToken>,
    cancel_provider: Mutex<BTreeMap<String, CancelToken>>,
    /// Jobs en cours de traitement, indexés par `(job_id, run_id)` (SY-66).
    active: Mutex<BTreeMap<(String, i64), ActiveJob>>,
    lock_dir: PathBuf,
    /// Régulation thermique (Lot E1) : gouverneur + sonde, voir `thermal.rs`.
    pub(crate) thermal: Arc<thermal::Thermal>,
    /// Reprise après crash différée si un autre verrou empêchait la reprise à `Engine::open` (SY-74).
    pub(crate) recovery_needed: AtomicBool,
    /// État de santé des boucles worker du démon (SY-03).
    worker_health: Mutex<WorkerHealth>,
    /// Erreurs courantes des watchers par id (SY-04 / SY-23).
    watcher_errors: Mutex<BTreeMap<String, String>>,
    /// Compteur d'erreurs d'écriture d'audit réseau (SY-32).
    audit_errors: Arc<AtomicU64>,
}

#[derive(Debug, Default)]
pub(crate) struct ActiveJob {
    pub token: CancelToken,
    pub purged: bool,
}

/// Résultat d'une purge.
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct PurgeReport {
    /// Écritures du coffre annulées.
    pub reverted: u32,
    /// Fichiers modifiés depuis par l'utilisateur : conservés.
    pub kept: Vec<String>,
    /// L'archive brute a été supprimée.
    pub archive_removed: bool,
    /// Pourquoi l'archive n'a pas été supprimée (partagée, empreinte différente…).
    pub archive_note: Option<String>,
    /// Erreurs rencontrées lors de l'annulation des écritures (SY-26).
    #[serde(default)]
    pub errors: Vec<String>,
}

pub type ReviewSnapshot = (Vec<OpPreview>, WritePlan, Option<String>, String);

impl Engine {
    /// Ouvre le moteur et reprend les jobs abandonnés si aucun exécutant n'est actif.
    pub fn open(paths: AppPaths, presets_dir: PathBuf, secrets: Arc<dyn SecretStore>) -> SyResult<Arc<Self>> {
        paths.ensure()?;
        let (profile, profile_hash) = Profile::load_with_hash(&paths.profile())?;
        let queue = Arc::new(Queue::open(&paths.db())?);
        let lock_dir = paths.data_dir.join("locks");
        let hub = Arc::new(EventHub::default());
        hub.set_log_file(paths.logs_dir.join("sy.log"));
        hub.log("info", format!("démarrage Synapse v{} ({}/{})", env!("CARGO_PKG_VERSION"), std::env::consts::OS, std::env::consts::ARCH));
        let audit_errors = Arc::new(AtomicU64::new(0));
        let pricing = RwLock::new(Arc::new(load_pricing(&paths, &presets_dir)));
        let sink: Arc<dyn EgressSink> = Arc::new(AuditSink { queue: queue.clone(), hub: hub.clone(), audit_errors: audit_errors.clone() });
        let http = GuardedHttp::new(EgressGuard::from_profile(&profile)?, sink);
        let redactor_cache = Arc::new(Redactor::new(&profile.redact.extra_patterns, profile.redact.entropy));
        let thermal = Arc::new(thermal::Thermal::new(profile.app.thermal_mode));
        let cancel_global = CancelToken::new();
        if queue.is_paused(&PauseScope::Global)? {
            cancel_global.cancel();
        }
        let e = Arc::new(Self {
            paths,
            presets_dir,
            profile: RwLock::new(profile),
            profile_hash: RwLock::new(profile_hash),
            profile_rev: AtomicU64::new(0),
            queue,
            hub,
            registry: Registry::default(),
            pricing,
            http: RwLock::new(http),
            redactor_cache: RwLock::new(redactor_cache),
            secrets,
            secret_presence: Mutex::new(BTreeMap::new()),
            overrides: RwLock::new(BTreeMap::new()),
            cancel_global: RwLock::new(cancel_global),
            cancel_provider: Mutex::new(BTreeMap::new()),
            active: Mutex::new(BTreeMap::new()),
            lock_dir,
            thermal,
            recovery_needed: AtomicBool::new(true),
            worker_health: Mutex::new(WorkerHealth::default()),
            watcher_errors: Mutex::new(BTreeMap::new()),
            audit_errors,
        });
        let recovered = e.recover_abandoned_jobs_inner(false)?;
        e.recovery_needed.store(!recovered, Ordering::Release);
        Ok(e)
    }

    #[allow(dead_code)]
    fn recover_abandoned_jobs(&self) -> SyResult<()> {
        let _ = self.recover_abandoned_jobs_inner(false)?;
        Ok(())
    }

    /// Reprend les opérations interrompues (renommage de coffre, annulations undo, écritures
    /// en vol, jobs `running`). Renvoie `Ok(false)` si la reprise est différée (verrou actif).
    pub(crate) fn recover_abandoned_jobs_inner(&self, owns_daemon_lock: bool) -> SyResult<bool> {
        if !owns_daemon_lock && sy_vault::is_file_locked(&self.lock_dir.join("daemon.lock")) {
            return Ok(false);
        }
        let Some(_owner) = sy_vault::try_lock_exclusive(&self.lock_dir.join("jobs.lock"))? else {
            return Ok(false);
        };
        // SY-15 : réconciliation d'un renommage de coffre interrompu entre SQLite et `profile.toml`.
        if let Some((old, new)) = self.queue.pending_vault_rename()? {
            let p = self.profile();
            if p.vault(&new).is_some() {
                self.queue.clear_pending_vault_rename()?;
                self.hub.log("info", format!("renommage de coffre finalisé au démarrage : {old} -> {new}"));
            } else if p.vault(&old).is_some() {
                self.queue.rename_vault_with_intent(&new, &old, false)?;
                self.queue.clear_pending_vault_rename()?;
                self.hub.log("warn", format!("renommage de coffre annulé au démarrage (retour arrière) : {new} -> {old}"));
            } else {
                self.hub.log(
                    "warn",
                    format!("renommage de coffre en attente non résolu ({old} -> {new}) : aucun des deux coffres n'est présent"),
                );
            }
        }
        // SY-68 + écritures interrompues : réconciliation disque sous verrou d'écriture exclusif.
        let pending_reverts = self.queue.pending_reverts()?;
        let pending_writes = self.queue.pending_write_jobs()?;
        if !pending_reverts.is_empty() || !pending_writes.is_empty() {
            let _gate = self.lock_writes()?;
            for (undo_id, job_id, vault, entry_json) in pending_reverts {
                let u: sy_vault::UndoEntry = match serde_json::from_str(&entry_json) {
                    Ok(u) => u,
                    Err(err) => {
                        self.hub.log("warn", format!("réconciliation undo #{undo_id} ({job_id}) : entrée illisible ({err})"));
                        continue;
                    }
                };
                match self.open_vault_existing(&vault).and_then(|v| v.revert_reconciling(&u)) {
                    Ok(()) => {
                        self.queue.finish_undo_revert(undo_id)?;
                        self.sync_reverted_note(&vault, &u);
                    }
                    Err(SyError::Conflict(p)) => {
                        self.hub.log("warn", format!("réconciliation undo #{undo_id} ({job_id}) : conflit sur {p}"));
                    }
                    Err(err) => {
                        self.hub.log("warn", format!("réconciliation undo #{undo_id} ({job_id}) : {err}"));
                    }
                }
            }
            for id in pending_writes {
                if let Err(err) = self.rollback_pending_write(&id) {
                    let msg = self.redactor().scrub(&format!("écriture interrompue : {err}"));
                    if let Some(mut job) = self.queue.get(&id)? {
                        job.state = JobState::Failed;
                        job.last_error = Some(msg.clone());
                        self.queue.update_unless_cancelled(&job)?;
                    }
                    self.hub.log("error", format!("{id} : {msg}"));
                }
            }
        }
        // SY-02 : reprise détaillée avec détection de boucle (quarantaine au 2e crash sur la même étape).
        let detailed = self.queue.recover_detailed()?;
        for rec in &detailed {
            let level = if rec.quarantined { "warn" } else { "info" };
            self.hub.log(
                level,
                format!(
                    "recovery job_id={} stage={} quarantined={} crash_recoveries={}",
                    rec.id,
                    rec.stage.as_str(),
                    rec.quarantined,
                    rec.crash_recoveries
                ),
            );
            if let Ok(Some(j)) = self.queue.get(&rec.id) {
                self.emit_job(&j);
            }
        }
        let recovered = detailed.len() + self.recover_derived()?;
        if recovered > 0 {
            self.hub.log("info", format!("{recovered} job(s) repris après un arrêt inattendu"));
        }
        Ok(true)
    }

    pub(crate) fn record_worker_ok(&self) -> bool {
        let was_degraded = {
            let mut h = self.worker_health.lock().unwrap_or_else(|x| x.into_inner());
            let prev = h.consecutive_errors > 0 || h.last_error.is_some();
            h.last_error = None;
            h.consecutive_errors = 0;
            h.last_ok_at = Some(now_iso());
            h.last_logged_error = None;
            prev
        };
        if was_degraded {
            self.hub.log("info", "worker démon rétabli après erreur");
        }
        was_degraded
    }

    pub(crate) fn record_worker_error(&self, err: &str) {
        let should_log = {
            let mut h = self.worker_health.lock().unwrap_or_else(|x| x.into_inner());
            h.consecutive_errors = h.consecutive_errors.saturating_add(1);
            h.last_error = Some(err.to_string());
            let emit = !matches!(&h.last_logged_error, Some((prev, at)) if prev == err && at.elapsed() < WORKER_ERR_LOG_INTERVAL);
            if emit {
                h.last_logged_error = Some((err.to_string(), Instant::now()));
            }
            emit
        };
        if should_log {
            self.hub.log("error", format!("worker démon : {err}"));
        }
    }

    pub(crate) fn worker_error(&self) -> Option<String> {
        self.worker_health.lock().unwrap_or_else(|x| x.into_inner()).last_error.clone()
    }

    pub(crate) fn set_watcher_errors(&self, errs: BTreeMap<String, String>) {
        *self.watcher_errors.lock().unwrap_or_else(|x| x.into_inner()) = errs;
    }

    pub(crate) fn record_watcher_error(&self, watcher_id: &str, msg: String) {
        self.watcher_errors.lock().unwrap_or_else(|x| x.into_inner()).insert(watcher_id.to_string(), msg);
    }

    pub(crate) fn clear_watcher_error(&self, watcher_id: &str) {
        self.watcher_errors.lock().unwrap_or_else(|x| x.into_inner()).remove(watcher_id);
    }

    pub(crate) fn watcher_errors(&self) -> BTreeMap<String, String> {
        self.watcher_errors.lock().unwrap_or_else(|x| x.into_inner()).clone()
    }

    pub(crate) fn profile_rev(&self) -> u64 {
        self.profile_rev.load(Ordering::Acquire)
    }

    pub fn profile(&self) -> Profile {
        self.profile.read().unwrap_or_else(|p| p.into_inner()).clone()
    }

    /// Recharge `profile.toml` depuis le disque et synchronise son empreinte CAS (SY-31).
    pub fn reload_profile(&self) -> SyResult<Profile> {
        let (p, thermal) = {
            let mut slot = self.profile.write().unwrap_or_else(|x| x.into_inner());
            let (fresh, hash) = Profile::load_with_hash(&self.paths.profile())?;
            let guard = EgressGuard::from_profile(&fresh)?;
            let sink = self.egress_sink();
            *self.http.write().unwrap_or_else(|x| x.into_inner()) = GuardedHttp::new(guard, sink);
            *self.redactor_cache.write().unwrap_or_else(|x| x.into_inner()) =
                Arc::new(Redactor::new(&fresh.redact.extra_patterns, fresh.redact.entropy));
            self.secret_presence.lock().unwrap_or_else(|x| x.into_inner()).clear();
            *self.profile_hash.write().unwrap_or_else(|x| x.into_inner()) = hash;
            self.profile_rev.fetch_add(1, Ordering::AcqRel);
            let mode = fresh.app.thermal_mode;
            *slot = fresh.clone();
            let thermal = self.sync_thermal_mode_locked(mode);
            (fresh, thermal)
        };
        if let Some((was_paused, status)) = thermal {
            self.apply_thermal(was_paused, status)?;
        }
        Ok(p)
    }

    /// Remplace le profil (validé), le sauvegarde (avec vérification CAS) et reconstruit la liste blanche réseau.
    pub fn set_profile(&self, p: Profile) -> SyResult<()> {
        self.replace_profile(p, None, false)
    }

    /// Refuse un brouillon obsolète, même si une autre fenêtre a déjà actualisé l'empreinte disque.
    pub fn set_profile_if_current(&self, p: Profile, expected: &str) -> SyResult<()> {
        self.replace_profile(p, Some(expected), false)
    }

    /// Prépare uniquement les nouveaux coffres du questionnaire avant de rendre le profil visible.
    pub fn install_onboarding_profile(&self, p: Profile, base: &Profile) -> SyResult<()> {
        self.replace_profile(p, Some(&base.to_toml()?), true)
    }

    /// Compare la base et installe le profil sous le même verrou, puis réveille les traitements concernés.
    fn replace_profile(&self, p: Profile, expected: Option<&str>, onboarding: bool) -> SyResult<()> {
        let mode = p.app.thermal_mode;
        let thermal = {
            let mut slot = self.profile.write().unwrap_or_else(|x| x.into_inner());
            if let Some(base) = expected {
                if slot.to_toml()? != base {
                    return Err(SyError::Conflict("profil modifié entre-temps. Recharge la configuration avant de réessayer.".into()));
                }
            }
            self.install_profile(&mut slot, p, onboarding, None)?;
            // Le mode thermique édité via le profil s'applique sans redémarrage.
            self.sync_thermal_mode_locked(mode)
        };
        if let Some((was_paused, status)) = thermal {
            self.apply_thermal(was_paused, status)?;
        }
        let _ = self.requeue_budget_jobs();
        Ok(())
    }

    /// Valide avant toute création de dossier. Un volume connu et déconnecté ne doit jamais être recréé.
    fn install_profile(&self, slot: &mut Profile, p: Profile, onboarding: bool, retry_hash: Option<String>) -> SyResult<()> {
        let errs = p.validate();
        if !errs.is_empty() {
            return Err(SyError::Config(errs.join(" ; ")));
        }
        let guard = EgressGuard::from_profile(&p)?;
        let expected_hash = retry_hash.unwrap_or_else(|| self.profile_hash.read().unwrap_or_else(|x| x.into_inner()).clone());
        let new_hash = p.save_checked_with(&self.paths.profile(), Some(&expected_hash), || {
            // Une liaison historique doit être durable avant tout changement d'origine ou retrait.
            // Si le trousseau est indisponible, laisser l'ancien profil intact et permettre une nouvelle tentative.
            for old in slot.providers.iter().filter(|old| old.kind == ProviderKind::Api) {
                let fingerprint = provider_endpoint_fingerprint(old);
                let changed = p.provider(&old.id).is_none_or(|next| provider_endpoint_fingerprint(next) != fingerprint);
                if changed && self.get_secret_binding(&old.id)?.is_none() && self.secrets.check(&old.id)? {
                    self.queue.set_meta(&secret_binding_key(&old.id), &fingerprint)?;
                }
            }
            if onboarding {
                for vault in &p.vaults {
                    if !slot.vaults.iter().any(|old| old.root() == vault.root()) {
                        self.prepare_vault(vault)?;
                    }
                }
            }
            Ok(())
        })?;
        for old in &slot.vaults {
            if p.vault(&old.id).is_none_or(|next| next.root() != old.root()) {
                if let Err(error) = self.queue.purge_search_vault(&old.id) {
                    self.hub.log("warn", format!("index de recherche de {} non nettoyé : {error}", old.id));
                }
            }
        }
        let sink = self.egress_sink();
        *self.http.write().unwrap_or_else(|x| x.into_inner()) = GuardedHttp::new(guard, sink);
        *self.redactor_cache.write().unwrap_or_else(|x| x.into_inner()) =
            Arc::new(Redactor::new(&p.redact.extra_patterns, p.redact.entropy));
        self.secret_presence.lock().unwrap_or_else(|x| x.into_inner()).clear();
        *self.profile_hash.write().unwrap_or_else(|x| x.into_inner()) = new_hash;
        self.profile_rev.fetch_add(1, Ordering::AcqRel);
        *slot = p;
        Ok(())
    }

    /// Applique une mutation ciblée au profil avec une unique tentative de rechargement si le fichier
    /// disque a été modifié entre-temps (`SyError::Conflict`) (SY-31).
    pub(crate) fn update_profile_retrying<F>(&self, mut mutate: F) -> SyResult<Profile>
    where
        F: FnMut(&mut Profile) -> SyResult<()>,
    {
        let mut slot = self.profile.write().unwrap_or_else(|x| x.into_inner());
        let mut p = slot.clone();
        mutate(&mut p)?;
        match self.install_profile(&mut slot, p, false, None) {
            Ok(()) => Ok(slot.clone()),
            Err(SyError::Conflict(_)) => {
                let (mut fresh, fresh_hash) = Profile::load_with_hash(&self.paths.profile())?;
                mutate(&mut fresh)?;
                self.install_profile(&mut slot, fresh, false, Some(fresh_hash))?;
                Ok(slot.clone())
            }
            Err(e) => Err(e),
        }
    }

    /// Active / désactive un fournisseur (profil sauvegardé, effet immédiat :
    /// la sélection relit le profil à chaque appel). Réessaie une fois en cas de conflit CAS disque.
    pub fn toggle_provider(&self, id: &str, enabled: bool) -> SyResult<()> {
        self.update_profile_retrying(|p| {
            let pc = p.providers.iter_mut().find(|x| x.id == id).ok_or_else(|| SyError::Config(format!("fournisseur inconnu : {id}")))?;
            pc.enabled = enabled;
            Ok(())
        })?;
        if !enabled {
            // Annule les appels en vol de ce fournisseur (jeton remplacé : les prochains appels, après
            // une réactivation, repartent d'un jeton neuf).
            if let Some(t) = self.cancel_provider.lock().unwrap_or_else(|p| p.into_inner()).insert(id.to_string(), CancelToken::new()) {
                t.cancel();
            }
        }
        Ok(())
    }

    /// Active ou désactive `app.allow_url_fetch` (avec repli CAS disque).
    pub fn set_allow_url_fetch(&self, enabled: bool) -> SyResult<bool> {
        self.update_profile_retrying(|p| {
            p.app.allow_url_fetch = enabled;
            Ok(())
        })?;
        Ok(enabled)
    }

    /// Règle le modèle d'embeddings local (Ollama) de la recherche hybride ; vide = plein texte seul.
    /// Le nom est borné (128 caractères, lettres, chiffres et `.:_-/`) : il finit dans une requête HTTP locale.
    pub fn set_embed_model(&self, model: Option<&str>) -> SyResult<Option<String>> {
        let clean = model.map(str::trim).filter(|m| !m.is_empty()).map(str::to_string);
        if let Some(m) = &clean {
            let ok = m.len() <= 128 && m.chars().all(|c| c.is_ascii_alphanumeric() || ".:_-/".contains(c));
            if !ok {
                return Err(SyError::Config(format!("nom de modèle d'embeddings invalide : {m}")));
            }
        }
        let stored = clean.clone();
        self.update_profile_retrying(move |p| {
            p.app.embed_model = stored.clone();
            Ok(())
        })?;
        Ok(clean)
    }

    /// Confirme que la clé API stockée pour `provider` peut être utilisée avec son origine/protocole courant (SY-48).
    pub fn confirm_secret_binding(&self, provider: &str) -> SyResult<()> {
        let p = self.profile();
        let cfg = p.provider(provider).ok_or_else(|| SyError::Config(format!("fournisseur inconnu : {provider}")))?;
        self.queue.set_meta(&secret_binding_key(provider), &provider_endpoint_fingerprint(cfg))
    }

    /// Supprime un fournisseur du profil ; si `delete_secret` est `true`, efface aussi sa clé API
    /// et sa liaison d'origine, sinon les conserve pour prévenir toute réutilisation involontaire (SY-48).
    pub fn remove_provider(&self, id: &str, delete_secret: bool) -> SyResult<()> {
        self.update_profile_retrying(|p| {
            let before = p.providers.len();
            p.providers.retain(|x| x.id != id);
            if p.providers.len() == before {
                return Err(SyError::Config(format!("fournisseur inconnu : {id}")));
            }
            Ok(())
        })?;
        if let Some(t) = self.cancel_provider.lock().unwrap_or_else(|p| p.into_inner()).insert(id.to_string(), CancelToken::new()) {
            t.cancel();
        }
        if delete_secret {
            self.delete_secret(id)?;
        }
        Ok(())
    }

    pub fn secrets(&self) -> &dyn SecretStore {
        self.secrets.as_ref()
    }

    fn get_secret_binding(&self, provider: &str) -> SyResult<Option<String>> {
        Ok(self.queue.get_meta(&secret_binding_key(provider))?.filter(|s| !s.is_empty()))
    }

    fn secret_binding_mismatch(&self, cfg: &sy_config::ProviderCfg) -> SyResult<bool> {
        let Some(stored) = self.get_secret_binding(&cfg.id)? else {
            return Ok(false);
        };
        Ok(stored != provider_endpoint_fingerprint(cfg))
    }

    /// Vérifie la présence d'une clé API avec cache TTL (5 s) ; ne met jamais en cache une erreur trousseau (SY-37).
    fn check_secret(&self, provider: &str) -> SyResult<bool> {
        {
            let cache = self.secret_presence.lock().unwrap_or_else(|x| x.into_inner());
            if let Some(&(present, at)) = cache.get(provider) {
                if at.elapsed() < SECRET_PRESENCE_TTL {
                    return Ok(present);
                }
            }
        }
        match self.secrets.check(provider) {
            Ok(present) => {
                self.secret_presence.lock().unwrap_or_else(|x| x.into_inner()).insert(provider.to_string(), (present, Instant::now()));
                Ok(present)
            }
            Err(err) => {
                self.secret_presence.lock().unwrap_or_else(|x| x.into_inner()).remove(provider);
                Err(err)
            }
        }
    }

    /// Vérifie la présence d'une clé API avec mise en cache TTL (évite des appels trousseau OS répétés).
    pub fn has_secret(&self, provider: &str) -> bool {
        self.check_secret(provider).unwrap_or(false)
    }

    pub fn set_secret(&self, provider: &str, key: &str) -> SyResult<()> {
        self.secrets.set(provider, key)?;
        self.secret_presence
            .lock()
            .unwrap_or_else(|x| x.into_inner())
            .insert(provider.to_string(), (!key.trim().is_empty(), Instant::now()));
        if let Some(cfg) = self.profile().provider(provider) {
            self.queue.set_meta(&secret_binding_key(provider), &provider_endpoint_fingerprint(cfg))?;
        }
        Ok(())
    }

    pub fn delete_secret(&self, provider: &str) -> SyResult<()> {
        self.secrets.delete(provider)?;
        self.secret_presence.lock().unwrap_or_else(|x| x.into_inner()).insert(provider.to_string(), (false, Instant::now()));
        self.queue.set_meta(&secret_binding_key(provider), "")?;
        Ok(())
    }

    /// Remplace un fournisseur (tests golden, LLM simulé).
    pub fn set_provider_override(&self, id: &str, p: Arc<dyn Provider>) {
        self.overrides.write().unwrap_or_else(|x| x.into_inner()).insert(id.into(), p);
    }

    pub fn subscribe(&self) -> mpsc::Receiver<Event> {
        self.hub.subscribe()
    }

    // ------------------------------------------------------------ coffres

    /// Ouvre un coffre existant sans jamais recréer un dossier absent ou démonté (SY-67).
    pub(crate) fn open_vault_existing(&self, id: &str) -> SyResult<Vault> {
        let p = self.profile();
        let v = p.vault(id).ok_or_else(|| SyError::Config(format!("coffre inconnu : {id}")))?;
        let root = v.root();
        if !root.is_dir() {
            return Err(SyError::Config(format!("coffre indisponible : {}", root.display())));
        }
        Vault::open(&v.id, &root, v.allowed_folders(), &v.inbox_dir, &v.archive_dir, &self.lock_dir)
    }

    /// Ouvre un coffre existant (ne recrée jamais silencieusement un dossier absent).
    pub fn open_vault(&self, id: &str) -> SyResult<Vault> {
        self.open_vault_existing(id)
    }

    /// Initialise explicitement le dossier d'un coffre neuf (onboarding) puis l'ouvre.
    pub fn bootstrap_vault(&self, id: &str) -> SyResult<Vault> {
        let p = self.profile();
        let v = p.vault(id).ok_or_else(|| SyError::Config(format!("coffre inconnu : {id}")))?;
        self.prepare_vault(v)
    }

    /// Délègue la création du dossier et son ouverture à la frontière d'écriture du coffre.
    fn prepare_vault(&self, v: &sy_config::VaultCfg) -> SyResult<Vault> {
        Vault::bootstrap(&v.id, &v.root(), v.allowed_folders(), &v.inbox_dir, &v.archive_dir, &self.lock_dir)
    }

    /// Coffre par défaut : `default_vault` du profil, sinon le premier coffre.
    pub fn default_vault(&self) -> Option<String> {
        self.profile().default_vault_id().map(String::from)
    }

    /// Profil effectif pour le coffre d'un job : surcharges du coffre (`llm_policy`,
    /// `llm_routing`, `note_types`) appliquées par-dessus les réglages globaux.
    pub fn profile_for(&self, job: &Job) -> Profile {
        let p = self.profile();
        match job.vault.as_deref() {
            Some(v) => p.for_vault(v),
            None => p,
        }
    }

    /// Renomme un coffre partout : profil (sources, règles, capture) **et** base interne
    /// (jobs, journal d'annulation, index de recherche) sous verrou d'écriture et journal d'intention (SY-15 / SY-69).
    pub fn rename_vault(&self, old: &str, new: &str) -> SyResult<()> {
        let _gate = self.lock_writes()?;
        let mut p = self.profile();
        p.rename_vault(old, new)?;
        self.queue.rename_vault(old, new)?;
        match self.set_profile(p) {
            Ok(()) => {
                self.queue.clear_pending_vault_rename()?;
                Ok(())
            }
            Err(save_err) => match self.queue.rename_vault_with_intent(new, old, false) {
                Ok(_) => {
                    let _ = self.queue.clear_pending_vault_rename();
                    Err(save_err)
                }
                Err(rb_err) => {
                    Err(SyError::Other(format!("sauvegarde profil échouée ({save_err}) ET retour arrière SQLite échoué ({rb_err})")))
                }
            },
        }
    }

    /// Ajoute un ou plusieurs coffres existants au profil sous CAS disque + retry (SY-105).
    pub fn add_vaults(&self, list: Vec<sy_config::VaultCfg>) -> SyResult<()> {
        if list.is_empty() {
            return Ok(());
        }
        self.update_profile_retrying(|p| {
            for v in &list {
                p.add_vault(v.clone())?;
            }
            Ok(())
        })?;
        Ok(())
    }

    /// Retire un coffre du profil sous CAS disque + retry (SY-105).
    pub fn remove_vault(&self, id: &str) -> SyResult<()> {
        self.update_profile_retrying(|p| p.remove_vault(id))?;
        Ok(())
    }

    /// Applique un preset d'usage au profil (idempotent) sous CAS disque + retry (SY-105).
    pub fn apply_usage_preset(&self, preset_id: &str) -> SyResult<PresetDiff> {
        let mut last_diff: Option<PresetDiff> = None;
        self.update_profile_retrying(|p| {
            let (next, diff) =
                sy_onboarding::apply_usage_preset_with_user(Some(&self.paths.user_presets()), &self.presets_dir, p, preset_id)?;
            *p = next;
            last_diff = Some(diff);
            Ok(())
        })?;
        last_diff.ok_or_else(|| SyError::Other("preset non évalué".into()))
    }

    // ------------------------------------------------------------ soumission

    /// Dépose un fichier (drop, watcher, CLI). Déduplication par contenu.
    pub fn submit_file(&self, path: &Path, origin: SourceKind, vault: Option<&str>) -> SyResult<(Job, bool)> {
        let norm = sy_config::normalize_root(path);
        for v in &self.profile().vaults {
            if !v.path.trim().is_empty() && norm.starts_with(sy_config::normalize_root(&v.root())) {
                return Err(SyError::Config(format!("{} appartient au coffre {} : ingestion refusée (anti-boucle)", path.display(), v.id)));
            }
        }
        let meta = std::fs::metadata(path).map_err(|e| SyError::Other(format!("{} : {e}", path.display())))?;
        if !meta.is_file() {
            return Err(SyError::Other(format!("{} n'est pas un fichier", path.display())));
        }
        if meta.len() as usize > sy_ingest::MAX_INPUT {
            return Err(SyError::Other(format!("{} : fichier trop gros", path.display())));
        }
        let bytes = std::fs::read(path).map_err(|e| SyError::Other(e.to_string()))?;
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("fichier").to_string();
        self.submit_bytes(&name, Some(path.display().to_string()), bytes, origin, vault)
    }

    /// Vérifie que la liaison capturée d'un événement watcher correspond toujours au profil courant (SY-70).
    fn watcher_binding_valid(&self, binding: &WatchedBinding, rig_stop: &AtomicBool) -> bool {
        if rig_stop.load(Ordering::SeqCst) {
            return false;
        }
        let profile = self.profile();
        let Some(w) = profile.watcher(&binding.watcher_id) else {
            return false;
        };
        if w.paused {
            return false;
        }
        if sy_config::normalize_root(&w.root()) != sy_config::normalize_root(&binding.root) {
            return false;
        }
        if w.vault != binding.vault || w.pipeline != binding.pipeline || w.mirror != binding.mirror {
            return false;
        }
        profile.vault(&binding.vault).is_some()
    }

    /// Soumet un fichier émis par un watcher en revalidant sa liaison avant lecture ET avant mise en file (SY-70).
    pub(crate) fn submit_watched_file(
        &self,
        path: &Path,
        binding: &WatchedBinding,
        rig_stop: &AtomicBool,
    ) -> SyResult<Option<(Job, bool)>> {
        if !self.watcher_binding_valid(binding, rig_stop) {
            self.hub.log("warn", format!("watcher {} : événement obsolète ignoré avant lecture", binding.watcher_id));
            return Ok(None);
        }
        let norm = sy_config::normalize_root(path);
        for v in &self.profile().vaults {
            if !v.path.trim().is_empty() && norm.starts_with(sy_config::normalize_root(&v.root())) {
                return Err(SyError::Config(format!("{} appartient au coffre {} : ingestion refusée (anti-boucle)", path.display(), v.id)));
            }
        }
        let meta = std::fs::metadata(path).map_err(|e| SyError::Other(format!("{} : {e}", path.display())))?;
        if !meta.is_file() {
            return Err(SyError::Other(format!("{} n'est pas un fichier", path.display())));
        }
        if meta.len() as usize > sy_ingest::MAX_INPUT {
            return Err(SyError::Other(format!("{} : fichier trop gros", path.display())));
        }
        let bytes = std::fs::read(path).map_err(|e| SyError::Other(e.to_string()))?;
        if !self.watcher_binding_valid(binding, rig_stop) {
            self.hub.log("warn", format!("watcher {} : événement obsolète ignoré avant mise en file", binding.watcher_id));
            return Ok(None);
        }
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("fichier").to_string();
        let res = self.submit_raw(
            JobKind::Ingest,
            &name,
            Some(path.display().to_string()),
            bytes,
            SourceKind::Watcher { id: binding.watcher_id.clone() },
            Some(&binding.vault),
            Some(&binding.pipeline),
        )?;
        Ok(Some(res))
    }

    /// Dépose un lot de chemins (glisser-déposer UI / CLI) en séparant ajoutés, doublons,
    /// dossiers, refus et troncature au-delà de `limit` (SY-05).
    pub fn submit_drop_paths(&self, paths: &[PathBuf], vault: Option<&str>, limit: usize) -> DropReport {
        let mut report = DropReport { truncated: paths.len().saturating_sub(limit), ..Default::default() };
        for path in paths.iter().take(limit) {
            match std::fs::metadata(path) {
                Ok(meta) if meta.is_dir() => {
                    report.directories.push(path.display().to_string());
                }
                Ok(_) => match self.submit_file(path, SourceKind::Drop, vault) {
                    Ok((job, true)) => report.added.push(job),
                    Ok((job, false)) => report.duplicates.push(job),
                    Err(err) => report.rejected.push(DropRejection { path: path.display().to_string(), reason: err.to_string() }),
                },
                Err(err) => {
                    report.rejected.push(DropRejection { path: path.display().to_string(), reason: err.to_string() });
                }
            }
        }
        report
    }

    pub fn submit_bytes(
        &self,
        name: &str,
        path: Option<String>,
        bytes: Vec<u8>,
        origin: SourceKind,
        vault: Option<&str>,
    ) -> SyResult<(Job, bool)> {
        self.submit_raw(JobKind::Ingest, name, path, bytes, origin, vault, None)
    }

    #[allow(clippy::too_many_arguments)]
    fn submit_raw(
        &self,
        kind: JobKind,
        name: &str,
        path: Option<String>,
        bytes: Vec<u8>,
        origin: SourceKind,
        vault: Option<&str>,
        pipeline_override: Option<&str>,
    ) -> SyResult<(Job, bool)> {
        let profile = self.profile();
        let watcher = match &origin {
            SourceKind::Watcher { id } => {
                let w = profile.watcher(id).cloned().ok_or_else(|| SyError::Config(format!("watcher inconnu ou supprimé : {id}")))?;
                if w.paused {
                    return Err(SyError::Paused(format!("watcher en pause : {id}")));
                }
                Some(w)
            }
            _ => None,
        };
        // SY-70 : un événement watcher ne retombe JAMAIS sur `default_vault()`.
        let vault = match &origin {
            SourceKind::Watcher { .. } => vault.map(String::from).or_else(|| watcher.as_ref().map(|w| w.vault.clone())),
            _ => vault.map(String::from).or_else(|| self.default_vault()),
        };
        let vault = vault.ok_or_else(|| SyError::Config("aucun coffre configuré : lancez l'onboarding (sy init)".into()))?;
        if profile.vault(&vault).is_none() {
            return Err(SyError::Config(format!("coffre inconnu : {vault}")));
        }
        let pipeline = pipeline_override
            .map(String::from)
            .or_else(|| watcher.as_ref().map(|w| w.pipeline.clone()))
            .unwrap_or_else(|| profile.app.default_pipeline.clone());
        let sha = sy_ingest::sha256_hex(&bytes);
        let mirror_path = watcher.as_ref().filter(|w| w.mirror).and(path.as_deref()).map(String::from);
        let source = SourceRef { origin, path, name: name.to_string(), sha256: sha };
        // SY-08 : pour les binaires (PDF/images/audio/vidéo), les octets compressés ne représentent pas
        // des tokens ; on pose 0 à la soumission (mis à jour après `Convert`).
        let est = if is_binary_media_ext(name) {
            0
        } else {
            let raw_tokens = estimate_tokens(&String::from_utf8_lossy(&bytes[..bytes.len().min(400_000)]));
            self.estimate_job_tokens(&pipeline, raw_tokens)
        };
        let (job, created) = self.queue.enqueue_with_artifacts(
            kind,
            source,
            &pipeline,
            Some(&vault),
            0,
            est,
            Stage::Detect,
            JobState::Queued,
            mirror_path.as_deref(),
            &[("raw", &bytes)],
        )?;
        if created {
            self.hub.emit(Event::JobUpdated { job: job.clone() });
        }
        Ok((job, created))
    }

    /// Texte pur (ex. récap envoyé par un hook d'agent).
    pub fn submit_text(&self, title: &str, text: &str, vault: Option<&str>, pipeline: Option<&str>) -> SyResult<(Job, bool)> {
        let name = format!("{}.md", sy_vault::render::slugify(title, 80));
        let body = if text.trim_start().starts_with("# ") { text.to_string() } else { format!("# {title}\n\n{text}") };
        let kind = if pipeline.is_some() { JobKind::Text } else { JobKind::Ingest };
        self.submit_raw(kind, &name, None, body.into_bytes(), SourceKind::Hook, vault, pipeline)
    }

    // ------------------------------------------------------------ exécution

    /// Au changement de jour UTC, réveille automatiquement les jobs en attente de budget.
    /// Ne persiste `budget_day` qu'une fois aucun job éligible retenu en pause (SY-71).
    fn maybe_rollover_budget_day(&self) -> SyResult<()> {
        let day = today();
        let prev = self.queue.get_meta("budget_day")?;
        if prev.as_deref() != Some(day.as_str()) {
            // Premier passage d'un vrai changement de jour (prev présent != day) : balayage complet,
            // puis réessais ultérieurs du même jour limités aux jobs datés `< day` pour ne jamais boucler
            // sur un job ayant épuisé le budget d'aujourd'hui.
            let rollover_started = self.queue.get_meta("budget_rollover_started")?;
            let cutoff = if prev.is_some() && rollover_started.as_deref() != Some(day.as_str()) { "" } else { day.as_str() };
            let (_requeued, still_paused) = self.requeue_budget_jobs_due(cutoff)?;
            if still_paused == 0 {
                self.queue.set_meta("budget_day", &day)?;
                if rollover_started.as_deref().is_some_and(|s| !s.is_empty()) {
                    self.queue.set_meta("budget_rollover_started", "")?;
                }
            } else if prev.is_some() && rollover_started.as_deref() != Some(day.as_str()) {
                self.queue.set_meta("budget_rollover_started", &day)?;
            }
        }
        Ok(())
    }

    /// Traite le prochain job exécutable. Renvoie son id, ou `None` si rien à faire.
    pub fn run_once(&self) -> SyResult<Option<JobId>> {
        // Une autre CLI peut ouvrir la base pendant le traitement ; elle ne doit pas
        // confondre un job encore possédé avec un job laissé par un processus arrêté.
        let _owner = sy_vault::lock_shared(&self.lock_dir.join("jobs.lock"))?;
        self.maybe_rollover_budget_day()?;
        if self.queue.is_paused(&PauseScope::Global)? {
            // En pause globale, seules les étapes gratuites avancent (jusqu'à Redact).
            return self.run_free_stages_once();
        }
        let Some((job, run_id)) = self.queue.claim_next_runnable_with_run()? else { return Ok(None) };
        let id = job.id.clone();
        self.process_run(job, run_id);
        Ok(Some(id))
    }

    fn run_free_stages_once(&self) -> SyResult<Option<JobId>> {
        // Requête dédiée : pas de fenêtre des « N plus récents » (sinon famine des jobs neufs).
        let Some((job, run_id)) = self.queue.claim_next_free_runnable_with_run()? else { return Ok(None) };
        let id = job.id.clone();
        self.process_run(job, run_id);
        Ok(Some(id))
    }

    /// Traite jusqu'à ce que la file soit vide (ou `max` jobs).
    pub fn run_until_idle(&self, max: usize) -> SyResult<usize> {
        let never = std::sync::atomic::AtomicBool::new(false);
        self.run_until_idle_unless(max, &never)
    }

    /// Comme [`Engine::run_until_idle`], mais s'interrompt immédiatement entre deux jobs si `stop` passe à `true`.
    pub fn run_until_idle_unless(&self, max: usize, stop: &std::sync::atomic::AtomicBool) -> SyResult<usize> {
        let mut n = 0;
        let mut seen = BTreeSet::new();
        while n < max && !stop.load(std::sync::atomic::Ordering::SeqCst) {
            match self.run_once()? {
                Some(id) => {
                    n += 1;
                    // Une tentative consommée est un progrès. Seul un job remis en file
                    // sans avancer ni consommer de tentative peut faire boucler la commande.
                    if let Some(job) = self.queue.get(&id)? {
                        if job.state == JobState::Queued && !seen.insert((id, job.stage, job.attempts)) {
                            break;
                        }
                    }
                }
                None => break,
            }
        }
        Ok(n)
    }

    pub(crate) fn emit_job(&self, j: &Job) {
        self.hub.emit(Event::JobUpdated { job: j.clone() });
    }

    // ------------------------------------------------------------ pause

    pub fn set_pause(&self, scope: PauseScope, paused: bool) -> SyResult<()> {
        self.queue.set_pause(&scope, paused)?;
        match (&scope, paused) {
            (PauseScope::Global, true) => self.cancel_global.read().unwrap_or_else(|p| p.into_inner()).cancel(),
            (PauseScope::Global, false) => *self.cancel_global.write().unwrap_or_else(|p| p.into_inner()) = CancelToken::new(),
            (PauseScope::Provider(id), true) => {
                if let Some(t) = self.cancel_provider.lock().unwrap_or_else(|p| p.into_inner()).get(id) {
                    t.cancel();
                }
            }
            (PauseScope::Provider(id), false) => {
                self.cancel_provider.lock().unwrap_or_else(|p| p.into_inner()).insert(id.clone(), CancelToken::new());
            }
            _ => {}
        }
        if !paused {
            self.requeue_paused_jobs()?;
            let _ = self.requeue_budget_jobs_due(&today())?;
        }
        self.hub.emit(Event::PauseChanged { scope, paused });
        Ok(())
    }

    /// Les jobs en pause repartent (reprise utilisateur ou thermique),
    /// sauf ceux dont la cause est toujours active (pause globale ou de leur source :
    /// ils ne feraient que repasser `Paused`, en gonflant la file).
    pub(crate) fn requeue_paused_jobs(&self) -> SyResult<()> {
        let global = self.queue.is_paused(&PauseScope::Global)?;
        for j in self.queue.list_all_in_state(JobState::Paused)? {
            // Les étapes gratuites (avant `Classify`) ne dépendent d'aucune pause LLM.
            if j.stage >= Stage::Classify && (global || self.source_paused(&j)?) {
                continue;
            }
            if let Some(u) = self.queue.transition_state(&j.id, JobState::Paused, JobState::Queued, None)? {
                self.emit_job(&u);
            }
        }
        Ok(())
    }

    /// Réveille les jobs `WaitingBudget` dont la date UTC `updated_at[..10] < day` (ou tous si `day` est vide).
    /// Renvoie `(requeued, still_paused)` (SY-33 / SY-71).
    pub(crate) fn requeue_budget_jobs_due(&self, day: &str) -> SyResult<(usize, usize)> {
        let global = self.queue.is_paused(&PauseScope::Global)?;
        let mut requeued = 0;
        let mut still_paused = 0;
        for j in self.queue.list_all_in_state(JobState::WaitingBudget)? {
            if !day.is_empty() {
                let job_day = j.updated_at.get(..10).unwrap_or("");
                if job_day >= day {
                    continue;
                }
            }
            if global || self.source_paused(&j)? {
                still_paused += 1;
                continue;
            }
            if let Some(u) = self.queue.transition_state(&j.id, JobState::WaitingBudget, JobState::Queued, None)? {
                self.emit_job(&u);
                requeued += 1;
            }
        }
        Ok((requeued, still_paused))
    }

    /// Réveille les jobs `WaitingBudget` (changement de jour UTC ou hausse de budget dans le profil).
    pub fn requeue_budget_jobs(&self) -> SyResult<usize> {
        let (requeued, _) = self.requeue_budget_jobs_due("")?;
        Ok(requeued)
    }

    pub(crate) fn active_count(&self) -> usize {
        self.active.lock().unwrap_or_else(|x| x.into_inner()).len()
    }

    fn active_job_token(&self, job: &str) -> CancelToken {
        let map = self.active.lock().unwrap_or_else(|x| x.into_inner());
        let tokens: Vec<CancelToken> =
            map.range((job.to_string(), i64::MIN)..=(job.to_string(), i64::MAX)).map(|(_, a)| a.token.clone()).collect();
        match tokens.len() {
            0 => CancelToken::new(),
            1 => tokens.into_iter().next().unwrap_or_default(),
            _ => {
                let refs: Vec<&CancelToken> = tokens.iter().collect();
                CancelToken::child_of(&refs)
            }
        }
    }

    pub(crate) fn cancel_token_for(&self, provider: &str) -> CancelToken {
        // Jeton combiné : annulé si la pause globale OU celle du fournisseur est déclenchée.
        let g = self.cancel_global.read().unwrap_or_else(|p| p.into_inner()).clone();
        let p = self.cancel_provider.lock().unwrap_or_else(|x| x.into_inner()).entry(provider.into()).or_default().clone();
        CancelToken::child_of(&[&g, &p])
    }

    /// Jeton d'un appel LLM / outil d'un job : annulé par la pause globale, celle du
    /// fournisseur, OU l'annulation / la purge du job.
    pub(crate) fn cancel_token_for_job(&self, job: &str, provider: &str) -> CancelToken {
        let g = self.cancel_global.read().unwrap_or_else(|p| p.into_inner()).clone();
        let p = self.cancel_provider.lock().unwrap_or_else(|x| x.into_inner()).entry(provider.into()).or_default().clone();
        // Pas d'insertion ici : seul `process_run` enregistre (et retire) les jobs actifs.
        let j = self.active_job_token(job);
        CancelToken::child_of(&[&g, &p, &j])
    }

    /// Jeton d'un outil local gratuit (OCR, transcription) : annulé **seulement** par
    /// l'annulation / la purge du job, jamais par la pause (la conversion continue en pause).
    pub(crate) fn cancel_token_for_tools(&self, job: &str) -> CancelToken {
        let j = self.active_job_token(job);
        CancelToken::child_of(&[&j])
    }

    /// Annule tous les appels en cours d'un job (tous `run_id` confondus) ; `purged` pose le drapeau de purge.
    fn abort_active(&self, job: &str, purged: bool) {
        let mut map = self.active.lock().unwrap_or_else(|x| x.into_inner());
        for (_, a) in map.range_mut((job.to_string(), i64::MIN)..=(job.to_string(), i64::MAX)) {
            a.token.cancel();
            a.purged |= purged;
        }
    }

    /// Verrou d'écriture du pipeline ; `Cancelled` si le job a été annulé / purgé entre-temps.
    pub(crate) fn write_gate(&self, job: &str) -> SyResult<sy_vault::FileLock> {
        let g = self.lock_writes()?;
        match self.queue.get(job)? {
            Some(j) if j.state != JobState::Cancelled => Ok(g),
            _ => Err(SyError::Cancelled),
        }
    }

    fn lock_writes(&self) -> SyResult<sy_vault::FileLock> {
        sy_vault::lock_exclusive(&self.lock_dir.join("writes.lock"))
    }

    /// Fournisseurs en pause : pauses utilisateur (persistées) + fournisseurs locaux
    /// en pause thermique (en mémoire, voir `thermal.rs`).
    pub fn paused_providers(&self) -> SyResult<BTreeSet<String>> {
        let mut set: BTreeSet<String> = self
            .queue
            .paused_scopes()?
            .into_iter()
            .filter_map(|s| match s {
                PauseScope::Provider(p) => Some(p),
                _ => None,
            })
            .collect();
        set.extend(self.thermal_paused_providers());
        Ok(set)
    }

    // ------------------------------------------------------------ fournisseurs

    pub(crate) fn provider(&self, id: &str) -> SyResult<Arc<dyn Provider>> {
        if let Some(p) = self.overrides.read().unwrap_or_else(|x| x.into_inner()).get(id) {
            return Ok(p.clone());
        }
        let profile = self.profile();
        let cfg = profile.provider(id).ok_or_else(|| SyError::Config(format!("fournisseur inconnu : {id}")))?;
        if cfg.kind == ProviderKind::Agent {
            let mut denied_paths: Vec<PathBuf> = profile.vaults.iter().map(|v| v.root()).collect();
            denied_paths.extend([self.paths.data_dir.clone(), self.paths.config_dir.clone()]);
            for s in ["~/.ssh", "~/.gnupg", "~/.aws"] {
                let p = sy_config::expand_home(s);
                if p.exists() {
                    denied_paths.push(p);
                }
            }
            let a = sy_agents::AgentProvider::from_cfg(&sy_agents::sy_config_shim::ProviderLike {
                id: cfg.id.clone(),
                command: cfg.command.clone().unwrap_or_default(),
                adapter: cfg.adapter.clone(),
                model_fast: cfg.model_fast.clone(),
                model_smart: cfg.model_smart.clone(),
                timeout_s: cfg.timeout_s,
                denied_paths,
            })?;
            return Ok(Arc::new(a));
        }
        // SY-48 : refuse d'envoyer une clé API vers une origine/protocole modifié sans confirmation.
        if cfg.kind == ProviderKind::Api && self.secret_binding_mismatch(cfg)? {
            return Err(SyError::Config(format!("origine ou protocole modifié pour {id} : confirmez ou remplacez la clé API")));
        }
        let key = if cfg.kind == ProviderKind::Api { self.secrets.reveal_for_provider(id)? } else { None };
        let http = self.http.read().unwrap_or_else(|x| x.into_inner()).clone();
        Ok(Arc::new(sy_llm::providers::build(cfg, http, key, self.pricing())?))
    }

    /// Test de connexion d'un fournisseur (bouton « tester » de l'écran LLM).
    pub fn test_provider(&self, id: &str) -> SyResult<Usage> {
        let p = self.provider(id)?;
        let req = LlmRequest {
            task: LlmTask::Classify,
            system: "Réponds par un objet JSON {\"ok\": true}.".into(),
            prompt: "test de connexion".into(),
            max_output_tokens: 50,
            sensitivity: Sensitivity::Public,
            job_id: None,
            model: None,
            local: self.local_hints_for(id),
        };
        let schema =
            serde_json::json!({"type":"object","additionalProperties":false,"required":["ok"],"properties":{"ok":{"type":"boolean"}}});
        let (v, u) = self.call_budgeted(p.as_ref(), &req, &schema, &self.cancel_token_for(id))?;
        // SY-54 : exiger `ok == true` explicitement.
        if v.get("ok").and_then(|b| b.as_bool()) != Some(true) {
            return Err(SyError::InvalidOutput(format!("test de connexion refusé par {id} : réponse attendue {{\"ok\": true}}")));
        }
        Ok(u)
    }

    // ------------------------------------------------------------ état

    /// Détecte Ollama (boucle locale uniquement, `GET /api/tags`) et les agents CLI du `PATH`.
    /// L'URL d'Ollama vient du premier fournisseur `ollama` du profil, sinon le port par défaut.
    pub fn detect_llms(&self) -> LlmDetection {
        let p = self.profile();
        let base = p
            .providers
            .iter()
            .find(|x| x.flavor.as_deref() == Some("ollama"))
            .and_then(|x| x.base_url.clone())
            .unwrap_or_else(|| "http://127.0.0.1:11434".into());
        let ollama = sy_llm::detect::probe_ollama(&base, std::time::Duration::from_millis(800));
        let agents = sy_agents::detect_agents()
            .into_iter()
            .map(|(name, path)| DetectedAgent {
                adapter: sy_agents::adapters::by_name(&name).name().to_string(),
                path: path.display().to_string(),
                name,
            })
            .collect();
        LlmDetection { ollama, agents }
    }

    /// Persiste l'option « lancer au démarrage (minimisé dans la barre de menus) » dans `app.launch_at_login`.
    pub fn set_launch_at_login(&self, enabled: bool) -> SyResult<()> {
        self.update_profile_retrying(|p| {
            p.app.launch_at_login = enabled;
            Ok(())
        })?;
        Ok(())
    }

    pub fn status(&self) -> SyResult<Status> {
        let p = self.profile();
        let (pending_jobs, pending_tokens) = self.queue.pending_estimate()?;
        let paused = self.queue.paused_scopes()?;
        let day = today();
        let month: String = day.chars().take(7).collect();
        let by_day = self.queue.usage_by_provider_since(&day)?;
        let by_month = self.queue.usage_by_provider_since(&month)?;
        let mut providers = vec![];
        for pc in &p.providers {
            let d = by_day.get(&pc.id).cloned().unwrap_or_default();
            let m = by_month.get(&pc.id).cloned().unwrap_or_default();
            let (has_key, key_error, key_needs_confirm) = if pc.kind == ProviderKind::Api {
                match self.check_secret(&pc.id) {
                    Ok(present) => {
                        let needs_confirm = present && self.secret_binding_mismatch(pc).unwrap_or(false);
                        (present, None, needs_confirm)
                    }
                    Err(err) => (false, Some(err.to_string()), false),
                }
            } else {
                (true, None, false)
            };
            providers.push(ProviderStatus {
                id: pc.id.clone(),
                kind: pc.kind,
                model: pc.model_smart.clone().or(pc.model_fast.clone()).unwrap_or_default(),
                paused: paused.contains(&PauseScope::Provider(pc.id.clone())),
                enabled: pc.enabled,
                priority: pc.priority,
                has_key,
                key_error,
                key_needs_confirm,
                tokens_today: d.tokens,
                cost_today: d.cost,
                tokens_month: m.tokens,
                cost_month: m.cost,
                calls_today: d.calls,
            });
        }
        let http = self.http.read().unwrap_or_else(|x| x.into_inner()).clone();
        let (failed_open, failed_unseen, notif_seen_at) = self.notif_counts()?;
        let tool_missing = self
            .queue
            .list_all_in_state(JobState::Skipped)?
            .into_iter()
            .filter(|j| j.last_error.as_deref().is_some_and(is_tool_missing_error))
            .count() as u64;
        Ok(Status {
            counts: self.queue.counts()?,
            pending_jobs,
            pending_tokens,
            paused,
            providers,
            vaults: p.vaults.iter().map(|v| (v.id.clone(), v.path.clone(), v.root().is_dir())).collect(),
            allowed_hosts: http
                .guard()
                .hosts()
                .iter()
                .map(|h| (h.provider.clone(), format!("{}://{}:{}", h.scheme, h.host, h.port)))
                .collect(),
            profile_errors: p.validate(),
            failed_open,
            failed_unseen,
            notif_seen_at,
            worker_error: self.worker_error(),
            watcher_errors: self.watcher_errors(),
            audit_errors: self.audit_errors.load(Ordering::Relaxed),
            tool_missing,
            usage_breakdown: self.queue.usage_breakdown(30)?,
        })
    }

    /// Produit un lot de diagnostic entièrement assaini (aucun contenu de note, aucun chemin,
    /// aucun secret) pour le support et `sy doctor` (SY-07).
    pub fn diagnostic_bundle(&self) -> serde_json::Value {
        let redactor = self.redactor();
        let worker_error = self.worker_error().map(|e| sanitize_error_category(Some(&e)).unwrap_or("error"));
        let watcher_errors: BTreeMap<String, String> = self
            .watcher_errors()
            .into_iter()
            .map(|(k, v)| (k, sanitize_error_category(Some(&redactor.scrub(&v))).unwrap_or("error").into()))
            .collect();
        let counts = self.queue.counts().unwrap_or_default();
        let storage = self.queue.storage_stats().ok();
        let recent_jobs: Vec<serde_json::Value> = self
            .queue
            .list(None, 50)
            .unwrap_or_default()
            .into_iter()
            .map(|j| {
                serde_json::json!({
                    "id": j.id,
                    "stage": j.stage.as_str(),
                    "state": j.state.as_str(),
                    "updated_at": j.updated_at,
                    "error_category": sanitize_error_category(j.last_error.as_deref()),
                })
            })
            .collect();
        serde_json::json!({
            "version": env!("CARGO_PKG_VERSION"),
            "os": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "worker_error": worker_error,
            "watcher_errors": watcher_errors,
            "audit_errors": self.audit_errors.load(Ordering::Relaxed),
            "counts": counts,
            "storage": storage,
            "recent_jobs": recent_jobs,
        })
    }

    // ------------------------------------------------------------ notifications (acquittement)

    fn notif_counts(&self) -> SyResult<(u64, u64, Option<String>)> {
        let seen = self.queue.notif_seen_at()?;
        let (open, unseen) = self.queue.failure_counts(seen.as_deref())?;
        Ok((open, unseen, seen))
    }

    /// Acquitte (`acked`) ou rétablit des notifications d'échec (≤ 5000 ids). Émet `JobUpdated`
    /// par job, ou un seul `Log` au-delà de 200 ids (l'UI recharge).
    pub fn ack_jobs(&self, ids: &[JobId], acked: bool) -> SyResult<usize> {
        if ids.len() > 5000 {
            return Err(SyError::Other("trop de notifications à la fois (max 5000)".into()));
        }
        let n = self.queue.ack(ids, acked)?;
        if ids.len() > 200 {
            let verbe = if acked { "effacées" } else { "rétablies" };
            self.hub.log("info", format!("{n} notifications {verbe}"));
        } else {
            for id in ids {
                if let Some(j) = self.queue.get(id)? {
                    self.emit_job(&j);
                }
            }
        }
        Ok(n)
    }

    /// Échecs ouverts (non acquittés), récents d'abord (max 2000).
    pub fn list_open_failures(&self, limit: usize) -> SyResult<Vec<Job>> {
        self.queue.list_open_failures(limit)
    }

    /// Avance l'horizon « lu » (défaut : maintenant).
    pub fn mark_notifications_seen(&self, at: Option<String>) -> SyResult<()> {
        self.queue.set_notif_seen_at(&at.unwrap_or_else(sy_types::now_iso))
    }

    // ------------------------------------------------------------ revue / annulation

    pub fn plan_of(&self, job: &str) -> SyResult<Option<WritePlan>> {
        self.queue.get_json(job, "plan")
    }

    pub fn preview(&self, job: &str) -> SyResult<Vec<OpPreview>> {
        let plan = self.plan_of(job)?.ok_or_else(|| SyError::Other("aucun plan pour ce job".into()))?;
        self.open_vault(&plan.vault)?.preview(&plan, &today())
    }

    /// Calcule l'aperçu depuis la même révision du plan que celle envoyée à la revue.
    pub fn review_snapshot(&self, job: &str) -> SyResult<ReviewSnapshot> {
        let bytes = self.review_plan_bytes(job, None)?;
        let plan: WritePlan = serde_json::from_slice(&bytes).map_err(|e| SyError::Other(e.to_string()))?;
        let preview = self.open_vault(&plan.vault)?.preview(&plan, &today())?;
        Ok((preview, plan, self.prompt_of(job)?, sy_ingest::sha256_hex(&bytes)))
    }

    /// Prompt exact envoyé (ou à envoyer) au LLM — option « voir ce qui part ».
    pub fn prompt_of(&self, job: &str) -> SyResult<Option<String>> {
        Ok(self.queue.get_artifact(job, "prompt")?.map(|b| String::from_utf8_lossy(&b).into_owned()))
    }

    /// Accepte un plan en revue (éventuellement modifié par l'utilisateur).
    pub fn approve(&self, job: &str, edited: Option<WritePlan>) -> SyResult<Job> {
        self.approve_review(job, edited, None)
    }

    /// Vérifie la proposition d’origine et, après édition, les cibles présentées à l’écran.
    pub fn approve_review(&self, job: &str, mut edited: Option<WritePlan>, revision: Option<&str>) -> SyResult<Job> {
        let original = self.review_plan_bytes(job, revision)?;
        if let Some(plan) = edited.as_mut() {
            let orig: WritePlan = serde_json::from_slice(&original).map_err(|e| SyError::Other(e.to_string()))?;
            let expected = std::mem::take(&mut plan.base);
            plan.job_id.clone_from(&orig.job_id);
            plan.vault.clone_from(&orig.vault);
            if revision.is_some() {
                sy_plan::follow_renames(&orig, plan);
            }
            let vault = self.open_vault(&orig.vault)?;
            sy_plan::rebase_preserving(plan, &orig.base, &vault)?;
            if revision.is_some() && plan.base != expected {
                return Err(SyError::Conflict("la destination a changé depuis l’aperçu, relire le plan édité".into()));
            }
        }
        self.approve_revision(job, &original, edited)
    }

    fn review_plan_bytes(&self, job: &str, revision: Option<&str>) -> SyResult<Vec<u8>> {
        let bytes = self.queue.get_artifact(job, "plan")?.ok_or_else(|| SyError::Other("plan manquant".into()))?;
        if revision.is_some_and(|r| sy_ingest::sha256_hex(&bytes) != r) {
            return Err(SyError::Conflict(format!("le plan du job {job} a changé, rouvrir son aperçu")));
        }
        Ok(bytes)
    }

    /// Réserve le plan sans recalculer les empreintes acceptées. Le coffre les contrôle sous verrou.
    fn approve_revision(&self, job: &str, original: &[u8], edited: Option<WritePlan>) -> SyResult<Job> {
        let _owner = sy_vault::lock_shared(&self.lock_dir.join("jobs.lock"))?;
        let (j, run_id) = self.queue.claim_for_apply_with_run(job, original, edited.as_ref())?;
        self.emit_job(&j);
        let id = j.id.clone();
        self.process_run(j, run_id);
        self.queue.get(&id)?.ok_or_else(|| SyError::Other("job disparu".into()))
    }

    /// Rejette le plan courant depuis la CLI.
    pub fn reject(&self, job: &str) -> SyResult<()> {
        self.reject_revision(job, None)
    }

    /// Garde la révision présentée par l'interface jusqu'au changement d'état atomique.
    pub fn reject_revision(&self, job: &str, revision: Option<&str>) -> SyResult<()> {
        let expected = revision.map(|value| self.review_plan_bytes(job, Some(value))).transpose()?;
        self.emit_job(&self.queue.reject_review_checked(job, expected.as_deref())?);
        Ok(())
    }

    /// « Envoyer en Inbox » depuis la revue.
    pub fn send_to_inbox(&self, job: &str) -> SyResult<Job> {
        self.send_review_to_inbox(job, None)
    }

    pub fn send_review_to_inbox(&self, job: &str, revision: Option<&str>) -> SyResult<Job> {
        let original = self.review_plan_bytes(job, revision)?;
        let mut p: WritePlan = serde_json::from_slice(&original).map_err(|e| SyError::Other(e.to_string()))?;
        let v = self.open_vault(&p.vault)?;
        sy_plan::redirect_to_inbox(&mut p, &v)?;
        self.approve_revision(job, &original, Some(p))
    }

    /// Valide et prévisualise un `WritePlan` édité en revue (jail, dossiers autorisés, verrous, rebase) sans écrire dans le coffre.
    pub fn preview_edited(&self, job: &str, plan: WritePlan) -> SyResult<Vec<OpPreview>> {
        Ok(self.preview_edited_snapshot(job, plan, None)?.preview)
    }

    /// Lie le diff et les empreintes des destinations à la révision du plan en cours d’édition.
    pub fn preview_edited_snapshot(&self, job: &str, mut plan: WritePlan, revision: Option<&str>) -> SyResult<EditedReview> {
        let orig_bytes = self.review_plan_bytes(job, revision)?;
        let orig: WritePlan = serde_json::from_slice(&orig_bytes).map_err(|e| SyError::Other(e.to_string()))?;
        if plan.vault != orig.vault {
            return Err(SyError::Config(format!("le plan édité cible le coffre '{}' au lieu de '{}'", plan.vault, orig.vault)));
        }
        sy_plan::follow_renames(&orig, &mut plan);
        if plan.ops.is_empty() {
            return Err(SyError::Other("le plan édité ne contient aucune opération".into()));
        }
        for op in &plan.ops {
            let rel = sy_vault::Vault::note_rel(op.target());
            let stem = Path::new(&rel).file_stem().and_then(|s| s.to_str()).unwrap_or("").trim();
            if stem.is_empty() {
                return Err(SyError::Other("le nom de la note ne peut pas être vide".into()));
            }
            if let WriteOp::CreateNote { frontmatter, .. } = op {
                if let Some((_, title)) = frontmatter.iter().find(|(k, _)| k == "title") {
                    if title.trim().is_empty() {
                        return Err(SyError::Other("le titre de la note ne peut pas être vide".into()));
                    }
                }
            }
        }
        let vault = self.open_vault(&orig.vault)?;
        let preview = vault.preview(&plan, &today())?;
        sy_plan::bind_preview(&mut plan, &orig, &preview)?;
        Ok(EditedReview { preview, base: plan.base })
    }

    /// Applique une action de revue (`Approve`, `Reject`, `SendToInbox`) à un lot de jobs
    /// en dédupliquant les identifiants dans l'ordre et en classant succès, conflits et erreurs.
    pub fn batch_review(&self, job_ids: &[String], action: ReviewAction) -> SyResult<BatchReviewReport> {
        self.batch_review_checked(job_ids, action, None)
    }

    /// Si le lot provient de l'interface, chaque élément doit porter la révision qui a été confirmée.
    pub fn batch_review_checked(
        &self,
        job_ids: &[String],
        action: ReviewAction,
        revisions: Option<&BTreeMap<String, String>>,
    ) -> SyResult<BatchReviewReport> {
        fn is_review_conflict(msg: &str) -> bool {
            let lower = msg.to_ascii_lowercase();
            lower.contains("conflit")
                || lower.contains("conflict")
                || lower.contains("a changé")
                || lower.contains("modifié depuis")
                || lower.contains("plan modifié")
        }

        if job_ids.len() > 5000 {
            return Err(SyError::Other("trop de jobs dans un lot de revue (max 5000)".into()));
        }
        let mut report = BatchReviewReport::default();
        let mut seen: BTreeSet<String> = BTreeSet::new();
        for id in job_ids {
            if !seen.insert(id.clone()) {
                continue;
            }
            let record_job_outcome = |res: SyResult<Job>, rep: &mut BatchReviewReport| match res {
                Ok(job) if job.state == JobState::Applied => rep.succeeded.push(id.clone()),
                Ok(job) => {
                    let reason = job.last_error.unwrap_or_else(|| format!("état final inattendu : {}", job.state.as_str()));
                    if is_review_conflict(&reason) {
                        rep.conflicts.push(id.clone());
                    } else {
                        rep.errors.push(BatchReviewItemError { job_id: id.clone(), reason });
                    }
                }
                Err(SyError::Conflict(_)) => rep.conflicts.push(id.clone()),
                Err(e) => {
                    let msg = e.to_string();
                    if is_review_conflict(&msg) {
                        rep.conflicts.push(id.clone());
                    } else {
                        rep.errors.push(BatchReviewItemError { job_id: id.clone(), reason: msg });
                    }
                }
            };
            let revision = revisions.and_then(|values| values.get(id)).map(String::as_str);
            if revisions.is_some() && revision.is_none() {
                report.conflicts.push(id.clone());
                continue;
            }
            match action {
                ReviewAction::Approve => record_job_outcome(self.approve_review(id, None, revision), &mut report),
                ReviewAction::SendToInbox => record_job_outcome(self.send_review_to_inbox(id, revision), &mut report),
                ReviewAction::Reject => match self.reject_revision(id, revision) {
                    Ok(()) => report.succeeded.push(id.clone()),
                    Err(SyError::Conflict(_)) => report.conflicts.push(id.clone()),
                    Err(e) => report.errors.push(BatchReviewItemError { job_id: id.clone(), reason: e.to_string() }),
                },
            }
        }
        Ok(report)
    }

    /// Liste les jobs en attente de revue (`NeedsReview`), filtrés optionnellement par coffre et/ou pipeline.
    pub fn pending_review_jobs(&self, vault: Option<&str>, pipeline: Option<&str>) -> SyResult<Vec<Job>> {
        fn norm_pipeline(p: &str) -> &str {
            match p.trim() {
                "default" | "ingest-default" => "ingest",
                other => other,
            }
        }

        let v_filter = vault.map(str::trim).filter(|s| !s.is_empty());
        let p_filter = pipeline.map(norm_pipeline).filter(|s| !s.is_empty());
        let jobs = self.queue.list(Some(JobState::NeedsReview), 2000)?;
        Ok(jobs
            .into_iter()
            .filter(|j| {
                v_filter.is_none_or(|v| {
                    j.vault.as_deref() == Some(v)
                        || (j.vault.is_none() && self.plan_of(&j.id).ok().flatten().is_some_and(|pl| pl.vault == v))
                })
            })
            .filter(|j| p_filter.is_none_or(|p| norm_pipeline(&j.pipeline) == p))
            .collect())
    }

    /// Identifiants des jobs en attente de revue (`NeedsReview`), filtrés optionnellement par coffre et/ou pipeline.
    pub fn pending_review_ids(&self, vault: Option<&str>, pipeline: Option<&str>) -> SyResult<Vec<String>> {
        Ok(self.pending_review_jobs(vault, pipeline)?.into_iter().map(|j| j.id).collect())
    }

    /// Un job `Skipped` peut-il être relancé ? Oui s'il a été ignoré faute d'outil local
    /// (OCR, transcription) : l'utilisateur vient peut-être de l'installer.
    fn is_retriable(j: &Job) -> bool {
        match j.state {
            JobState::Failed | JobState::Cancelled | JobState::WaitingBudget | JobState::Paused => true,
            JobState::Skipped => j.last_error.as_deref().is_some_and(sy_agents::tools::is_tool_missing),
            _ => false,
        }
    }

    /// Lit au plus la taille autorisée et vérifie que la source est toujours l'original.
    fn retry_source(j: &Job) -> Result<Vec<u8>, &'static str> {
        use std::io::Read;

        const MISSING: &str = "Source d'origine indisponible. Restaurez le fichier à son emplacement initial";
        let path = j.source.path.as_deref().ok_or("Le job n'a plus son contenu brut ni de chemin source")?;
        let limit = sy_ingest::MAX_INPUT as u64;
        let metadata = std::fs::metadata(path).ok().filter(|m| m.is_file()).ok_or(MISSING)?;
        if metadata.len() > limit {
            return Err("La source dépasse la taille autorisée. Restaurez le fichier d'origine");
        }
        let mut bytes = Vec::new();
        std::fs::File::open(path).and_then(|file| file.take(limit + 1).read_to_end(&mut bytes)).map_err(|_| MISSING)?;
        if bytes.len() > sy_ingest::MAX_INPUT || sy_ingest::sha256_hex(&bytes) != j.source.sha256 {
            return Err("Le contenu de la source a changé. Restaurez le fichier d'origine");
        }
        Ok(bytes)
    }

    /// Remet un job en file à son étape actuelle. Un original indisponible conserve son état et reçoit le motif.
    fn requeue_job(&self, j: Job) -> SyResult<Option<&'static str>> {
        const RETRY_REASON: &str = " · Relance impossible. ";
        let previous = j.last_error.as_deref().unwrap_or_default();
        let reason = previous.split_once(RETRY_REASON).map_or(previous, |(reason, _)| reason);
        let restore = j.stage == Stage::Convert
            && (j.state == JobState::Skipped || (j.state == JobState::Failed && reason == "contenu brut manquant"));
        let raw = if restore && !self.queue.has_artifact(&j.id, "raw")? {
            match Self::retry_source(&j) {
                Ok(bytes) => Some(bytes),
                Err(error) => {
                    let message = format!("{reason}{RETRY_REASON}{error}");
                    if let Some(updated) = self.queue.update_retry(&j, None, Some(&message))? {
                        self.emit_job(&updated);
                    }
                    return Ok(Some(error));
                }
            }
        } else {
            None
        };
        let Some(updated) = self.queue.update_retry(&j, raw.as_deref(), None)? else {
            return Ok(Some("Le job a changé entre-temps. Vérifiez son état"));
        };
        self.emit_job(&updated);
        Ok(None)
    }

    pub fn retry(&self, job: &str) -> SyResult<()> {
        let j = self.queue.get(job)?.ok_or_else(|| SyError::Other("job inconnu".into()))?;
        if !Self::is_retriable(&j) {
            return Err(SyError::Other("seul un job échoué, annulé, bloqué ou ignoré faute d'outil peut être relancé".into()));
        }
        if (j.state == JobState::Cancelled && j.last_error.as_deref().is_some_and(|m| m.starts_with("purgé")))
            || self.queue.purge_count(job)? > 0
        {
            return Err(SyError::Other("job purgé : son contenu a été supprimé, redéposez le fichier".into()));
        }
        match self.requeue_job(j)? {
            Some(error) => Err(SyError::Other(format!("Relance impossible. {error}"))),
            None => Ok(()),
        }
    }

    /// Relance en masse : tous les jobs `Failed` et les `Skipped` faute d'outil (OCR /
    /// transcription), hors jobs purgés. Renvoie le nombre de jobs remis en file.
    pub fn retry_failed(&self) -> SyResult<usize> {
        let mut n = 0;
        for st in [JobState::Failed, JobState::Skipped] {
            for j in self.queue.list_all_in_state(st)? {
                if Self::is_retriable(&j) && self.queue.purge_count(&j.id)? == 0 && self.requeue_job(j)?.is_none() {
                    n += 1;
                }
            }
        }
        Ok(n)
    }

    pub fn set_priority(&self, job: &str, priority: i32) -> SyResult<()> {
        self.emit_job(&self.queue.set_priority(job, priority.clamp(-100, 100))?);
        Ok(())
    }

    pub fn cancel(&self, job: &str) -> SyResult<()> {
        if let Some(j) = self.queue.set_state(job, JobState::Cancelled, Some("annulé par l'utilisateur"))? {
            self.emit_job(&j);
        }
        // Coupe l'appel LLM / outil en vol (l'état Cancelled n'est plus écrasé par le pipeline).
        self.abort_active(job, false);
        Ok(())
    }

    /// « Purger » : annule complètement un job. Coupe l'appel en vol, annule ses
    /// écritures dans le coffre (sauf notes modifiées depuis : conservées et
    /// signalées), supprime l'archive brute (empreinte vérifiée), ses artefacts
    /// et son journal d'annulation, puis trace la purge (sans contenu) (SY-26 / SY-28).
    pub fn purge(&self, job: &str) -> SyResult<PurgeReport> {
        let j = self.queue.get(job)?.ok_or_else(|| SyError::Other("job inconnu".into()))?;
        if let Some(u) = self.queue.set_state(job, JobState::Cancelled, Some("purge en cours"))? {
            self.emit_job(&u);
        }
        self.abort_active(job, true);
        // Après ce verrou, aucune écriture du pipeline pour ce job n'est plus possible
        // (archive / apply / jardinage vérifient l'état sous le même verrou).
        let _gate = self.lock_writes()?;
        self.rollback_pending_write(job)?;
        let undo = self.revert_entries(self.queue.undo_for_job(job)?)?;
        let mut report =
            PurgeReport { reverted: undo.reverted as u32, kept: undo.conflicts.clone(), errors: undo.errors.clone(), ..Default::default() };
        let mut archive_failed = false;
        let mut archive_shared = false;
        if let Some(rel) = self.queue.get_json::<String>(job, "archive")? {
            let archive_vault = self.queue.get_json::<String>(job, "archive_vault")?.or_else(|| j.vault.clone());
            let sha = &j.source.sha256;
            if let Some(av) = archive_vault.as_deref() {
                if self.queue.other_live_job_with_archive(av, &rel, job)? {
                    archive_shared = true;
                    report.archive_note = Some("archive partagée avec un autre job : conservée".into());
                } else {
                    match self.open_vault_existing(av).and_then(|v| v.purge_raw_archive(&rel, sha)) {
                        Ok(removed) => report.archive_removed = removed,
                        Err(e) => {
                            archive_failed = true;
                            report.archive_note = Some(e.to_string());
                        }
                    }
                }
            }
        }
        if !report.kept.is_empty() || !report.errors.is_empty() || archive_failed {
            // Purge partielle : ne supprime que les gros blobs transitoires afin de conserver
            // `"archive"`, `"archive_vault"` et les entrées `undo` restantes pour une nouvelle tentative.
            let _ = self.queue.delete_transient_artifacts(job);
            let mut parts = Vec::new();
            if !report.kept.is_empty() {
                parts.push(format!("{} note(s) modifiée(s) conservée(s)", report.kept.len()));
            }
            if !report.errors.is_empty() {
                parts.push(format!("{} erreur(s) d'annulation", report.errors.len()));
            }
            if archive_failed {
                parts.push("suppression de l'archive échouée".into());
            }
            let msg = format!("purge partielle : {}", parts.join(" ; "));
            if let Some(u) = self.queue.set_state(job, JobState::Cancelled, Some(&msg))? {
                self.emit_job(&u);
            }
            return Ok(report);
        }
        self.queue.delete_artifacts(job)?;
        self.queue.delete_undo_for_job(job)?;
        self.queue.record_purge(job, j.vault.as_deref(), undo.reverted, 0, report.archive_removed)?;
        let msg = if archive_shared { "purgé (archive partagée)" } else { "purgé" };
        if let Some(u) = self.queue.set_state(job, JobState::Cancelled, Some(msg))? {
            self.emit_job(&u);
        }
        Ok(report)
    }

    fn revert_entries(&self, entries: Vec<(i64, String, String)>) -> SyResult<UndoReport> {
        let mut report = UndoReport::default();
        for (id, vault, entry) in entries {
            let u: sy_vault::UndoEntry = match serde_json::from_str(&entry) {
                Ok(u) => u,
                Err(err) => {
                    report.errors.push(format!("undo #{id} ({vault}) : entrée invalide ({err})"));
                    continue;
                }
            };
            let v = match self.open_vault_existing(&vault) {
                Ok(v) => v,
                Err(err) => {
                    report.errors.push(format!("{} : {err}", u.path));
                    continue;
                }
            };
            // SY-68 : journalise durablement l'intention de revert AVANT de toucher au disque.
            if let Err(err) = self.queue.begin_undo_revert(id) {
                report.errors.push(format!("{} : {err}", u.path));
                continue;
            }
            match v.revert(&u) {
                Ok(()) => {
                    self.queue.finish_undo_revert(id)?;
                    self.sync_reverted_note(&vault, &u);
                    report.reverted += 1;
                    report.reverted_paths.push(u.path);
                }
                Err(SyError::Conflict(p)) => report.conflicts.push(p),
                Err(err) => report.errors.push(format!("{} : {err}", u.path)),
            }
        }
        Ok(report)
    }

    /// « Annuler ce job » avec rapport détaillé (chemins annulés, conflits, erreurs) (SY-10 / SY-68).
    /// Le job ne passe `Cancelled` que si aucun conflit ni erreur ne subsiste ; sinon il reste `Applied`
    /// avec un résumé afin de demeurer visible et réessayable.
    pub fn undo_job_report(&self, job: &str) -> SyResult<UndoReport> {
        let _gate = self.lock_writes()?;
        self.rollback_pending_write(job)?;
        let report = self.revert_entries(self.queue.undo_for_job(job)?)?;
        if report.conflicts.is_empty() && report.errors.is_empty() {
            if let Some(j) = self.queue.set_state(job, JobState::Cancelled, Some("annulé (undo)"))? {
                self.emit_job(&j);
            }
        } else {
            let mut parts = Vec::new();
            if !report.conflicts.is_empty() {
                parts.push(format!("{} conflit(s)", report.conflicts.len()));
            }
            if !report.errors.is_empty() {
                parts.push(format!("{} erreur(s)", report.errors.len()));
            }
            let summary = format!("annulation partielle : {} (réessayez après résolution)", parts.join(", "));
            if let Some(j) = self.queue.transition_state(job, JobState::Applied, JobState::Applied, Some(&summary))? {
                self.emit_job(&j);
            }
        }
        Ok(report)
    }

    /// « Annuler ce job » : restaure l'état d'avant chaque écriture (sauf fichiers modifiés depuis).
    pub fn undo_job(&self, job: &str) -> SyResult<(usize, Vec<String>)> {
        let report = self.undo_job_report(job)?;
        if !report.errors.is_empty() {
            return Err(SyError::Other(report.errors.join(" ; ")));
        }
        Ok((report.reverted, report.conflicts))
    }

    /// « Annuler les N dernières heures » avec rapport détaillé (SY-10 / SY-68).
    pub fn undo_hours_report(&self, hours: u32) -> SyResult<UndoReport> {
        let _gate = self.lock_writes()?;
        let since = iso_hours_ago(i64::from(hours));
        self.revert_entries(self.queue.undo_since(&since)?)
    }

    /// « Annuler les N dernières heures » (compatibilité `(reverted, conflicts)`).
    pub fn undo_hours(&self, hours: u32) -> SyResult<(usize, Vec<String>)> {
        let report = self.undo_hours_report(hours)?;
        if !report.errors.is_empty() {
            return Err(SyError::Other(report.errors.join(" ; ")));
        }
        Ok((report.reverted, report.conflicts))
    }

    /// « Annuler les N dernières heures ».
    pub fn undo_since_hours(&self, hours: i64) -> SyResult<(usize, Vec<String>)> {
        let h = u32::try_from(hours.max(0)).unwrap_or(u32::MAX);
        self.undo_hours(h)
    }

    // ------------------------------------------------------------ jardinage

    pub fn lint(&self, vault: &str) -> SyResult<sy_garden::LintReport> {
        sy_garden::lint_with(&self.open_vault(vault)?, &self.profile().for_vault(vault))
    }

    fn create_garden_job(&self, vault: &str, label: &str) -> SyResult<Job> {
        static GARDEN_SEQ: AtomicU64 = AtomicU64::new(0);
        let seq = GARDEN_SEQ.fetch_add(1, Ordering::Relaxed);
        let seed = format!("{label}:{vault}:{}:{seq}", now_iso());
        let sha = sy_ingest::sha256_hex(seed.as_bytes());
        let source = SourceRef { origin: SourceKind::Cli, path: None, name: label.to_string(), sha256: sha };
        let (job, _) = self.queue.enqueue_with_artifacts(
            JobKind::Garden,
            source,
            "garden",
            Some(vault),
            0,
            0,
            Stage::Garden,
            JobState::Applied,
            None,
            &[],
        )?;
        Ok(job)
    }

    /// Jardinage manuel : liens automatiques durcis (bidirectionnels + garde sensibilité) + couleurs du graphe.
    /// Protégé par `writes.lock`, journal d'intention durable avant écriture et validation stricte de `graph.json` (SY-35).
    pub fn garden(&self, vault: &str) -> SyResult<usize> {
        let _gate = self.lock_writes()?;
        let v = self.open_vault_existing(vault)?;
        let mut n = 0;
        let profile = self.profile();
        let vcfg = profile.vault(vault).cloned();
        // `gardened = false` (ex. coffre de cours synchronisé) : pas de liens automatiques.
        if vcfg.as_ref().map(|c| c.gardened).unwrap_or(true) {
            if let Some(plan) = sy_garden::autolink_plan_with(&v, vcfg.as_ref(), None, 5, true)? {
                let mut manual_id: Option<String> = None;
                let res = v.apply_with_intent(&plan, &today(), |rep| {
                    let j = self.create_garden_job(&v.id, "garden-autolink")?;
                    self.queue.begin_vault_write(&j.id, &GardenWriteIntent { vault: &v.id, report: rep })?;
                    manual_id = Some(j.id);
                    Ok(())
                });
                match res {
                    Ok(r) => {
                        if let Some(id) = manual_id {
                            self.queue.commit_vault_write(&id, &v.id, "garden_applied", &r.written, &r.undo)?;
                            self.index_written(&v.id, &r.written);
                        }
                        n += r.written.len();
                    }
                    Err(err) => {
                        if let Some(id) = manual_id {
                            let _ = self.queue.discard_write_intent(&id);
                            let _ = self.queue.set_state(&id, JobState::Cancelled, Some("jardinage interrompu"));
                        }
                        return Err(err);
                    }
                }
            }
        }
        if let Some(cfg) = vcfg.as_ref() {
            let mut graph_id: Option<String> = None;
            let res = v.update_graph_config_with_intent(
                None,
                |existing| sy_garden::try_graph_json_with(existing, cfg, &profile.graph, Some(&cfg.root())),
                |rep| {
                    let j = self.create_garden_job(&v.id, "garden-graph")?;
                    self.queue.begin_vault_write(&j.id, &GardenWriteIntent { vault: &v.id, report: rep })?;
                    graph_id = Some(j.id);
                    Ok(())
                },
            );
            match res {
                Ok(Some(u)) => {
                    if let Some(id) = graph_id {
                        let written = vec![u.path.clone()];
                        self.queue.commit_vault_write(&id, &v.id, "garden_graph", &written, &[u])?;
                    }
                    n += 1;
                }
                Ok(None) => {}
                Err(err) => {
                    if let Some(id) = graph_id {
                        let _ = self.queue.discard_write_intent(&id);
                        let _ = self.queue.set_state(&id, JobState::Cancelled, Some("jardinage graph.json interrompu"));
                    }
                    return Err(err);
                }
            }
        }
        Ok(n)
    }

    /// Consolidation mémoire déterministe (`sy garden --consolidate`) : déduplication de puces,
    /// archivage des récaps anciens et mise à jour de `00-Index/MEMORY.md` via `WritePlan`
    /// appliqué et annulable par `sy-vault` (`--dry-run` ne modifie rien).
    pub fn garden_consolidate(&self, vault: &str, dry_run: bool) -> SyResult<sy_garden::ConsolidateReport> {
        let profile = self.profile();
        let v = self.open_vault_existing(vault)?;
        let cp = sy_garden::consolidate_plan(&v, &profile, &today())?;
        let mut rep = cp.report;
        rep.dry_run = dry_run;
        let Some(plan) = cp.plan else {
            return Ok(rep);
        };
        if dry_run {
            return Ok(rep);
        }

        let _gate = self.lock_writes()?;
        let mut consolidate_id: Option<String> = None;
        let res = v.apply_with_intent(&plan, &today(), |applied_rep| {
            let j = self.create_garden_job(&v.id, "garden-consolidate")?;
            self.queue.begin_vault_write(&j.id, &GardenWriteIntent { vault: &v.id, report: applied_rep })?;
            consolidate_id = Some(j.id);
            Ok(())
        });
        match res {
            Ok(r) => {
                if let Some(id) = consolidate_id {
                    self.queue.commit_vault_write(&id, &v.id, "garden_consolidate", &r.written, &r.undo)?;
                    self.index_written(&v.id, &r.written);
                    rep.job_id = Some(id);
                }
                rep.files_touched = r.written;
                Ok(rep)
            }
            Err(err) => {
                if let Some(id) = consolidate_id {
                    let _ = self.queue.discard_write_intent(&id);
                    let _ = self.queue.set_state(&id, JobState::Cancelled, Some("consolidation interrompue"));
                }
                Err(err)
            }
        }
    }

    pub(crate) fn egress_sink(&self) -> Arc<dyn EgressSink> {
        Arc::new(AuditSink { queue: self.queue.clone(), hub: self.hub.clone(), audit_errors: self.audit_errors.clone() })
    }

    /// Capture Web opt-in (`app.allow_url_fetch = true`) : télécharge la page HTTPS via
    /// [`sy_llm::GuardedHttp::fetch_public_url_with_final`] (anti-SSRF, redirections validées,
    /// auditée) et soumet le HTML balisé avec son URL finale canonique pour extraction propre.
    pub fn clip_url(&self, url: &str, vault: Option<&str>) -> SyResult<(Job, bool)> {
        if !self.profile().app.allow_url_fetch {
            return Err(SyError::Config(
                "capture d'URL désactivée par défaut (activez `app.allow_url_fetch = true` dans les réglages)".into(),
            ));
        }
        let (final_url, html) = sy_llm::GuardedHttp::fetch_public_url_with_final(self.egress_sink(), url)?;
        let slug = final_url
            .trim()
            .trim_start_matches("https://")
            .trim_end_matches('/')
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '-' { c } else { '-' })
            .take(64)
            .collect::<String>();
        let clean_slug = slug.trim_matches('-');
        let name = format!("{}.html", if clean_slug.is_empty() { "page-web" } else { clean_slug });
        let tagged = format!("<!-- source_url: {} -->\n{}", final_url.trim(), html);
        self.submit_bytes(&name, None, tagged.into_bytes(), SourceKind::Drop, vault)
    }

    /// « Où irait ce fichier ? » (écran Règles) : décision sans rien écrire.
    pub fn route_test(&self, file_name: &str, text_head: &str, vault: Option<&str>) -> SyResult<sy_route::RouteDecision> {
        let p = self.profile();
        let v = vault.map(String::from).or_else(|| self.default_vault()).ok_or_else(|| SyError::Config("aucun coffre".into()))?;
        let llm = p.llm.policy != sy_config::LlmPolicy::Off;
        let router = sy_route::Router::new(&p)?;
        Ok(router.decide(&p, &sy_route::RouteInput { file_name, text_head, vault: &v, forced_folder: None, llm_allowed: llm }))
    }

    pub fn pipeline(&self, name: &str) -> SyResult<PipelineCfg> {
        pipeline::load(&self.paths.user_presets(), &self.presets_dir, name)
    }

    pub fn pricing(&self) -> Arc<Pricing> {
        self.pricing.read().unwrap_or_else(|x| x.into_inner()).clone()
    }

    pub fn usage_breakdown(&self, days: Option<u32>) -> SyResult<UsageBreakdown> {
        self.queue.usage_breakdown(days.unwrap_or(30))
    }

    pub fn pricing_toml(&self) -> SyResult<PricingFile> {
        let override_path = self.paths.user_presets().join("pricing.toml");
        if override_path.exists() {
            let content = std::fs::read_to_string(&override_path)
                .map_err(|e| SyError::Config(format!("lecture {} : {e}", override_path.display())))?;
            return Ok(PricingFile { content, path: override_path.display().to_string(), is_override: true });
        }
        let default_path = self.presets_dir.join("pricing.toml");
        let content = std::fs::read_to_string(&default_path).unwrap_or_else(|_| {
            "# Prix locaux par million de tokens (aucun appel réseau).\n\
             [models.\"exemple\"]\n\
             input_per_mtok = 1.0\n\
             output_per_mtok = 5.0\n"
                .into()
        });
        Ok(PricingFile { content, path: override_path.display().to_string(), is_override: false })
    }

    pub fn save_pricing_toml(&self, toml: &str) -> SyResult<String> {
        let parsed = Pricing::parse(toml)?;
        let dest = sy_config::save_user_pricing(&self.paths, toml)?;
        let mut guard = self.pricing.write().unwrap_or_else(|x| x.into_inner());
        *guard = Arc::new(parsed);
        Ok(dest.display().to_string())
    }

    fn render_audit_export(&self, format: ExportFormat, limit: usize) -> SyResult<(String, usize)> {
        let rows = self.queue.list_egress(limit.clamp(1, 50_000))?;
        let count = rows.len();
        let redactor = self.redactor();
        let scrubbed: Vec<EgressRecord> = rows
            .into_iter()
            .map(|r| EgressRecord {
                at: r.at,
                provider: redactor.scrub(&r.provider),
                host: redactor.scrub(&r.host),
                bytes_out: r.bytes_out,
                bytes_in: r.bytes_in,
                tokens: r.tokens,
                payload_sha256: redactor.scrub(&r.payload_sha256),
                allowed: r.allowed,
                reason: redactor.scrub(&r.reason),
            })
            .collect();
        let body = match format {
            ExportFormat::Json => serde_json::to_string_pretty(&scrubbed).map_err(|e| SyError::Other(e.to_string()))?,
            ExportFormat::Csv => {
                let mut out = String::from("at,provider,host,bytes_out,bytes_in,tokens,payload_sha256,allowed,reason\n");
                for r in &scrubbed {
                    out.push_str(&format!(
                        "{},{},{},{},{},{},{},{},{}\n",
                        csv_escape(&r.at),
                        csv_escape(&r.provider),
                        csv_escape(&r.host),
                        r.bytes_out,
                        r.bytes_in,
                        r.tokens,
                        csv_escape(&r.payload_sha256),
                        r.allowed,
                        csv_escape(&r.reason)
                    ));
                }
                out
            }
        };
        Ok((body, count))
    }

    fn render_usage_export(&self, format: ExportFormat, limit: usize) -> SyResult<(String, usize)> {
        #[derive(serde::Serialize)]
        struct UsageExportRow {
            at: String,
            provider: String,
            model: String,
            pipeline: String,
            input_tokens: u64,
            output_tokens: u64,
            cached_tokens: u64,
            cost_estimate: f64,
            measured: bool,
            latency_ms: u64,
            job_id: Option<String>,
        }
        let rows = self.queue.recent_usage_with_pipeline(limit.clamp(1, 50_000))?;
        let count = rows.len();
        let redactor = self.redactor();
        let clean: Vec<UsageExportRow> = rows
            .into_iter()
            .map(|(u, pipeline)| UsageExportRow {
                at: u.at,
                provider: redactor.scrub(&u.provider),
                model: redactor.scrub(&u.model),
                pipeline: redactor.scrub(&pipeline),
                input_tokens: u.input_tokens,
                output_tokens: u.output_tokens,
                cached_tokens: u.cached_tokens,
                cost_estimate: u.cost_estimate,
                measured: u.measured,
                latency_ms: u.latency_ms,
                job_id: u.job_id.map(|j| redactor.scrub(&j)),
            })
            .collect();
        let body = match format {
            ExportFormat::Json => serde_json::to_string_pretty(&clean).map_err(|e| SyError::Other(e.to_string()))?,
            ExportFormat::Csv => {
                let mut out = String::from(
                    "at,provider,model,pipeline,input_tokens,output_tokens,cached_tokens,cost_estimate,measured,latency_ms,job_id\n",
                );
                for r in &clean {
                    out.push_str(&format!(
                        "{},{},{},{},{},{},{},{:.6},{},{},{}\n",
                        csv_escape(&r.at),
                        csv_escape(&r.provider),
                        csv_escape(&r.model),
                        csv_escape(&r.pipeline),
                        r.input_tokens,
                        r.output_tokens,
                        r.cached_tokens,
                        r.cost_estimate,
                        r.measured,
                        r.latency_ms,
                        csv_escape(r.job_id.as_deref().unwrap_or("")),
                    ));
                }
                out
            }
        };
        Ok((body, count))
    }

    pub fn format_audit_export(&self, format: ExportFormat, limit: usize) -> SyResult<String> {
        Ok(self.render_audit_export(format, limit)?.0)
    }

    pub fn format_usage_export(&self, format: ExportFormat, limit: usize) -> SyResult<String> {
        Ok(self.render_usage_export(format, limit)?.0)
    }

    pub fn export_audit_to(&self, path: &Path, format: ExportFormat, limit: usize) -> SyResult<usize> {
        let (body, count) = self.render_audit_export(format, limit)?;
        sy_config::write_text_atomic(path, &body)?;
        Ok(count)
    }

    pub fn export_usage_to(&self, path: &Path, format: ExportFormat, limit: usize) -> SyResult<usize> {
        let (body, count) = self.render_usage_export(format, limit)?;
        sy_config::write_text_atomic(path, &body)?;
        Ok(count)
    }

    /// Purge les artefacts transitoires anciens (`raw`/`doc`/`redacted`) et compacte SQLite (`VACUUM`).
    pub fn compact_db(&self, retention_days: Option<u32>) -> SyResult<sy_queue::CompactReport> {
        let _owner = sy_vault::lock_shared(&self.lock_dir.join("jobs.lock"))?;
        let days = retention_days.unwrap_or(self.profile().app.artifact_retention_days);
        let cutoff = if days == 0 { sy_types::iso_hours_ago(-1) } else { sy_types::iso_hours_ago(i64::from(days) * 24) };
        let rep = self.queue.compact(&cutoff)?;
        self.hub.log(
            "info",
            format!("compaction SQLite : {} artefact(s) purgé(s), {} B -> {} B", rep.pruned_artifacts, rep.bytes_before, rep.bytes_after),
        );
        Ok(rep)
    }

    pub fn registry(&self) -> &Registry {
        &self.registry
    }

    pub(crate) fn redactor(&self) -> Arc<Redactor> {
        self.redactor_cache.read().unwrap_or_else(|x| x.into_inner()).clone()
    }

    /// Masque les éventuels secrets d'un texte selon le redacteur courant.
    pub fn scrub_secrets(&self, text: &str) -> String {
        self.redactor().scrub(text)
    }

    /// Démarre les watchers et un worker en tâche de fond (mode daemon / app).
    pub fn spawn_daemon(self: &Arc<Self>) -> SyResult<sy_watch_handle::Handle> {
        sy_watch_handle::spawn(self.clone())
    }

    /// Relance le démon en ne scannant initialement que les watchers nouvellement ajoutés ou repris.
    pub fn respawn_daemon(self: &Arc<Self>, known: &BTreeSet<(String, PathBuf)>) -> SyResult<sy_watch_handle::Handle> {
        sy_watch_handle::spawn_incremental(self.clone(), known)
    }
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct PricingFile {
    pub content: String,
    pub path: String,
    pub is_override: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExportFormat {
    Csv,
    Json,
}

fn csv_escape(s: &str) -> String {
    if s.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", s.replace('"', "\"\""))
    } else {
        s.to_string()
    }
}

#[cfg(test)]
pub(crate) fn strip_html_landmarks(html: &str) -> String {
    sy_ingest::strip_html_landmarks(html)
}

#[derive(serde::Serialize)]
struct GardenWriteIntent<'a> {
    vault: &'a str,
    report: &'a sy_vault::ApplyReport,
}

fn is_binary_media_ext(name: &str) -> bool {
    let Some(ext) = Path::new(name).extension().and_then(|e| e.to_str()) else {
        return false;
    };
    matches!(
        ext.to_ascii_lowercase().as_str(),
        "pdf" | "png" | "jpg" | "jpeg" | "webp" | "tiff" | "tif" | "heic" | "mp3" | "wav" | "m4a" | "ogg" | "flac" | "mp4" | "webm"
    )
}

fn is_tool_missing_error(msg: &str) -> bool {
    if sy_agents::tools::is_tool_missing(msg) {
        return true;
    }
    let lower = msg.to_ascii_lowercase();
    lower.contains("tesseract") || lower.contains("whisper") || lower.contains("outil manquant")
}

/// Catégorise une erreur en identifiant fixe afin de ne jamais exposer de chemin, note ou secret dans un diagnostic (SY-07).
fn sanitize_error_category(err: Option<&str>) -> Option<&'static str> {
    let msg = err?.trim();
    if msg.is_empty() {
        return None;
    }
    if is_tool_missing_error(msg) {
        return Some("tool_missing");
    }
    let lower = msg.to_ascii_lowercase();
    if lower.contains("quarantaine") {
        Some("quarantined")
    } else if lower.contains("budget") {
        Some("budget")
    } else if lower.contains("pause") {
        Some("paused")
    } else if lower.contains("conflit") || lower.contains("conflict") {
        Some("conflict")
    } else if lower.contains("purgé") || lower.contains("purge") {
        Some("purged")
    } else if lower.contains("annulé") || lower.contains("cancel") {
        Some("cancelled")
    } else if lower.contains("egress") || lower.contains("hôte") || lower.contains("ssrf") {
        Some("egress")
    } else if lower.contains("timeout") || lower.contains("délai") {
        Some("timeout")
    } else if lower.contains("config") || lower.contains("coffre") || lower.contains("fournisseur") {
        Some("config")
    } else if lower.contains("watcher") || lower.contains("scan") {
        Some("watcher")
    } else {
        Some("error")
    }
}

fn secret_binding_key(provider: &str) -> String {
    format!("secret_binding:{provider}")
}

fn normalize_origin(raw: &str) -> String {
    let s = raw.trim();
    let Some((scheme_raw, rest)) = s.split_once("://") else {
        return s.to_ascii_lowercase();
    };
    let scheme = scheme_raw.to_ascii_lowercase();
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit_once('@').map_or(authority, |(_, hp)| hp);
    let (host, explicit_port) = if let Some(after_open) = host_port.strip_prefix('[') {
        match after_open.split_once(']') {
            Some((h, tail)) => {
                let p = tail.strip_prefix(':').and_then(|x| x.parse::<u16>().ok());
                (format!("[{}]", h.to_ascii_lowercase()), p)
            }
            None => (host_port.to_ascii_lowercase(), None),
        }
    } else if let Some((h, p_str)) = host_port.rsplit_once(':') {
        if let Ok(p) = p_str.parse::<u16>() {
            (h.to_ascii_lowercase(), Some(p))
        } else {
            (host_port.to_ascii_lowercase(), None)
        }
    } else {
        (host_port.to_ascii_lowercase(), None)
    };
    let port = explicit_port.unwrap_or(match scheme.as_str() {
        "http" => 80,
        "https" => 443,
        _ => 0,
    });
    format!("{scheme}://{host}:{port}")
}

/// Empreinte normalisée `(kind, flavor, scheme://host:port)` d'un fournisseur (exclut modèle, priorité, enabled) (SY-48).
pub(crate) fn provider_endpoint_fingerprint(cfg: &sy_config::ProviderCfg) -> String {
    let kind = match cfg.kind {
        ProviderKind::Api => "api",
        ProviderKind::Local => "local",
        ProviderKind::Agent => "agent",
    };
    let flavor = cfg.flavor.as_deref().unwrap_or("").trim().to_ascii_lowercase();
    let origin = if cfg.kind == ProviderKind::Agent {
        cfg.command.as_deref().unwrap_or("").trim().to_string()
    } else {
        sy_llm::egress::base_url_of(cfg)
            .map(|u| normalize_origin(&u))
            .unwrap_or_else(|_| cfg.base_url.as_deref().map(normalize_origin).unwrap_or_default())
    };
    format!("{kind}|{flavor}|{origin}")
}

fn load_pricing(paths: &AppPaths, presets: &Path) -> Pricing {
    if let Some((t, _)) = sy_config::presets::read_preset(Some(&paths.user_presets()), Some(presets), "pricing.toml") {
        if let Ok(pr) = Pricing::parse(&t) {
            return pr;
        }
    }
    Pricing::default()
}

pub mod sy_watch_handle;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod wave3b1_tests {
    use super::*;
    use sy_secrets::Secret;

    struct FailingSecrets {
        fail: AtomicBool,
        inner: sy_secrets::MemoryStore,
    }

    impl SecretStore for FailingSecrets {
        fn set(&self, provider_id: &str, value: &str) -> SyResult<()> {
            self.inner.set(provider_id, value)
        }
        fn delete(&self, provider_id: &str) -> SyResult<()> {
            self.inner.delete(provider_id)
        }
        fn has(&self, provider_id: &str) -> bool {
            self.inner.has(provider_id)
        }
        fn check(&self, id: &str) -> SyResult<bool> {
            if self.fail.load(Ordering::SeqCst) {
                return Err(SyError::Other("trousseau verrouillé".into()));
            }
            self.inner.check(id)
        }
        fn reveal_for_provider(&self, provider_id: &str) -> SyResult<Option<Secret>> {
            if self.fail.load(Ordering::SeqCst) {
                return Err(SyError::Other("trousseau verrouillé".into()));
            }
            self.inner.reveal_for_provider(provider_id)
        }
    }

    struct FixedProvider {
        id: String,
        reply: serde_json::Value,
    }

    impl Provider for FixedProvider {
        fn id(&self) -> &str {
            &self.id
        }
        fn kind(&self) -> ProviderKind {
            ProviderKind::Api
        }
        fn caps(&self) -> sy_types::provider::Caps {
            sy_types::provider::Caps { json_schema: true, max_context: 100_000, local: false, measured_usage: true }
        }
        fn model_for(&self, _req: &LlmRequest) -> String {
            "m".into()
        }
        fn call_json(&self, _req: &LlmRequest, _schema: &serde_json::Value, _cancel: &CancelToken) -> SyResult<(serde_json::Value, Usage)> {
            Ok((
                self.reply.clone(),
                Usage {
                    provider: self.id.clone(),
                    model: "m".into(),
                    input_tokens: 1,
                    output_tokens: 1,
                    cached_tokens: 0,
                    cost_estimate: 0.0,
                    measured: true,
                    job_id: None,
                    at: now_iso(),
                    latency_ms: 1,
                },
            ))
        }
    }

    fn make_engine(secrets: Arc<dyn SecretStore>) -> (tempfile::TempDir, PathBuf, PathBuf, Arc<Engine>) {
        let dir = tempfile::tempdir().unwrap();
        let vault = dir.path().join("Vault");
        let inbox = dir.path().join("Inbox");
        std::fs::create_dir_all(vault.join("01-Cours")).unwrap();
        std::fs::create_dir_all(&inbox).unwrap();
        let paths = AppPaths::under(&dir.path().join("app"));
        paths.ensure().unwrap();
        let mut p = Profile::default();
        p.vaults.push(sy_config::VaultCfg::new_existing("main", &vault.display().to_string(), &["01-Cours".into()]));
        p.watchers.push(sy_config::WatcherCfg {
            id: "inbox".into(),
            path: inbox.display().to_string(),
            vault: "main".into(),
            pipeline: "ingest-default".into(),
            policy: None,
            sensitivity: None,
            folder: None,
            write_action: None,
            include: vec!["*".into()],
            exclude: vec![],
            paused: false,
            mirror: false,
        });
        p.providers.push(sy_config::ProviderCfg {
            id: "cloud".into(),
            kind: ProviderKind::Api,
            flavor: Some("openai".into()),
            base_url: None,
            model_fast: Some("gpt-4o-mini".into()),
            model_smart: Some("gpt-4o".into()),
            command: None,
            adapter: None,
            budget: None,
            timeout_s: 30,
            enabled: true,
            priority: 10,
        });
        p.save(&paths.profile()).unwrap();
        let presets = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets");
        let e = Engine::open(paths, presets, secrets).unwrap();
        (dir, vault, inbox, e)
    }

    #[test]
    fn sy07_sy08_diagnostic_bundle_and_binary_estimates() {
        let (_dir, _vault, _inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        let (pdf, _) = e.submit_bytes("doc.pdf", None, vec![1, 2, 3, 4], SourceKind::Drop, None).unwrap();
        let (mp3, _) = e.submit_bytes("audio.MP3", None, vec![1, 2, 3, 4], SourceKind::Drop, None).unwrap();
        assert_eq!(pdf.est_tokens, 0);
        assert_eq!(mp3.est_tokens, 0);
        e.queue.set_state(&pdf.id, JobState::Skipped, Some("OCR indisponible : installez tesseract")).unwrap();
        let st = e.status().unwrap();
        assert_eq!(st.tool_missing, 1);
        let bundle = e.diagnostic_bundle();
        assert_eq!(bundle["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(bundle["os"], std::env::consts::OS);
        assert_eq!(bundle["arch"], std::env::consts::ARCH);
        let jobs = bundle["recent_jobs"].as_array().unwrap();
        assert!(jobs.iter().any(|j| j["id"] == pdf.id && j["error_category"] == "tool_missing"));
    }

    #[test]
    fn sy31_profile_cas_reload_and_toggle_retry() {
        let (_dir, _vault, _inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        // Modification externe sur disque : `set_profile` échoue avec Conflict.
        let mut external = e.profile();
        external.app.allow_url_fetch = true;
        external.save(&e.paths.profile()).unwrap();

        let mut stale = e.profile();
        stale.app.allow_url_fetch = false;
        assert!(matches!(e.set_profile(stale), Err(SyError::Conflict(_))));

        // `toggle_provider` recharge et réessaie une fois sans perdre la modification externe.
        e.toggle_provider("cloud", false).unwrap();
        let current = e.profile();
        assert!(current.app.allow_url_fetch, "modification externe préservée");
        assert!(!current.provider("cloud").unwrap().enabled);

        // `reload_profile` resynchronise aussi l'empreinte CAS.
        let reloaded = e.reload_profile().unwrap();
        assert!(!reloaded.provider("cloud").unwrap().enabled);
    }

    /// Si le deuxième essai échoue, l'ancien profil ne doit pas obtenir l'empreinte du fichier plus récent.
    #[test]
    fn failed_retry_does_not_authorize_a_stale_write() {
        let (_dir, _vault, _inbox, engine) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        let original = engine.profile();
        let mut external = original.clone();
        external.providers.clear();
        external.app.allow_url_fetch = true;
        external.save(&engine.paths.profile()).unwrap();

        assert!(engine.toggle_provider("cloud", false).is_err());
        assert!(matches!(engine.set_profile(original), Err(SyError::Conflict(_))));
        let saved = Profile::load(&engine.paths.profile()).unwrap();
        assert!(saved.providers.is_empty() && saved.app.allow_url_fetch);
    }

    /// Un trousseau indisponible ne doit jamais laisser le profil pointer vers une nouvelle origine.
    #[test]
    fn unavailable_keyring_aborts_endpoint_change_before_save() {
        let store = Arc::new(FailingSecrets { fail: AtomicBool::new(true), inner: sy_secrets::MemoryStore::default() });
        let (_dir, _vault, _inbox, engine) = make_engine(store.clone());
        let mut edited = engine.profile();
        edited.providers.iter_mut().find(|p| p.id == "cloud").unwrap().base_url = Some("https://proxy.example.com/v1".into());
        assert!(engine.set_profile(edited.clone()).is_err());
        assert_eq!(engine.profile().provider("cloud").unwrap().base_url, None);
        assert_eq!(Profile::load(&engine.paths.profile()).unwrap().provider("cloud").unwrap().base_url, None);
        store.fail.store(false, Ordering::SeqCst);
        engine.set_profile(edited).unwrap();
        assert_eq!(engine.profile().provider("cloud").unwrap().base_url.as_deref(), Some("https://proxy.example.com/v1"));
    }

    #[test]
    fn sy37_sy48_secret_error_not_cached_and_endpoint_binding() {
        let store = Arc::new(FailingSecrets { fail: AtomicBool::new(true), inner: sy_secrets::MemoryStore::default() });
        store.set("cloud", "sk-secret-value-123456").unwrap();
        let (_dir, _vault, _inbox, e) = make_engine(store.clone());

        // Erreur trousseau : exposée dans `key_error` et non mise en cache.
        let st1 = e.status().unwrap();
        let p1 = st1.providers.iter().find(|p| p.id == "cloud").unwrap();
        assert!(!p1.has_key);
        assert!(p1.key_error.as_deref().is_some_and(|s| s.contains("verrouillé")));

        // Une fois le trousseau déverrouillé, la clé est détectée immédiatement (non bloquée par cache d'erreur).
        store.fail.store(false, Ordering::SeqCst);
        let st2 = e.status().unwrap();
        let p2 = st2.providers.iter().find(|p| p.id == "cloud").unwrap();
        assert!(p2.has_key);
        assert!(p2.key_error.is_none());

        // Changement d'origine sur le fournisseur : bloque l'envoi de clé et signale `key_needs_confirm`.
        let mut prof = e.profile();
        prof.providers.iter_mut().find(|p| p.id == "cloud").unwrap().base_url = Some("https://proxy.example.com/v1".into());
        e.set_profile(prof).unwrap();
        let st3 = e.status().unwrap();
        assert!(st3.providers.iter().find(|p| p.id == "cloud").unwrap().key_needs_confirm);
        let err = e.provider("cloud").err().unwrap().to_string();
        assert!(err.contains("confirmez"), "{err}");
        assert!(!err.contains("sk-secret-value"), "ne jamais exposer la clé");

        // Confirmation explicite débloque le fournisseur.
        e.confirm_secret_binding("cloud").unwrap();
        let st4 = e.status().unwrap();
        assert!(!st4.providers.iter().find(|p| p.id == "cloud").unwrap().key_needs_confirm);
        assert!(e.provider("cloud").is_ok());

        // Suppression avec `delete_secret = false` conserve clé et liaison.
        e.remove_provider("cloud", false).unwrap();
        assert!(store.has("cloud"));
        assert!(e.get_secret_binding("cloud").unwrap().is_some());
    }

    #[test]
    fn sy54_test_provider_validates_ok_true() {
        let (_dir, _vault, _inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        e.set_provider_override("cloud", Arc::new(FixedProvider { id: "cloud".into(), reply: serde_json::json!({"ok": false}) }));
        assert!(matches!(e.test_provider("cloud"), Err(SyError::InvalidOutput(_))));
        e.set_provider_override("cloud", Arc::new(FixedProvider { id: "cloud".into(), reply: serde_json::json!({"ok": true}) }));
        assert!(e.test_provider("cloud").is_ok());
    }

    #[test]
    fn sy67_open_vault_existing_refuses_missing_root_without_creating() {
        let (dir, _vault, _inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        let missing = dir.path().join("UnmountedDrive/Vault");
        let mut p = e.profile();
        p.vaults.push(sy_config::VaultCfg::new_existing("ext", &missing.display().to_string(), &[]));
        e.set_profile(p).unwrap();
        assert!(e.open_vault("ext").is_err());
        assert!(!missing.exists(), "ne doit pas recréer un coffre absent");
    }

    #[test]
    fn sy03_sy04_sy70_worker_health_partial_watcher_and_stale_binding() {
        let (dir, _vault, inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        // Worker health
        e.record_worker_error("sqlite busy");
        assert_eq!(e.status().unwrap().worker_error.as_deref(), Some("sqlite busy"));
        assert!(e.record_worker_ok());
        assert!(e.status().unwrap().worker_error.is_none());

        // Partial watcher startup: one missing dir doesn't stop daemon or healthy watcher
        let mut p = e.profile();
        p.watchers.push(sy_config::WatcherCfg {
            id: "broken".into(),
            path: dir.path().join("MissingWatcherDir").display().to_string(),
            vault: "main".into(),
            pipeline: "ingest-default".into(),
            policy: None,
            sensitivity: None,
            folder: None,
            write_action: None,
            include: vec!["*".into()],
            exclude: vec![],
            paused: false,
            mirror: false,
        });
        e.set_profile(p).unwrap();
        let mut h = e.spawn_daemon().unwrap();
        let st = e.status().unwrap();
        assert!(st.watcher_errors.contains_key("broken"), "erreur watcher cassé remontée");
        assert!(h.active_watchers().iter().any(|(id, _)| id == "inbox"), "watcher sain actif");
        // Non-watcher edit: reload_watchers est un no-op
        let mut p2 = e.profile();
        p2.app.allow_url_fetch = true;
        e.set_profile(p2).unwrap();
        h.reload_watchers().unwrap();
        drop(h);

        // SY-70 : watcher supprimé ne retombe jamais sur default_vault
        assert!(e.submit_bytes("a.md", None, b"hi".to_vec(), SourceKind::Watcher { id: "ghost".into() }, None).is_err());
        let stale_binding = WatchedBinding {
            watcher_id: "inbox".into(),
            root: inbox.clone(),
            vault: "other-vault".into(),
            pipeline: "ingest-default".into(),
            mirror: false,
            profile_rev: 0,
        };
        let rig_stop = AtomicBool::new(false);
        assert!(e.submit_watched_file(&inbox.join("nope.md"), &stale_binding, &rig_stop).unwrap().is_none());
    }

    #[test]
    fn sy05_submit_drop_paths_separates_dirs_missing_and_truncates() {
        let (dir, _vault, inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        let missing = dir.path().join("absent.md");
        let extra = dir.path().join("extra.md");
        let report = e.submit_drop_paths(&[inbox.clone(), missing.clone(), extra], None, 2);
        assert_eq!(report.directories.len(), 1);
        assert_eq!(report.rejected.len(), 1);
        assert_eq!(report.truncated, 1);
    }

    #[test]
    fn sy74_deferred_recovery_reconciles_pending_rename_and_quarantines() {
        let (_dir, _vault, _inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        let (j, _) = e.submit_bytes("crash.md", None, b"hello".to_vec(), SourceKind::Drop, None).unwrap();
        e.queue.set_state(&j.id, JobState::Running, None).unwrap();
        // Verrou `jobs.lock` tenu -> reprise différée.
        let held = sy_vault::lock_shared(&e.lock_dir.join("jobs.lock")).unwrap();
        assert!(!e.recover_abandoned_jobs_inner(true).unwrap());
        drop(held);
        // 1re reprise -> Queued
        assert!(e.recover_abandoned_jobs_inner(true).unwrap());
        assert_eq!(e.queue.get(&j.id).unwrap().unwrap().state, JobState::Queued);
        // 2e crash sur la même étape -> Quarantined (Failed)
        e.queue.set_state(&j.id, JobState::Running, None).unwrap();
        assert!(e.recover_abandoned_jobs_inner(true).unwrap());
        assert_eq!(e.queue.get(&j.id).unwrap().unwrap().state, JobState::Failed);
    }

    #[test]
    fn t013_compact_db_and_reopen_running_to_queued() {
        let (dir, vault, _inbox, e) = make_engine(Arc::new(sy_secrets::MemoryStore::default()));
        let paths = e.paths.clone();
        let (j_run, _) = e.submit_bytes("crash-open.md", None, b"open crash".to_vec(), SourceKind::Drop, None).unwrap();
        let (j_old, _) = e.submit_bytes("old-done.md", None, b"x".repeat(4096), SourceKind::Drop, None).unwrap();
        e.queue.set_state(&j_run.id, JobState::Running, None).unwrap();
        e.queue.set_state(&j_old.id, JobState::Applied, None).unwrap();
        drop(e);

        // Réouverture après crash : `Running` repasse en `Queued`.
        let reopened = Engine::open(paths, dir.path().join("presets"), Arc::new(sy_secrets::MemoryStore::default())).unwrap();
        assert_eq!(reopened.queue.get(&j_run.id).unwrap().unwrap().state, JobState::Queued);
        assert!(reopened.queue.get_artifact(&j_old.id, "raw").unwrap().is_some());

        let rep = reopened.compact_db(Some(0)).unwrap();
        assert_eq!(rep.pruned_artifacts, 1);
        assert!(reopened.queue.get_artifact(&j_old.id, "raw").unwrap().is_none());
        let _ = vault;
    }
}
