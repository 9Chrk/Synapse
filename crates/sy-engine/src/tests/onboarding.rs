//! Installation d'un profil et reprise d'un brouillon dans un répertoire isolé.
use super::*;
use sy_config::VaultCfg;

/// Prépare un moteur neuf sans accès à un profil utilisateur ni au trousseau de la machine.
fn fresh_engine(root: &Path) -> Arc<Engine> {
    Engine::open(AppPaths::under(&root.join("app")), presets(), Arc::new(sy_secrets::MemoryStore::default())).unwrap()
}

/// Le dossier d'un nouveau coffre doit être utilisable avant la publication du profil.
#[test]
fn invalid_vault_keeps_first_run_available_then_retry_succeeds() {
    let dir = tempfile::tempdir().unwrap();
    let engine = fresh_engine(dir.path());
    let current = engine.profile();
    let profile_path = engine.paths.profile();
    let before = std::fs::read(&profile_path).ok();
    let file = dir.path().join("not-a-folder");
    std::fs::write(&file, "intact").unwrap();
    let mut next = current.clone();
    next.vaults.push(VaultCfg::new_existing("notes", &file.display().to_string(), &[]));
    assert!(matches!(engine.install_onboarding_profile(next.clone(), &current), Err(SyError::Config(_))));
    assert!(engine.profile().vaults.is_empty());
    assert_eq!(std::fs::read(&profile_path).ok(), before);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "intact");

    let new_root = dir.path().join("My Notes");
    next.vaults[0].path = new_root.display().to_string();
    engine.install_onboarding_profile(next, &current).unwrap();
    assert!(new_root.is_dir());
    assert!(engine.open_vault("notes").is_ok());
    assert_eq!(Profile::load(&profile_path).unwrap().vaults.len(), 1);
}

/// Ni un brouillon obsolète, ni une configuration invalide ne doit créer son coffre sur disque.
#[test]
fn validate_and_compare_before_creating_a_vault() {
    let dir = tempfile::tempdir().unwrap();
    let engine = fresh_engine(dir.path());
    let current = engine.profile();
    let root = dir.path().join("NeverCreated");
    let mut next = current.clone();
    next.vaults.push(VaultCfg::new_existing("notes", &root.display().to_string(), &[]));
    let mut invalid = next.clone();
    invalid.vaults.push(invalid.vaults[0].clone());
    assert!(matches!(engine.install_onboarding_profile(invalid, &current), Err(SyError::Config(_))));
    assert!(!root.exists());
    let mut newer = current.clone();
    newer.app.allow_url_fetch = !current.app.allow_url_fetch;
    engine.set_profile(newer.clone()).unwrap();
    assert!(matches!(engine.install_onboarding_profile(next, &current), Err(SyError::Conflict(_))));
    assert!(!root.exists());
    assert!(matches!(engine.set_profile_if_current(current.clone(), &current.to_toml().unwrap()), Err(SyError::Conflict(_))));
    assert_eq!(Profile::load(&engine.paths.profile()).unwrap().app.allow_url_fetch, newer.app.allow_url_fetch);
    engine.set_profile_if_current(current.clone(), &newer.to_toml().unwrap()).unwrap();
    assert_eq!(engine.profile().app.allow_url_fetch, current.app.allow_url_fetch);
}

/// Une autre instance peut modifier le fichier sans toucher à la copie en mémoire de l'assistant.
#[test]
fn a_disk_conflict_cannot_create_an_untracked_vault() {
    let dir = tempfile::tempdir().unwrap();
    let engine = fresh_engine(dir.path());
    let current = engine.profile();
    let root = dir.path().join("not-created");
    let mut next = current.clone();
    next.vaults.push(VaultCfg::new_existing("notes", &root.display().to_string(), &[]));
    let mut external = current.clone();
    external.app.allow_url_fetch = !current.app.allow_url_fetch;
    external.save(&engine.paths.profile()).unwrap();
    assert!(matches!(engine.install_onboarding_profile(next, &current), Err(SyError::Conflict(_))));
    assert!(!root.exists());
    assert_eq!(Profile::load(&engine.paths.profile()).unwrap().app.allow_url_fetch, external.app.allow_url_fetch);
}

/// Repasser par l'assistant avec un volume déconnecté ne crée pas un faux coffre vide.
#[test]
fn onboarding_leaves_missing_known_vaults_alone() {
    let sample = env("review", "");
    let missing = sample._d.path().join("offline");
    let mut current = sample.e.profile();
    current.vaults.push(VaultCfg::new_existing("offline", &missing.display().to_string(), &[]));
    sample.e.set_profile(current.clone()).unwrap();
    sample.e.install_onboarding_profile(current.clone(), &current).unwrap();
    assert!(!missing.exists());
}
