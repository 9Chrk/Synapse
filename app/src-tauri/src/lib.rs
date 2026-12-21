//! Shell Tauri : commandes IPC **minces** (aucune logique métier ici), tray,
//! raccourci global de pause, notifications discrètes, pont d'événements.
//!
//! Sécurité : aucune commande ne renvoie de clé API ; le front n'a accès à
//! aucun plugin http/shell/fs (voir `capabilities/default.json` et la CSP).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use sy_config::{AppPaths, Profile};
use sy_engine::{Engine, ExportFormat, PricingFile, PurgeReport, Status};
use sy_onboarding::{Answer, Questionnaire};
use sy_types::*;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

mod cli;
mod tray;
mod updates;

/// Diagnostic exposé au front lorsque le démarrage bascule en mode récupération (SY-40).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StartupRecovery {
    pub kind: String,
    pub message: String,
    pub profile_path: String,
    pub can_edit_profile: bool,
}

#[derive(Clone)]
pub struct AppState {
    pub(crate) engine: Arc<Engine>,
    daemon: Arc<Mutex<DaemonState>>,
    /// Fil d'échantillonnage thermique : arrêté à la destruction de l'état de l'app.
    _thermal: Arc<sy_engine::thermal::ThermalHandle>,
}

pub struct RecoveryCtx {
    pub recovery: StartupRecovery,
    pub paths: AppPaths,
    pub presets: PathBuf,
    pub secrets: Arc<dyn sy_secrets::SecretStore>,
}

pub enum BootState {
    Ready(AppState),
    Recovery(RecoveryCtx),
}

pub struct ManagedState {
    pub state: RwLock<BootState>,
    repair_lock: Mutex<()>,
}

impl ManagedState {
    pub fn new(boot: BootState) -> Self {
        Self { state: RwLock::new(boot), repair_lock: Mutex::new(()) }
    }
}

#[derive(Default)]
struct DaemonState {
    handle: Option<sy_engine::sy_watch_handle::Handle>,
    error: Option<String>,
}

type R<T> = Result<T, String>;

fn e<E: std::fmt::Display>(x: E) -> String {
    x.to_string()
}

pub(crate) fn ready_engine(s: &ManagedState) -> R<AppState> {
    let guard = s.state.read().map_err(e)?;
    match &*guard {
        BootState::Ready(app) => Ok(app.clone()),
        BootState::Recovery(ctx) => Err(format!("mode récupération actif ({}) : {}", ctx.recovery.kind, ctx.recovery.message)),
    }
}

/// Tente d'ouvrir le moteur sans jamais modifier `profile.toml` sur disque, en classant
/// proprement les erreurs de profil vs d'ouverture SQLite (SY-40).
fn boot_engine(paths: AppPaths, presets: PathBuf, secrets: Arc<dyn sy_secrets::SecretStore>) -> Result<Arc<Engine>, StartupRecovery> {
    let profile_path = paths.profile();
    let profile_path_str = profile_path.display().to_string();
    let mk_err = |kind: &str, message: String, can_edit_profile: bool| StartupRecovery {
        kind: kind.to_string(),
        message,
        profile_path: profile_path_str.clone(),
        can_edit_profile,
    };

    match std::fs::read(&profile_path) {
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
        Err(err) => return Err(mk_err("profile_read", format!("{profile_path_str}: {err}"), false)),
        Ok(bytes) => {
            let text = String::from_utf8(bytes)
                .map_err(|err| mk_err("profile_read", format!("{profile_path_str}: UTF-8 invalide : {err}"), false))?;
            sy_types::toml_depth::check(&text).map_err(|err| mk_err("profile_parse", err.to_string(), true))?;
            let raw: toml::Value = toml::from_str(&text).map_err(|err| mk_err("profile_parse", format!("TOML invalide : {err}"), true))?;
            let migrated = sy_config::migrate(raw).map_err(|err| mk_err("profile_validate", err.to_string(), true))?;
            let profile: Profile = migrated.try_into().map_err(|err| mk_err("profile_parse", format!("profil invalide : {err}"), true))?;
            let errs = profile.validate();
            if !errs.is_empty() {
                return Err(mk_err("profile_validate", errs.join(" ; "), true));
            }
        }
    }

    paths.ensure().map_err(|err| mk_err("other", err.to_string(), false))?;
    sy_queue::Queue::open(&paths.db()).map_err(|err| mk_err("queue_open", err.to_string(), false))?;

    Engine::open(paths, presets, secrets).map_err(|err| match err {
        SyError::Config(_) | SyError::Egress(_) => mk_err("profile_validate", err.to_string(), true),
        other => mk_err("other", other.to_string(), false),
    })
}

/// Copie `profile.toml` existant vers `profile.toml.bak.<ts>` avant écriture réparée
/// afin de ne jamais perdre le fichier d'origine (SY-40).
fn backup_existing_profile(profile_path: &Path) -> R<Option<PathBuf>> {
    if !profile_path.exists() {
        return Ok(None);
    }
    let ts = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let base_name = profile_path.file_name().and_then(|n| n.to_str()).unwrap_or("profile.toml");
    let parent = profile_path.parent().unwrap_or_else(|| Path::new("."));
    let mut backup = parent.join(format!("{base_name}.bak.{ts}"));
    let mut seq = 1u32;
    while backup.exists() {
        backup = parent.join(format!("{base_name}.bak.{ts}.{seq}"));
        seq += 1;
    }
    match std::fs::read_to_string(profile_path) {
        Ok(raw) => sy_onboarding::write_custom_needs(&backup, &raw).map_err(e)?,
        Err(_) => std::fs::hard_link(profile_path, &backup).map_err(e)?,
    }
    Ok(Some(backup))
}

/// Valide un TOML réparé, sauvegarde l'original dans `profile.toml.bak.<ts>`, écrit le
/// profil réparé puis ouvre un `Engine` sain (SY-40).
fn repair_profile_on_disk(
    paths: &AppPaths,
    presets: &Path,
    secrets: Arc<dyn sy_secrets::SecretStore>,
    toml: &str,
) -> R<(Arc<Engine>, Option<PathBuf>)> {
    let profile = Profile::parse(toml).map_err(e)?;
    paths.ensure().map_err(e)?;
    let profile_path = paths.profile();
    let backup = backup_existing_profile(&profile_path)?;
    profile.save(&profile_path).map_err(e)?;
    let engine = Engine::open(paths.clone(), presets.to_path_buf(), secrets).map_err(e)?;
    Ok((engine, backup))
}

fn read_raw_profile_from(s: &ManagedState) -> R<String> {
    let profile_path = {
        let guard = s.state.read().map_err(e)?;
        match &*guard {
            BootState::Ready(app) => app.engine.paths.profile(),
            BootState::Recovery(ctx) => ctx.paths.profile(),
        }
    };
    match std::fs::read_to_string(&profile_path) {
        Ok(raw) => Ok(raw),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(err) => Err(format!("{}: {err}", profile_path.display())),
    }
}

fn restart_daemon(s: &AppState) -> R<()> {
    let mut daemon = s.daemon.lock().map_err(e)?;
    let result = if let Some(handle) = daemon.handle.as_mut() {
        handle.reload_watchers()
    } else if !s.engine.profile().vaults.is_empty() {
        s.engine.spawn_daemon().map(|handle| daemon.handle = Some(handle))
    } else {
        Ok(())
    };
    daemon.error = result.as_ref().err().map(|error| format!("démon d'ingestion : {error}"));
    result.map_err(|error| format!("profil enregistré, mais rechargement de la surveillance échoué : {error}"))
}

fn status_of(s: &AppState) -> R<Status> {
    let mut status = s.engine.status().map_err(e)?;
    if let Some(error) = &s.daemon.lock().map_err(e)?.error {
        if !status.profile_errors.contains(error) {
            status.profile_errors.push(error.clone());
        }
        if status.worker_error.is_none() {
            status.worker_error = Some(error.clone());
        }
    }
    Ok(status)
}

// ------------------------------------------------------------------ récupération (SY-40)

#[tauri::command]
fn recovery_status(s: State<'_, ManagedState>) -> R<Option<StartupRecovery>> {
    let guard = s.state.read().map_err(e)?;
    match &*guard {
        BootState::Ready(_) => Ok(None),
        BootState::Recovery(ctx) => Ok(Some(ctx.recovery.clone())),
    }
}

#[tauri::command]
fn read_raw_profile(s: State<'_, ManagedState>) -> R<String> {
    read_raw_profile_from(&s)
}

