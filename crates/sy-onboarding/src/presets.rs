//! Presets d'usage : règles préfaites (dossiers + routage) ajoutables à tout moment.
//!
//! Un preset est un fragment `presets/profiles/<id>.toml` qui porte une table `[preset]`
//! (`name`, `summary`, `audience`, `order`) : c'est elle qui le distingue d'une simple
//! structure (para, zettel…). Le QCM le fusionne tel quel (`merge`), l'écran Règles l'ajoute
//! ici, **sans rien écraser** : dossiers déjà présents laissés intacts, règles déjà présentes
//! ignorées, nouvelles règles placées après celles de l'utilisateur.
//!
//! Un preset d'usage ne contient que `[preset]`, `[[vaults]]` (dossiers) et `[[routing.rules]]`.
//! Pas de `[[llm.routes]]` : une route exige un fournisseur déclaré, donc un preset qui en
//! porterait rendrait le profil invalide tant que ce fournisseur n'existe pas. Les actions du
//! lot D passent par `write_action` d'une règle, qui n'a besoin d'aucun fournisseur.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::path::Path;
use sy_config::{FolderCfg, Profile, RoutingCfg};
use sy_types::{PresetDiff, PresetInfo, PresetRuleBrief, SyError, SyResult};

#[derive(Debug, Deserialize)]
struct Meta {
    name: String,
    summary: String,
    #[serde(default)]
    audience: String,
    #[serde(default = "default_order")]
    order: u32,
}

fn default_order() -> u32 {
    100
}

#[derive(Debug, Deserialize)]
struct FragVault {
    #[serde(default)]
    folders: BTreeMap<String, FolderCfg>,
}

#[derive(Debug, Deserialize)]
struct Fragment {
    preset: Meta,
    #[serde(default)]
    vaults: Vec<FragVault>,
    #[serde(default)]
    routing: RoutingCfg,
}

impl Fragment {
    fn folders(&self) -> BTreeMap<String, FolderCfg> {
        self.vaults.iter().flat_map(|v| v.folders.clone()).collect()
    }
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn load(user_dir: Option<&Path>, presets_dir: &Path, id: &str) -> SyResult<Fragment> {
    if !valid_id(id) {
        return Err(SyError::Config(format!("preset invalide : {id}")));
    }
    let rel = format!("profiles/{id}.toml");
    let (text, _) = sy_config::presets::read_preset(user_dir, Some(presets_dir), &rel)
        .ok_or_else(|| SyError::Config(format!("preset {id} : introuvable")))?;
    sy_types::toml_depth::check(&text)?;
    let frag: Fragment = toml::from_str(&text).map_err(|e| SyError::Config(format!("preset {id} : {e}")))?;
    Ok(frag)
}

/// Ajoute `frag` au profil sans rien écraser ; renvoie le profil et ce qui a changé.
fn plan(profile: &Profile, id: &str, frag: &Fragment) -> SyResult<(Profile, PresetDiff)> {
    let mut p = profile.clone();
    let vault_id = p.default_vault_id().ok_or_else(|| SyError::Config("aucun coffre configuré".into()))?.to_string();
    let vault = p.vaults.iter_mut().find(|v| v.id == vault_id).ok_or_else(|| SyError::Config("aucun coffre configuré".into()))?;
    let mut diff = PresetDiff {
        id: id.into(),
        name: frag.preset.name.clone(),
        added_folders: vec![],
        kept_folders: vec![],
        added_rules: vec![],
        skipped_rules: 0,
    };
    for (name, cfg) in frag.folders() {
        if vault.folders.contains_key(&name) {
            diff.kept_folders.push(name);
        } else {
            vault.folders.insert(name.clone(), cfg);
            diff.added_folders.push(name);
        }
    }
    for rule in &frag.routing.rules {
        let exists = p.routing.rules.iter().any(|r| r.pattern == rule.pattern && r.on == rule.on);
        if exists {
            diff.skipped_rules += 1;
            continue;
        }
        let mut r = rule.clone();
        if r.vault.is_some() {
            r.vault = Some(vault_id.clone());
        }
        diff.added_rules.push(PresetRuleBrief {
            pattern: r.pattern.clone(),
            folder: r.folder.clone(),
            write_action: r.write_action.clone(),
        });
        p.routing.rules.push(r);
    }
    let errs = p.validate();
    if !errs.is_empty() {
        return Err(SyError::Config(format!("preset {id} : {}", errs.join(" ; "))));
    }
    Ok((p, diff))
}

/// Liste les presets d'usage (ceux qui portent `[preset]`), en fusionnant `user > disk > embedded`.
pub fn list_usage_presets_with_user(user_dir: Option<&Path>, presets_dir: &Path, profile: &Profile) -> SyResult<Vec<PresetInfo>> {
    let entries = sy_config::presets::list_presets(user_dir, Some(presets_dir), "profiles", "toml");
    let mut out: Vec<(u32, PresetInfo)> = vec![];
    for (stem, text, _) in entries {
        if sy_types::toml_depth::check(&text).is_err() {
            continue;
        }
        let Ok(frag) = toml::from_str::<Fragment>(&text) else { continue };
        let applied = plan(profile, &stem, &frag).map(|(_, d)| d.is_empty()).unwrap_or(false);
        out.push((
            frag.preset.order,
            PresetInfo {
                id: stem,
                name: frag.preset.name.clone(),
                summary: frag.preset.summary.clone(),
                audience: frag.preset.audience.clone(),
                folders: frag.folders().len() as u32,
                rules: frag.routing.rules.len() as u32,
                applied,
            },
        ));
    }
    out.sort_by(|a, b| (a.0, &a.1.name).cmp(&(b.0, &b.1.name)));
    Ok(out.into_iter().map(|(_, i)| i).collect())
}

/// Liste les presets d'usage (`presets_dir/profiles/` puis embarqués).
pub fn list_usage_presets(presets_dir: &Path, profile: &Profile) -> SyResult<Vec<PresetInfo>> {
    list_usage_presets_with_user(None, presets_dir, profile)
}

/// Aperçu avec surcharge utilisateur éventuelle.
pub fn preview_usage_preset_with_user(user_dir: Option<&Path>, presets_dir: &Path, profile: &Profile, id: &str) -> SyResult<PresetDiff> {
    let frag = load(user_dir, presets_dir, id)?;
    plan(profile, id, &frag).map(|(_, d)| d)
}

/// Aperçu : ce que l'ajout du preset changerait, sans rien modifier.
pub fn preview_usage_preset(presets_dir: &Path, profile: &Profile, id: &str) -> SyResult<PresetDiff> {
    preview_usage_preset_with_user(None, presets_dir, profile, id)
}

/// Ajoute le preset au profil (idempotent, surcharge utilisateur incluse). L'appelant écrit le profil via `sy-config`.
pub fn apply_usage_preset_with_user(
    user_dir: Option<&Path>,
    presets_dir: &Path,
    profile: &Profile,
    id: &str,
) -> SyResult<(Profile, PresetDiff)> {
    let frag = load(user_dir, presets_dir, id)?;
    plan(profile, id, &frag)
}

/// Ajoute le preset au profil (idempotent). L'appelant enregistre le profil via `sy-config`.
pub fn apply_usage_preset(presets_dir: &Path, profile: &Profile, id: &str) -> SyResult<(Profile, PresetDiff)> {
    apply_usage_preset_with_user(None, presets_dir, profile, id)
}

#[cfg(test)]
#[path = "presets_tests.rs"]
mod tests;
