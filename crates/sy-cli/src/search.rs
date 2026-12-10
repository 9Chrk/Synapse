//! Commandes `sy search` et `sy reindex` (index plein texte local).

use anyhow::Result;
use sy_engine::Engine;
use sy_queue::{SearchHit, SearchMode};

/// Même présentation que `format_search_results` de `kb/search.py`.
pub fn format_results(hits: &[SearchHit]) -> String {
    if hits.is_empty() {
        return "Aucune connaissance trouvée dans la mémoire locale.".into();
    }
    let mut out = vec![format!("=== Résultats mémoire ({} note(s)) ===", hits.len())];
    for (i, h) in hits.iter().enumerate() {
        out.push(format!("\n[{}] {} ({}/{})", i + 1, h.title, h.vault, h.path));
        out.push(format!("    score: {:.2}", h.score));
        let snippet = h.snippet.trim().replace('\n', " ");
        if !snippet.is_empty() {
            out.push(format!("    Extrait : {snippet}"));
        }
    }
    out.join("\n")
}

/// Ligne d'en-tête indiquant le mode de recherche réellement utilisé.
pub fn format_mode(mode: SearchMode) -> String {
    format!("Mode : {}", mode.label())
}

/// `sy search` : résultats et mode actif (`--json` : `{ query, mode, count, results }`, comme `search_memory`).
pub fn cmd_search(e: &Engine, json: bool, query: &[String], vault: Option<String>, limit: usize) -> Result<()> {
    let q = query.join(" ");
    let report = e.search_report(&q, vault.as_deref(), limit)?;
    let payload = serde_json::json!({ "query": q, "mode": report.mode, "count": report.hits.len(), "results": report.hits });
    crate::out(json, &payload, || println!("{}\n{}", format_mode(report.mode), format_results(&report.hits)));
    Ok(())
}

pub fn cmd_reindex(e: &Engine, json: bool, vault: Option<String>) -> Result<()> {
    let n = e.reindex(vault.as_deref())?;
    crate::out(json, &serde_json::json!({ "changed": n }), || println!("{n} note(s) (ré)indexée(s) ou retirée(s)"));
    Ok(())
}
