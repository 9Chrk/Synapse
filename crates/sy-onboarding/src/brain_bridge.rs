//! Pont sûr `agent-brain` → Synapse : lecture sans shell de `~/.config/agent-brain/profile.conf`.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use sy_config::{expand_home, FolderCfg, Profile, VaultCfg};
use sy_types::{BrainImportPreview, BrainVaultPreview, BrainVaultRole, ReviewPolicy, Sensitivity, SyError, SyResult};

/// Retourne le répertoire HOME courant (priorité à `$HOME` pour la testabilité).
pub fn default_home_dir() -> PathBuf {
    if let Some(h) = std::env::var_os("HOME") {
        if !h.is_empty() {
            return PathBuf::from(h);
        }
    }
    let expanded = expand_home("~");
    if expanded != Path::new("~") {
        return expanded;
    }
    PathBuf::from(".")
}

/// Résout le chemin de `profile.conf` (`explicit` > `BRAIN_PROFILE` > `XDG_CONFIG_HOME` > `~/.config`).
pub fn resolve_brain_profile_path(explicit: Option<&Path>) -> Option<PathBuf> {
    let home = default_home_dir();
    let brain_env = std::env::var_os("BRAIN_PROFILE");
    let xdg_env = std::env::var_os("XDG_CONFIG_HOME");
    resolve_brain_profile_path_with(explicit, brain_env.as_deref(), xdg_env.as_deref(), &home)
}

pub fn resolve_brain_profile_path_with(
    explicit: Option<&Path>,
    brain_profile_env: Option<&std::ffi::OsStr>,
    xdg_config_home: Option<&std::ffi::OsStr>,
    home: &Path,
) -> Option<PathBuf> {
    if let Some(p) = explicit {
        return Some(expand_brain_path(&p.to_string_lossy(), home));
    }
    if let Some(p) = brain_profile_env.filter(|s| !s.is_empty()) {
        return Some(expand_brain_path(&p.to_string_lossy(), home));
    }
    if let Some(xdg) = xdg_config_home.filter(|s| !s.is_empty()) {
        let base = expand_brain_path(&xdg.to_string_lossy(), home);
        return Some(base.join("agent-brain").join("profile.conf"));
    }
    Some(home.join(".config").join("agent-brain").join("profile.conf"))
}

/// Détecte et analyse `profile.conf` à l'emplacement donné, sans exécuter de shell.
pub fn detect_agent_brain_at(path: &Path, home: &Path) -> SyResult<Option<BrainImportPreview>> {
    let content = match std::fs::read_to_string(path) {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(SyError::Config(format!("lecture {} : {e}", path.display()))),
    };
    let vars = parse_posix_conf(&content);
    let memory_raw = vars.get("MEMORY").map(String::as_str).unwrap_or("").trim();
    let memory_mode = if memory_raw.is_empty() { "none".to_string() } else { memory_raw.to_string() };
    let memory_norm = memory_mode.to_ascii_lowercase();

    let obsidian_home = vars
        .get("OBSIDIAN_HOME")
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| expand_brain_path(s, home))
        .unwrap_or_else(|| home.join("Obsidian"));

    let hooks_synapse = vars.get("HOOKS").is_some_and(|h| h.split_whitespace().any(|tok| tok == "synapse"));

    let mut vaults = Vec::new();
    let mut used_ids = BTreeSet::new();

    if matches!(memory_norm.as_str(), "agent" | "agent+personal") {
        if let Some(agent_name) = vars.get("AGENT_VAULT").map(|s| s.trim()).filter(|s| !s.is_empty()) {
            used_ids.insert("agent".to_string());
            let resolved = resolve_vault_dir(agent_name, &obsidian_home, home);
            let display = vault_display_name(agent_name, &resolved);
            vaults.push(BrainVaultPreview {
                id: "agent".into(),
                role: BrainVaultRole::Agent,
                name: display,
                path: resolved.display().to_string(),
                review_policy: ReviewPolicy::Auto,
                git_backup: true,
            });
        }
    }

    if memory_norm == "agent+personal" {
        if let Some(personal_name) = vars.get("PERSONAL_VAULT").map(|s| s.trim()).filter(|s| !s.is_empty()) {
            used_ids.insert("personal".to_string());
            let resolved = resolve_vault_dir(personal_name, &obsidian_home, home);
            let display = vault_display_name(personal_name, &resolved);
            vaults.push(BrainVaultPreview {
                id: "personal".into(),
                role: BrainVaultRole::Personal,
                name: display,
                path: resolved.display().to_string(),
                review_policy: ReviewPolicy::Review,
                git_backup: false,
            });
        }
    }

    if memory_norm != "none" {
        if let Some(extras) = vars.get("EXTRA_VAULTS") {
            for raw in extras.split_whitespace() {
                let id = slugify_vault_id(raw, &mut used_ids);
                let resolved = resolve_vault_dir(raw, &obsidian_home, home);
                let display = vault_display_name(raw, &resolved);
                vaults.push(BrainVaultPreview {
                    id,
                    role: BrainVaultRole::Extra,
                    name: display,
                    path: resolved.display().to_string(),
                    review_policy: ReviewPolicy::Review,
                    git_backup: false,
                });
            }
        }
    }

    Ok(Some(BrainImportPreview { profile_path: path.display().to_string(), memory_mode, hooks_synapse, vaults }))
}

