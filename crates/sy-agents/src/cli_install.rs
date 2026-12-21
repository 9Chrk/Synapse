//! Installation en un clic de la CLI `sy` livrée dans le bundle de l'app (T-002).
//!
//! Un lien suit le paquet installé à un emplacement stable. Windows et les montages
//! temporaires nécessitent une copie. L’empreinte de la dernière installation empêche
//! de remplacer le lien ou le binaire d’un autre outil.

mod managed;

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use sy_types::{CliInstallStatus, SyError, SyResult};

/// Nom du binaire selon l'OS (`sy` ou `sy.exe`).
pub fn exe_name() -> String {
    format!("sy{}", std::env::consts::EXE_SUFFIX)
}

/// Binaire `sy` embarqué à côté de l'exécutable de l'app (`Contents/MacOS/sy`, `sy.exe`…).
pub fn bundled_cli(app_exe: &Path) -> Option<PathBuf> {
    let candidate = app_exe.parent()?.join(exe_name());
    candidate.is_file().then_some(candidate)
}

/// Dossier personnel de l'utilisateur (`HOME`, sinon `USERPROFILE` sous Windows).
pub fn user_home() -> SyResult<PathBuf> {
    ["HOME", "USERPROFILE"]
        .iter()
        .find_map(|k| std::env::var_os(k).filter(|v| !v.is_empty()))
        .map(PathBuf::from)
        .ok_or_else(|| SyError::Other("dossier personnel introuvable (HOME / USERPROFILE)".into()))
}

/// Emplacement cible par défaut : `~/.local/bin/sy` (ou `sy.exe`).
pub fn default_target(home: &Path) -> PathBuf {
    home.join(".local").join("bin").join(exe_name())
}

/// Dossier Windows ou commande Unix pour ajouter la cible au PATH sans réécrire celui de l’utilisateur.
pub fn path_hint(target: &Path, path_env: Option<&OsStr>) -> Option<String> {
    let dir = target.parent()?;
    let in_path = path_env.is_some_and(|p| std::env::split_paths(p).any(|entry| entry == dir));
    if in_path {
        return None;
    }
    Some(if cfg!(windows) { dir.display().to_string() } else { "export PATH=\"$HOME/.local/bin:$PATH\"".to_string() })
}

/// Un montage AppImage, un DMG ou un chemin de translocation disparaît à la fermeture.
fn needs_copy(bundled: &Path) -> bool {
    cfg!(windows)
        || (cfg!(target_os = "linux") && std::env::var_os("APPIMAGE").is_some_and(|p| !p.is_empty()))
        || (cfg!(target_os = "macos") && bundled.starts_with("/Volumes"))
        || bundled.iter().any(|part| part.to_string_lossy().starts_with(".mount_") || part == "AppTranslocation")
}

/// État courant de l'installation (lecture seule).
pub fn cli_status(bundled: Option<&Path>, target: &Path, path_env: Option<&OsStr>) -> CliInstallStatus {
    let installed = std::fs::symlink_metadata(target).is_ok();
    let uses_copy = bundled.is_some_and(needs_copy);
    let up_to_date = bundled.is_some_and(|b| installed && managed::matches_bundled(target, b, uses_copy));
    let can_install = bundled.is_some() && !up_to_date && managed::replaceable(target);
    let hint = path_hint(target, path_env);
    let detail = match (bundled, installed, up_to_date) {
        (None, true, _) => "CLI présente ; ce build de l'app n'embarque pas de sy (développement)".into(),
        (None, false, _) => "ce build de l'app n'embarque pas de sy (développement) : `just cli`".into(),
        (Some(_), false, _) if can_install => "CLI non installée".into(),
        (Some(_), false, _) => "emplacement de la CLI indisponible".into(),
        (Some(_), true, true) => "CLI installée et à jour".into(),
        (Some(_), true, false) if can_install => "CLI installée, mise à jour disponible".into(),
        (Some(_), true, false) => "un autre sy est déjà installé à cet emplacement (laissé tel quel)".into(),
    };
    CliInstallStatus {
        installed,
        up_to_date,
        can_install,
        uses_copy,
        in_path: hint.is_none(),
        target_path: target.display().to_string(),
        bundled_path: bundled.map(|b| b.display().to_string()),
        path_hint: hint,
        detail,
    }
}

