//! Installation en un clic de la CLI `sy` livrée dans le bundle de l'app (T-002).
//!
//! * macOS / Linux : lien symbolique `~/.local/bin/sy` → binaire embarqué, posé de façon
//!   atomique (lien temporaire puis `rename`). Après une mise à jour de l'app, le lien
//!   suit automatiquement la nouvelle version.
//! * Windows : copie atomique de `sy.exe` (copie temporaire puis `rename`), comparée octet
//!   par octet pour l'état « à jour ».
//!
//! Aucun sous-process, aucun shell : uniquement `std::fs`. Un `sy` déjà présent qui n'est
//! ni un lien ni une copie gérée (installé par `cargo install`, Homebrew…) n'est **jamais**
//! remplacé : l'utilisateur garde la main.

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

/// Ligne à copier pour ajouter le dossier cible au `PATH`, ou `None` s'il y figure déjà.
pub fn path_hint(target: &Path, path_env: Option<&OsStr>) -> Option<String> {
    let dir = target.parent()?;
    let in_path = path_env.is_some_and(|p| std::env::split_paths(p).any(|entry| entry == dir));
    if in_path {
        return None;
    }
    Some(if cfg!(windows) {
        format!("setx PATH \"%PATH%;{}\"", dir.display())
    } else {
        "export PATH=\"$HOME/.local/bin:$PATH\"".to_string()
    })
}

/// La cible est-elle déjà le binaire embarqué (lien vers lui, ou copie identique) ?
fn matches_bundled(target: &Path, bundled: &Path) -> bool {
    if let Ok(link) = std::fs::read_link(target) {
        return link == bundled;
    }
    match (std::fs::read(target), std::fs::read(bundled)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Une cible existante peut-elle être remplacée sans risque (lien, ou copie gérée sous Windows) ?
fn replaceable(target: &Path, bundled: &Path) -> bool {
    match std::fs::symlink_metadata(target) {
        Err(_) => true,
        Ok(meta) if meta.file_type().is_symlink() => true,
        Ok(_) => cfg!(windows) && is_managed_copy(target, bundled),
    }
}

/// Sous Windows, une copie gérée porte le même nom de fichier que le binaire embarqué
/// et vit dans le dossier cible : on la reconnaît à son marqueur `.sy-managed`.
fn is_managed_copy(target: &Path, _bundled: &Path) -> bool {
    target.with_extension("sy-managed").is_file()
}

/// État courant de l'installation (lecture seule).
pub fn cli_status(bundled: Option<&Path>, target: &Path, path_env: Option<&OsStr>) -> CliInstallStatus {
    let installed = std::fs::symlink_metadata(target).is_ok();
    let up_to_date = bundled.is_some_and(|b| installed && matches_bundled(target, b));
    let hint = path_hint(target, path_env);
    let detail = match (bundled, installed, up_to_date) {
        (None, true, _) => "CLI présente ; ce build de l'app n'embarque pas de sy (développement)".into(),
        (None, false, _) => "ce build de l'app n'embarque pas de sy (développement) : `just cli`".into(),
        (Some(_), false, _) => "CLI non installée".into(),
        (Some(_), true, true) => "CLI installée, liée à l'app".into(),
        (Some(b), true, false) if replaceable(target, b) => "CLI installée, mise à jour disponible".into(),
        (Some(_), true, false) => "un autre sy est déjà installé à cet emplacement (laissé tel quel)".into(),
    };
    CliInstallStatus {
        installed,
        up_to_date,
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

/// Pose le lien ou la copie de façon atomique : élément temporaire puis `rename`.
fn place(bundled: &Path, target: &Path) -> SyResult<()> {
    let tmp = target.with_extension(format!("tmp.{}", std::process::id()));
    let _ = std::fs::remove_file(&tmp);
    #[cfg(unix)]
    std::os::unix::fs::symlink(bundled, &tmp).map_err(|e| io_err("lien", &tmp, e))?;
    #[cfg(not(unix))]
    {
        std::fs::copy(bundled, &tmp).map_err(|e| io_err("copie", &tmp, e))?;
        std::fs::write(target.with_extension("sy-managed"), b"copie geree par Synapse\n").map_err(|e| io_err("marqueur", target, e))?;
    }
    std::fs::rename(&tmp, target).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        io_err("installation", target, e)
    })
}

/// Installe (ou met à jour) la CLI à `target`. Idempotent ; refuse de remplacer un `sy`
/// qui n'a pas été posé par l'app.
pub fn install_cli(bundled: &Path, target: &Path, path_env: Option<&OsStr>) -> SyResult<CliInstallStatus> {
    if !bundled.is_file() {
        return Err(SyError::Other(format!("binaire embarqué introuvable : {}", bundled.display())));
    }
    if !matches_bundled(target, bundled) {
        if !replaceable(target, bundled) {
            return Err(SyError::Other(format!(
                "{} existe déjà et n'a pas été installé par Synapse : laissé tel quel (retire-le à la main pour utiliser la CLI de l'app)",
                target.display()
            )));
        }
        if let Some(dir) = target.parent() {
            std::fs::create_dir_all(dir).map_err(|e| io_err("création", dir, e))?;
        }
        place(bundled, target)?;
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
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&old, &target).unwrap();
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
    }
}