/// Inspecte le `profile.conf` résolu (retourne `Ok(None)` s'il est absent).
pub fn inspect_agent_brain(explicit: Option<&Path>) -> SyResult<Option<BrainImportPreview>> {
    let Some(path) = resolve_brain_profile_path(explicit) else {
        return Ok(None);
    };
    let home = default_home_dir();
    detect_agent_brain_at(&path, &home)
}

/// Détecte un profil `agent-brain` exploitable (avec au moins un coffre configuré).
pub fn detect_agent_brain(explicit: Option<&Path>) -> Option<BrainImportPreview> {
    inspect_agent_brain(explicit).ok().flatten().filter(|p| !p.vaults.is_empty())
}

/// Construit un [`Profile`] Synapse complet et validé à partir d'un [`BrainImportPreview`].
pub fn profile_from_brain(preview: &BrainImportPreview) -> SyResult<Profile> {
    let mut p = Profile::default();
    apply_brain_preview(&mut p, preview)?;
    Ok(p)
}

/// Applique les coffres et la configuration `[capture]` issus d'`agent-brain` sur un profil existant.
pub fn apply_brain_preview(profile: &mut Profile, preview: &BrainImportPreview) -> SyResult<()> {
    if preview.vaults.is_empty() {
        return Err(SyError::Config(format!("aucun coffre exploitable dans {} (MEMORY={})", preview.profile_path, preview.memory_mode)));
    }

    let mut vaults = Vec::with_capacity(preview.vaults.len());
    for bv in &preview.vaults {
        let mut folders = BTreeMap::new();
        let names: &[&str] = match bv.role {
            BrainVaultRole::Agent => &["01-Projets", "02-Architecture", "03-Debug-Runbooks", "04-APIs", "05-Sessions"],
            BrainVaultRole::Personal => &["00-Inbox", "01-Cours", "03-Ressources"],
            BrainVaultRole::Extra => &["00-Inbox"],
        };
        for name in names {
            folders.insert((*name).to_string(), FolderCfg::default());
        }
        let desc = match bv.role {
            BrainVaultRole::Agent => Some(format!("Mémoire partagée des agents ({})", bv.name)),
            BrainVaultRole::Personal => Some(format!("Coffre personnel ({})", bv.name)),
            BrainVaultRole::Extra => Some(format!("Coffre supplémentaire agent-brain ({})", bv.name)),
        };
        vaults.push(VaultCfg {
            id: bv.id.clone(),
            path: bv.path.clone(),
            archive_dir: "99-Archives".into(),
            inbox_dir: "00-Inbox".into(),
            sensitivity: Sensitivity::Private,
            policy: bv.review_policy,
            auto_threshold: 0.8,
            git_snapshot: false,
            git_backup: bv.git_backup,
            git_push: false,
            desc,
            gardened: true,
            folders,
            graph_groups: vec![],
            llm_policy: None,
            llm_routing: BTreeMap::new(),
            note_types: BTreeMap::new(),
        });
    }

    let agent_id = preview.vaults.iter().find(|v| v.role == BrainVaultRole::Agent).map(|v| v.id.clone());
    let personal_id = preview.vaults.iter().find(|v| v.role == BrainVaultRole::Personal).map(|v| v.id.clone());
    let primary_id = agent_id.clone().or_else(|| vaults.first().map(|v| v.id.clone()));

    profile.vaults = vaults;
    profile.default_vault = primary_id.clone();

    if let Some(target_id) = &primary_id {
        for w in &mut profile.watchers {
            if w.vault == "main" {
                w.vault = target_id.clone();
            }
        }
        for r in &mut profile.routing.rules {
            if r.vault.as_deref() == Some("main") {
                r.vault = Some(target_id.clone());
                if let Some(folder) = &r.folder {
                    if let Some(v) = profile.vaults.iter_mut().find(|v| &v.id == target_id) {
                        if !v.allowed_folders().contains(folder) {
                            v.folders.insert(folder.clone(), FolderCfg::default());
                        }
                    }
                }
            }
        }
    }

    profile.capture.vault = agent_id.clone();
    profile.capture.prefs_vault = personal_id;
    profile.capture.enabled = agent_id.is_some();

    let errs = profile.validate();
    if !errs.is_empty() {
        return Err(SyError::Config(errs.join(" ; ")));
    }
    Ok(())
}

