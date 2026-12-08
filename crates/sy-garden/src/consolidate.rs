//! Consolidation et hygiène mémoire déterministe (`sy garden --consolidate`).
//!
//! Trois passes pures et idempotentes :
//! 1. Rotation des récaps datés > N jours (défaut 30) vers `01-Projets/Archives/<projet>-YYYY.md`
//!    via `CreateNote`/`AppendSection` + `ArchiveSection` (`[[...]]` sous `## Archives`).
//! 2. Déduplication des puces quasi-identiques dans les fiches projet (`01-Projets/*.md`,
//!    hors sections archivées, `## Archives`, `## Liens`, et hors notes verrouillées) via
//!    normalisation casse/accents/ponctuation et similarité Jaccard (mots/trigrammes ≥ 0,80).
//! 3. Mise à jour bornée de `00-Index/MEMORY.md` strictement entre `<!-- sy:memory:start -->`
//!    et `<!-- sy:memory:end -->`, sans jamais toucher au texte manuel autour.
//!
//! Lecture seule sur disque : produit uniquement un `WritePlan` appliqué et annulable via `sy-vault`.

use crate::{norm, note_wikilinks, resolve};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::OnceLock;
use sy_config::Profile;
use sy_types::{SyResult, WriteOp, WritePlan};
use sy_vault::{render, Vault};
use unicode_normalization::UnicodeNormalization;

pub const MEMORY_START: &str = "<!-- sy:memory:start -->";
pub const MEMORY_END: &str = "<!-- sy:memory:end -->";
const JACCARD_THRESHOLD: f64 = 0.80;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConsolidateReport {
    pub vault: String,
    pub dry_run: bool,
    pub duplicates_pruned: usize,
    pub recaps_archived: usize,
    pub memory_index_updated: bool,
    pub files_touched: Vec<String>,
    pub job_id: Option<String>,
    pub plan_ops: usize,
}

#[derive(Debug, Clone)]
pub struct ConsolidatePlan {
    pub plan: Option<WritePlan>,
    pub report: ConsolidateReport,
}

/// Extrait la première date `YYYY-MM-DD` trouvée dans `s`.
fn extract_ymd(s: &str) -> Option<(String, i32, u32, u32)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"\b(\d{4})-(\d{2})-(\d{2})\b").expect("regex"));
    let caps = re.captures(s)?;
    let y: i32 = caps[1].parse().ok()?;
    let m: u32 = caps[2].parse().ok()?;
    let d: u32 = caps[3].parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) {
        return None;
    }
    Some((caps[0].to_string(), y, m, d))
}