/// Sérialise l'intégralité de la transition `Recovery -> Ready` via `repair_lock.try_lock()`
/// afin qu'aucun appel concurrent ne puisse dupliquer l'initialisation (SY-106).
fn run_repair<F>(s: &ManagedState, toml: &str, attach: F) -> R<()>
where
    F: FnOnce(Arc<Engine>) -> R<AppState>,
{
    let _repair_guard = match s.repair_lock.try_lock() {
        Ok(g) => g,
        Err(std::sync::TryLockError::WouldBlock) => return Err("réparation déjà en cours".into()),
        Err(std::sync::TryLockError::Poisoned(p)) => p.into_inner(),
    };
    let (paths, presets, secrets) = {
        let guard = s.state.read().map_err(e)?;
        match &*guard {
            BootState::Ready(_) => return Err("l'application est déjà démarrée".into()),
            BootState::Recovery(ctx) => (ctx.paths.clone(), ctx.presets.clone(), ctx.secrets.clone()),
        }
    };
    let (engine, _backup) = repair_profile_on_disk(&paths, &presets, secrets, toml)?;
    let ready = attach(engine)?;
    let mut guard = s.state.write().map_err(e)?;
    if matches!(&*guard, BootState::Ready(_)) {
        return Err("l'application est déjà démarrée".into());
    }
    *guard = BootState::Ready(ready);
    Ok(())
}

#[tauri::command]
fn repair_profile(app: AppHandle, s: State<'_, ManagedState>, toml: String) -> R<()> {
    run_repair(&s, &toml, |engine| attach_runtime(&app, engine))
}

// ------------------------------------------------------------------ commandes

#[tauri::command]
fn status(s: State<'_, ManagedState>) -> R<Status> {
    status_of(&ready_engine(&s)?)
}

#[tauri::command]
fn list_jobs(s: State<'_, ManagedState>, state: Option<JobState>, limit: Option<usize>, offset: Option<usize>) -> R<Vec<Job>> {
    ready_engine(&s)?.engine.queue.list_paged(state, limit.unwrap_or(200).min(2000), offset.unwrap_or(0)).map_err(e)
}

#[tauri::command]
fn list_jobs_by_states(s: State<'_, ManagedState>, states: Vec<JobState>, limit: Option<usize>, offset: Option<usize>) -> R<Vec<Job>> {
    ready_engine(&s)?.engine.queue.list_states_paged(&states, limit.unwrap_or(200), offset.unwrap_or(0)).map_err(e)
}

/// Retrouve la page d'un traitement sans transmettre toutes les pages précédentes.
#[tauri::command]
async fn job_location(s: State<'_, ManagedState>, job: String, states: Vec<JobState>) -> R<Option<(JobState, Option<usize>)>> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.queue.job_location(&job, &states).map_err(e)).await.map_err(e)?
}

#[tauri::command]
async fn submit_paths(s: State<'_, ManagedState>, paths: Vec<String>, vault: Option<String>) -> R<DropReport> {
    let eng = ready_engine(&s)?.engine;
    let paths: Vec<PathBuf> = paths.into_iter().map(PathBuf::from).collect();
    tauri::async_runtime::spawn_blocking(move || eng.submit_drop_paths(&paths, vault.as_deref(), 1_000)).await.map_err(e)
}

/// Collecte en lecture seule les fichiers réguliers non cachés d'un dossier (profondeur et volume bornés).
fn collect_folder_files(dir: &Path, depth: usize, out: &mut Vec<String>) {
    const MAX_DEPTH: usize = 5;
    const MAX_FILES: usize = 500;
    if depth > MAX_DEPTH || out.len() >= MAX_FILES {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if out.len() >= MAX_FILES {
            break;
        }
        let name = entry.file_name();
        if name.to_string_lossy().starts_with('.') {
            continue;
        }
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let p = entry.path();
        if ft.is_file() {
            out.push(p.to_string_lossy().into_owned());
        } else if ft.is_dir() {
            collect_folder_files(&p, depth + 1, out);
        }
    }
}

/// Ouvre le sélecteur de fichiers natif de l'OS (multi-sélection).
#[tauri::command]
async fn pick_files(app: AppHandle) -> R<Vec<String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().set_title("Choisir des fichiers à déposer").pick_files(move |files| {
        let paths = files
            .unwrap_or_default()
            .into_iter()
            .filter_map(|fp| fp.into_path().ok())
            .map(|p| p.to_string_lossy().into_owned())
            .collect::<Vec<_>>();
        let _ = tx.send(paths);
    });
    tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or_default()).await.map_err(e)
}

/// Ouvre le sélecteur de dossier natif de l'OS.
#[tauri::command]
async fn pick_folder(app: AppHandle) -> R<Option<String>> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().set_title("Choisir un dossier").pick_folder(move |folder| {
        let path = folder.and_then(|fp| fp.into_path().ok()).map(|p| p.to_string_lossy().into_owned());
        let _ = tx.send(path);
    });
    tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(None)).await.map_err(e)
}

/// Ouvre le sélecteur de dossier natif et renvoie les fichiers réguliers qu'il contient.
#[tauri::command]
async fn pick_folder_files(app: AppHandle) -> R<Vec<String>> {
    let Some(folder) = pick_folder(app).await? else { return Ok(Vec::new()) };
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = Vec::new();
        collect_folder_files(Path::new(&folder), 0, &mut out);
        out
    })
    .await
    .map_err(e)
}

#[tauri::command]
fn submit_text(s: State<'_, ManagedState>, title: String, text: String, vault: Option<String>) -> R<Job> {
    ready_engine(&s)?.engine.submit_text(&title, &text, vault.as_deref(), None).map(|(j, _)| j).map_err(e)
}

#[tauri::command]
fn preview(s: State<'_, ManagedState>, job: String) -> R<Vec<OpPreview>> {
    ready_engine(&s)?.engine.preview(&job).map_err(e)
}

#[tauri::command]
fn plan_of(s: State<'_, ManagedState>, job: String) -> R<Option<WritePlan>> {
    ready_engine(&s)?.engine.plan_of(&job).map_err(e)
}

#[tauri::command]
fn prompt_of(s: State<'_, ManagedState>, job: String) -> R<Option<String>> {
    ready_engine(&s)?.engine.prompt_of(&job).map_err(e)
}

#[tauri::command]
async fn review_snapshot(s: State<'_, ManagedState>, job: String) -> R<sy_engine::ReviewSnapshot> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.review_snapshot(&job)).await.map_err(e)?.map_err(e)
}

/// Renvoie uniquement les métadonnées nécessaires au dialogue d’action groupée.
#[tauri::command]
async fn review_target(s: State<'_, ManagedState>, job: String, action: sy_types::ReviewAction) -> R<sy_engine::ReviewTarget> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.review_target(&job, action)).await.map_err(e)?.map_err(e)
}

/// N’accepte que la révision relue par l’interface et ses éventuelles destinations éditées.
#[tauri::command]
async fn approve(s: State<'_, ManagedState>, job: String, plan: Option<WritePlan>, expected_revision: String) -> R<Job> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.approve_review(&job, plan, Some(&expected_revision))).await.map_err(e)?.map_err(e)
}

/// Un refus de l'interface vise uniquement le plan affiché.
#[tauri::command]
fn reject(s: State<'_, ManagedState>, job: String, expected_revision: String) -> R<()> {
    ready_engine(&s)?.engine.reject_revision(&job, Some(&expected_revision)).map_err(e)
}

#[tauri::command]
async fn send_to_inbox(s: State<'_, ManagedState>, job: String, expected_revision: String) -> R<Job> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.send_review_to_inbox(&job, Some(&expected_revision))).await.map_err(e)?.map_err(e)
}

/// Prévisualise une édition et renvoie la base nécessaire à l’approbation.
#[tauri::command]
async fn preview_edited(s: State<'_, ManagedState>, job: String, plan: WritePlan, expected_revision: String) -> R<sy_engine::EditedReview> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.preview_edited_snapshot(&job, plan, Some(&expected_revision)))
        .await
        .map_err(e)?
        .map_err(e)
}

/// Exécute seulement les décisions dont la révision a été confirmée dans le récapitulatif.
#[tauri::command]
async fn batch_review(
    s: State<'_, ManagedState>,
    job_ids: Vec<String>,
    action: sy_types::ReviewAction,
    revisions: std::collections::BTreeMap<String, String>,
) -> R<sy_types::BatchReviewReport> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.batch_review_checked(&job_ids, action, Some(&revisions))).await.map_err(e)?.map_err(e)
}