/// Parseur POSIX minimal sans exécution shell : gère `'...'`, `'\''`, `"..."`, `\` et commentaires `#`.
fn parse_posix_conf(content: &str) -> BTreeMap<String, String> {
    let mut vars = BTreeMap::new();
    for raw_line in content.lines() {
        let mut line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(rest) = line.strip_prefix("export") {
            if rest.chars().next().is_some_and(|c| c.is_whitespace()) {
                line = rest.trim_start();
            }
        }
        let Some((raw_key, raw_val)) = line.split_once('=') else {
            continue;
        };
        let key = raw_key.trim();
        if !is_valid_shell_ident(key) {
            continue;
        }
        let val = parse_posix_value(raw_val);
        vars.insert(key.to_string(), val);
    }
    vars
}

fn is_valid_shell_ident(s: &str) -> bool {
    let mut chars = s.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    (first.is_ascii_alphabetic() || first == '_') && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn parse_posix_value(raw: &str) -> String {
    let mut out = String::new();
    let mut end_len = 0usize;
    let mut in_single = false;
    let mut in_double = false;
    let mut chars = raw.chars().peekable();

    while let Some(c) = chars.next() {
        if in_single {
            if c == '\'' {
                in_single = false;
            } else {
                out.push(c);
                end_len = out.len();
            }
            continue;
        }
        if in_double {
            match c {
                '"' => in_double = false,
                '\\' => match chars.next() {
                    Some(n @ ('"' | '\\' | '$' | '`')) => {
                        out.push(n);
                        end_len = out.len();
                    }
                    Some(n) => {
                        out.push('\\');
                        out.push(n);
                        end_len = out.len();
                    }
                    None => {
                        out.push('\\');
                        end_len = out.len();
                    }
                },
                _ => {
                    out.push(c);
                    end_len = out.len();
                }
            }
            continue;
        }

        match c {
            '\'' => in_single = true,
            '"' => in_double = true,
            '#' => break,
            '\\' => {
                if let Some(n) = chars.next() {
                    out.push(n);
                    end_len = out.len();
                }
            }
            w if w.is_whitespace() => {
                if !out.is_empty() {
                    out.push(w);
                }
            }
            other => {
                out.push(other);
                end_len = out.len();
            }
        }
    }

    out.truncate(end_len);
    out
}

fn expand_brain_path(raw: &str, home: &Path) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed == "~" || trimmed == "$HOME" || trimmed == "${HOME}" {
        return home.to_path_buf();
    }
    if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix("$HOME/")).or_else(|| trimmed.strip_prefix("${HOME}/")) {
        return home.join(rest);
    }
    PathBuf::from(trimmed)
}

