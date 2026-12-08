//! Scénario complet via le binaire `sy`, isolé (SY_HOME temporaire, trousseau
//! en mémoire, aucun fournisseur réseau : `llm_mode = none`).
#![allow(clippy::disallowed_methods)]

use std::path::Path;
use std::process::Command;

fn sy(home: &Path, args: &[&str], stdin: Option<&str>) -> (bool, String) {
    use std::io::Write;
    let mut c = Command::new(env!("CARGO_BIN_EXE_sy"));
    c.args(args).env("SY_HOME", home).env("SY_SECRETS", "memory").env_remove("SY_CHILD");
    c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::piped());
    let mut ch = c.spawn().unwrap();
    if let Some(s) = stdin {
        ch.stdin.take().unwrap().write_all(s.as_bytes()).unwrap();
    } else {
        drop(ch.stdin.take());
    }
    let o = ch.wait_with_output().unwrap();
    (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

#[test]
fn kb_import_dry_run_leaves_data_directory_absent() {
    let directory = tempfile::tempdir().unwrap();
    let home = directory.path().join("not-created");
    let source = directory.path().join("kb.json");
    std::fs::write(&source, "{}").unwrap();
    let (ok, output) = sy(&home, &["import-kb-config", source.to_str().unwrap(), "--dry-run"], None);
    assert!(ok, "{output}");
    assert!(!home.exists());
}

#[test]
fn onboarding_drop_review_undo() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    let vault = d.path().join("Coffre");
    let answers = d.path().join("answers.json");
    std::fs::write(
        &answers,
        serde_json::json!({
            "vault_path": vault.display().to_string(),
            "usage": ["cours", "perso"],
            "structure": ["keep"],
            "llm_mode": ["none"],
            "automation": ["review"],
            "custom_needs": "Je veux importer des fichiers .epub"
        })
        .to_string(),
    )
    .unwrap();
    let (ok, o) = sy(&home, &["init", "--answers", answers.to_str().unwrap()], None);
    assert!(ok, "{o}");
    assert!(home.join("config/CUSTOM_NEEDS.md").exists());
    let (ok, o) = sy(&home, &["profile", "validate"], None);
    assert!(ok, "{o}");

    // « où irait ce fichier ? »
    let (_, o) = sy(&home, &["route-test", "facture-edf.pdf"], None);
    assert!(o.contains("21-Administratif"), "{o}");

    let f = d.path().join("chapitre-1.md");
    std::fs::write(&f, "# Chapitre 1\nLes groupes.").unwrap();
    let (ok, o) = sy(&home, &["add", f.to_str().unwrap()], None);
    assert!(ok && o.starts_with('+'), "{o}");
    let job = o.split_whitespace().nth(1).unwrap().to_string();
    let (ok, _) = sy(&home, &["run"], None);
    assert!(ok);
    let (_, o) = sy(&home, &["--json", "review", "list"], None);
    assert!(o.contains(&job), "{o}");
    let (_, o) = sy(&home, &["review", "show", &job], None);
    assert!(o.contains("01-Cours/Chapitre 1.md"), "règle « chapitre » → 01-Cours : {o}");
    let (ok, o) = sy(&home, &["review", "approve", &job], None);
    assert!(ok && o.contains("applied"), "{o}");
    assert!(vault.join("01-Cours/Chapitre 1.md").exists());

    let (ok, o) = sy(&home, &["undo", &job], None);
    assert!(ok, "{o}");
    assert!(!vault.join("01-Cours/Chapitre 1.md").exists());

    // hook : texte sur stdin
    let (ok, o) = sy(&home, &["text", "--title", "Récap session"], Some("Décision : utiliser Rust."));
    assert!(ok && o.starts_with('+'), "{o}");

    // aucun appel réseau n'a eu lieu
    let (_, o) = sy(&home, &["--json", "audit"], None);
    assert_eq!(o.trim(), "[]");
    let (ok, o) = sy(&home, &["--json", "status"], None);
    assert!(ok && o.contains("\"allowed_hosts\": []"), "{o}");
}