#[tauri::command]
fn ack_jobs(s: State<'_, ManagedState>, ids: Vec<String>, acked: bool) -> R<usize> {
    ready_engine(&s)?.engine.ack_jobs(&ids, acked).map_err(e)
}

#[tauri::command]
fn list_open_failures(s: State<'_, ManagedState>, limit: Option<usize>) -> R<Vec<Job>> {
    ready_engine(&s)?.engine.list_open_failures(limit.unwrap_or(2000).min(2000)).map_err(e)
}

#[tauri::command]
fn mark_notifications_seen(s: State<'_, ManagedState>, at: Option<String>) -> R<()> {
    ready_engine(&s)?.engine.mark_notifications_seen(at).map_err(e)
}

#[tauri::command]
fn retry(s: State<'_, ManagedState>, job: String) -> R<()> {
    ready_engine(&s)?.engine.retry(&job).map_err(e)
}

/// Relance tous les jobs échoués (et ignorés faute d'outil local) ; renvoie leur nombre.
#[tauri::command]
fn retry_failed(s: State<'_, ManagedState>) -> R<usize> {
    ready_engine(&s)?.engine.retry_failed().map_err(e)
}

#[tauri::command]
fn cancel(s: State<'_, ManagedState>, job: String) -> R<()> {
    ready_engine(&s)?.engine.cancel(&job).map_err(e)
}

#[tauri::command]
async fn purge(s: State<'_, ManagedState>, job: String) -> R<PurgeReport> {
    // Hors du fil principal : la purge attend le verrou d'écriture du pipeline.
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.purge(&job)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn history(s: State<'_, ManagedState>, limit: Option<usize>, offset: Option<usize>) -> R<Vec<HistoryEntry>> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.history_paged(limit.unwrap_or(50).clamp(1, 500), offset.unwrap_or(0)))
        .await
        .map_err(e)?
        .map_err(e)
}

#[tauri::command]
async fn history_diff(s: State<'_, ManagedState>, job: String, path: String, vault: Option<String>) -> R<HistoryDiff> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.history_diff_in(&job, vault.as_deref(), &path)).await.map_err(e)?.map_err(e)
}

/// Ouvre une note écrite par `job` dans Obsidian. Le chemin est validé contre le journal du job
/// (par le moteur) et l'URL doit être un `obsidian://open?` ; l'ouverture est faite côté Rust
/// uniquement (aucune permission `opener:*` n'est donnée à la fenêtre).
#[tauri::command]
fn open_in_obsidian(app: AppHandle, s: State<'_, ManagedState>, job: String, path: String, vault: Option<String>) -> R<()> {
    let url = ready_engine(&s)?.engine.obsidian_url_for_in(&job, vault.as_deref(), &path).map_err(e)?;
    if !url.starts_with("obsidian://open?") {
        return Err("URL Obsidian invalide".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(e)
}

#[tauri::command]
fn set_priority(s: State<'_, ManagedState>, job: String, priority: i32) -> R<()> {
    ready_engine(&s)?.engine.set_priority(&job, priority).map_err(e)
}

#[tauri::command]
async fn undo_job(s: State<'_, ManagedState>, job: String) -> R<UndoReport> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.undo_job_report(&job)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn undo_hours(s: State<'_, ManagedState>, hours: i64) -> R<UndoReport> {
    let eng = ready_engine(&s)?.engine;
    let hours = hours.clamp(1, 24 * 90) as u32;
    tauri::async_runtime::spawn_blocking(move || eng.undo_hours_report(hours)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
fn set_pause(s: State<'_, ManagedState>, scope: PauseScope, paused: bool) -> R<()> {
    ready_engine(&s)?.engine.set_pause(scope, paused).map_err(e)
}

#[tauri::command]
fn toggle_provider(s: State<'_, ManagedState>, id: String, enabled: bool) -> R<()> {
    ready_engine(&s)?.engine.toggle_provider(&id, enabled).map_err(e)
}

#[tauri::command]
fn thermal_status(s: State<'_, ManagedState>) -> R<system::ThermalStatus> {
    Ok(ready_engine(&s)?.engine.thermal_status())
}

#[tauri::command]
fn set_thermal_mode(s: State<'_, ManagedState>, mode: system::ThermalMode) -> R<system::ThermalStatus> {
    ready_engine(&s)?.engine.set_thermal_mode(mode).map_err(e)
}

/// Indique si le lancement demande de rester minimisé dans la barre de menus (`--minimized`).
pub fn starts_minimized<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|a| a.as_ref() == "--minimized")
}

#[tauri::command]
fn set_launch_at_login(app: AppHandle, s: State<'_, ManagedState>, enabled: bool) -> R<bool> {
    use tauri_plugin_autostart::ManagerExt;
    let eng = ready_engine(&s)?.engine;
    let al = app.autolaunch();
    if enabled {
        al.enable().map_err(e)?;
    } else {
        al.disable().map_err(e)?;
    }
    eng.set_launch_at_login(enabled).map_err(e)?;
    Ok(enabled)
}

/// Explique le routage d'un texte (classification, route, action, coût estimé) : aucun appel LLM.
#[tauri::command]
fn explain_route(
    s: State<'_, ManagedState>,
    file_name: String,
    text: String,
    vault: Option<String>,
) -> R<sy_engine::actions::RouteExplanation> {
    ready_engine(&s)?.engine.explain_route(&file_name, &text, vault.as_deref()).map_err(e)
}

/// Analyse en lecture seule du dossier choisi pour le coffre (onboarding).
#[tauri::command]
async fn scan_vault_path(path: String) -> R<sy_types::VaultScan> {
    tauri::async_runtime::spawn_blocking(move || sy_onboarding::scan_vault_path(&path)).await.map_err(e)
}

#[tauri::command]
async fn detect_llms(s: State<'_, ManagedState>) -> R<LlmDetection> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.detect_llms()).await.map_err(e)
}

#[tauri::command]
fn get_profile(s: State<'_, ManagedState>) -> R<String> {
    ready_engine(&s)?.engine.profile().to_toml().map_err(e)
}

#[tauri::command]
fn save_profile(app_handle: AppHandle, s: State<'_, ManagedState>, toml: String, expected: String) -> R<()> {
    let app = ready_engine(&s)?;
    let p = Profile::parse(&toml).map_err(e)?;
    let app_cfg = p.app.clone();
    app.engine.set_profile_if_current(p, &expected).map_err(e)?;
    sync_global_shortcuts(&app_handle, &app_cfg);
    restart_daemon(&app)
}

#[tauri::command]
async fn profile_json(s: State<'_, ManagedState>) -> R<Profile> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.profile()).await.map_err(e)
}

/// Compare le profil lu par le formulaire sous le même verrou que la sauvegarde.
#[tauri::command]
fn save_profile_json(app_handle: AppHandle, s: State<'_, ManagedState>, profile: Profile, expected: Profile) -> R<()> {
    let app = ready_engine(&s)?;
    let app_cfg = profile.app.clone();
    app.engine.set_profile_if_current(profile, &expected.to_toml().map_err(e)?).map_err(e)?;
    sync_global_shortcuts(&app_handle, &app_cfg);
    restart_daemon(&app)
}

// ------------------------------------------------------------ coffres (multi-coffres)

/// Un dossier est-il un coffre, ou en contient-il plusieurs ? (lecture seule)
#[tauri::command]
async fn detect_vaults(s: State<'_, ManagedState>, path: String) -> R<sy_config::VaultDetection> {
    let p = ready_engine(&s)?.engine.profile();
    tauri::async_runtime::spawn_blocking(move || sy_config::vaults::detect_vaults(&p, &path)).await.map_err(e)
}

#[tauri::command]
async fn vaults_health(s: State<'_, ManagedState>) -> R<Vec<sy_config::VaultHealth>> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.profile().vaults_health()).await.map_err(e)
}

#[derive(serde::Deserialize)]
struct NewVault {
    id: String,
    path: String,
    #[serde(default)]
    folders: Vec<String>,
}

/// Ajoute des coffres existants (profil seul : aucun fichier touché).
#[tauri::command]
fn add_vaults(s: State<'_, ManagedState>, vaults: Vec<NewVault>) -> R<Profile> {
    let app = ready_engine(&s)?;
    let list = vaults.into_iter().take(50).map(|v| sy_config::VaultCfg::new_existing(&v.id, &v.path, &v.folders)).collect();
    app.engine.add_vaults(list).map_err(e)?;
    restart_daemon(&app)?;
    Ok(app.engine.profile())
}

#[tauri::command]
fn rename_vault(s: State<'_, ManagedState>, old: String, new: String) -> R<Profile> {
    let app = ready_engine(&s)?;
    app.engine.rename_vault(&old, &new).map_err(e)?;
    restart_daemon(&app)?;
    Ok(app.engine.profile())
}

/// Retire un coffre du profil (refusé tant qu'une source y mène ; aucun fichier touché).
#[tauri::command]
fn remove_vault(s: State<'_, ManagedState>, id: String) -> R<Profile> {
    let app = ready_engine(&s)?;
    app.engine.remove_vault(&id).map_err(e)?;
    restart_daemon(&app)?;
    Ok(app.engine.profile())
}

/// Écriture seule : la clé va au trousseau ; aucune commande ne la relit.
#[tauri::command]
fn set_secret(s: State<'_, ManagedState>, provider: String, key: String) -> R<()> {
    let eng = ready_engine(&s)?.engine;
    if eng.profile().provider(&provider).is_none() {
        return Err(format!("fournisseur inconnu : {provider}"));
    }
    eng.set_secret(&provider, &key).map_err(e)
}

#[tauri::command]
fn delete_secret(s: State<'_, ManagedState>, provider: String) -> R<()> {
    ready_engine(&s)?.engine.delete_secret(&provider).map_err(e)
}

#[tauri::command]
fn confirm_secret_binding(s: State<'_, ManagedState>, provider: String) -> R<()> {
    ready_engine(&s)?.engine.confirm_secret_binding(&provider).map_err(e)
}

#[tauri::command]
fn remove_provider(s: State<'_, ManagedState>, id: String, delete_secret: bool) -> R<()> {
    let app = ready_engine(&s)?;
    app.engine.remove_provider(&id, delete_secret).map_err(e)?;
    restart_daemon(&app)
}

#[tauri::command]
async fn test_provider(s: State<'_, ManagedState>, id: String) -> R<Usage> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.test_provider(&id)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn list_plugins(s: State<'_, ManagedState>) -> R<sy_types::PluginsOverview> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.list_plugins()).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn toggle_plugin(s: State<'_, ManagedState>, name: String, pipeline: String, enabled: bool) -> R<sy_types::PluginsOverview> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.toggle_plugin(&name, &pipeline, enabled)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn test_plugin(s: State<'_, ManagedState>, name: String, sample_text: String) -> R<sy_types::PluginTestResult> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.test_plugin(&name, &sample_text)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
fn recent_usage(s: State<'_, ManagedState>, limit: usize) -> R<Vec<Usage>> {
    ready_engine(&s)?.engine.queue.recent_usage(limit.min(5000)).map_err(e)
}

#[tauri::command]
fn usage_breakdown(s: State<'_, ManagedState>, days: Option<u32>) -> R<UsageBreakdown> {
    ready_engine(&s)?.engine.usage_breakdown(days).map_err(e)
}

#[tauri::command]
fn pricing_toml(s: State<'_, ManagedState>) -> R<PricingFile> {
    ready_engine(&s)?.engine.pricing_toml().map_err(e)
}

#[tauri::command]
fn save_pricing_toml(s: State<'_, ManagedState>, toml: String) -> R<String> {
    ready_engine(&s)?.engine.save_pricing_toml(&toml).map_err(e)
}

fn parse_export_format(format: &str) -> R<(ExportFormat, &'static str)> {
    match format.trim().to_ascii_lowercase().as_str() {
        "csv" => Ok((ExportFormat::Csv, "csv")),
        "json" => Ok((ExportFormat::Json, "json")),
        other => Err(format!("format d'export invalide : {other} (attendu : csv ou json)")),
    }
}

#[tauri::command]
fn audit(s: State<'_, ManagedState>, limit: usize, offset: Option<usize>) -> R<Vec<EgressRecord>> {
    ready_engine(&s)?.engine.queue.list_egress_paged(limit.min(5000), offset.unwrap_or(0)).map_err(e)
}

#[tauri::command]
async fn export_audit(app: AppHandle, s: State<'_, ManagedState>, format: String, limit: Option<usize>) -> R<Option<String>> {
    let (fmt, ext) = parse_export_format(&format)?;
    let eng = ready_engine(&s)?.engine;
    let lim = limit.unwrap_or(5000).clamp(1, 50_000);
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("Exporter le journal d'audit")
        .set_file_name(format!("synapse-audit.{ext}"))
        .add_filter(ext.to_ascii_uppercase(), &[ext])
        .save_file(move |file| {
            let path = file.and_then(|fp| fp.into_path().ok());
            let _ = tx.send(path);
        });
    let Some(path) = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(None)).await.map_err(e)? else {
        return Ok(None);
    };
    let dest = path.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || eng.export_audit_to(&path, fmt, lim)).await.map_err(e)?.map_err(e)?;
    Ok(Some(dest))
}

