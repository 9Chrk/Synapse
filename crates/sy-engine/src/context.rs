//! Construction du briefing mémoire pour `sy context --hook` et `sy mcp` (`get_project_context`).
//!
//! Fonctionnement 100 % local (lecture du coffre + index FTS5 SQLite uniquement,
//! aucun appel LLM ni réseau) dans un budget strict de caractères (`capture.context_max_chars`).

use std::collections::BTreeSet;
use std::path::Path;
use sy_types::SyResult;
use sy_vault::render::split_frontmatter;
use sy_vault::Vault;

/// Budget par défaut si non configuré.
pub const DEFAULT_CONTEXT_MAX_CHARS: usize = 4500;
const APIS_DIR: &str = "04-APIs";
const FOOTER: &str = "> Pour retrouver une décision ou un correctif : outil MCP `search_memory` ou `sy search \"<mots-clés>\"`";

/// Note technique liée au projet.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RelatedNote {
    pub path: String,
    pub title: String,
    pub excerpt: String,
}

/// Données collectées pour assembler un briefing borné.
#[derive(Debug, Clone, Default)]
pub struct ContextData {
    pub project: String,
    pub project_note: Option<(String, String)>,
    pub latest_recap: Option<(String, String)>,
    pub related: Vec<RelatedNote>,
    pub preferences: Option<String>,
    pub local_plan: Option<String>,
}

fn slug_norm(s: &str) -> String {
    let lower: String = s.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
    lower.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-")
}

fn truncate_chars(s: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    if s.chars().count() <= max {
        return s.to_string();
    }
    if max == 1 {
        return "…".into();
    }
    let mut out: String = s.chars().take(max - 1).collect();
    out.push('…');
    out
}

fn find_docs_plan_dir(cwd: &Path) -> Option<std::path::PathBuf> {
    let direct = cwd.join("docs/plan");
    if direct.is_dir() {
        return Some(direct);
    }
    for anc in cwd.ancestors() {
        let cand = anc.join("docs/plan");
        if cand.is_dir() {
            return Some(cand);
        }
        if anc.join(".git").exists() {
            break;
        }
    }
    None
}

fn parse_docs_plan(plan_dir: &Path) -> Option<String> {
    let mut parts: Vec<String> = vec![];
    if let Ok(phases_txt) = std::fs::read_to_string(plan_dir.join("phases.md")) {
        let (fields, _, _) = split_frontmatter(&phases_txt);
        let phase = fields.iter().find(|(k, _)| k == "phase").map(|(_, v)| v.as_str()).unwrap_or("");
        let nom = fields.iter().find(|(k, _)| k == "nom").map(|(_, v)| v.as_str()).unwrap_or("");
        if !phase.is_empty() || !nom.is_empty() {
            let label = match (phase.is_empty(), nom.is_empty()) {
                (false, false) => format!("{phase} ({nom})"),
                (false, true) => phase.to_string(),
                (true, false) => nom.to_string(),
                (true, true) => String::new(),
            };
            parts.push(format!("- Phase : {label}"));
        }
    }
    if let Ok(todo_txt) = std::fs::read_to_string(plan_dir.join("a-faire.md")) {
        let mut in_progress: Vec<String> = vec![];
        let mut current: Option<String> = None;
        for line in todo_txt.lines() {
            let t = line.trim();
            if let Some(h) = t.strip_prefix("### ") {
                current = Some(h.trim().to_string());
            } else if t.starts_with("- statut") && t.to_lowercase().contains("en cours") {
                if let Some(h) = current.take() {
                    in_progress.push(h);
                    if in_progress.len() >= 5 {
                        break;
                    }
                }
            }
        }
        if !in_progress.is_empty() {
            parts.push(format!("- En cours : {}", in_progress.join(" ; ")));
        }
    }
    if let Ok(constats_txt) = std::fs::read_to_string(plan_dir.join("constats.md")) {
        let mut in_open = false;
        let mut opens: Vec<String> = vec![];
        for line in constats_txt.lines() {
            let t = line.trim();
            if t.starts_with("## ") {
                in_open = t.eq_ignore_ascii_case("## Ouverts");
                continue;
            }
            if in_open {
                if let Some(h) = t.strip_prefix("### ") {
                    opens.push(h.trim().to_string());
                    if opens.len() >= 5 {
                        break;
                    }
                }
            }
        }
        if !opens.is_empty() {
            parts.push(format!("- Constats ouverts : {}", opens.join(" ; ")));
        }
    }
    (!parts.is_empty()).then(|| parts.join("\n"))
}