/// Erreur d'E/S contextualisée.
fn io_err(action: &str, path: &Path, e: std::io::Error) -> SyError {
    SyError::Other(format!("{action} {} : {e}", path.display()))
}

/// Installe (ou met à jour) la CLI à `target`. Idempotent ; refuse de remplacer un `sy`
/// qui n'a pas été posé par l'app.
pub fn install_cli(bundled: &Path, target: &Path, path_env: Option<&OsStr>) -> SyResult<CliInstallStatus> {
    if !bundled.is_file() {
        return Err(SyError::Other(format!("binaire embarqué introuvable : {}", bundled.display())));
    }
    let copy = needs_copy(bundled);
    if !managed::matches_bundled(target, bundled, copy) {
        if !managed::replaceable(target) {
            return Err(SyError::Other(format!(
                "{} existe déjà et n'a pas été installé par Synapse : laissé tel quel (retire-le à la main pour utiliser la CLI de l'app)",
                target.display()
            )));
        }
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).map_err(|e| io_err("création", dir, e))?;
        }
        managed::place(bundled, target, copy).map_err(|e| io_err("installation", target, e))?;
    }
    Ok(cli_status(Some(bundled), target, path_env))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Prépare un faux binaire embarqué et un dossier cible dans un `tempdir`.
    fn fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("app");
        std::fs::create_dir_all(&app).unwrap();
        let bundled = app.join(exe_name());
        std::fs::write(&bundled, b"#!/bin/sh\necho sy\n").unwrap();
        let target = default_target(&dir.path().join("home"));
        (dir, bundled, target)
    }

    #[test]
    fn bundled_cli_is_found_next_to_the_app_executable() {
        let (_d, bundled, _t) = fixture();
        let app_exe = bundled.parent().unwrap().join("Synapse");
        assert_eq!(bundled_cli(&app_exe), Some(bundled.clone()));
        assert_eq!(bundled_cli(Path::new("/nonexistent/Synapse")), None);
    }

    #[test]
    fn install_creates_parents_then_is_idempotent() {
        let (_d, bundled, target) = fixture();
        assert!(!cli_status(Some(&bundled), &target, None).installed);
        let st = install_cli(&bundled, &target, None).unwrap();
        assert!(st.installed && st.up_to_date, "{st:?}");
        let again = install_cli(&bundled, &target, None).unwrap();
        assert_eq!(st, again);
    }

    #[cfg(unix)]
    #[test]
    fn install_creates_a_symlink_and_retargets_an_old_one() {
        let (d, bundled, target) = fixture();
        let old = d.path().join("old-sy");
        std::fs::write(&old, b"old").unwrap();
        install_cli(&old, &target, None).unwrap();
        let before = cli_status(Some(&bundled), &target, None);
        assert!(before.installed && !before.up_to_date);
        assert!(before.detail.contains("mise à jour"), "{}", before.detail);
        install_cli(&bundled, &target, None).unwrap();
        assert_eq!(std::fs::read_link(&target).unwrap(), bundled);
    }

    #[cfg(unix)]
    #[test]
    fn install_never_replaces_a_foreign_binary() {
        let (_d, bundled, target) = fixture();
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, b"cargo-installed sy").unwrap();
        let err = install_cli(&bundled, &target, None).unwrap_err().to_string();
        assert!(err.contains("laissé tel quel"), "{err}");
        assert_eq!(std::fs::read(&target).unwrap(), b"cargo-installed sy");
        assert!(cli_status(Some(&bundled), &target, None).detail.contains("autre sy"));
    }

    /// La commande reste exécutable après la disparition du montage temporaire.
    #[test]
    fn appimage_copy_survives_unmount_and_only_updates_its_own_binary() {
        let (d, bundled, target) = fixture();
        let mount = d.path().join(".mount_Synapse1").join("usr").join("bin");
        std::fs::create_dir_all(&mount).unwrap();
        let source = mount.join(exe_name());
        std::fs::copy(&bundled, &source).unwrap();
        install_cli(&source, &target, None).unwrap();
        assert!(!target.is_symlink());
        std::fs::rename(&source, mount.join("démonté")).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), std::fs::read(&bundled).unwrap());
        std::fs::write(&source, b"version 2").unwrap();
        assert!(install_cli(&source, &target, None).unwrap().up_to_date);
        assert_eq!(std::fs::read(&target).unwrap(), b"version 2");
        std::fs::write(&target, b"autre outil").unwrap();
        assert!(install_cli(&source, &target, None).is_err());
        assert_eq!(std::fs::read(&target).unwrap(), b"autre outil");
    }

    /// Les liens personnels, y compris les liens cassés, ne portent aucune preuve de gestion.
    #[cfg(unix)]
    #[test]
    fn foreign_symlink_is_preserved_even_if_its_destination_is_missing() {
        let (d, bundled, target) = fixture();
        let other = d.path().join("autre-sy");
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&other, &target).unwrap();
        assert!(install_cli(&bundled, &target, None).is_err());
        assert_eq!(std::fs::read_link(&target).unwrap(), other);
    }

    /// La preuve doit toujours correspondre à la dernière installation, même pour un lien.
    #[cfg(unix)]
    #[test]
    fn link_changed_by_user_is_not_replaced() {
        let (d, bundled, target) = fixture();
        install_cli(&bundled, &target, None).unwrap();
        let custom = d.path().join("lien-personnel");
        let user_binary = d.path().join("autre-outil");
        std::os::unix::fs::symlink(&user_binary, &custom).unwrap();
        std::fs::rename(custom, &target).unwrap();
        assert!(!cli_status(Some(&bundled), &target, None).can_install);
        assert!(install_cli(&bundled, &target, None).is_err());
        assert_eq!(std::fs::read_link(target).unwrap(), user_binary);
    }

    /// Aucun fichier auxiliaire personnel ne doit être écrasé par une première installation.
    #[test]
    fn foreign_marker_is_not_a_license_to_overwrite() {
        let (_d, bundled, target) = fixture();
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        let marker = target.with_extension("sy-managed");
        std::fs::write(&marker, b"personnel").unwrap();
        assert!(!cli_status(Some(&bundled), &target, None).can_install);
        assert!(install_cli(&bundled, &target, None).is_err());
        assert_eq!(std::fs::read(marker).unwrap(), b"personnel");
        assert!(!target.exists());
    }

    #[test]
    fn missing_bundled_binary_is_reported_not_installed() {
        let (_d, bundled, target) = fixture();
        let missing = bundled.with_file_name("absent");
        assert!(install_cli(&missing, &target, None).is_err());
        assert!(cli_status(None, &target, None).detail.contains("développement"));
    }

    #[test]
    fn path_hint_only_when_target_dir_is_missing_from_path() {
        let (_d, _b, target) = fixture();
        let dir = target.parent().unwrap();
        let with = std::env::join_paths([Path::new("/usr/bin"), dir]).unwrap();
        assert_eq!(path_hint(&target, Some(&with)), None);
        let without = std::env::join_paths([Path::new("/usr/bin")]).unwrap();
        assert!(path_hint(&target, Some(&without)).is_some());
        assert!(path_hint(&target, None).is_some());
        if cfg!(windows) {
            assert_eq!(path_hint(&target, None).unwrap(), dir.to_string_lossy());
        }
    }
}
