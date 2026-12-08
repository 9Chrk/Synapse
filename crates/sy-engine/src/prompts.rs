//! Prompts : `presets/prompts/<nom>.md` (presets utilisateur prioritaires),
//! variables `{{folders}}`, `{{inbox}}`, `{{language}}`, `{{catalog}}`.

use crate::Engine;
use sy_types::{SyError, SyResult};

pub fn template(e: &Engine, name: &str) -> SyResult<String> {
    // Un nom simple (`distill`) ou un sous-dossier unique (`actions/split`).
    let seg_ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if name.split('/').count() > 2 || !name.split('/').all(seg_ok) {
        return Err(SyError::Config(format!("nom de prompt invalide : {name}")));
    }
    let rel = format!("prompts/{name}.md");
    sy_config::presets::read_preset(Some(&e.paths.user_presets()), Some(&e.presets_dir), &rel)
        .map(|(t, _)| t)
        .ok_or_else(|| SyError::Config(format!("prompt introuvable : {name}")))
}

pub(crate) fn lang_label(language: &str) -> &str {
    match language {
        "en" => "anglais",
        "fr" => "français",
        other => other,
    }
}

/// Remplacement en une seule passe (gauche → droite) des jetons `{{cle}}` :
/// une valeur substituée contenant elle-même `{{autre}}` n'est jamais ré-interprétée (SY-96).
pub(crate) fn substitute_once(tpl: &str, vars: &[(&str, &str)]) -> String {
    let mut out = String::with_capacity(tpl.len());
    let mut rest = tpl;
    while let Some(start) = rest.find("{{") {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + 2..];
        if let Some(end) = after_open.find("}}") {
            let key = &after_open[..end];
            if let Some((_, val)) = vars.iter().find(|(k, _)| *k == key) {
                out.push_str(val);
                rest = &after_open[end + 2..];
                continue;
            }
        }
        out.push('{');
        rest = &rest[start + 1..];
    }
    out.push_str(rest);
    out
}

pub fn render(e: &Engine, name: &str, folders: &[String], inbox: &str, language: &str, catalog: &[String]) -> SyResult<String> {
    let lang = lang_label(language);
    let folders_str = folders.join(", ");
    let cat = if catalog.is_empty() { "(aucune)".to_string() } else { catalog.join(", ") };
    Ok(substitute_once(&template(e, name)?, &[("folders", &folders_str), ("inbox", inbox), ("language", lang), ("catalog", &cat)]))
}

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use sy_config::AppPaths;

    #[test]
    fn prompt_and_pipeline_fall_back_to_embedded_and_honor_user_override() {
        let d = tempfile::tempdir().unwrap();
        let paths = AppPaths::under(&d.path().join("sy-home"));
        paths.ensure().unwrap();
        let vault = d.path().join("V");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::write(paths.profile(), format!("version = 2\n[[vaults]]\nid = 'main'\npath = '{}'\n", vault.display())).unwrap();
        let missing = d.path().join("missing-presets");
        let e = Engine::open(paths.clone(), missing, Arc::new(sy_secrets::MemoryStore::default())).unwrap();

        let embedded = template(&e, "distill").unwrap();
        assert!(!embedded.trim().is_empty());
        assert!(e.pipeline("ingest-default").is_ok());

        let up = paths.user_presets().join("prompts");
        std::fs::create_dir_all(&up).unwrap();
        std::fs::write(up.join("distill.md"), "PROMPT PERSO").unwrap();
        assert_eq!(template(&e, "distill").unwrap(), "PROMPT PERSO");
    }
}