/// Lit en priorité `docs/plan/{phases,a-faire,constats}.md` puis se replie sur les anciens fichiers de suivi.
pub fn read_local_plan(cwd: &Path) -> Option<String> {
    if let Some(plan_dir) = find_docs_plan_dir(cwd) {
        if let Some(summary) = parse_docs_plan(&plan_dir) {
            return Some(summary);
        }
    }
    let mut legacy = vec![];
    for track in ["task_plan.md", "findings.md", "progress.md"] {
        if let Ok(txt) = std::fs::read_to_string(cwd.join(track)) {
            let first: String = txt.lines().next().unwrap_or("").trim().chars().take(100).collect();
            legacy.push(format!("[{track}] {first}"));
        }
    }
    (!legacy.is_empty()).then(|| legacy.join("\n"))
}

fn push_section(sections: &mut Vec<String>, rem: &mut usize, header: &str, body: &str, cap: usize) {
    let trimmed = body.trim();
    if trimmed.is_empty() || *rem == 0 {
        return;
    }
    let avail = (*rem).min(cap);
    let prefix = format!("--- {header} ---\n");
    let prefix_chars = prefix.chars().count();
    if avail <= prefix_chars + 16 {
        return;
    }
    let body_cap = avail - prefix_chars - 1;
    let clipped = truncate_chars(trimmed, body_cap);
    let block = format!("{prefix}{clipped}");
    let used = block.chars().count() + 1;
    *rem = rem.saturating_sub(used);
    sections.push(block);
}