/// Convertit une date civile grégorienne `(y, m, d)` en nombre de jours depuis l'époque Unix
/// (algorithme civil d'Howard Hinnant, sans dépendance externe).
fn days_from_civil(y: i32, m: u32, d: u32) -> i64 {
    let y = i64::from(y) - if m <= 2 { 1 } else { 0 };
    let m = i64::from(m);
    let d = i64::from(d);
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn atx_heading_info(line: &str) -> Option<(usize, &str)> {
    let line = line.strip_suffix('\r').unwrap_or(line);
    let spaces = line.bytes().take_while(|&b| b == b' ').count();
    if spaces > 3 {
        return None;
    }
    let rest = &line[spaces..];
    let hashes = rest.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let after = &rest[hashes..];
    if after.is_empty() || after.starts_with(' ') || after.starts_with('\t') {
        Some((hashes, after.trim()))
    } else {
        None
    }
}

fn update_fence(fence: &mut Option<(char, usize)>, line: &str) -> bool {
    let line = line.strip_suffix('\r').unwrap_or(line);
    let leading = line.bytes().take_while(|&b| b == b' ').count();
    if leading > 3 {
        return false;
    }
    let rest = &line[leading..];
    let Some(first) = rest.chars().next() else { return false };
    if first != '`' && first != '~' {
        return false;
    }
    let run = rest.bytes().take_while(|&b| b == first as u8).count();
    if run < 3 {
        return false;
    }
    let after = &rest[run..];
    match *fence {
        None => {
            if first == '`' && after.contains('`') {
                return false;
            }
            *fence = Some((first, run));
            true
        }
        Some((ch, min)) => {
            if first == ch && run >= min && after.bytes().all(|b| b == b' ' || b == b'\t') {
                *fence = None;
                true
            } else {
                false
            }
        }
    }
}

struct RecapCandidate {
    start_line: usize,
    end_line: usize,
    heading_line: String,
    year: i32,
    body: String,
}

fn find_old_recaps(body: &str, today_days: i64, after_days: u32) -> Vec<RecapCandidate> {
    let lines: Vec<&str> = body.lines().collect();
    let mut fence = None;
    let mut headings: Vec<(usize, usize, String, String)> = vec![]; // (line_idx, level, raw_heading_line, title_text)

    for (idx, line) in lines.iter().enumerate() {
        let is_f = update_fence(&mut fence, line);
        if !is_f && fence.is_none() {
            if let Some((lvl, title)) = atx_heading_info(line) {
                if (2..=3).contains(&lvl) {
                    headings.push((idx, lvl, line.trim_end().to_string(), title.to_string()));
                }
            }
        }
    }

    let mut last_h2_lower = String::new();
    let mut out: Vec<RecapCandidate> = vec![];
    let mut covered_until = 0usize;

    for (hi, &(start, lvl, ref raw_h, ref title)) in headings.iter().enumerate() {
        let title_lower = title.to_lowercase();
        if lvl == 2 {
            last_h2_lower = title_lower.clone();
        }
        if start < covered_until || title_lower == "archives" || title_lower == "liens" {
            continue;
        }
        let Some((date_str, year, m, d)) = extract_ymd(title) else {
            continue;
        };
        let is_recap = title_lower.contains("récap")
            || title_lower.contains("recap")
            || title_lower.contains("session")
            || last_h2_lower.contains("récap")
            || last_h2_lower.contains("recap")
            || title.trim_start().starts_with(&date_str);
        if !is_recap {
            continue;
        }
        let sec_days = days_from_civil(year, m, d);
        if today_days - sec_days <= i64::from(after_days) {
            continue;
        }

        // La fin de la section va jusqu'au prochain titre de niveau <= `lvl`.
        let mut end = lines.len();
        for &(next_idx, next_lvl, _, _) in &headings[hi + 1..] {
            if next_lvl <= lvl {
                end = next_idx;
                break;
            }
        }
        covered_until = end;
        let sec_body = lines[start + 1..end].join("\n").trim().to_string();
        out.push(RecapCandidate { start_line: start, end_line: end, heading_line: raw_h.clone(), year, body: sec_body });
    }
    out
}

fn strip_accents_lower(s: &str) -> String {
    s.nfd().filter(|c| !('\u{0300}'..='\u{036f}').contains(c)).flat_map(char::to_lowercase).collect()
}

fn normalize_bullet_text(trimmed: &str) -> (Option<i64>, Option<String>, String) {
    let content = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* ")).unwrap_or(trimmed).trim();
    static DATE_PREFIX_RE: OnceLock<Regex> = OnceLock::new();
    let dp = DATE_PREFIX_RE.get_or_init(|| Regex::new(r"^(\d{4}-\d{2}-\d{2})\s*[:—-]\s*").expect("regex"));
    let (date_days, rest) = if let Some(caps) = dp.captures(content) {
        let days = extract_ymd(&caps[1]).map(|(_, y, m, d)| days_from_civil(y, m, d));
        (days, &content[caps[0].len()..])
    } else {
        (extract_ymd(content).map(|(_, y, m, d)| days_from_civil(y, m, d)), content)
    };

    static LINK_RE: OnceLock<Regex> = OnceLock::new();
    let link_re = LINK_RE.get_or_init(|| Regex::new(r"^\[\[([^\]|#^\r\n]+)(?:[#^][^\]|\r\n]*)?(?:\|[^\]\r\n]*)?\]\]").expect("regex"));
    let link_target = link_re.captures(rest.trim()).map(|c| strip_accents_lower(c[1].trim().trim_end_matches(".md")));

    let lowered = strip_accents_lower(rest);
    let cleaned: String = lowered
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    (date_days, link_target, cleaned)
}

fn jaccard(a: &BTreeSet<String>, b: &BTreeSet<String>) -> f64 {
    if a.is_empty() && b.is_empty() {
        return 1.0;
    }
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let inter = a.intersection(b).count() as f64;
    let union = a.union(b).count() as f64;
    inter / union
}

fn char_trigrams(s: &str) -> BTreeSet<String> {
    let chars: Vec<char> = s.chars().collect();
    if chars.len() < 3 {
        return BTreeSet::new();
    }
    chars.windows(3).map(|w| w.iter().collect()).collect()
}

fn bullet_similarity(a_norm: &str, b_norm: &str, a_link: Option<&str>, b_link: Option<&str>) -> f64 {
    if let (Some(la), Some(lb)) = (a_link, b_link) {
        return if la == lb { 1.0 } else { 0.0 };
    }
    if a_norm == b_norm {
        return 1.0;
    }
    let a_words: BTreeSet<String> = a_norm.split_whitespace().map(String::from).collect();
    let b_words: BTreeSet<String> = b_norm.split_whitespace().map(String::from).collect();
    if a_words.len() < 3 && b_words.len() < 3 && a_norm.chars().count() < 16 {
        return 0.0;
    }
    let wj = jaccard(&a_words, &b_words);
    let tj = jaccard(&char_trigrams(a_norm), &char_trigrams(b_norm));
    wj.max(tj)
}

#[derive(Clone)]
struct BulletItem {
    line_idx: usize,
    section: String,
    raw: String,
    date_days: Option<i64>,
    link_target: Option<String>,
    norm_text: String,
}

fn find_duplicate_bullets(body: &str, skip_ranges: &[(usize, usize)]) -> Vec<String> {
    let mut fence = None;
    let mut current_section = String::new();
    let mut items: Vec<BulletItem> = vec![];

    for (idx, line) in body.lines().enumerate() {
        let in_archived = skip_ranges.iter().any(|&(s, e)| idx >= s && idx < e);
        let is_f = update_fence(&mut fence, line);
        if is_f || fence.is_some() {
            continue;
        }
        if let Some((_, title)) = atx_heading_info(line) {
            current_section = title.to_lowercase();
            continue;
        }
        if in_archived || current_section == "archives" || current_section == "liens" {
            continue;
        }
        let trimmed = line.trim();
        if !(trimmed.starts_with("- ") || trimmed.starts_with("* ")) {
            continue;
        }
        let (date_days, link_target, norm_text) = normalize_bullet_text(trimmed);
        if norm_text.is_empty() && link_target.is_none() {
            continue;
        }
        items.push(BulletItem {
            line_idx: idx,
            section: current_section.clone(),
            raw: trimmed.to_string(),
            date_days,
            link_target,
            norm_text,
        });
    }

    let n = items.len();
    let mut visited = vec![false; n];
    let mut losers: Vec<String> = vec![];

    for i in 0..n {
        if visited[i] {
            continue;
        }
        visited[i] = true;
        let mut cluster = vec![i];
        let mut queue = vec![i];
        while let Some(cur) = queue.pop() {
            for j in 0..n {
                if visited[j] || items[j].section != items[cur].section {
                    continue;
                }
                let sim = bullet_similarity(
                    &items[cur].norm_text,
                    &items[j].norm_text,
                    items[cur].link_target.as_deref(),
                    items[j].link_target.as_deref(),
                );
                if sim >= JACCARD_THRESHOLD {
                    visited[j] = true;
                    cluster.push(j);
                    queue.push(j);
                }
            }
        }
        if cluster.len() <= 1 {
            continue;
        }
        // Conserve la puce la plus récente (date), sinon la plus complète, sinon la dernière écrite.
        let winner = *cluster
            .iter()
            .max_by(|&&a, &&b| {
                let da = items[a].date_days.unwrap_or(i64::MIN);
                let db = items[b].date_days.unwrap_or(i64::MIN);
                da.cmp(&db)
                    .then_with(|| items[a].raw.chars().count().cmp(&items[b].raw.chars().count()))
                    .then_with(|| items[a].line_idx.cmp(&items[b].line_idx))
            })
            .expect("cluster non vide");
        for idx in cluster {
            if idx != winner {
                losers.push(items[idx].raw.clone());
            }
        }
    }
    losers
}

fn note_sort_date(rel_no_md: &str, text: &str) -> String {
    let (fm, _, _) = render::split_frontmatter(text);
    let date = fm
        .iter()
        .find(|(k, _)| k == "updated")
        .or_else(|| fm.iter().find(|(k, _)| k == "created"))
        .map(|(_, v)| v.trim().trim_matches('"').trim_matches('\'').trim().to_string())
        .filter(|s| !s.is_empty());
    date.unwrap_or_else(|| extract_ymd(rel_no_md).map(|(d, _, _, _)| d).unwrap_or_default())
}

fn render_memory_block(vault: &Vault, profile: &Profile, index_rel: &str, created_archives: &BTreeSet<String>) -> SyResult<String> {
    let projects_prefix = format!("{}/", profile.capture.projects_dir.trim_end_matches('/'));
    let runbooks_prefix = format!("{}/", profile.capture.runbooks_dir.trim_end_matches('/'));
    let arch_prefix = format!("{}/", profile.capture.architecture_dir.trim_end_matches('/'));
    let archives_sub = format!("{projects_prefix}Archives/");
    let index_no_md = index_rel.trim_end_matches(".md");

    let mut content_notes: Vec<String> = vault.iter_notes().into_iter().filter(|n| n.as_str() != index_no_md).collect();
    for arch in created_archives {
        let a_no_md = arch.trim_end_matches(".md").to_string();
        if !content_notes.contains(&a_no_md) {
            content_notes.push(a_no_md);
        }
    }

    let mut projects: Vec<(String, String)> = vec![];
    let mut technical: Vec<(String, String, String)> = vec![]; // (sort_date, path_no_md, title)
    let mut by_path: BTreeMap<String, &String> = BTreeMap::new();
    let mut by_name: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for n in &content_notes {
        by_path.insert(norm(n), n);
        let stem = norm(n.rsplit('/').next().unwrap_or(n));
        by_name.entry(stem).or_default().push(n.clone());
    }

    let mut texts: BTreeMap<String, String> = BTreeMap::new();
    for n in &content_notes {
        let rel = format!("{n}.md");
        if let Some(text) = vault.read(&rel)? {
            let meta = render::extract_meta(n, &text);
            if n.starts_with(&projects_prefix) && !n.starts_with(&archives_sub) {
                let rest = &n[projects_prefix.len()..];
                if !rest.contains('/') {
                    projects.push((n.clone(), meta.title));
                }
            } else if n.starts_with(&runbooks_prefix) || n.starts_with(&arch_prefix) {
                technical.push((note_sort_date(n, &text), n.clone(), meta.title));
            }
            texts.insert(n.clone(), text);
        }
    }

    let mut incoming: BTreeSet<String> = BTreeSet::new();
    for (n, text) in &texts {
        for l in note_wikilinks(text) {
            if let Some(target) = resolve(&l, &by_path, &by_name) {
                if target != n {
                    incoming.insert(target.clone());
                }
            }
        }
    }
    // Toute archive créée par ce plan reçoit un lien `- [[...]]` depuis sa fiche projet.
    for arch in created_archives {
        incoming.insert(arch.trim_end_matches(".md").to_string());
    }
    let orphans = content_notes.iter().filter(|n| !incoming.contains(*n)).count();

    projects.sort_by(|a, b| a.0.cmp(&b.0));
    technical.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| b.1.cmp(&a.1)));
    technical.truncate(10);

    let mut out = String::from("## Projets actifs\n");
    if projects.is_empty() {
        out.push_str("- Aucun projet actif\n");
    } else {
        for (p, title) in &projects {
            out.push_str(&format!("- [[{p}|{title}]]\n"));
        }
    }

    out.push_str("\n## Derniers runbooks & ADR\n");
    if technical.is_empty() {
        out.push_str("- Aucun runbook ou ADR\n");
    } else {
        for (_, p, title) in &technical {
            out.push_str(&format!("- [[{p}|{title}]]\n"));
        }
    }

    out.push_str("\n## Santé du coffre\n");
    out.push_str(&format!("- Notes : {} · Orphelines : {}", content_notes.len(), orphans));
    Ok(out)
}

