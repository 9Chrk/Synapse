//! Remise de l'installeur de mise à jour à l'OS (T-003, ADR 0009).
//!
//! Les octets reçus ont **déjà** été vérifiés (signature minisign) par `sy-llm::update`.
//! Dépôt sans écrasement dans les téléchargements. Sous macOS et Windows, l’assistant
//! du système prend le relais. Une AppImage reste disponible sans lancement automatique.

use crate::cli_install::user_home;
use crate::{run_sandboxed, RunSpec};
use std::path::{Path, PathBuf};
use std::time::Duration;
use sy_types::provider::CancelToken;
use sy_types::{SyError, SyResult};

/// Extensions d'installeur acceptées.
const EXTENSIONS: &[&str] = &[".dmg", ".msi", ".exe", ".AppImage", ".deb", ".rpm"];

/// Nom de fichier sûr : caractères `[A-Za-z0-9._-]`, sans `..`, avec une extension d'installeur.
pub fn safe_installer_name(name: &str) -> SyResult<&str> {
    let ok_chars = !name.is_empty() && name.len() <= 128 && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c));
    if !ok_chars || name.contains("..") || name.starts_with('.') || !EXTENSIONS.iter().any(|e| name.ends_with(e)) {
        return Err(SyError::Other(format!("nom d'installeur refusé : {name:?}")));
    }
    Ok(name)
}

/// Dossier de dépôt : `~/Downloads` s'il existe, sinon le dossier personnel.
pub fn download_dir() -> SyResult<PathBuf> {
    let home = user_home()?;
    let dl = home.join("Downloads");
    Ok(if dl.is_dir() { dl } else { home })
}

/// Publie le téléchargement vérifié sans écraser un fichier ou un lien existant.
pub fn stage_installer(dir: &Path, name: &str, bytes: &[u8]) -> SyResult<PathBuf> {
    use std::io::Write;
    let name = safe_installer_name(name)?;
    let (stem, ext) = name.rsplit_once('.').ok_or_else(|| SyError::Other("extension absente".into()))?;
    let failure = |e| SyError::Other(format!("dépôt de {name} dans {} : {e}", dir.display()));
    let mut tmp = tempfile::NamedTempFile::new_in(dir).map_err(failure)?;
    tmp.write_all(bytes).map_err(failure)?;
    #[cfg(unix)]
    if name.ends_with(".AppImage") {
        use std::os::unix::fs::PermissionsExt;
        tmp.as_file().set_permissions(std::fs::Permissions::from_mode(0o755)).map_err(failure)?;
    }
    tmp.as_file().sync_all().map_err(failure)?;
    for index in 0..1000 {
        let target = if index == 0 { dir.join(name) } else { dir.join(format!("{stem}-{index}.{ext}")) };
        match tmp.persist_noclobber(&target) {
            Ok(_) => return Ok(target),
            Err(e) if e.error.kind() == std::io::ErrorKind::AlreadyExists => tmp = e.file,
            Err(e) => return Err(failure(e.error)),
        }
    }
    Err(SyError::Other("aucun nom libre dans le dossier des téléchargements".into()))
}

/// Programme d'ouverture standard de l'OS.
fn opener() -> &'static str {
    if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer.exe"
    } else {
        "xdg-open"
    }
}

/// Ouvre l'installeur déposé (sans shell, dans le bac à sable de sous-process).
pub fn open_installer(path: &Path) -> SyResult<()> {
    if sy_types::UpdateInfo::DOWNLOAD_ONLY {
        return Err(SyError::Other("le paquet téléchargé doit être ouvert manuellement".into()));
    }
    let out = run_sandboxed(
        RunSpec {
            program: Path::new(opener()),
            args: vec![path.display().to_string()],
            stdin: None,
            extra_env: &["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"],
            timeout: Duration::from_secs(20),
            cwd: None,
        },
        &CancelToken::new(),
    )?;
    // explorer.exe rend un code non nul même en cas de succès : seul le lancement compte sous Windows.
    if out.status != Some(0) && !cfg!(windows) {
        return Err(SyError::Other(format!("ouverture de l'installeur impossible ({}) : {}", opener(), out.stderr.trim())));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Noms acceptés et refusés (traversée, caractères, extension).
    #[test]
    fn installer_names_are_strictly_checked() {
        for ok in ["Synapse_1.0.0_universal.dmg", "Synapse_1.0.0_x64_en-US.msi", "synapse_1.0.0_amd64.AppImage"] {
            assert!(safe_installer_name(ok).is_ok(), "{ok}");
        }
        for bad in ["", "../x.dmg", "a/b.dmg", ".hidden.dmg", "x.sh", "x..dmg", "ünï.dmg", "x y.dmg"] {
            assert!(safe_installer_name(bad).is_err(), "{bad} doit être refusé");
        }
    }

    /// Dépôt atomique : contenu exact, aucun fichier temporaire résiduel.
    #[test]
    fn staging_writes_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let p = stage_installer(dir.path(), "Synapse_9.0.0.dmg", b"payload").unwrap();
        assert_eq!(std::fs::read(&p).unwrap(), b"payload");
        let names: Vec<_> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 1);
        assert!(stage_installer(dir.path(), "../evil.dmg", b"x").is_err());
    }

    /// Le dossier de téléchargements peut déjà contenir un fichier homonyme.
    #[test]
    fn staging_never_overwrites_an_existing_download() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("Synapse.dmg");
        std::fs::write(&old, b"archive personnelle").unwrap();
        let new = stage_installer(dir.path(), "Synapse.dmg", b"v2").unwrap();
        assert_ne!(old, new);
        assert_eq!(std::fs::read(old).unwrap(), b"archive personnelle");
        assert_eq!(std::fs::read(new).unwrap(), b"v2");
    }
}