/// Assemble un briefing structuré et strictement borné à `max_chars` caractères.
pub fn render_briefing(data: &ContextData, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }
    let header = format!("=== MÉMOIRE (projet: {}) ===", if data.project.is_empty() { "aucun" } else { &data.project });
    let base_chars = header.chars().count() + FOOTER.chars().count() + 2;
    if max_chars <= base_chars {
        return truncate_chars(&format!("{header}\n{FOOTER}"), max_chars);
    }
    let mut rem = max_chars - base_chars;
    let mut sections: Vec<String> = vec![];

    if let Some((name, content)) = &data.project_note {
        let (_, _, body) = split_frontmatter(content);
        let summary = body.trim().lines().take(35).collect::<Vec<_>>().join("\n");
        let cap = (max_chars * 40 / 100).max(400);
        push_section(&mut sections, &mut rem, &format!("Fiche projet ({name})"), &summary, cap);
    }

    if let Some((title, recap_body)) = &data.latest_recap {
        let cap = (max_chars * 22 / 100).max(260);
        push_section(&mut sections, &mut rem, &format!("Dernier récapitulatif ({title})"), recap_body, cap);
    }

    if !data.related.is_empty() {
        let list = data
            .related
            .iter()
            .take(3)
            .map(|r| {
                if r.excerpt.is_empty() {
                    format!("- **{}** (`{}`)", r.title, r.path)
                } else {
                    format!("- **{}** (`{}`)\n  {}", r.title, r.path, r.excerpt)
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        let cap = (max_chars * 24 / 100).max(280);
        push_section(&mut sections, &mut rem, &format!("Notes techniques liées ({})", data.related.len().min(3)), &list, cap);
    }

    if let Some(prefs) = &data.preferences {
        let cap = (max_chars * 14 / 100).max(220);
        push_section(&mut sections, &mut rem, "Préférences durables", prefs, cap);
    }

    if let Some(local) = &data.local_plan {
        let cap = if sections.is_empty() { rem } else { (max_chars * 20 / 100).max(220) };
        if sections.is_empty() && local.starts_with('[') {
            let clipped = truncate_chars(local, rem);
            sections.push(clipped);
        } else {
            push_section(&mut sections, &mut rem, "Plan local (docs/plan/)", local, cap);
        }
    }

    let mut out = Vec::with_capacity(sections.len() + 2);
    out.push(header);
    out.extend(sections);
    out.push(FOOTER.into());
    truncate_chars(&out.join("\n"), max_chars)
}

fn note_mentions_project(raw: &str, path: &str, project: &str, project_slug: &str) -> bool {
    if project.is_empty() {
        return false;
    }
    let low = raw.to_lowercase();
    let p_low = project.to_lowercase();
    let p_path = path.to_lowercase();
    p_path.contains(project_slug)
        || low.contains(&format!("[[{p_low}"))
        || low.contains(&format!("[[{project_slug}"))
        || low.contains(&format!("#{project_slug}"))
        || low.contains(&p_low)
}

fn title_and_excerpt(path: &str, raw: &str) -> (String, String) {
    let (fields, _, body) = split_frontmatter(raw);
    let fm_title = fields
        .iter()
        .find(|(k, _)| k == "title")
        .map(|(_, v)| v.trim_matches('"').trim_matches('\'').trim().to_string())
        .filter(|s| !s.is_empty());
    let h1 = body.lines().find_map(|l| l.trim().strip_prefix("# ")).map(|s| s.trim().to_string());
    let stem = path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_string();
    let title = fm_title.or(h1).unwrap_or(stem);

    let key_lines: Vec<String> = body
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("# ") && !l.starts_with("```"))
        .take(3)
        .map(ToString::to_string)
        .collect();
    let excerpt = truncate_chars(&key_lines.join(" · "), 220);
    (title, excerpt)
}

fn extract_recap_body(raw: &str) -> String {
    let (_, _, body) = split_frontmatter(raw);
    let lines: Vec<&str> = body.lines().map(str::trim_end).filter(|l| !l.trim().is_empty()).take(18).collect();
    lines.join("\n")
}

fn extract_inline_recap(project_raw: &str) -> Option<(String, String)> {
    let (_, _, body) = split_frontmatter(project_raw);
    let mut best_title: Option<String> = None;
    let mut best_lines: Vec<String> = vec![];
    let mut cur_title: Option<String> = None;
    let mut cur_lines: Vec<String> = vec![];

    for line in body.lines() {
        let t = line.trim();
        if let Some(h) = t.strip_prefix("## ") {
            if let Some(ct) = cur_title.take() {
                if best_title.as_deref().is_none_or(|b| ct.as_str() > b) {
                    best_title = Some(ct);
                    best_lines = std::mem::take(&mut cur_lines);
                }
            }
            cur_lines.clear();
            let h_trim = h.trim();
            if h_trim.starts_with("20") && h_trim.chars().nth(4) == Some('-') {
                cur_title = Some(h_trim.to_string());
            }
        } else if cur_title.is_some() && !t.is_empty() && cur_lines.len() < 10 {
            cur_lines.push(t.to_string());
        }
    }
    if let Some(ct) = cur_title.take() {
        if best_title.as_deref().is_none_or(|b| ct.as_str() > b) {
            best_title = Some(ct);
            best_lines = cur_lines;
        }
    }
    best_title.filter(|_| !best_lines.is_empty()).map(|t| (t, best_lines.join("\n")))
}

fn extract_preferences_lines(raw: &str) -> Option<String> {
    let (_, _, body) = split_frontmatter(raw);
    let picked: Vec<&str> = body
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with("# ") && !l.starts_with('>'))
        .filter(|l| l.starts_with("- ") || l.starts_with("## "))
        .take(8)
        .collect();
    let fallback: Vec<&str> = if picked.is_empty() {
        body.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("# ")).take(6).collect()
    } else {
        picked
    };
    (!fallback.is_empty()).then(|| fallback.join("\n"))
}

fn in_related_dirs(note: &str, runbooks_dir: &str, arch_dir: &str) -> bool {
    let n = note.trim_end_matches(".md");
    [runbooks_dir, arch_dir, APIS_DIR].iter().any(|d| !d.is_empty() && n.starts_with(&format!("{d}/")))
}