/// Construit le `WritePlan` déterministe et idempotent de consolidation pour `vault` à la date `today`.
pub fn consolidate_plan(vault: &Vault, profile: &Profile, today: &str) -> SyResult<ConsolidatePlan> {
    let today_days = extract_ymd(today).map(|(_, y, m, d)| days_from_civil(y, m, d)).unwrap_or(0);
    let projects_dir = profile.capture.projects_dir.trim_end_matches('/');
    let projects_prefix = format!("{projects_dir}/");
    let archive_after_days = profile.garden.archive_recaps_after_days;

    let mut ops: Vec<WriteOp> = vec![];
    let mut base: Vec<(String, Option<String>)> = vec![];
    let mut base_seen: BTreeSet<String> = BTreeSet::new();
    let mut created_archives: BTreeSet<String> = BTreeSet::new();
    let mut recaps_archived = 0usize;
    let mut duplicates_pruned = 0usize;

    let mut record_base = |rel: &str| -> SyResult<()> {
        let norm_rel = Vault::note_rel(rel);
        if base_seen.insert(norm_rel.clone()) {
            base.push((norm_rel.clone(), vault.fingerprint(&norm_rel)?));
        }
        Ok(())
    };

    for note in vault.iter_notes() {
        let Some(rest) = note.strip_prefix(&projects_prefix) else {
            continue;
        };
        if rest.contains('/') {
            continue;
        }
        let note_rel = format!("{note}.md");
        if !vault.folder_allowed(&note_rel) {
            continue;
        }
        let text = vault.read(&note_rel)?.unwrap_or_default();
        if render::is_locked(&text) {
            continue;
        }
        let (_, _, body) = render::split_frontmatter(&text);

        let recaps = find_old_recaps(body, today_days, archive_after_days);
        let mut archived_ranges: Vec<(usize, usize)> = vec![];

        for recap in recaps {
            let archive_rel = format!("{projects_dir}/Archives/{rest}-{:04}.md", recap.year);
            if vault.jail(&archive_rel).is_err() || !vault.folder_allowed(&archive_rel) {
                continue;
            }
            if let Some(existing_arch) = vault.read(&archive_rel)? {
                if render::is_locked(&existing_arch) {
                    continue;
                }
            }
            record_base(&archive_rel)?;
            record_base(&note_rel)?;

            let section_heading = recap.heading_line.trim_start_matches('#').trim().to_string();
            let section_body = if recap.body.is_empty() { "(section archivée)".to_string() } else { recap.body.clone() };
            if !vault.exists(&archive_rel) && created_archives.insert(archive_rel.clone()) {
                let fm = vec![
                    ("title".into(), format!("{rest} — Archives {:04}", recap.year)),
                    ("type".into(), "archive".into()),
                    ("tags".into(), "[project, archive]".into()),
                    ("created".into(), today.to_string()),
                    ("updated".into(), today.to_string()),
                ];
                let arch_doc_body = format!("# {rest} — Archives {:04}\n\n## {section_heading}\n\n{section_body}", recap.year);
                ops.push(WriteOp::CreateNote { path: archive_rel.clone(), frontmatter: fm, body: arch_doc_body });
            } else {
                ops.push(WriteOp::AppendSection { path: archive_rel.clone(), heading: section_heading, body: section_body });
            }

            ops.push(WriteOp::ArchiveSection { path: note_rel.clone(), heading: recap.heading_line, archive_path: archive_rel });
            archived_ranges.push((recap.start_line, recap.end_line));
            recaps_archived += 1;
        }

        let dupes = find_duplicate_bullets(body, &archived_ranges);
        if !dupes.is_empty() {
            record_base(&note_rel)?;
            duplicates_pruned += dupes.len();
            ops.push(WriteOp::PruneBullets { path: note_rel, bullets: dupes });
        }
    }

    let mut memory_index_updated = false;
    let index_rel = Vault::note_rel(&profile.capture.index_note);
    if vault.jail(&index_rel).is_ok() && vault.folder_allowed(&index_rel) {
        let existing = vault.read(&index_rel)?;
        if !existing.as_deref().is_some_and(render::is_locked) {
            let mem_block = render_memory_block(vault, profile, &index_rel, &created_archives)?;
            if let Some(cur) = existing {
                if render::replace_marked_block(&cur, MEMORY_START, MEMORY_END, &mem_block, today)?.is_some() {
                    record_base(&index_rel)?;
                    ops.push(WriteOp::ReplaceMarkedBlock {
                        path: index_rel.clone(),
                        start_marker: MEMORY_START.to_string(),
                        end_marker: MEMORY_END.to_string(),
                        body: mem_block,
                    });
                    memory_index_updated = true;
                }
            } else {
                record_base(&index_rel)?;
                let fm = vec![
                    ("title".into(), "Mémoire du coffre".into()),
                    ("type".into(), "index".into()),
                    ("tags".into(), "[index, memory]".into()),
                    ("created".into(), today.to_string()),
                    ("updated".into(), today.to_string()),
                ];
                let full_body = format!("# Mémoire du coffre\n\n{MEMORY_START}\n{mem_block}\n{MEMORY_END}");
                ops.push(WriteOp::CreateNote { path: index_rel.clone(), frontmatter: fm, body: full_body });
                memory_index_updated = true;
            }
        }
    }

    let plan_ops = ops.len();
    let files_touched: Vec<String> = base.iter().map(|(p, _)| p.clone()).collect();
    let plan = if ops.is_empty() {
        None
    } else {
        Some(WritePlan {
            job_id: String::new(),
            vault: vault.id.clone(),
            ops,
            confidence: 1.0,
            rationale: "consolidation déterministe de la mémoire (sy garden --consolidate)".into(),
            provider_usage: vec![],
            base,
        })
    };

    Ok(ConsolidatePlan {
        plan,
        report: ConsolidateReport {
            vault: vault.id.clone(),
            dry_run: false,
            duplicates_pruned,
            recaps_archived,
            memory_index_updated,
            files_touched,
            job_id: None,
            plan_ops,
        },
    })
}

