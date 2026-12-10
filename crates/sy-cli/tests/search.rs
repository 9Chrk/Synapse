//! `sy search` / `sy reindex` via le binaire, isolé (SY_HOME temporaire).
#![allow(clippy::disallowed_methods)]

use std::path::Path;
use std::process::Command;

fn sy(home: &Path, args: &[&str]) -> (bool, String) {
    let o = Command::new(env!("CARGO_BIN_EXE_sy"))
        .args(args)
        .env("SY_HOME", home)
        .env("SY_SECRETS", "memory")
        .env_remove("SY_CHILD")
        .output()
        .unwrap();
    (o.status.success(), String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr))
}

#[test]
fn search_et_reindex() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    let vault = d.path().join("Coffre");
    std::fs::create_dir_all(vault.join("01-Cours")).unwrap();
    std::fs::create_dir_all(home.join("config")).unwrap();
    std::fs::write(home.join("config/profile.toml"), format!("version = 1\n[[vaults]]\nid='main'\npath='{}'\n", vault.display())).unwrap();
    std::fs::write(vault.join("01-Cours/Groupes.md"), "---\ntitle: Groupes\ntags: [maths]\n---\nUn sous-groupe distingué.\n").unwrap();

    let (ok, o) = sy(&home, &["search", "distingue"]);
    assert!(ok, "{o}");
    assert!(o.contains("Mode : plein texte"), "{o}");
    assert!(o.contains("=== Résultats mémoire (1 note(s)) ==="), "{o}");
    assert!(o.contains("[1] Groupes (main/01-Cours/Groupes)"), "{o}");
    assert!(o.contains("Extrait :") && o.contains(">>> "), "{o}");

    let (ok, o) = sy(&home, &["--json", "search", "--limit", "1", "--vault", "main", "maths"]);
    assert!(ok, "{o}");
    let v: serde_json::Value = serde_json::from_str(&o).unwrap();
    assert_eq!(v["mode"], "full_text");
    assert_eq!(v["count"], 1);
    assert_eq!(v["results"][0]["path"], "01-Cours/Groupes");

    // Saisie « piégée » : jamais d'erreur de syntaxe FTS.
    let (ok, o) = sy(&home, &["search", "\"", "AND", "-", "col:"]);
    assert!(ok, "{o}");
    assert!(o.contains("Aucune connaissance trouvée"), "{o}");

    std::fs::remove_file(vault.join("01-Cours/Groupes.md")).unwrap();
    let (ok, o) = sy(&home, &["reindex"]);
    assert!(ok && o.contains('1'), "{o}");
    let (_, o) = sy(&home, &["search", "distingue"]);
    assert!(o.contains("Aucune connaissance trouvée"), "{o}");
    // Le coffre n'a reçu aucun fichier d'index.
    assert!(!vault.join(".sy").exists());
}