#[tauri::command]
async fn export_usage(app: AppHandle, s: State<'_, ManagedState>, format: String, limit: Option<usize>) -> R<Option<String>> {
    let (fmt, ext) = parse_export_format(&format)?;
    let eng = ready_engine(&s)?.engine;
    let lim = limit.unwrap_or(5000).clamp(1, 50_000);
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("Exporter l'usage LLM")
        .set_file_name(format!("synapse-usage.{ext}"))
        .add_filter(ext.to_ascii_uppercase(), &[ext])
        .save_file(move |file| {
            let path = file.and_then(|fp| fp.into_path().ok());
            let _ = tx.send(path);
        });
    let Some(path) = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(None)).await.map_err(e)? else {
        return Ok(None);
    };
    let dest = path.to_string_lossy().into_owned();
    tauri::async_runtime::spawn_blocking(move || eng.export_usage_to(&path, fmt, lim)).await.map_err(e)?.map_err(e)?;
    Ok(Some(dest))
}

#[tauri::command]
fn diagnostic_bundle(s: State<'_, ManagedState>) -> R<serde_json::Value> {
    Ok(ready_engine(&s)?.engine.diagnostic_bundle())
}

#[tauri::command]
async fn lint(s: State<'_, ManagedState>, vault: String) -> R<sy_garden::LintReport> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.lint(&vault)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn garden(s: State<'_, ManagedState>, vault: String) -> R<usize> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.garden(&vault)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
async fn search_notes(
    s: State<'_, ManagedState>,
    query: String,
    vault: Option<String>,
    limit: Option<usize>,
) -> R<Vec<sy_queue::SearchHit>> {
    let eng = ready_engine(&s)?.engine;
    let lim = limit.unwrap_or(10).clamp(1, 100);
    tauri::async_runtime::spawn_blocking(move || eng.search(&query, vault.as_deref(), lim)).await.map_err(e)?.map_err(e)
}

/// Recherche avec le mode réellement utilisé (hybride ou plein texte), pour l'écran Recherche.
#[tauri::command]
async fn search_notes_report(
    s: State<'_, ManagedState>,
    query: String,
    vault: Option<String>,
    limit: Option<usize>,
) -> R<sy_queue::SearchReport> {
    let eng = ready_engine(&s)?.engine;
    let lim = limit.unwrap_or(10).clamp(1, 100);
    tauri::async_runtime::spawn_blocking(move || eng.search_report(&query, vault.as_deref(), lim)).await.map_err(e)?.map_err(e)
}

