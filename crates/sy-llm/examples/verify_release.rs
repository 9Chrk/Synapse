//! Contrôle hors ligne des fichiers à distribuer avec la même clé publique que l'application.
use std::path::Path;
use sy_llm::update::{parse_manifest, pubkey_configured, verify_signature, UPDATE_PUBKEY};

/// Vérifie les octets livrés, sans télécharger ni exécuter un installeur.
fn check_file(directory: &Path, name: &str, public: &str) -> Result<(), String> {
    let data = directory.join(name);
    let detached = directory.join(format!("{name}.sig"));
    for (file, limit) in [(&data, 512 * 1024 * 1024), (&detached, 32768)] {
        let metadata = file.symlink_metadata().map_err(|e| e.to_string())?;
        if !metadata.is_file() || metadata.len() > limit || metadata.len() == 0 {
            return Err(format!("fichier de distribution irrégulier pour {name}"));
        }
    }
    let signature = std::fs::read_to_string(detached).map_err(|e| e.to_string())?;
    let contents = std::fs::read(data).map_err(|e| e.to_string())?;
    verify_signature(public, &signature, &contents).map_err(|e| format!("{name} : {e}"))
}

/// Les noms et les quatre plateformes ont déjà été rapprochés dans release_assets.py.
fn verify(directory: &Path) -> Result<(), String> {
    if !pubkey_configured(UPDATE_PUBKEY) {
        return Err("clé publique de mise à jour absente de ce build".into());
    }
    check_file(directory, "SHA256SUMS", UPDATE_PUBKEY)?;
    check_file(directory, "latest.json", UPDATE_PUBKEY)?;
    let text = std::fs::read_to_string(directory.join("latest.json")).map_err(|e| e.to_string())?;
    let manifest = parse_manifest(&text).map_err(|e| e.to_string())?;
    if manifest.version != env!("CARGO_PKG_VERSION") {
        return Err("la version signée doit correspondre aux sources vérifiées".into());
    }
    for suffix in ["universal.dmg", "x64_en-US.msi", "amd64.AppImage"] {
        check_file(directory, &format!("Synapse_{}_{suffix}", manifest.version), UPDATE_PUBKEY)?;
    }
    Ok(())
}

/// Interdit de remplacer la clé de confiance par un argument de ligne de commande.
fn main() -> Result<(), String> {
    let directory = std::env::args_os().nth(1).ok_or("dossier à vérifier manquant")?;
    verify(Path::new(&directory))?;
    println!("✓ Signatures des installeurs et de SHA256SUMS vérifiées par Synapse");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// La paire de test est éphémère. Aucun secret de distribution n'est nécessaire.
    #[test]
    fn detached_signature_binds_the_actual_payload() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let keys = minisign::KeyPair::generate_unencrypted_keypair().unwrap();
        let public = keys.pk.to_box().unwrap().into_string();
        let data = b"distribution de test";
        let signature = minisign::sign(Some(&keys.pk), &keys.sk, &data[..], None, None).unwrap();
        std::fs::write(root.join("SHA256SUMS"), data).unwrap();
        std::fs::write(root.join("SHA256SUMS.sig"), signature.into_string()).unwrap();
        check_file(root, "SHA256SUMS", &public).unwrap();
        std::fs::write(root.join("SHA256SUMS"), b"modification").unwrap();
        assert!(check_file(root, "SHA256SUMS", &public).is_err());
    }
}
