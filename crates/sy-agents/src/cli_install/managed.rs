//! Pose locale de la CLI et vérification de la dernière installation gérée.
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::Path;
use tempfile::NamedTempFile;

const PREFIX: &str = "synapse-cli-v1 ";

/// Empreinte du chemin d’un lien ou des octets d’une copie, sans suivre un lien étranger.
fn stamp(path: &Path) -> io::Result<String> {
    let meta = fs::symlink_metadata(path)?;
    let mut sha = Sha256::new();
    if meta.is_symlink() {
        sha.update(b"link\0");
        sha.update(fs::read_link(path)?.as_os_str().as_encoded_bytes());
    } else if meta.is_file() {
        sha.update(b"copy\0");
        io::copy(&mut File::open(path)?, &mut sha)?;
    } else {
        return Err(io::Error::other("la cible n’est ni un fichier ni un lien"));
    }
    Ok(format!("{PREFIX}{:x}", sha.finalize()))
}

/// Compare le binaire sans charger deux exécutables entiers en mémoire.
pub(super) fn matches_bundled(target: &Path, bundled: &Path, copy: bool) -> bool {
    let Ok(meta) = fs::symlink_metadata(target) else { return false };
    if meta.is_symlink() {
        return !copy && fs::read_link(target).is_ok_and(|link| link == bundled);
    }
    if !meta.is_file() || !fs::metadata(bundled).is_ok_and(|src| src.len() == meta.len()) {
        return false;
    }
    matches!((stamp(target), stamp(bundled)), (Ok(a), Ok(b)) if a == b)
}

/// Un marqueur isolé ou modifié ne transfère jamais la propriété d’un binaire tiers.
pub(super) fn replaceable(target: &Path) -> bool {
    let marker = target.with_extension("sy-managed");
    let present = match fs::symlink_metadata(target) {
        Ok(_) => true,
        Err(e) if e.kind() == io::ErrorKind::NotFound => false,
        Err(_) => return false,
    };
    match fs::symlink_metadata(&marker) {
        Err(e) => !present && e.kind() == io::ErrorKind::NotFound,
        Ok(meta) if meta.is_file() && meta.len() == (PREFIX.len() + 64) as u64 => {
            let Ok(saved) = fs::read_to_string(marker) else { return false };
            if !present {
                return saved.strip_prefix(PREFIX).is_some_and(|s| s.bytes().all(|b| b.is_ascii_hexdigit()));
            }
            stamp(target).is_ok_and(|actual| actual == saved)
        }
        Ok(_) => false,
    }
}

/// Publie un nouveau fichier sans écrasement ou remplace la version déjà vérifiée.
fn publish(file: NamedTempFile, destination: &Path, replace: bool) -> io::Result<()> {
    file.as_file().sync_all()?;
    let result = if replace { file.persist(destination) } else { file.persist_noclobber(destination) };
    result.map(|_| ()).map_err(|e| e.error)
}

/// Prépare le lien ou la copie dans le même dossier puis contrôle la cible avant publication.
pub(super) fn place(bundled: &Path, target: &Path, copy: bool) -> io::Result<()> {
    let parent = target.parent().ok_or_else(|| io::Error::other("dossier cible absent"))?;
    let marker = target.with_extension("sy-managed");
    let replace = fs::symlink_metadata(target).is_ok();
    let replace_marker = fs::symlink_metadata(&marker).is_ok();
    let mut proof = NamedTempFile::new_in(parent)?;
    if copy {
        let mut staged = NamedTempFile::new_in(parent)?;
        io::copy(&mut File::open(bundled)?, &mut staged)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            staged.as_file().set_permissions(fs::Permissions::from_mode(0o755))?;
        }
        proof.write_all(stamp(staged.path())?.as_bytes())?;
        if !replaceable(target) {
            return Err(io::Error::other("cible modifiée pendant la copie"));
        }
        publish(staged, target, replace)?;
    } else {
        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            let work = tempfile::tempdir_in(parent)?;
            let staged = work.path().join("sy");
            symlink(bundled, &staged)?;
            proof.write_all(stamp(&staged)?.as_bytes())?;
            if !replaceable(target) {
                return Err(io::Error::other("cible modifiée pendant la préparation du lien"));
            }
            if replace {
                fs::rename(staged, target)?;
            } else {
                symlink(bundled, target)?;
            }
        }
        #[cfg(not(unix))]
        return Err(io::Error::other("lien indisponible sur cette plateforme"));
    }
    publish(proof, &marker, replace_marker)
}