#[cfg(test)]
#[allow(clippy::disallowed_methods)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::tempdir;

    fn test_profile() -> Profile {
        Profile::parse(
            r#"
version = 2
[[vaults]]
id = "mem"
path = "/tmp/unused"
  [vaults.folders."00-Index"]
  [vaults.folders."01-Projets"]
  [vaults.folders."02-Architecture"]
  [vaults.folders."03-Debug-Runbooks"]
"#,
        )
        .unwrap()
    }

    fn setup_vault() -> (tempfile::TempDir, Vault, Profile) {
        let dir = tempdir().unwrap();
        for f in ["00-Inbox", "00-Index", "01-Projets", "02-Architecture", "03-Debug-Runbooks"] {
            fs::create_dir_all(dir.path().join(f)).unwrap();
        }
        let v = Vault::open(
            "mem",
            dir.path(),
            vec!["00-Index".into(), "01-Projets".into(), "02-Architecture".into(), "03-Debug-Runbooks".into()],
            "00-Inbox",
            "99-Archives",
            &dir.path().join(".sy-test.lock"),
        )
        .unwrap();
        (dir, v, test_profile())
    }

    #[test]
    fn t008_deduplicates_near_identical_bullets_and_archives_old_recaps() {
        let (dir, v, profile) = setup_vault();
        let proj = dir.path().join("01-Projets/alpha.md");
        fs::write(
            &proj,
            "\
---
title: Projet Alpha
type: projet
tags: [project]
created: 2026-01-01
updated: 2026-01-01
---
# Projet Alpha

## Faits
- Utiliser SQLite WAL pour la persistance locale du moteur
- utiliser sqlite wal pour la persistance locale du moteur !
- Préférer les écrivains atomiques sous verrou exclusif
- [[02-Architecture/adr-01|ADR 01]]
- [[03-Debug-Runbooks/rb-02|RB 02]]

## Récap 2026-10-01
Travail ancien terminé sur le moteur SQLite.

## Récap 2026-12-01
Récap récent à conserver tel quel.
",
        )
        .unwrap();
        fs::write(
            dir.path().join("02-Architecture/adr-01.md"),
            "---\ntitle: ADR Stockage\ntype: adr\ntags: [arch]\ncreated: 2026-11-20\nupdated: 2026-11-20\n---\n# ADR Stockage\n",
        )
        .unwrap();

        let cp = consolidate_plan(&v, &profile, "2026-12-07").unwrap();
        assert_eq!(cp.report.duplicates_pruned, 1, "un doublon flou fusionné : {:?}", cp.report);
        assert_eq!(cp.report.recaps_archived, 1, "un récap > 30 jours archivé");
        assert!(cp.report.memory_index_updated);

        let plan = cp.plan.expect("WritePlan attendu");
        v.apply(&plan, "2026-12-07").unwrap();

        let after_proj = fs::read_to_string(&proj).unwrap();
        assert_eq!(after_proj.to_lowercase().matches("sqlite wal").count(), 1, "{after_proj}");
        assert!(after_proj.contains("écrivains atomiques"), "{after_proj}");
        assert!(after_proj.contains("[[02-Architecture/adr-01|ADR 01]]") && after_proj.contains("[[03-Debug-Runbooks/rb-02|RB 02]]"));
        assert!(!after_proj.contains("Travail ancien terminé"), "{after_proj}");
        assert!(after_proj.contains("Récap récent à conserver"), "{after_proj}");
        assert!(after_proj.contains("[[01-Projets/Archives/alpha-2026]]"), "{after_proj}");

        let archive = fs::read_to_string(dir.path().join("01-Projets/Archives/alpha-2026.md")).unwrap();
        assert!(archive.contains("Récap 2026-10-01") && archive.contains("Travail ancien terminé"), "{archive}");

        // Deuxième passe immédiatement après : idempotente (aucun plan).
        let cp2 = consolidate_plan(&v, &profile, "2026-12-07").unwrap();
        assert!(cp2.plan.is_none(), "consolidation doit être idempotente : {:?}", cp2.report);
    }

    #[test]
    fn t008_memory_index_preserves_manual_text_and_respects_lock() {
        let (dir, v, profile) = setup_vault();
        let mem_path = dir.path().join("00-Index/MEMORY.md");
        fs::write(
            &mem_path,
            "\
---
title: Ma Mémoire
type: index
---
# Notes personnelles en haut
Texte manuel à ne jamais écraser.

<!-- sy:memory:start -->
Ancien contenu obsolète
<!-- sy:memory:end -->

# Notes personnelles en bas
Paragraphe manuel final 100 % préservé.
",
        )
        .unwrap();
        fs::write(
            dir.path().join("01-Projets/locked.md"),
            "---\ntitle: Locked\nsy_lock: true\n---\n# Locked\n- Duplicata A identique\n- Duplicata A identique\n",
        )
        .unwrap();

        let cp = consolidate_plan(&v, &profile, "2026-12-07").unwrap();
        assert_eq!(cp.report.duplicates_pruned, 0, "note verrouillée intouchable");
        assert!(cp.report.memory_index_updated);
        v.apply(&cp.plan.unwrap(), "2026-12-07").unwrap();

        let updated = fs::read_to_string(&mem_path).unwrap();
        assert!(updated.contains("Texte manuel à ne jamais écraser."));
        assert!(updated.contains("Paragraphe manuel final 100 % préservé."));
        assert!(!updated.contains("Ancien contenu obsolète"));
        assert!(updated.contains("[[01-Projets/locked|Locked]]"));
    }
}
