//! Vérifie qu'un binaire `sy` autonome fonctionne sans dossier `presets/` sur disque
//! (`SY_PRESETS` inexistant) pour `init`, `doctor`, `capture`, `add` et `run`, tout
//! en conservant la priorité aux surcharges dans `<config>/presets/`.
#![allow(clippy::disallowed_methods)]

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

fn run_sy(home: &Path, presets: &Path, cwd: &Path, args: &[&str], stdin: Option<&str>) -> (bool, String) {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_sy"));
    cmd.args(args)
        .current_dir(cwd)
        .env("SY_HOME", home)
        .env("SY_PRESETS", presets)
        .env("SY_SECRETS", "memory")
        .env_remove("SY_CHILD")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().unwrap();
    if let Some(data) = stdin {
        child.stdin.take().unwrap().write_all(data.as_bytes()).unwrap();
    } else {
        drop(child.stdin.take());
    }
    let out = child.wait_with_output().unwrap();
    (out.status.success(), format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr)))
}

#[test]
fn cli_runs_init_doctor_capture_and_ingest_without_disk_presets() {
    let d = tempfile::tempdir().unwrap();
    let home = d.path().join("sy-home");
    let vault = d.path().join("Vault");
    let work = d.path().join("empty-cwd");
    std::fs::create_dir_all(&work).unwrap();
    let missing_presets = d.path().join("no-presets-here");

    let answers = d.path().join("answers.json");
    std::fs::write(
        &answers,
        serde_json::json!({
            "vault_path": vault.display().to_string(),
            "usage": ["dev"],
            "structure": ["keep"],
            "llm_mode": ["none"],
            "automation": ["review"]
        })
        .to_string(),
    )
    .unwrap();

    let (ok, out) = run_sy(&home, &missing_presets, &work, &["init", "--answers", answers.to_str().unwrap()], None);
    assert!(ok, "sy init sans presets/ disque a échoué : {out}");

    let (ok, doc_out) = run_sy(&home, &missing_presets, &work, &["doctor"], None);
    assert!(ok, "sy doctor sans presets/ disque a échoué : {doc_out}");
    assert!(doc_out.contains("presets : embedded"), "{doc_out}");

    let (ok, bundle_out) = run_sy(&home, &missing_presets, &work, &["doctor", "--bundle"], None);
    assert!(ok, "sy doctor --bundle a échoué : {bundle_out}");
    let bundle: serde_json::Value = serde_json::from_str(&bundle_out).unwrap();
    assert_eq!(bundle["presets_source"], "embedded");
    assert_eq!(bundle["presets_user_overrides"], false);

    // Dépôt d'un fichier + exécution du pipeline embarqué (`ingest-default.toml`).
    let note = d.path().join("architecture.md");
    std::fs::write(&note, "# Choix ADR\n\nToujours valider avec WritePlan.\n").unwrap();
    let (ok, out) = run_sy(&home, &missing_presets, &work, &["add", note.to_str().unwrap()], None);
    assert!(ok, "sy add a échoué : {out}");
    let (ok, out) = run_sy(&home, &missing_presets, &work, &["run"], None);
    assert!(ok, "sy run sans presets/ disque a échoué : {out}");

    // Capture session sans presets/ disque.
    let transcript = d.path().join("session.jsonl");
    let mut lines = String::new();
    for i in 0..8 {
        lines.push_str(&format!("{{\"type\":\"user\",\"message\":{{\"role\":\"user\",\"content\":\"décision {i} retenue\"}}}}\n"));
    }
    std::fs::write(&transcript, lines).unwrap();
    let hook_payload = serde_json::json!({
        "transcript_path": transcript,
        "session_id": "emb-1",
        "cwd": work,
        "hook_event_name": "Stop"
    })
    .to_string();
    let (ok, out) = run_sy(&home, &missing_presets, &work, &["capture", "--hook"], Some(&hook_payload));
    assert!(ok, "sy capture a échoué : {out}");

    // Surcharge utilisateur dans <config>/presets/ prioritaire.
    let user_prompts = home.join("config/presets/prompts");
    std::fs::create_dir_all(&user_prompts).unwrap();
    std::fs::write(user_prompts.join("distill.md"), "Prompt utilisateur prioritaire\n").unwrap();
    let (ok, bundle_over) = run_sy(&home, &missing_presets, &work, &["doctor", "--bundle"], None);
    assert!(ok, "{bundle_over}");
    let bundle2: serde_json::Value = serde_json::from_str(&bundle_over).unwrap();
    assert_eq!(bundle2["presets_source"], "embedded");
    assert_eq!(bundle2["presets_user_overrides"], true);
}