impl crate::Engine {
    /// Assemble le briefing mémoire enrichi (local uniquement, < 100 ms, borné par `capture.context_max_chars`).
    pub fn project_context(&self, cwd: &str, project_override: Option<&str>) -> SyResult<String> {
        let project =
            project_override.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).unwrap_or_else(|| sy_ingest::capture::project_of(cwd));
        let cfg = self.profile().capture;
        let project_slug = slug_norm(&project);
        let mut data = ContextData { project: project.clone(), local_plan: read_local_plan(Path::new(cwd)), ..Default::default() };

        if cfg.enabled {
            if let Some(vid) = cfg.vault.as_deref() {
                if let Ok(vault) = self.open_vault(vid) {
                    let all_notes = vault.iter_notes();
                    // 1. Fiche projet
                    if !project_slug.is_empty() {
                        let prefix = format!("{}/", cfg.projects_dir);
                        if let Some(n) = all_notes
                            .iter()
                            .find(|n| n.strip_prefix(&prefix).is_some_and(|r| !r.contains('/') && slug_norm(r) == project_slug))
                        {
                            if let Ok(Some(raw)) = vault.read(&format!("{n}.md")) {
                                let name = n.rsplit('/').next().unwrap_or(n).to_string();
                                data.latest_recap = extract_inline_recap(&raw);
                                data.project_note = Some((name, raw));
                            }
                        }
                    }

                    // 2. Dernier récapitulatif de session dans sessions_dir (tri décroissant par date).
                    let sess_prefix = format!("{}/", cfg.sessions_dir);
                    let mut sessions: Vec<&String> = all_notes.iter().filter(|n| n.starts_with(&sess_prefix)).collect();
                    sessions.sort_by(|a, b| b.cmp(a));
                    for s in sessions.into_iter().take(40) {
                        if let Ok(Some(raw)) = vault.read(&format!("{s}.md")) {
                            if project.is_empty() || note_mentions_project(&raw, s, &project, &project_slug) {
                                let (title, _) = title_and_excerpt(s, &raw);
                                let body = extract_recap_body(&raw);
                                if !body.is_empty() {
                                    data.latest_recap = Some((title, body));
                                    break;
                                }
                            }
                        }
                    }

                    // 3. Jusqu'à 3 notes techniques liées (runbooks, architecture, APIs) via scan + FTS5 local.
                    let mut seen: BTreeSet<String> = BTreeSet::new();
                    let mut related: Vec<RelatedNote> = vec![];
                    let mut tech_candidates: Vec<&String> =
                        all_notes.iter().filter(|n| in_related_dirs(n, &cfg.runbooks_dir, &cfg.architecture_dir)).collect();
                    tech_candidates.sort_by(|a, b| b.cmp(a));

                    if !project.is_empty() {
                        for cand in tech_candidates.iter().take(60) {
                            if related.len() >= 3 {
                                break;
                            }
                            if let Ok(Some(raw)) = vault.read(&format!("{cand}.md")) {
                                if note_mentions_project(&raw, cand, &project, &project_slug) && seen.insert((*cand).clone()) {
                                    let (title, excerpt) = title_and_excerpt(cand, &raw);
                                    related.push(RelatedNote { path: format!("{cand}.md"), title, excerpt });
                                }
                            }
                        }
                        if related.len() < 3 {
                            let scope = vec![vid.to_string()];
                            if let Ok(hits) = self.queue.search_scoped(&project, Some(vid), Some(&scope), 12) {
                                for h in hits {
                                    if related.len() >= 3 {
                                        break;
                                    }
                                    let norm_p = h.path.trim_end_matches(".md").to_string();
                                    if !in_related_dirs(&norm_p, &cfg.runbooks_dir, &cfg.architecture_dir) || !seen.insert(norm_p.clone()) {
                                        continue;
                                    }
                                    if let Ok(Some(raw)) = vault.read(&format!("{norm_p}.md")) {
                                        let (title, excerpt) = title_and_excerpt(&norm_p, &raw);
                                        related.push(RelatedNote { path: format!("{norm_p}.md"), title, excerpt });
                                    }
                                }
                            }
                        }
                    }
                    data.related = related;
                }
            }

            // 4. Préférences durables (masquées par Redactor avant tout affichage).
            if let Some(pvid) = cfg.prefs_vault.as_deref() {
                if let Ok(pv) = self.open_vault(pvid) {
                    if let Ok(Some(raw)) = pv.read(&Vault::note_rel(&cfg.prefs_note)) {
                        let scrubbed = self.redactor().scrub(&raw);
                        data.preferences = extract_preferences_lines(&scrubbed);
                    }
                }
            }
        }

