//! Recherche les ressources livrées avec sy, sans dépendre du poste de compilation.
use anyhow::{Context, Result};
use std::path::{Path, PathBuf};

/// Le réglage explicite reste prioritaire, même pour tester volontairement le mode embarqué.
pub(super) fn presets_dir() -> Result<PathBuf> {
    if let Some(path) = std::env::var_os("SY_PRESETS") {
        return Ok(PathBuf::from(path));
    }
    let exe = std::env::current_exe().context("chemin de l’exécutable introuvable")?;
    let bin = exe.parent().context("dossier de l’exécutable introuvable")?;
    let source = if cfg!(debug_assertions) { Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets")) } else { None };
    Ok(resolve(bin, source))
}

/// Retrouve les paquets Tauri avant les anciennes installations. Sans fichier, sy-config utilise sa table embarquée.
fn resolve(bin: &Path, source: Option<PathBuf>) -> PathBuf {
    let local = bin.join("presets");
    let prefix = bin.parent().unwrap_or(bin);
    let mut locations = vec![local.clone()];
    if bin.ends_with("MacOS") {
        locations.insert(0, prefix.join("Resources/presets"));
    }
    if bin.ends_with("bin") {
        for folder in ["lib/Synapse", "lib/synapse", "lib/synapse-app", "share/synapse"] {
            locations.push(prefix.join(folder).join("presets"));
        }
    }
    locations.push(prefix.join("presets"));
    locations.into_iter().chain(source).find(|path| path.join("questionnaire.yaml").is_file()).unwrap_or(local)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Simule une installation dans un dossier temporaire, indépendamment du système qui lance les tests.
    fn populate(path: &Path) {
        std::fs::create_dir_all(path).unwrap();
        tempfile::NamedTempFile::new_in(path).unwrap().persist_noclobber(path.join("questionnaire.yaml")).unwrap();
    }

    /// Vérifie chaque arborescence distribuée avec une copie concurrente dans le dépôt de développement.
    #[test]
    fn package_presets_take_precedence_over_the_checkout() {
        for (dir, relative) in [
            ("usr/bin", "usr/lib/Synapse/presets"),
            ("usr/bin", "usr/lib/synapse/presets"),
            ("usr/bin", "usr/lib/synapse-app/presets"),
            ("usr/bin", "usr/share/synapse/presets"),
            ("Contents/MacOS", "Contents/Resources/presets"),
            ("Synapse", "Synapse/presets"),
            ("bin", "presets"),
        ] {
            let tmp = tempfile::tempdir().unwrap();
            let bin = tmp.path().join(dir);
            let source = tmp.path().join("checkout/presets");
            let packaged = tmp.path().join(relative);
            populate(&source);
            populate(&packaged);
            let found = resolve(&bin, Some(source));
            assert_eq!(found.canonicalize().unwrap(), packaged.canonicalize().unwrap(), "{relative}");
        }
    }

    /// Un binaire portable sans installation ignore le dépôt. Le développement peut y retrouver son questionnaire.
    #[test]
    fn portable_cli_uses_embedded_data_without_a_source_directory() {
        let tmp = tempfile::tempdir().unwrap();
        let bin = tmp.path().join("bin");
        let source = tmp.path().join("checkout/presets");
        populate(&source);
        std::fs::create_dir_all(bin.join("presets")).unwrap();
        assert_eq!(resolve(&bin, Some(source.clone())), source);
        let portable = resolve(&bin, None);
        assert_eq!(portable, bin.join("presets"));
        assert_eq!(sy_config::presets::detect_origin(None, Some(&portable)), sy_config::PresetOrigin::Embedded);
    }
}