#[test]
fn secrets_never_echoed_and_profile_export_has_no_key() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    std::fs::create_dir_all(home.join("config")).unwrap();
    std::fs::write(
        home.join("config/profile.toml"),
        "version = 1\n[[vaults]]\nid='main'\npath='/tmp/sy-test-vault'\n[[providers]]\nid='anthropic'\nkind='api'\nflavor='anthropic'\nmodel_fast='m'\n",
    )
    .unwrap();
    let (ok, o) = sy(&home, &["secrets", "set", "anthropic"], Some("sk-ant-test-0123456789abcdefghijklmnop\n"));
    assert!(ok, "{o}");
    assert!(!o.contains("sk-ant"), "clé affichée : {o}");
    let exp = d.path().join("export.toml");
    let (ok, _) = sy(&home, &["profile", "export", exp.to_str().unwrap()], None);
    assert!(ok);
    assert!(!std::fs::read_to_string(&exp).unwrap().contains("sk-ant"));
    let (ok, _) = sy(&home, &["secrets", "set", "inconnu"], Some("x\n"));
    assert!(!ok, "fournisseur non déclaré refusé");
}

#[test]
fn recursion_guard_for_hooks() {
    let d = tempfile::tempdir().unwrap();
    let mut c = Command::new(env!("CARGO_BIN_EXE_sy"));
    let o = c.args(["text", "--title", "x"]).env("SY_HOME", d.path()).env("SY_CHILD", "1").output().unwrap();
    assert!(o.status.success());
    assert!(!d.path().join("data/sy.sqlite").exists(), "appel depuis un agent enfant ignoré");
}

/// Les hooks ne doivent jamais renvoyer 2 sur une erreur d'usage clap (dérive de drapeaux) :
/// `guard` ignore tout argument inconnu, `capture/context --hook` sortent en 0.
#[test]
fn hooks_robustes_aux_erreurs_d_usage() {
    let d = tempfile::tempdir().unwrap();
    let lance = |args: &[&str]| {
        Command::new(env!("CARGO_BIN_EXE_sy"))
            .args(args)
            .env("SY_HOME", d.path())
            .env("SY_SECRETS", "memory")
            .stdin(std::process::Stdio::null())
            .output()
            .unwrap()
            .status
            .code()
    };
    assert_eq!(lance(&["guard", "--drapeau-inconnu"]), Some(0));
    assert_eq!(lance(&["capture", "--hook", "--drapeau-inconnu"]), Some(0));
    assert_eq!(lance(&["context", "--hook", "--drapeau-inconnu"]), Some(0));
    // Hors hook, une erreur d'usage reste une vraie erreur.
    assert_eq!(lance(&["status", "--drapeau-inconnu"]), Some(2));
}

#[test]
fn retry_exige_un_job_ou_le_drapeau_failed() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    let answers = d.path().join("answers.json");
    std::fs::write(
        &answers,
        serde_json::json!({
            "vault_path": d.path().join("Coffre").display().to_string(),
            "usage": ["perso"], "structure": ["keep"], "llm_mode": ["none"], "automation": ["review"]
        })
        .to_string(),
    )
    .unwrap();
    let (ok, o) = sy(&home, &["init", "--answers", answers.to_str().unwrap()], None);
    assert!(ok, "{o}");
    let (ok, o) = sy(&home, &["retry"], None);
    assert!(!ok && o.contains("--failed"), "{o}");
    let (ok, o) = sy(&home, &["retry", "--failed"], None);
    assert!(ok && o.contains("0 jobs relancés"), "{o}");
    let (ok, _) = sy(&home, &["retry", "abc", "--failed"], None);
    assert!(!ok, "job et --failed sont exclusifs");
}

#[test]
fn t008_garden_consolidate_dry_run_apply_and_undo() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    let vault = d.path().join("Coffre");
    let answers = d.path().join("answers.json");
    std::fs::write(
        &answers,
        serde_json::json!({
            "vault_path": vault.display().to_string(),
            "usage": ["dev"], "llm_mode": ["none"], "automation": ["review"]
        })
        .to_string(),
    )
    .unwrap();
    let (ok, o) = sy(&home, &["init", "--answers", answers.to_str().unwrap()], None);
    assert!(ok, "{o}");

    // `00-Index` explicite + fiche projet contenant doublons et récap ancien (> 30 jours).
    let prof_path = home.join("config/profile.toml");
    let mut prof = std::fs::read_to_string(&prof_path).unwrap();
    prof.push_str("\n  [vaults.folders.\"00-Index\"]\n");
    std::fs::write(&prof_path, prof).unwrap();

    std::fs::create_dir_all(vault.join("00-Index")).unwrap();
    std::fs::create_dir_all(vault.join("01-Projets")).unwrap();
    let proj_path = vault.join("01-Projets/apollo.md");
    let initial = "\
---
title: Apollo
type: projet
tags: [project]
created: 2025-01-01
updated: 2025-01-01
---
# Apollo

