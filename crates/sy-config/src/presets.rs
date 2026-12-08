//! Résolution à 3 niveaux des presets : surcharge utilisateur (`<config>/presets/`) >
//! dossier disque (`SY_PRESETS` / bundle / dépôt) > table embarquée dans le binaire.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;
use std::path::Path;

include!(concat!(env!("OUT_DIR"), "/embedded_presets.rs"));

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PresetOrigin {
    User,
    Disk,
    Embedded,
}

impl fmt::Display for PresetOrigin {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::User => f.write_str("user"),
            Self::Disk => f.write_str("disk"),
            Self::Embedded => f.write_str("embedded"),
        }
    }
}

pub fn embedded_files() -> &'static [(&'static str, &'static str)] {
    EMBEDDED_PRESETS
}

fn is_safe_rel(rel: &str) -> bool {
    !rel.is_empty() && !rel.contains('\\') && sy_types::distill::is_safe_relative(rel)
}

/// Lit un fichier preset selon l'ordre `user > disk > embedded`.
pub fn read_preset(user_dir: Option<&Path>, disk_dir: Option<&Path>, rel: &str) -> Option<(String, PresetOrigin)> {
    let rel = rel.trim_start_matches("./");
    if !is_safe_rel(rel) {
        return None;
    }
    if let Some(dir) = user_dir {
        if let Ok(text) = std::fs::read_to_string(dir.join(rel)) {
            return Some((text, PresetOrigin::User));
        }
    }
    if let Some(dir) = disk_dir {
        if let Ok(text) = std::fs::read_to_string(dir.join(rel)) {
            return Some((text, PresetOrigin::Disk));
        }
    }
    EMBEDDED_PRESETS.binary_search_by_key(&rel, |(k, _)| *k).ok().map(|idx| (EMBEDDED_PRESETS[idx].1.to_string(), PresetOrigin::Embedded))
}

fn read_dir_presets(dir: &Path, origin: PresetOrigin, ext: &str, out: &mut BTreeMap<String, (String, PresetOrigin)>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        let (Some(stem), Some(file_ext)) = (p.file_stem().and_then(|s| s.to_str()), p.extension().and_then(|s| s.to_str())) else {
            continue;
        };
        if file_ext != ext || !p.is_file() {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&p) {
            out.insert(stem.to_string(), (text, origin));
        }
    }
}

/// Liste les fichiers directs d'un sous-dossier preset (`subdir/*.ext`) en fusionnant `user > disk > embedded`.
pub fn list_presets(user_dir: Option<&Path>, disk_dir: Option<&Path>, subdir: &str, ext: &str) -> Vec<(String, String, PresetOrigin)> {
    if !is_safe_rel(subdir) || ext.is_empty() {
        return vec![];
    }
    let mut map: BTreeMap<String, (String, PresetOrigin)> = BTreeMap::new();
    let prefix = format!("{subdir}/");
    let suffix = format!(".{ext}");
    for (rel, content) in EMBEDDED_PRESETS {
        let Some(rest) = rel.strip_prefix(&prefix) else { continue };
        if rest.contains('/') {
            continue;
        }
        let Some(stem) = rest.strip_suffix(&suffix) else { continue };
        if !stem.is_empty() {
            map.insert(stem.to_string(), ((*content).to_string(), PresetOrigin::Embedded));
        }
    }
    if let Some(dir) = disk_dir {
        read_dir_presets(&dir.join(subdir), PresetOrigin::Disk, ext, &mut map);
    }
    if let Some(dir) = user_dir {
        read_dir_presets(&dir.join(subdir), PresetOrigin::User, ext, &mut map);
    }
    map.into_iter().map(|(stem, (content, origin))| (stem, content, origin)).collect()
}

fn dir_has_preset_files(dir: &Path) -> bool {
    let Ok(rd) = std::fs::read_dir(dir) else { return false };
    for entry in rd.flatten() {
        let p = entry.path();
        if p.is_file() {
            return true;
        }
        if p.is_dir() && dir_has_preset_files(&p) {
            return true;
        }
    }
    false
}

/// Détermine la source principale des presets et indique si des surcharges utilisateur existent.
pub fn presets_source_summary(user_dir: Option<&Path>, disk_dir: Option<&Path>) -> (PresetOrigin, bool) {
    let has_user = user_dir.is_some_and(dir_has_preset_files);
    if user_dir.is_some_and(|u| u.join("questionnaire.yaml").is_file()) {
        return (PresetOrigin::User, true);
    }
    if disk_dir.is_some_and(|d| d.join("questionnaire.yaml").is_file()) {
        return (PresetOrigin::Disk, has_user);
    }
    (PresetOrigin::Embedded, has_user)
}

/// Source principale des presets (`user` / `disk` / `embedded`).
pub fn detect_origin(user_dir: Option<&Path>, disk_dir: Option<&Path>) -> PresetOrigin {
    presets_source_summary(user_dir, disk_dir).0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_table_contains_core_presets() {
        assert!(embedded_files().len() >= 30);
        for key in ["questionnaire.yaml", "pricing.toml", "prompts/distill.md", "pipelines/ingest-default.toml", "profiles/dev.toml"] {
            assert!(
                read_preset(None, None, key).is_some_and(|(t, o)| !t.is_empty() && o == PresetOrigin::Embedded),
                "preset embarqué manquant : {key}"
            );
        }
    }

    #[test]
    fn three_tier_precedence_user_over_disk_over_embedded() {
        let d = tempfile::tempdir().unwrap();
        let user = d.path().join("user");
        let disk = d.path().join("disk");
        std::fs::create_dir_all(user.join("prompts")).unwrap();
        std::fs::create_dir_all(disk.join("prompts")).unwrap();

        let (_, o0) = read_preset(Some(&user), Some(&disk), "prompts/distill.md").unwrap();
        assert_eq!(o0, PresetOrigin::Embedded);

        std::fs::write(disk.join("prompts/distill.md"), "disk prompt").unwrap();
        let (t1, o1) = read_preset(Some(&user), Some(&disk), "prompts/distill.md").unwrap();
        assert_eq!((t1.as_str(), o1), ("disk prompt", PresetOrigin::Disk));

        std::fs::write(user.join("prompts/distill.md"), "user prompt").unwrap();
        let (t2, o2) = read_preset(Some(&user), Some(&disk), "prompts/distill.md").unwrap();
        assert_eq!((t2.as_str(), o2), ("user prompt", PresetOrigin::User));

        assert!(read_preset(Some(&user), Some(&disk), "../secret").is_none());
    }

    #[test]
    fn list_presets_and_detect_origin_work_with_missing_disk_dir() {
        let d = tempfile::tempdir().unwrap();
        let user = d.path().join("user");
        let missing = d.path().join("absent");
        let items = list_presets(Some(&user), Some(&missing), "profiles", "toml");
        assert!(items.iter().any(|(id, _, o)| id == "dev" && *o == PresetOrigin::Embedded));
        assert_eq!(detect_origin(Some(&user), Some(&missing)), PresetOrigin::Embedded);

        std::fs::create_dir_all(&missing).unwrap();
        std::fs::write(missing.join("questionnaire.yaml"), "- id: q\n").unwrap();
        assert_eq!(detect_origin(Some(&user), Some(&missing)), PresetOrigin::Disk);
    }
}
