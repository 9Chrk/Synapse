//! Test/benchmark reproductible de passage à l'échelle (10 000+ notes, T-020).
//! Vérifie l'indexation initiale par lots, la réindexation incrémentale,
//! la latence médiane de recherche FTS5 (< 100 ms) et le plafonnement `cortex_graph`.
#![allow(clippy::disallowed_methods)]

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Instant;
use sy_config::AppPaths;
use sy_engine::Engine;

const TOTAL_NOTES: usize = 10_000;
const FOLDERS: usize = 20;

fn presets_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets")
}

#[test]
fn perf_10k_notes_reindex_search_and_cortex_graph() {
    let dir = tempfile::tempdir().unwrap();
    let vault = dir.path().join("GrosCoffre");
    for f in 0..FOLDERS {
        fs::create_dir_all(vault.join(format!("{f:02}-Dossier"))).unwrap();
    }

    // 1. Génère 10 000 notes Markdown réalistes avec frontmatter, tags et wikilinks.
    for i in 0..TOTAL_NOTES {
        let folder = i % FOLDERS;
        let dir_name = format!("{folder:02}-Dossier");
        let next = (i + 1) % TOTAL_NOTES;
        let next_folder = next % FOLDERS;
        let needle = if i % 2000 == 42 { " syperfneedle2026" } else { "" };
        let topic = match i % 4 {
            0 => "algebre lineaire matrices vecteurs",
            1 => "systemes distribues consensus raft",
            2 => "reseaux protocoles routage paquets",
            _ => "compilateurs analyse syntaxique ast",
        };
        let content = format!(
            "---\ntitle: Note {i:05} dossier{folder:02}\ntags: [sujet-{k}, lot-{b}]\ntype: fiche\n---\n\
             # Note {i:05}\n\n\
             Chapitre sur {topic}{needle}.\n\
             Référence croisée vers [[Note-{next:05}|Note {next:05}]] dans {next_folder:02}-Dossier.\n",
            k = i % 10,
            b = folder,
        );
        fs::write(vault.join(&dir_name).join(format!("Note-{i:05}.md")), content).unwrap();
    }

    let profile = format!(
        "version = 2\n\
         [[vaults]]\n\
         id = \"main\"\n\
         path = '{}'\n\
         policy = \"auto\"\n\
         [llm]\n\
         policy = \"off\"\n",
        vault.display(),
    );
    let paths = AppPaths::under(&dir.path().join("app"));
    paths.ensure().unwrap();
    fs::write(paths.profile(), profile).unwrap();
    let engine = Engine::open(paths, presets_dir(), Arc::new(sy_secrets::MemoryStore::default())).unwrap();

    // 2. Indexation initiale (10 000 notes en transactions batchées).
    let t_init = Instant::now();
    let indexed = engine.reindex(Some("main")).unwrap();
    let init_ms = t_init.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(indexed, TOTAL_NOTES);
    assert_eq!(engine.queue.indexed_count(Some("main")).unwrap(), TOTAL_NOTES);

    // 3. Réindexation incrémentale à vide (0 modification).
    let t_noop = Instant::now();
    let noop_changed = engine.reindex(Some("main")).unwrap();
    let noop_ms = t_noop.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(noop_changed, 0);

    // 4. Modification de 10 notes + réindexation incrémentale.
    for i in 0..10 {
        let folder = i % FOLDERS;
        let path = vault.join(format!("{folder:02}-Dossier/Note-{i:05}.md"));
        let updated =
            format!("---\ntitle: Note {i:05} modifiee\ntags: [maj]\ntype: fiche\n---\n# Note {i:05}\n\nContenu mis à jour symaj10k2026.\n");
        fs::write(path, updated).unwrap();
    }
    let t_inc = Instant::now();
    let inc_changed = engine.reindex(Some("main")).unwrap();
    let inc_ms = t_inc.elapsed().as_secs_f64() * 1000.0;
    assert_eq!(inc_changed, 10);
    assert_eq!(engine.queue.indexed_count(Some("main")).unwrap(), TOTAL_NOTES);

    // 5. Latence de recherche FTS5 (< 100 ms médiane après chauffe).
    let warmup = engine.search("syperfneedle2026", Some("main"), 20).unwrap();
    assert_eq!(warmup.len(), 5);
    let updated_hits = engine.search("symaj10k2026", Some("main"), 20).unwrap();
    assert_eq!(updated_hits.len(), 10);
    assert!(
        updated_hits.iter().any(|h| h.path == "00-Dossier/Note-00000" && h.title == "Note 00000 modifiee"),
        "l'index incrémental doit refléter le titre mis à jour"
    );

    let queries = ["syperfneedle2026", "symaj10k2026", "algebre matrices", "dossier05 consensus", "tag:sujet-2 routage"];
    let mut search_ms = Vec::with_capacity(queries.len());
    for q in queries {
        let t = Instant::now();
        let hits = engine.search(q, Some("main"), 40).unwrap();
        search_ms.push(t.elapsed().as_secs_f64() * 1000.0);
        assert!(!hits.is_empty(), "aucun résultat pour {q:?}");
    }
    search_ms.sort_by(f64::total_cmp);
    let median_ms = search_ms[search_ms.len() / 2];
    eprintln!(
        "[perf_10k] init={init_ms:.1} ms, noop_reindex={noop_ms:.1} ms, inc10_reindex={inc_ms:.1} ms, search_median={median_ms:.2} ms ({search_ms:?})"
    );
    assert!(median_ms < 100.0, "recherche médiane trop lente sur 10 000 notes : {median_ms:.2} ms");

    // 6. Graphe Cortex plafonné à 1 500 nœuds sur un coffre de 10 000 notes (scan disque borné).
    let graph = engine.cortex_graph(1500).unwrap();
    assert!(graph.truncated);
    assert!(graph.total_notes >= 1500 && graph.total_notes <= TOTAL_NOTES, "total_notes={}", graph.total_notes);
    assert!(graph.nodes.len() <= 1500, "trop de nœuds : {}", graph.nodes.len());
    assert!(!graph.nodes.is_empty());
}
