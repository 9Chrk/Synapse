//! Commandes IPC de la CLI `sy` embarquée (T-002) : état et installation en un clic.
//! Toute l'écriture disque est déléguée à `sy_agents::cli_install` (aucun shell).

use std::path::PathBuf;
use sy_agents::cli_install;
use sy_types::CliInstallStatus;

/// Binaire `sy` du bundle (à côté de l'exécutable de l'app), s'il existe.
fn bundled() -> Option<PathBuf> {
    std::env::current_exe().ok().and_then(|exe| cli_install::bundled_cli(&exe))
}

/// Emplacement cible `~/.local/bin/sy`.
fn target() -> Result<PathBuf, String> {
    cli_install::user_home().map(|h| cli_install::default_target(&h)).map_err(|x| x.to_string())
}

/// État de la CLI : installée, à jour, dans le `PATH`.
#[tauri::command]
pub async fn cli_status() -> Result<CliInstallStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let path = std::env::var_os("PATH");
        Ok(cli_install::cli_status(bundled().as_deref(), &target()?, path.as_deref()))
    })
    .await
    .map_err(|x| x.to_string())?
}

/// Installe ou met à jour `~/.local/bin/sy` depuis le binaire embarqué.
#[tauri::command]
pub async fn install_cli() -> Result<CliInstallStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let src = bundled().ok_or("ce build de l'app n'embarque pas la CLI sy (développement : just cli)")?;
        let path = std::env::var_os("PATH");
        cli_install::install_cli(&src, &target()?, path.as_deref()).map_err(|x| x.to_string())
    })
    .await
    .map_err(|x| x.to_string())?
}
