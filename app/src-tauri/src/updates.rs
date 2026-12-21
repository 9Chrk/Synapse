//! Commandes IPC des mises à jour (T-003, ADR 0009). Le front ne fournit **jamais** d'URL :
//! il demande « vérifier » ou « installer » ; tout le reste (endpoint figé, liste blanche,
//! signature minisign, audit) est côté Rust (`sy_engine::updates`).

use crate::{ready_engine, ManagedState};
use std::sync::Arc;
use std::time::Duration;
use sy_engine::Engine;
use sy_types::UpdateInfo;
use tauri::{AppHandle, Emitter, State};

/// Événement émis quand une nouvelle version est disponible (vérification automatique).
pub const UPDATE_AVAILABLE: &str = "synapse://update-available";

/// Version de l'app en cours d'exécution.
fn current(app: &AppHandle) -> String {
    app.package_info().version.to_string()
}

/// Vérifie la dernière version. `manual` : bouton « Vérifier maintenant » (permis même si
/// `app.updates = false`) ; sinon opt-in et cadence de 12 h.
#[tauri::command]
pub async fn check_for_update(app: AppHandle, s: State<'_, ManagedState>, manual: Option<bool>) -> Result<UpdateInfo, String> {
    let eng = ready_engine(&s)?.engine;
    let version = current(&app);
    let manual = manual.unwrap_or(false);
    tauri::async_runtime::spawn_blocking(move || eng.check_update(&version, manual))
        .await
        .map_err(|x| x.to_string())?
        .map_err(|x| x.to_string())
}

/// Active ou coupe la vérification automatique (`app.updates`).
#[tauri::command]
pub fn set_auto_updates(s: State<'_, ManagedState>, enabled: bool) -> Result<bool, String> {
    ready_engine(&s)?.engine.set_auto_updates(enabled).map_err(|x| x.to_string())
}

/// Ne ferme l’application qu’après remise à l’assistant natif sous macOS ou Windows.
#[tauri::command]
pub async fn install_update(app: AppHandle, s: State<'_, ManagedState>, expected_version: String) -> Result<String, String> {
    let eng = ready_engine(&s)?.engine;
    let version = current(&app);
    let path = tauri::async_runtime::spawn_blocking(move || eng.install_update(&version, &expected_version))
        .await
        .map_err(|x| x.to_string())?
        .map_err(|x| x.to_string())?;
    let shown = path.display().to_string();
    if UpdateInfo::DOWNLOAD_ONLY {
        return Ok(shown);
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(2));
        handle.exit(0);
    });
    Ok(shown)
}

/// Vérification silencieuse 8 s après le démarrage (si `app.updates`), sans jamais lever d'erreur.
pub fn spawn_startup_check(app: AppHandle, engine: Arc<Engine>) {
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(8));
        if !engine.profile().app.updates {
            return;
        }
        match engine.check_update(&current(&app), false) {
            Ok(info) if info.available => {
                let _ = app.emit(UPDATE_AVAILABLE, info);
            }
            Ok(_) => {}
            Err(err) => engine.hub.log("info", format!("vérification des mises à jour impossible : {err}")),
        }
    });
}