## Faits
- Préférer SQLite WAL pour la file de jobs locale
- preferer sqlite wal pour la file de jobs locale !

## Récap 2024-01-10
Vieille note de session à archiver.
";
    std::fs::write(&proj_path, initial).unwrap();

    // 1) --dry-run : ne modifie rien.
    let (ok, dry_out) = sy(&home, &["--json", "garden", "--consolidate", "--dry-run"], None);
    assert!(ok, "{dry_out}");
    let dry_v: serde_json::Value = serde_json::from_str(dry_out.trim()).unwrap();
    assert_eq!(dry_v["dry_run"], true);
    assert_eq!(dry_v["duplicates_pruned"], 1);
    assert_eq!(dry_v["recaps_archived"], 1);
    assert_eq!(std::fs::read_to_string(&proj_path).unwrap(), initial);

    // 2) Application réelle : crée l'archive + déduplique + crée 00-Index/MEMORY.md.
    let (ok, app_out) = sy(&home, &["--json", "garden", "--consolidate"], None);
    assert!(ok, "{app_out}");
    let app_v: serde_json::Value = serde_json::from_str(app_out.trim()).unwrap();
    assert_eq!(app_v["dry_run"], false);
    let job_id = app_v["job_id"].as_str().expect("job_id").to_string();
    assert!(vault.join("01-Projets/Archives/apollo-2024.md").exists());
    assert!(vault.join("00-Index/MEMORY.md").exists());

    // 3) Annulation par `sy undo <job_id>` : restaure à l'octet près.
    let (ok, undo_out) = sy(&home, &["undo", &job_id], None);
    assert!(ok, "{undo_out}");
    assert_eq!(std::fs::read_to_string(&proj_path).unwrap(), initial);
    assert!(!vault.join("01-Projets/Archives/apollo-2024.md").exists());
    assert!(!vault.join("00-Index/MEMORY.md").exists());
}

#[test]
fn t012_add_url_requires_opt_in_and_logs_ssrf_refusals() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("home");
    let answers = d.path().join("answers.json");
    std::fs::write(
        &answers,
        serde_json::json!({
            "vault_path": d.path().join("Coffre").display().to_string(),
            "usage": ["dev"], "llm_mode": ["none"], "automation": ["auto"]
        })
        .to_string(),
    )
    .unwrap();
    let (ok, o) = sy(&home, &["init", "--answers", answers.to_str().unwrap()], None);
    assert!(ok, "{o}");

    // 1) Par défaut (`allow_url_fetch = false`) : refus clair.
    let (ok, o) = sy(&home, &["add-url", "https://example.com/article"], None);
    assert!(!ok, "add-url doit refuser par défaut : {o}");
    assert!(o.contains("allow_url_fetch"), "message d'activation attendu : {o}");

    // 2) Active `app.allow_url_fetch = true` : les URL non HTTPS ou IP privées sont bloquées et journalisées.
    let prof_path = home.join("config/profile.toml");
    let prof = std::fs::read_to_string(&prof_path).unwrap();
    let prof = if prof.contains("allow_url_fetch = false") {
        prof.replacen("allow_url_fetch = false", "allow_url_fetch = true", 1)
    } else if prof.contains("[app]") {
        prof.replacen("[app]", "[app]\nallow_url_fetch = true", 1)
    } else {
        format!("{prof}\n[app]\nallow_url_fetch = true\n")
    };
    std::fs::write(&prof_path, prof).unwrap();

    let (ok, o) = sy(&home, &["add-url", "http://example.com/article"], None);
    assert!(!ok && o.contains("HTTPS"), "HTTP refusé : {o}");

    let (ok, o) = sy(&home, &["add-url", "https://127.0.0.1/secret"], None);
    assert!(!ok, "loopback refusée : {o}");

    let (ok, audit_json) = sy(&home, &["--json", "audit"], None);
    assert!(ok, "{audit_json}");
    let entries: serde_json::Value = serde_json::from_str(audit_json.trim()).unwrap();
    let arr = entries.as_array().unwrap();
    assert!(
        arr.iter().filter(|e| e["provider"] == "web-clipper" && e["allowed"] == false).count() >= 2,
        "audit SSRF attendu : {audit_json}"
    );
}
