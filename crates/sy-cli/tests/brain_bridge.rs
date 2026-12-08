//! Tests d'intégration du pont `sy init --from-brain`.
#![allow(clippy::disallowed_methods)]

use std::path::Path;
use std::process::Command;
use sy_config::Profile;
use sy_types::ReviewPolicy;

fn sy(sy_home: &Path, user_home: &Path, args: &[&str]) -> (bool, String) {
    let mut c = Command::new(env!("CARGO_BIN_EXE_sy"));
    c.args(args)
        .env("SY_HOME", sy_home)
        .env("HOME", user_home)
        .env("SY_SECRETS", "memory")
        .env_remove("BRAIN_PROFILE")
        .env_remove("SY_CHILD");
    let o = c.output().unwrap();
    (o.status.success(), format!("{}{}", String::from_utf8_lossy(&o.stdout), String::from_utf8_lossy(&o.stderr)))
}

#[test]
fn init_from_brain_wires_vaults_and_capture() {
    let d = tempfile::tempdir().unwrap();
    let sy_home = d.path().join("sy-home");
    let user_home = d.path().join("user-home");
    let brain_conf = d.path().join("profile.conf");
    std::fs::write(
        &brain_conf,
        "\
MEMORY='agent+personal'\n\
OBSIDIAN_HOME='~/Coffres'\n\
AGENT_VAULT='AgentVault'\n\
PERSONAL_VAULT='PersonalVault'\n\
HOOKS='format synapse guards'\n",
    )
    .unwrap();

    let (ok, out) = sy(&sy_home, &user_home, &["init", "--from-brain", "--brain-profile", brain_conf.to_str().unwrap()]);
    assert!(ok, "sy init --from-brain a échoué : {out}");
    assert!(out.contains("AgentVault") && out.contains("PersonalVault"), "{out}");

    let (ok_val, val_out) = sy(&sy_home, &user_home, &["profile", "validate"]);
    assert!(ok_val, "profile validate a échoué : {val_out}");

    let profile = Profile::load(&sy_home.join("config/profile.toml")).unwrap();
    assert_eq!(profile.default_vault.as_deref(), Some("agent"));
    assert_eq!(profile.capture.vault.as_deref(), Some("agent"));
    assert_eq!(profile.capture.prefs_vault.as_deref(), Some("personal"));
    assert!(profile.capture.enabled);

    let agent = profile.vault("agent").expect("coffre agent");
    assert_eq!(agent.policy, ReviewPolicy::Auto);
    assert!(agent.git_backup);
    assert_eq!(agent.path, user_home.join("Coffres/AgentVault").display().to_string());

    let personal = profile.vault("personal").expect("coffre personal");
    assert_eq!(personal.policy, ReviewPolicy::Review);
    assert!(!personal.git_backup);
    assert_eq!(personal.path, user_home.join("Coffres/PersonalVault").display().to_string());
}

#[test]
fn init_from_brain_rejects_memory_none() {
    let d = tempfile::tempdir().unwrap();
    let sy_home = d.path().join("sy-home");
    let user_home = d.path().join("user-home");
    let brain_conf = d.path().join("none.conf");
    std::fs::write(&brain_conf, "MEMORY='none'\nAGENT_VAULT='AgentVault'\n").unwrap();

    let (ok, out) = sy(&sy_home, &user_home, &["init", "--from-brain", "--brain-profile", brain_conf.to_str().unwrap()]);
    assert!(!ok, "MEMORY=none aurait dû échouer : {out}");
    assert!(out.contains("MEMORY=none"), "{out}");
    assert!(!sy_home.join("config/profile.toml").exists());
}
