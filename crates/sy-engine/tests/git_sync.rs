//! Tests d'intégration de synchronisation Git multi-machines (bare remote + 2 clones).
#![allow(clippy::disallowed_methods)]

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use sy_config::AppPaths;
use sy_engine::Engine;
use sy_types::Event;

fn git(cwd: &Path, args: &[&str]) -> String {
    let out = Command::new("git")
        .args(args)
        .current_dir(cwd)
        .env("GIT_AUTHOR_NAME", "Test User")
        .env("GIT_AUTHOR_EMAIL", "test@example.com")
        .env("GIT_COMMITTER_NAME", "Test User")
        .env("GIT_COMMITTER_EMAIL", "test@example.com")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {} failed in {}: {}{}",
        args.join(" "),
        cwd.display(),
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

fn open_engine_for(sy_home: &Path, vault: &Path) -> Arc<Engine> {
    let paths = AppPaths::under(sy_home);
    paths.ensure().unwrap();
    std::fs::write(
        paths.profile(),
        format!(
            "version = 2\n[[vaults]]\nid = \"shared\"\npath = '{}'\npolicy = \"review\"\ngit_backup = true\ngit_push = true\n",
            vault.display()
        ),
    )
    .unwrap();
    let presets = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets");
    Engine::open(paths, presets, Arc::new(sy_secrets::MemoryStore::default())).unwrap()
}

fn setup_two_machines(root: &Path) -> (PathBuf, PathBuf, PathBuf) {
    let bare = root.join("origin.git");
    std::fs::create_dir_all(&bare).unwrap();
    git(&bare, &["init", "-q", "--bare", "-b", "main"]);

    let clone_a = root.join("machine_a");
    git(root, &["clone", "-q", bare.to_str().unwrap(), clone_a.to_str().unwrap()]);
    git(&clone_a, &["checkout", "-q", "-B", "main"]);
    std::fs::write(clone_a.join("README.md"), "# Coffre partagé\nLigne initiale\n").unwrap();
    git(&clone_a, &["add", "-A"]);
    git(&clone_a, &["commit", "-q", "-m", "initial"]);
    git(&clone_a, &["push", "-q", "-u", "origin", "main"]);

    let clone_b = root.join("machine_b");
    git(root, &["clone", "-q", bare.to_str().unwrap(), clone_b.to_str().unwrap()]);
    (bare, clone_a, clone_b)
}

#[test]
fn machine_b_without_local_commits_pulls_machine_a_notes_and_reindexes() {
    let d = tempfile::tempdir().unwrap();
    let (_bare, clone_a, clone_b) = setup_two_machines(d.path());

    let engine_a = open_engine_for(&d.path().join("sy_a"), &clone_a);
    let engine_b = open_engine_for(&d.path().join("sy_b"), &clone_b);

    // Index initial côté B (avant la note créée par A).
    engine_b.reindex(Some("shared")).unwrap();
    assert!(engine_b.search("synapsesynctokenalpha", Some("shared"), 5).unwrap().is_empty());

    // Machine A écrit une nouvelle note et lance backup(push = true).
    std::fs::write(clone_a.join("Note_Machine_A.md"), "# Architecture distribuée\nContenu avec synapsesynctokenalpha\n").unwrap();
    let rep_a = engine_a.backup(Some("shared"), true).unwrap();
    assert_eq!(rep_a.len(), 1);
    assert!(rep_a[0].committed);
    assert_eq!(rep_a[0].pushed, Some(true));
    assert!(!rep_a[0].conflict);
    assert!(rep_a[0].error.is_none());

    // Machine B n'a aucun commit local mais lance backup(push = true) → doit tirer et réindexer.
    let rep_b = engine_b.backup(Some("shared"), true).unwrap();
    assert_eq!(rep_b.len(), 1);
    assert!(!rep_b[0].committed);
    assert_eq!(rep_b[0].pulled, 1, "attendu 1 commit tiré : {:?}", rep_b[0]);
    assert!(!rep_b[0].conflict);
    assert!(rep_b[0].error.is_none(), "{:?}", rep_b[0].error);
    assert!(clone_b.join("Note_Machine_A.md").exists());

    let hits = engine_b.search("synapsesynctokenalpha", Some("shared"), 5).unwrap();
    assert_eq!(hits.len(), 1, "la note tirée doit être immédiatement trouvée par Engine::search");
}

#[test]
fn conflicting_edits_abort_rebase_cleanly_audit_and_emit_error_event() {
    let d = tempfile::tempdir().unwrap();
    let (_bare, clone_a, clone_b) = setup_two_machines(d.path());

    let engine_a = open_engine_for(&d.path().join("sy_a"), &clone_a);
    let engine_b = open_engine_for(&d.path().join("sy_b"), &clone_b);
    let rx_b = engine_b.subscribe();

    // A modifie la ligne partagée et pousse vers origin.
    std::fs::write(clone_a.join("README.md"), "# Coffre partagé\nVersion depuis machine A\n").unwrap();
    let rep_a = engine_a.backup(Some("shared"), true).unwrap();
    assert_eq!(rep_a[0].pushed, Some(true));

    // B modifie la même ligne différemment et lance backup(push = true).
    std::fs::write(clone_b.join("README.md"), "# Coffre partagé\nVersion depuis machine B\n").unwrap();
    let rep_b = engine_b.backup(Some("shared"), true).unwrap();
    assert_eq!(rep_b.len(), 1);
    assert!(rep_b[0].conflict, "un conflit devait être signalé : {:?}", rep_b[0]);
    assert_eq!(rep_b[0].pushed, None);
    assert!(rep_b[0].error.as_deref().is_some_and(|m| m.contains("rebase annulé")));

    // Aucun état de rebase inachevé ni marqueurs de conflit sur disque.
    assert!(!clone_b.join(".git/rebase-merge").exists());
    assert!(!clone_b.join(".git/rebase-apply").exists());
    let local_text = std::fs::read_to_string(clone_b.join("README.md")).unwrap();
    assert!(local_text.contains("Version depuis machine B"));
    assert!(!local_text.contains("<<<<<<<"));

    // Entrée d'audit et log d'erreur émis vers l'UI.
    let egress = engine_b.queue.list_egress(20).unwrap();
    assert!(egress.iter().any(|rec| rec.provider == "git" && rec.reason.contains("conflit")), "{egress:?}");
    assert!(
        rx_b.try_iter().any(|ev| matches!(ev, Event::Log { level, message } if level == "error" && message.contains("Conflit Git"))),
        "un Event::Log error devait être émis pour NotificationCenter"
    );
}