/// Ouvre une note trouvée par la recherche (coffre + chemin relatif). Le moteur
/// vérifie que la note existe dans la jail du coffre ; schéma `obsidian://` seul.
#[tauri::command]
fn open_note(app: AppHandle, s: State<'_, ManagedState>, vault: String, path: String) -> R<()> {
    let url = ready_engine(&s)?.engine.obsidian_url_for_note(&vault, &path).map_err(e)?;
    if !url.starts_with("obsidian://open?") {
        return Err("URL Obsidian invalide".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(e)
}

/// Lit le contenu Markdown brut d'une note du coffre (lecture seule, bornée par la jail).
#[tauri::command]
async fn read_note(s: State<'_, ManagedState>, vault: String, path: String) -> R<String> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.read_note(&vault, &path)).await.map_err(e)?.map_err(e)
}

/// Capture Web opt-in (`app.allow_url_fetch = true`, HTTPS uniquement, auditée).
#[tauri::command]
async fn clip_url(s: State<'_, ManagedState>, url: String, vault: Option<String>) -> R<sy_types::Job> {
    let eng = ready_engine(&s)?.engine;
    let (j, _) = tauri::async_runtime::spawn_blocking(move || eng.clip_url(&url, vault.as_deref())).await.map_err(e)?.map_err(e)?;
    Ok(j)
}

/// Active ou désactive la capture Web opt-in (`app.allow_url_fetch`).
#[tauri::command]
fn set_allow_url_fetch(s: State<'_, ManagedState>, enabled: bool) -> R<bool> {
    ready_engine(&s)?.engine.set_allow_url_fetch(enabled).map_err(e)
}

/// Règle le modèle d'embeddings local de la recherche hybride (`None` ou vide : plein texte seul).
#[tauri::command]
fn set_embed_model(s: State<'_, ManagedState>, model: Option<String>) -> R<Option<String>> {
    ready_engine(&s)?.engine.set_embed_model(model.as_deref()).map_err(e)
}

/// Sauvegarde Git des coffres (`git_backup = true`, ou un coffre précis), avec synchro distante optionnelle.
#[tauri::command]
async fn backup_vaults(s: State<'_, ManagedState>, vault: Option<String>, push: Option<bool>) -> R<Vec<sy_engine::backup::VaultBackup>> {
    let eng = ready_engine(&s)?.engine;
    let do_push = push.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || eng.backup(vault.as_deref(), do_push)).await.map_err(e)?.map_err(e)
}

/// Exporte le profil courant (validé sans secret) vers un fichier `.toml` choisi par l'utilisateur.
#[tauri::command]
async fn export_profile(app: AppHandle, s: State<'_, ManagedState>) -> R<Option<String>> {
    let eng = ready_engine(&s)?.engine;
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog()
        .file()
        .set_title("Exporter le profil Synapse (sans secrets)")
        .set_file_name("synapse-profile.toml")
        .add_filter("Profil Synapse (TOML)", &["toml"])
        .save_file(move |file| {
            let path = file.and_then(|fp| fp.into_path().ok());
            let _ = tx.send(path);
        });
    let Some(path) = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(None)).await.map_err(e)? else {
        return Ok(None);
    };
    let out_path = path.clone();
    tauri::async_runtime::spawn_blocking(move || eng.profile().save(&path)).await.map_err(e)?.map_err(e)?;
    Ok(Some(out_path.to_string_lossy().into_owned()))
}

/// Importe un profil `.toml` choisi par l'utilisateur (validé avant application).
#[tauri::command]
async fn import_profile(app: AppHandle, s: State<'_, ManagedState>) -> R<Option<String>> {
    let app_state = ready_engine(&s)?;
    let (tx, rx) = std::sync::mpsc::channel();
    app.dialog().file().set_title("Importer un profil Synapse (TOML)").add_filter("Profil Synapse (TOML)", &["toml"]).pick_file(
        move |file| {
            let path = file.and_then(|fp| fp.into_path().ok());
            let _ = tx.send(path);
        },
    );
    let Some(path) = tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(None)).await.map_err(e)? else {
        return Ok(None);
    };
    let p_clone = path.clone();
    let imported = tauri::async_runtime::spawn_blocking(move || Profile::load(&p_clone)).await.map_err(e)?.map_err(e)?;
    let app_cfg = imported.app.clone();
    app_state.engine.set_profile(imported).map_err(e)?;
    sync_global_shortcuts(&app, &app_cfg);
    restart_daemon(&app_state)?;
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
async fn reindex_notes(s: State<'_, ManagedState>, vault: Option<String>) -> R<usize> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || eng.reindex(vault.as_deref())).await.map_err(e)?.map_err(e)
}

/// Graphe réel des coffres pour le Cortex (Option A : notes, dossiers, vrais wikilinks).
#[tauri::command]
async fn cortex_graph(s: State<'_, ManagedState>, max_nodes: Option<usize>) -> R<sy_engine::CortexGraphData> {
    let eng = ready_engine(&s)?.engine;
    let cap = max_nodes.unwrap_or(260).clamp(24, 1500);
    tauri::async_runtime::spawn_blocking(move || eng.cortex_graph(cap)).await.map_err(e)?.map_err(e)
}

#[tauri::command]
fn route_test(s: State<'_, ManagedState>, name: String, content: String) -> R<sy_route::RouteDecision> {
    ready_engine(&s)?.engine.route_test(&name, &content, None).map_err(e)
}

fn questionnaire_of(s: &AppState) -> R<Questionnaire> {
    Questionnaire::load(Some(&s.engine.paths.user_presets()), Some(&s.engine.presets_dir)).map_err(e)
}

#[tauri::command]
fn questionnaire(s: State<'_, ManagedState>) -> R<Vec<sy_onboarding::Question>> {
    let app = ready_engine(&s)?;
    Ok(questionnaire_of(&app)?.questions)
}

/// Détecte un éventuel profil `agent-brain` (~/.config/agent-brain/profile.conf) pour pré-remplir l'onboarding.
#[tauri::command]
fn detect_agent_brain() -> Option<sy_types::BrainImportPreview> {
    sy_onboarding::detect_agent_brain(None)
}

/// Construit et enregistre le profil ; renvoie le contenu de CUSTOM_NEEDS.md s'il y a lieu.
#[tauri::command]
fn finish_onboarding(s: State<'_, ManagedState>, answers: BTreeMap<String, Answer>, from_brain: Option<bool>) -> R<Option<String>> {
    let app = ready_engine(&s)?;
    let q = questionnaire_of(&app)?;
    let cur = app.engine.profile();
    let base = (!cur.vaults.is_empty()).then_some(&cur);
    let mut p = q.build_profile_with_user(Some(&app.engine.paths.user_presets()), &answers, &app.engine.presets_dir, base).map_err(e)?;
    if from_brain.unwrap_or(false) {
        if let Some(pv) = sy_onboarding::detect_agent_brain(None) {
            sy_onboarding::apply_brain_preview(&mut p, &pv).map_err(e)?;
        }
    }
    sy_onboarding::detect_folders(&mut p);
    app.engine.install_onboarding_profile(p.clone(), &cur).map_err(e)?;
    restart_daemon(&app)?;
    if let Some(Answer::Free(need)) = answers.get(sy_onboarding::CUSTOM_NEEDS_ID) {
        if !need.trim().is_empty() {
            let docs = sy_onboarding::extending_index(&app.engine.presets_dir.join("../docs/extending"));
            let md = sy_onboarding::custom_needs_md(need, &p, &docs);
            sy_onboarding::write_custom_needs(&app.engine.paths.config_dir.join("CUSTOM_NEEDS.md"), &md).map_err(e)?;
            return Ok(Some(md));
        }
    }
    Ok(None)
}

/// Presets d'usage (règles préfaites) et leur état par rapport au profil courant.
#[tauri::command]
async fn list_presets(s: State<'_, ManagedState>) -> R<Vec<sy_types::PresetInfo>> {
    let eng = ready_engine(&s)?.engine;
    tauri::async_runtime::spawn_blocking(move || {
        sy_onboarding::list_usage_presets_with_user(Some(&eng.paths.user_presets()), &eng.presets_dir, &eng.profile())
    })
    .await
    .map_err(e)?
    .map_err(e)
}

/// Ce que l'ajout d'un preset changerait (aucune écriture).
#[tauri::command]
fn preview_preset(s: State<'_, ManagedState>, id: String) -> R<sy_types::PresetDiff> {
    let eng = ready_engine(&s)?.engine;
    sy_onboarding::preview_usage_preset_with_user(Some(&eng.paths.user_presets()), &eng.presets_dir, &eng.profile(), &id).map_err(e)
}

/// Ajoute un preset au profil (idempotent, n'écrase rien) ; `sy-engine` écrit le profil sous CAS.
#[tauri::command]
fn apply_preset(s: State<'_, ManagedState>, id: String) -> R<sy_types::PresetDiff> {
    let app = ready_engine(&s)?;
    let diff = app.engine.apply_usage_preset(&id).map_err(e)?;
    if !diff.is_empty() {
        restart_daemon(&app)?;
    }
    Ok(diff)
}

// ------------------------------------------------------------------ démarrage

const NOTIF_MIN_INTERVAL: Duration = Duration::from_secs(30);