        Ok(render_briefing(&data, cfg.context_max_chars))
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::disallowed_methods)]
    use super::*;
    use std::sync::Arc;
    use sy_config::AppPaths;

    #[test]
    fn budget_strict_avec_utf8_multioctet() {
        let data = ContextData {
            project: "synapse".into(),
            project_note: Some(("synapse".into(), "---\ntitle: S\n---\n# Synapse\n".to_string() + &"Décision clé éàüô — ".repeat(200))),
            latest_recap: Some(("Récap récent".into(), "Prochaine étape détaillée éàç".repeat(40))),
            related: vec![
                RelatedNote { path: "03-Debug-Runbooks/r1.md".into(), title: "Runbook 1".into(), excerpt: "Correction SQLite éà".into() },
                RelatedNote { path: "02-Architecture/a1.md".into(), title: "ADR 1".into(), excerpt: "Choix FTS5".into() },
            ],
            preferences: Some("- Toujours commenter en français.\n- Tests en TDD.".into()),
            local_plan: Some("- Phase : 6 (Finition)".into()),
        };
        let out = render_briefing(&data, 900);
        assert!(out.chars().count() <= 900, "chars={}", out.chars().count());
        assert!(out.starts_with("=== MÉMOIRE (projet: synapse) ==="));
        assert!(out.contains("search_memory") || out.len() <= 900);
    }

    #[test]
    fn fallback_docs_plan_et_legacy() {
        let d = tempfile::tempdir().unwrap();
        let p_docs = d.path().join("with-docs");
        std::fs::create_dir_all(p_docs.join("docs/plan")).unwrap();
        std::fs::write(p_docs.join("docs/plan/phases.md"), "---\nphase: 6\nnom: Finition\n---\n").unwrap();
        std::fs::write(
            p_docs.join("docs/plan/a-faire.md"),
            "### T-007 · Contexte\n- statut : en cours\n\n### T-008 · Garden\n- statut : à faire\n",
        )
        .unwrap();
        std::fs::write(
            p_docs.join("docs/plan/constats.md"),
            "## Ouverts\n\n### C-010 · Contexte court\n\n## Résolus\n\n### C-001 · Vieux\n",
        )
        .unwrap();
        let plan = read_local_plan(&p_docs).unwrap();
        assert!(plan.contains("Phase : 6 (Finition)"), "{plan}");
        assert!(plan.contains("T-007") && !plan.contains("T-008"), "{plan}");
        assert!(plan.contains("C-010") && !plan.contains("C-001"), "{plan}");

        let p_leg = d.path().join("legacy");
        std::fs::create_dir_all(&p_leg).unwrap();
        std::fs::write(p_leg.join("task_plan.md"), "# Plan legacy\nsuite\n").unwrap();
        let leg = read_local_plan(&p_leg).unwrap();
        assert_eq!(leg, "[task_plan.md] # Plan legacy");
    }

    #[test]
    fn context_selectionne_recap_trois_notes_et_masque_preferences() {
        let d = tempfile::tempdir().unwrap();
        let sy_home = d.path().join("sy-home");
        let mem = d.path().join("AgentVault");
        let prefs = d.path().join("PersonalVault");
        for sub in ["01-Projets", "02-Architecture", "03-Debug-Runbooks", "04-APIs", "05-Sessions/2026-12"] {
            std::fs::create_dir_all(mem.join(sub)).unwrap();
        }
        std::fs::create_dir_all(prefs.join("03-Ressources")).unwrap();

        std::fs::write(
            mem.join("01-Projets/monapp.md"),
            "---\ntitle: monapp\n---\n# monapp\n\n## Contraintes & Règles\n- Rust pur sans unsafe.\n",
        )
        .unwrap();
        std::fs::write(
            mem.join("05-Sessions/2026-12/2026-12-01-ancien.md"),
            "---\ntitle: Ancien récap\ntags: [session, monapp]\n---\n# Ancien récap\nVieux contenu.\n",
        )
        .unwrap();
        std::fs::write(
            mem.join("05-Sessions/2026-12/2026-12-07-dernier.md"),
            "---\ntitle: Session SQLite\ntags: [session, monapp]\n---\n# Session SQLite\n## Prochaines étapes\n- [ ] Valider le briefing enrichi.\n",
        )
        .unwrap();
        for (i, dir) in ["03-Debug-Runbooks", "02-Architecture", "04-APIs", "03-Debug-Runbooks"].iter().enumerate() {
            std::fs::write(
                mem.join(format!("{dir}/note-{i}.md")),
                format!("---\ntitle: Note {i}\n---\n# Note {i}\nConcerne [[monapp]] et règle technique {i}.\n"),
            )
            .unwrap();
        }
        std::fs::write(mem.join("03-Debug-Runbooks/autre-projet.md"), "---\ntitle: Autre\n---\n# Autre\nNe parle que d'un autre dépôt.\n")
            .unwrap();
        let secret = format!("sk-{}1234567890abcdefghijklmnop", "ant-");
        std::fs::write(
            prefs.join("03-Ressources/profil-et-preferences.md"),
            format!("---\ntitle: Prefs\n---\n# Prefs\n- Préfère des tests unitaires déterministes.\n- Clé : {secret}\n"),
        )
        .unwrap();

        let paths = AppPaths::under(&sy_home);
        paths.ensure().unwrap();
        std::fs::write(
            paths.profile(),
            format!(
                "version = 2\n[[vaults]]\nid = 'mem'\npath = '{}'\n[[vaults]]\nid = 'prefs'\npath = '{}'\n[capture]\nvault = 'mem'\nprefs_vault = 'prefs'\ncontext_max_chars = 4500\n",
                mem.display(),
                prefs.display()
            ),
        )
        .unwrap();

        let engine = crate::Engine::open(paths, d.path().join("presets"), Arc::new(sy_secrets::MemoryStore::default())).unwrap();
        let out = engine.project_context("/tmp/monapp", Some("monapp")).unwrap();
        assert!(out.contains("Rust pur sans unsafe"), "{out}");
        assert!(out.contains("Valider le briefing enrichi"), "{out}");
        assert!(!out.contains("Vieux contenu"), "{out}");
        let linked_count = out.matches("- **Note ").count();
        assert_eq!(linked_count, 3, "max 3 notes liées attendues : {out}");
        assert!(!out.contains("Autre"), "{out}");
        assert!(out.contains("Préfère des tests unitaires déterministes"), "{out}");
        assert!(!out.contains(&secret), "secret fuité dans le briefing : {out}");
        assert!(out.chars().count() <= 4500);
    }

    #[test]
    fn coffre_absent_ou_vide_sans_panique() {
        let d = tempfile::tempdir().unwrap();
        let paths = AppPaths::under(&d.path().join("sy-home"));
        paths.ensure().unwrap();
        let missing_vault = d.path().join("MissingVault");
        std::fs::write(
            paths.profile(),
            format!("version = 2\n[[vaults]]\nid = 'mem'\npath = '{}'\n[capture]\nvault = 'mem'\n", missing_vault.display()),
        )
        .unwrap();
        let engine = crate::Engine::open(paths, d.path().join("presets"), Arc::new(sy_secrets::MemoryStore::default())).unwrap();
        let out = engine.project_context(d.path().to_str().unwrap(), Some("demo")).unwrap();
        assert!(out.contains("=== MÉMOIRE (projet: demo) ==="), "{out}");
        assert!(out.contains("sy search"), "{out}");
    }
}