fn resolve_vault_dir(raw_vault: &str, obsidian_home: &Path, home: &Path) -> PathBuf {
    let trimmed = raw_vault.trim();
    if trimmed.starts_with('~') || trimmed.starts_with("$HOME") || trimmed.starts_with("${HOME}") || Path::new(trimmed).is_absolute() {
        expand_brain_path(trimmed, home)
    } else {
        obsidian_home.join(trimmed)
    }
}

fn vault_display_name(raw: &str, resolved: &Path) -> String {
    resolved.file_name().and_then(|n| n.to_str()).filter(|s| !s.is_empty()).unwrap_or(raw).to_string()
}

fn slugify_vault_id(raw: &str, used: &mut BTreeSet<String>) -> String {
    let mut slug = String::new();
    let mut prev_dash = false;
    for ch in raw.chars() {
        let low = ch.to_ascii_lowercase();
        if low.is_ascii_alphanumeric() || low == '_' {
            slug.push(low);
            prev_dash = false;
        } else if !slug.is_empty() && !prev_dash {
            slug.push('-');
            prev_dash = true;
        }
    }
    while slug.ends_with('-') {
        slug.pop();
    }
    if slug.is_empty() {
        slug = "extra".into();
    }
    if slug.len() > 56 {
        slug.truncate(56);
    }
    let mut candidate = slug.clone();
    let mut idx = 2usize;
    while used.contains(&candidate) {
        let suffix = format!("-{idx}");
        let max_base = 64usize.saturating_sub(suffix.len());
        let base: String = slug.chars().take(max_base).collect();
        candidate = format!("{base}{suffix}");
        idx += 1;
    }
    used.insert(candidate.clone());
    candidate
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;

    #[test]
    fn resolves_priority_explicit_env_xdg_and_default() {
        let home = Path::new("/tmp/fake-home");
        assert_eq!(
            resolve_brain_profile_path_with(
                Some(Path::new("~/custom/p.conf")),
                Some(OsStr::new("/env/p.conf")),
                Some(OsStr::new("/xdg")),
                home
            ),
            Some(home.join("custom/p.conf"))
        );
        assert_eq!(
            resolve_brain_profile_path_with(None, Some(OsStr::new("/env/p.conf")), Some(OsStr::new("/xdg")), home),
            Some(PathBuf::from("/env/p.conf"))
        );
        assert_eq!(
            resolve_brain_profile_path_with(None, None, Some(OsStr::new("~/xdg")), home),
            Some(home.join("xdg/agent-brain/profile.conf"))
        );
        assert_eq!(resolve_brain_profile_path_with(None, None, None, home), Some(home.join(".config/agent-brain/profile.conf")));
    }

    #[test]
    fn parses_quotes_apostrophes_inline_comments_spaces_and_tilde() {
        let d = tempfile::tempdir().unwrap();
        let home = d.path().join("home-dir");
        let conf = d.path().join("profile.conf");
        std::fs::write(
            &conf,
            r#"
# Commentaire en tête
MEMORY='agent+personal' # commentaire en ligne
OBSIDIAN_HOME='~/Mes Coffres/O'\''Reilly' # espaces + apostrophe échappée + ~
AGENT_VAULT="Coffre \"IA\" # littéral" # pas coupé sur # entre guillemets
PERSONAL_VAULT='Mon Coffre Perso'
EXTRA_VAULTS='CoursNotes Lab_01 CoursNotes'
HOOKS='format synapse guards'
"#,
        )
        .unwrap();

        let pv = detect_agent_brain_at(&conf, &home).unwrap().unwrap();
        assert_eq!(pv.memory_mode, "agent+personal");
        assert!(pv.hooks_synapse);
        assert_eq!(pv.vaults.len(), 5);

        assert_eq!(pv.vaults[0].id, "agent");
        assert_eq!(pv.vaults[0].role, BrainVaultRole::Agent);
        assert_eq!(pv.vaults[0].review_policy, ReviewPolicy::Auto);
        assert!(pv.vaults[0].git_backup);
        assert_eq!(pv.vaults[0].path, home.join("Mes Coffres/O'Reilly/Coffre \"IA\" # littéral").display().to_string());

        assert_eq!(pv.vaults[1].id, "personal");
        assert_eq!(pv.vaults[1].role, BrainVaultRole::Personal);
        assert_eq!(pv.vaults[1].review_policy, ReviewPolicy::Review);
        assert!(!pv.vaults[1].git_backup);
        assert_eq!(pv.vaults[1].path, home.join("Mes Coffres/O'Reilly/Mon Coffre Perso").display().to_string());

        assert_eq!(pv.vaults[2].id, "coursnotes");
        assert_eq!(pv.vaults[3].id, "lab_01");
        assert_eq!(pv.vaults[4].id, "coursnotes-2");
    }

    #[test]
    fn builds_validated_profile_for_none_agent_and_agent_personal() {
        let d = tempfile::tempdir().unwrap();
        let home = d.path().join("h");

        let conf_none = d.path().join("none.conf");
        std::fs::write(&conf_none, "MEMORY='none'\nAGENT_VAULT='AgentVault'\nHOOKS='format'\n").unwrap();
        let pv_none = detect_agent_brain_at(&conf_none, &home).unwrap().unwrap();
        assert_eq!(pv_none.memory_mode, "none");
        assert!(!pv_none.hooks_synapse);
        assert!(pv_none.vaults.is_empty());
        assert!(profile_from_brain(&pv_none).is_err());

        let conf_agent = d.path().join("agent.conf");
        std::fs::write(&conf_agent, "MEMORY='agent'\nOBSIDIAN_HOME='~/Obsidian'\nAGENT_VAULT='AgentVault'\nHOOKS='synapse'\n").unwrap();
        let pv_agent = detect_agent_brain_at(&conf_agent, &home).unwrap().unwrap();
        assert_eq!(pv_agent.vaults.len(), 1);
        let prof_agent = profile_from_brain(&pv_agent).unwrap();
        assert!(prof_agent.validate().is_empty());
        assert_eq!(prof_agent.default_vault.as_deref(), Some("agent"));
        assert_eq!(prof_agent.capture.vault.as_deref(), Some("agent"));
        assert!(prof_agent.capture.prefs_vault.is_none());
        assert!(prof_agent.capture.enabled);
        let agent_v = prof_agent.vault("agent").unwrap();
        assert_eq!(agent_v.policy, ReviewPolicy::Auto);
        assert!(agent_v.git_backup);
        for expected in ["01-Projets", "02-Architecture", "03-Debug-Runbooks", "04-APIs"] {
            assert!(agent_v.folders.contains_key(expected), "dossier manquant {expected}");
        }

        let conf_both = d.path().join("both.conf");
        std::fs::write(
            &conf_both,
            "MEMORY='agent+personal'\nOBSIDIAN_HOME='/vaults'\nAGENT_VAULT='AgentVault'\nPERSONAL_VAULT='PersonalVault'\nHOOKS='format synapse'\n",
        )
        .unwrap();
        let pv_both = detect_agent_brain_at(&conf_both, &home).unwrap().unwrap();
        assert_eq!(pv_both.vaults.len(), 2);
        let prof_both = profile_from_brain(&pv_both).unwrap();
        assert!(prof_both.validate().is_empty());
        assert_eq!(prof_both.capture.vault.as_deref(), Some("agent"));
        assert_eq!(prof_both.capture.prefs_vault.as_deref(), Some("personal"));
        let pers_v = prof_both.vault("personal").unwrap();
        assert_eq!(pers_v.policy, ReviewPolicy::Review);
        assert!(!pers_v.git_backup);
        for expected in ["00-Inbox", "01-Cours", "03-Ressources"] {
            assert!(pers_v.folders.contains_key(expected), "dossier perso manquant {expected}");
        }
    }

    #[test]
    fn missing_profile_returns_none() {
        let d = tempfile::tempdir().unwrap();
        let missing = d.path().join("does-not-exist.conf");
        assert_eq!(detect_agent_brain_at(&missing, d.path()).unwrap(), None);
    }
}