/// Indique si une notification peut être envoyée sans soustraire sur `Instant` (SY-100).
fn should_notify(last: Option<Instant>, now: Instant, min_interval: Duration) -> bool {
    match last {
        None => true,
        Some(prev) => now.saturating_duration_since(prev) > min_interval,
    }
}

/// Synchronise les raccourcis globaux OS avec la configuration `app` courante (SY-104).
fn sync_global_shortcuts(app: &AppHandle, cfg: &sy_config::AppCfg) {
    let _ = app.global_shortcut().unregister_all();
    // Raccourcis globaux OS : opt-in uniquement (ne détourne pas ⌘⇧P de VS Code / Obsidian).
    for raw in [&cfg.global_pause_shortcut, &cfg.quick_capture_shortcut].into_iter().flatten() {
        if let Ok(sc) = raw.parse::<Shortcut>() {
            let _ = app.global_shortcut().register(sc);
        }
    }
}

/// Utilise les ressources du paquet, puis les données embarquées. Seul le développement consulte le dépôt.
fn presets_dir(app: &AppHandle) -> std::io::Result<PathBuf> {
    let path = match app.path().resource_dir() {
        Ok(root) => root.join("presets"),
        Err(_) => std::env::current_exe()?.with_file_name("presets"),
    };
    if cfg!(debug_assertions) && !path.join("questionnaire.yaml").is_file() {
        return Ok(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets"));
    }
    Ok(path)
}

pub(crate) fn toggle_pause(engine: &Engine) {
    let paused = engine.queue.is_paused(&PauseScope::Global).unwrap_or(false);
    let _ = engine.set_pause(PauseScope::Global, !paused);
}

/// Événements du cœur → UI, et notifications natives discrètes (au plus une toutes les 30 s).
fn bridge_events(app: AppHandle, engine: Arc<Engine>, tray: tray::TrayRefresh) {
    let rx = engine.subscribe();
    std::thread::spawn(move || {
        let mut last_notif: Option<Instant> = None;
        // Échecs non annoncés (limite de 30 s) : cumulés, annoncés « (+N autres) » au prochain envoi.
        let mut suppressed: usize = 0;
        for ev in rx {
            let is_failure = matches!(&ev, Event::JobUpdated { job } if job.state == JobState::Failed && job.acked_at.is_none());
            let notif = match &ev {
                Event::JobUpdated { job } if job.state == JobState::NeedsReview => Some(format!("À revoir : {}", job.source.name)),
                Event::JobUpdated { job } if job.state == JobState::WaitingBudget => {
                    Some("Budget atteint : les jobs attendent".to_string())
                }
                Event::JobUpdated { job } if job.state == JobState::Failed && job.acked_at.is_none() => {
                    Some(format!("Échec : {}", job.source.name))
                }
                _ => None,
            };
            if let Some(mut body) = notif {
                let now = Instant::now();
                if should_notify(last_notif, now, NOTIF_MIN_INTERVAL) {
                    last_notif = Some(now);
                    if is_failure && suppressed > 0 {
                        body = format!("{body} (+{suppressed} autres)");
                    }
                    if is_failure {
                        suppressed = 0;
                    }
                    let _ = app.notification().builder().title("Synapse").body(body).show();
                } else if is_failure {
                    suppressed += 1;
                }
            }
            // Tray : rafraîchi par événement (fusionné côté fil dédié), jamais par sondage.
            if matches!(
                ev,
                Event::JobUpdated { .. } | Event::UsageRecorded { .. } | Event::PauseChanged { .. } | Event::SystemChanged { .. }
            ) {
                tray.request();
            }
            let _ = app.emit("sy-event", ev);
        }
    });
}

fn attach_runtime(app: &AppHandle, engine: Arc<Engine>) -> R<AppState> {
    let refresh = tray::install(app, engine.clone()).map_err(e)?;
    bridge_events(app.clone(), engine.clone(), refresh);
    let mut daemon = DaemonState::default();
    if !engine.profile().vaults.is_empty() {
        match engine.spawn_daemon() {
            Ok(handle) => daemon.handle = Some(handle),
            Err(error) => {
                let error = format!("démon d'ingestion indisponible : {error}");
                engine.hub.log("error", &error);
                daemon.error = Some(error);
            }
        }
    }
    let thermal = engine.spawn_thermal(Box::new(sy_system::OsProbe::new()));
    sync_global_shortcuts(app, &engine.profile().app);
    updates::spawn_startup_check(app.clone(), engine.clone());
    Ok(AppState { engine, daemon: Arc::new(Mutex::new(daemon)), _thermal: Arc::new(thermal) })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--minimized"])))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, ev| {
                    if ev.state() != ShortcutState::Pressed {
                        return;
                    }
                    let Some(ms) = app.try_state::<ManagedState>() else { return };
                    let Ok(s) = ready_engine(&ms) else { return };
                    let cfg = s.engine.profile().app;
                    if let Some(raw) = cfg.global_pause_shortcut.as_deref() {
                        if raw.parse::<Shortcut>().ok().as_ref() == Some(sc) {
                            toggle_pause(&s.engine);
                            return;
                        }
                    }
                    if let Some(raw) = cfg.quick_capture_shortcut.as_deref() {
                        if raw.parse::<Shortcut>().ok().as_ref() == Some(sc) {
                            tray::show_window(app, Some("drop"));
                        }
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let presets = presets_dir(app.handle())?;
            let secrets: Arc<dyn sy_secrets::SecretStore> = Arc::from(sy_secrets::default_store());
            let boot_state = match AppPaths::resolve() {
                Err(err) => BootState::Recovery(RecoveryCtx {
                    recovery: StartupRecovery {
                        kind: "other".into(),
                        message: err.to_string(),
                        profile_path: String::new(),
                        can_edit_profile: false,
                    },
                    paths: AppPaths::under(&std::env::temp_dir().join("synapse-recovery")),
                    presets,
                    secrets,
                }),
                Ok(paths) => match boot_engine(paths.clone(), presets.clone(), secrets.clone()) {
                    Ok(engine) => match attach_runtime(app.handle(), engine) {
                        Ok(state) => BootState::Ready(state),
                        Err(message) => BootState::Recovery(RecoveryCtx {
                            recovery: StartupRecovery {
                                kind: "other".into(),
                                message,
                                profile_path: paths.profile().display().to_string(),
                                can_edit_profile: false,
                            },
                            paths,
                            presets,
                            secrets,
                        }),
                    },
                    Err(recovery) => BootState::Recovery(RecoveryCtx { recovery, paths, presets, secrets }),
                },
            };
            let show_main = matches!(boot_state, BootState::Recovery(_)) || !starts_minimized(std::env::args());
            app.manage(ManagedState::new(boot_state));
            if show_main {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            Ok(())
        })
        .on_window_event(|w, ev| {
            // Fermer la fenêtre garde l'app dans le tray lorsque le moteur est actif ;
            // en mode récupération (sans tray), laisser la fermeture terminer l'app.
            if let tauri::WindowEvent::CloseRequested { api, .. } = ev {
                let is_ready = w
                    .app_handle()
                    .try_state::<ManagedState>()
                    .is_some_and(|s| matches!(&*s.state.read().unwrap_or_else(|p| p.into_inner()), BootState::Ready(_)));
                if is_ready {
                    let _ = w.hide();
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            recovery_status,
            read_raw_profile,
            repair_profile,
            status,
            list_jobs,
            list_jobs_by_states,
            job_location,
            submit_paths,
            pick_files,
            pick_folder,
            pick_folder_files,
            submit_text,
            preview,
            plan_of,
            prompt_of,
            review_snapshot,
            review_target,
            approve,
            reject,
            send_to_inbox,
            preview_edited,
            batch_review,
            retry,
            retry_failed,
            ack_jobs,
            list_open_failures,
            mark_notifications_seen,
            cancel,
            purge,
            history,
            history_diff,
            open_in_obsidian,
            set_priority,
            undo_job,
            undo_hours,
            set_pause,
            toggle_provider,
            thermal_status,
            set_thermal_mode,
            explain_route,
            detect_llms,
            scan_vault_path,
            get_profile,
            save_profile,
            profile_json,
            save_profile_json,
            detect_vaults,
            vaults_health,
            add_vaults,
            rename_vault,
            remove_vault,
            set_secret,
            delete_secret,
            confirm_secret_binding,
            remove_provider,
            test_provider,
            list_plugins,
            toggle_plugin,
            test_plugin,
            recent_usage,
            usage_breakdown,
            pricing_toml,
            save_pricing_toml,
            audit,
            export_audit,
            export_usage,
            diagnostic_bundle,
            lint,
            garden,
            search_notes,
            search_notes_report,
            open_note,
            read_note,
            clip_url,
            set_allow_url_fetch,
            set_embed_model,
            cli::cli_status,
            cli::install_cli,
            updates::check_for_update,
            updates::install_update,
            updates::set_auto_updates,
            backup_vaults,
            export_profile,
            import_profile,
            reindex_notes,
            cortex_graph,
            route_test,
            questionnaire,
            detect_agent_brain,
            finish_onboarding,
            list_presets,
            preview_preset,
            apply_preset,
            set_launch_at_login
        ])
        .build(tauri::generate_context!())
        .expect("erreur au lancement de Synapse");

    app.run(|app_handle, event| {
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { has_visible_windows: false, .. } = event {
            tray::show_window(app_handle, None);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = (app_handle, event);
    });
}

#[cfg(test)]
mod tests {
    #![allow(clippy::disallowed_methods)]

    use super::*;
    use std::fs;
    use sy_secrets::MemoryStore;
    use tempfile::TempDir;

    fn test_presets() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets")
    }

    fn mem_secrets() -> Arc<dyn sy_secrets::SecretStore> {
        Arc::new(MemoryStore::default())
    }

    fn valid_profile_toml(vault_dir: &Path) -> String {
        format!(
            "version = 2\n\
             [[vaults]]\n\
             id = \"main\"\n\
             path = '{}'\n\
             policy = \"review\"\n\
             git_backup = true\n",
            vault_dir.display()
        )
    }

    #[test]
    fn sy40_boot_malformed_toml_and_repair_preserves_backup() {
        let dir = TempDir::new().unwrap();
        let vault_dir = dir.path().join("vault");
        fs::create_dir_all(&vault_dir).unwrap();
        let paths = AppPaths::under(dir.path());
        paths.ensure().unwrap();

        let broken = "version = 2\n[[vaults\nid = \"oops\n";
        fs::write(paths.profile(), broken).unwrap();

        let rec = match boot_engine(paths.clone(), test_presets(), mem_secrets()) {
            Ok(_) => panic!("malformed TOML must trigger recovery"),
            Err(r) => r,
        };
        assert_eq!(rec.kind, "profile_parse");
        assert!(rec.can_edit_profile);
        assert_eq!(rec.profile_path, paths.profile().display().to_string());
        // Le fichier d'origine ne doit jamais être altéré par `boot_engine`.
        assert_eq!(fs::read_to_string(paths.profile()).unwrap(), broken);

        // `ManagedState` en mode récupération expose le profil brut et bloque les commandes normales.
        let managed = ManagedState::new(BootState::Recovery(RecoveryCtx {
            recovery: rec.clone(),
            paths: paths.clone(),
            presets: test_presets(),
            secrets: mem_secrets(),
        }));
        assert_eq!(read_raw_profile_from(&managed).unwrap(), broken);
        let guard_err = ready_engine(&managed).err().expect("ready_engine must fail in recovery mode");
        assert!(guard_err.contains("profile_parse"), "unexpected guard error: {guard_err}");

        // Réparation : crée une sauvegarde `.bak.` contenant exactement l'original et ouvre `Engine`.
        let fixed = valid_profile_toml(&vault_dir);
        let (engine, backup) = repair_profile_on_disk(&paths, &test_presets(), mem_secrets(), &fixed).unwrap();
        let backup_path = backup.expect("backup path must be created");
        assert!(backup_path.file_name().unwrap().to_str().unwrap().contains(".bak."));
        assert_eq!(fs::read_to_string(&backup_path).unwrap(), broken);
        assert!(engine.profile().vault("main").is_some());

        // Une nouvelle ouverture après réparation réussit sans mode récupération.
        let reopened = boot_engine(paths, test_presets(), mem_secrets()).expect("boot after repair must succeed");
        assert!(reopened.profile().vault("main").is_some());
    }

    #[test]
    fn sy40_boot_profile_validate_error_and_repair() {
        let dir = TempDir::new().unwrap();
        let vault_dir = dir.path().join("vault");
        fs::create_dir_all(&vault_dir).unwrap();
        let paths = AppPaths::under(dir.path());
        paths.ensure().unwrap();

        // TOML syntaxiquement valide, mais refusé par `Profile::validate()` (`auto_threshold > 1.0`).
        let invalid = format!(
            "version = 2\n\
             [[vaults]]\n\
             id = \"main\"\n\
             path = '{}'\n\
             auto_threshold = 2.5\n",
            vault_dir.display()
        );
        fs::write(paths.profile(), &invalid).unwrap();

        let rec = match boot_engine(paths.clone(), test_presets(), mem_secrets()) {
            Ok(_) => panic!("invalid profile must trigger recovery"),
            Err(r) => r,
        };
        assert_eq!(rec.kind, "profile_validate");
        assert!(rec.can_edit_profile);
        assert_eq!(fs::read_to_string(paths.profile()).unwrap(), invalid);

        let fixed = valid_profile_toml(&vault_dir);
        let (engine, backup) = repair_profile_on_disk(&paths, &test_presets(), mem_secrets(), &fixed).unwrap();
        assert!(backup.is_some());
        assert_eq!(fs::read_to_string(backup.unwrap()).unwrap(), invalid);
        assert!(engine.profile().vault("main").is_some());
    }

    #[test]
    fn sy40_boot_corrupt_sqlite_classifies_queue_open() {
        let dir = TempDir::new().unwrap();
        let vault_dir = dir.path().join("vault");
        fs::create_dir_all(&vault_dir).unwrap();
        let paths = AppPaths::under(dir.path());
        paths.ensure().unwrap();
        fs::write(paths.profile(), valid_profile_toml(&vault_dir)).unwrap();
        fs::write(paths.db(), b"not a valid sqlite database header!").unwrap();

        let rec = match boot_engine(paths, test_presets(), mem_secrets()) {
            Ok(_) => panic!("corrupt sqlite db must trigger recovery"),
            Err(r) => r,
        };
        assert_eq!(rec.kind, "queue_open");
        assert!(!rec.can_edit_profile);
    }

    #[test]
    fn sy05_sy13_sy72_submit_drop_backup_and_paged_states_parity() {
        let dir = TempDir::new().unwrap();
        let vault_dir = dir.path().join("vault");
        let drop_dir = dir.path().join("drop");
        let sub_dir = drop_dir.join("folder");
        fs::create_dir_all(&vault_dir).unwrap();
        fs::create_dir_all(&sub_dir).unwrap();
        let note_a = drop_dir.join("a.md");
        let note_b = drop_dir.join("b.md");
        let missing = drop_dir.join("missing.md");
        fs::write(&note_a, "# Note A\nContenu A").unwrap();
        fs::write(&note_b, "# Note B\nContenu B").unwrap();

        let paths = AppPaths::under(dir.path());
        paths.ensure().unwrap();
        fs::write(paths.profile(), valid_profile_toml(&vault_dir)).unwrap();
        let engine = boot_engine(paths, test_presets(), mem_secrets()).unwrap();

        // SY-05 : `submit_drop_paths` retourne un `DropReport` détaillé (ajoutés, doublons, dossiers, refus, troncature).
        let report =
            engine.submit_drop_paths(&[note_a.clone(), note_a.clone(), sub_dir.clone(), missing.clone(), note_b.clone()], Some("main"), 4);
        assert_eq!(report.added.len(), 1);
        assert_eq!(report.duplicates.len(), 1);
        assert_eq!(report.directories.len(), 1);
        assert_eq!(report.rejected.len(), 1);
        assert_eq!(report.truncated, 1);

        // SY-72 : `list_states_paged` filtre et pagine correctement.
        let (j2, _) = engine.submit_file(&note_b, SourceKind::Drop, Some("main")).unwrap();
        engine.cancel(&j2.id).unwrap();
        let queued = engine.queue.list_states_paged(&[JobState::Queued], 10, 0).unwrap();
        assert_eq!(queued.len(), 1);
        let cancelled = engine.queue.list_states_paged(&[JobState::Cancelled], 10, 0).unwrap();
        assert_eq!(cancelled.len(), 1);
        assert_eq!(cancelled[0].id, j2.id);
        let both_page1 = engine.queue.list_states_paged(&[JobState::Queued, JobState::Cancelled], 1, 0).unwrap();
        let both_page2 = engine.queue.list_states_paged(&[JobState::Queued, JobState::Cancelled], 1, 1).unwrap();
        assert_eq!(both_page1.len(), 1);
        assert_eq!(both_page2.len(), 1);
        assert_ne!(both_page1[0].id, both_page2[0].id);

        // SY-13 : `backup(None, false)` renvoie `Vec<VaultBackup>` structuré en mode local seul (`pushed == None`).
        let backups = engine.backup(None, false).unwrap();
        assert_eq!(backups.len(), 1);
        assert_eq!(backups[0].vault, "main");
        assert!(backups[0].skipped_no_repo);
        assert_eq!(backups[0].pushed, None);

        // SY-07 : `diagnostic_bundle` retourne un JSON valide.
        let bundle = engine.diagnostic_bundle();
        assert!(bundle.get("version").is_some());
        assert!(bundle.get("counts").is_some());
    }

    #[test]
    fn sy14_profile_save_daemon_consistency_and_explicit_errors() {
        let dir = TempDir::new().unwrap();
        let vault_dir = dir.path().join("vault");
        let good_watch = dir.path().join("watch_good");
        let bad_watch = dir.path().join("watch_missing");
        fs::create_dir_all(&vault_dir).unwrap();
        fs::create_dir_all(&good_watch).unwrap();

        let paths = AppPaths::under(dir.path());
        paths.ensure().unwrap();
        fs::write(paths.profile(), valid_profile_toml(&vault_dir)).unwrap();
        let engine = boot_engine(paths.clone(), test_presets(), mem_secrets()).unwrap();
        let thermal = engine.spawn_thermal(Box::new(sy_system::OsProbe::new()));
        let app_state =
            AppState { engine: engine.clone(), daemon: Arc::new(Mutex::new(DaemonState::default())), _thermal: Arc::new(thermal) };

        // 1. Conflit fatal de `daemon.lock` : un autre démon tient le verrou.
        let competing_engine = boot_engine(paths.clone(), test_presets(), mem_secrets()).unwrap();
        let competing_handle = competing_engine.spawn_daemon().unwrap();

        let mk_watcher = |id: &str, path: &Path| sy_config::WatcherCfg {
            id: id.into(),
            path: path.display().to_string(),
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
        };

        let mut p_with_watchers = engine.profile();
        p_with_watchers.watchers.push(mk_watcher("good", &good_watch));
        p_with_watchers.watchers.push(mk_watcher("bad", &bad_watch));
        engine.set_profile(p_with_watchers).unwrap();

        let err = restart_daemon(&app_state).expect_err("competing daemon.lock must fail restart_daemon");
        assert!(err.contains("profil enregistré"), "error must state profile was saved: {err}");
        assert!(err.contains("rechargement de la surveillance échoué"), "error must state surveillance reload failed: {err}");

        // Cohérence : `profile.toml` sur disque == `engine.profile()`, et `status_of` expose l'erreur du démon.
        let disk_profile = Profile::load(&paths.profile()).unwrap();
        assert_eq!(disk_profile.watchers.len(), 2);
        assert_eq!(engine.profile().watchers.len(), 2);
        let st = status_of(&app_state).unwrap();
        assert!(st.profile_errors.iter().any(|m| m.contains("démon d'ingestion")));
        assert!(st.worker_error.as_deref().is_some_and(|m| m.contains("démon d'ingestion")));

        // 2. Libération de `daemon.lock` : démarrage partiel (SY-04) — watcher sain actif, watcher cassé dans `watcher_errors`.
        drop(competing_handle);
        restart_daemon(&app_state).unwrap();
        let st_partial = status_of(&app_state).unwrap();
        assert!(!st_partial.profile_errors.iter().any(|m| m.contains("démon d'ingestion")));
        assert!(st_partial.watcher_errors.contains_key("bad"), "missing dir must be in watcher_errors");
        assert!(!st_partial.watcher_errors.contains_key("good"), "healthy dir must not be in watcher_errors");
        {
            let daemon = app_state.daemon.lock().unwrap();
            let active = daemon.handle.as_ref().unwrap().active_watchers();
            assert!(active.iter().any(|(id, _)| id == "good"));
        }

        // 3. Correction de la source cassée : `reload_watchers` nettoie `watcher_errors` et active les deux sources.
        fs::create_dir_all(&bad_watch).unwrap();
        let mut p_fixed = engine.profile();
        p_fixed.watchers.retain(|w| w.id == "good");
        p_fixed.watchers.push(mk_watcher("bad_fixed", &bad_watch));
        engine.set_profile(p_fixed).unwrap();
        restart_daemon(&app_state).unwrap();
        let st_clean = status_of(&app_state).unwrap();
        assert!(st_clean.watcher_errors.is_empty(), "watcher_errors must clear after fix: {:?}", st_clean.watcher_errors);
        {
            let daemon = app_state.daemon.lock().unwrap();
            let active = daemon.handle.as_ref().unwrap().active_watchers();
            assert_eq!(active.len(), 2);
        }
    }

    #[test]
    fn sy100_should_notify_starts_from_none_without_underflow() {
        let now = Instant::now();
        assert!(should_notify(None, now, NOTIF_MIN_INTERVAL));
        assert!(!should_notify(Some(now), now, NOTIF_MIN_INTERVAL));
        assert!(!should_notify(Some(now), now + NOTIF_MIN_INTERVAL, NOTIF_MIN_INTERVAL));
        assert!(should_notify(Some(now), now + NOTIF_MIN_INTERVAL + Duration::from_secs(1), NOTIF_MIN_INTERVAL));
    }

    #[test]
    fn sy106_concurrent_repair_rejected() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Barrier;

        let dir = TempDir::new().unwrap();
        let vault_dir = dir.path().join("vault");
        fs::create_dir_all(&vault_dir).unwrap();
        let paths = AppPaths::under(dir.path());
        paths.ensure().unwrap();
        fs::write(paths.profile(), "version = 2\n[[vaults\n").unwrap();

        let managed = Arc::new(ManagedState::new(BootState::Recovery(RecoveryCtx {
            recovery: StartupRecovery {
                kind: "profile_parse".into(),
                message: "broken".into(),
                profile_path: paths.profile().display().to_string(),
                can_edit_profile: true,
            },
            paths: paths.clone(),
            presets: test_presets(),
            secrets: mem_secrets(),
        })));
        let fixed = valid_profile_toml(&vault_dir);
        let entered = Arc::new(Barrier::new(2));
        let release = Arc::new(Barrier::new(2));
        let attach_calls = Arc::new(AtomicUsize::new(0));

        let m1 = managed.clone();
        let f1 = fixed.clone();
        let e1 = entered.clone();
        let r1 = release.clone();
        let c1 = attach_calls.clone();
        let t1 = std::thread::spawn(move || {
            run_repair(&m1, &f1, move |engine| {
                c1.fetch_add(1, Ordering::SeqCst);
                e1.wait();
                r1.wait();
                let thermal = engine.spawn_thermal(Box::new(sy_system::OsProbe::new()));
                Ok(AppState { engine, daemon: Arc::new(Mutex::new(DaemonState::default())), _thermal: Arc::new(thermal) })
            })
        });

        // Attend que le premier appel ait acquis `repair_lock` et atteint `attach`.
        entered.wait();

        // Un appel concurrent pendant la réparation est immédiatement rejeté sans entrer dans `attach`.
        let err = run_repair(&managed, &fixed, |_| {
            attach_calls.fetch_add(1, Ordering::SeqCst);
            Err("ne doit jamais être appelé".into())
        })
        .expect_err("concurrent repair must fail immediately");
        assert!(err.contains("réparation déjà en cours"), "unexpected error: {err}");

        release.wait();
        t1.join().unwrap().expect("first repair must succeed");
        assert_eq!(attach_calls.load(Ordering::SeqCst), 1);
        assert!(ready_engine(&managed).is_ok());

        // Une fois `Ready`, un nouvel appel est rejeté comme déjà démarré.
        let err2 = run_repair(&managed, &fixed, |_| unreachable!()).expect_err("repair after ready must fail");
        assert!(err2.contains("déjà démarrée"), "unexpected error: {err2}");
    }

    #[test]
    fn starts_minimized_parses_cli_flag() {
        assert!(!starts_minimized(["synapse"]));
        assert!(!starts_minimized(["synapse", "--profile", "/tmp/p"]));
        assert!(starts_minimized(["synapse", "--minimized"]));
        assert!(starts_minimized(["synapse", "--verbose", "--minimized"]));
    }
}
