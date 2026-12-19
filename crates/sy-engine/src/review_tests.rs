//! Scénarios de concurrence entre l’aperçu, le choix de la cible et l’écriture.
use super::*;

/// Produit une proposition indépendante en attente de décision dans un coffre temporaire.
fn pending(with_link: bool) -> (Env, String, WritePlan, String) {
    let env = env("review", "");
    let mut reply = distill_reply("01-Cours");
    if !with_link {
        reply["links"] = serde_json::json!([]);
    }
    env.e.set_provider_override("cloud", Mock::new("cloud", ProviderKind::Api, reply));
    let job = drop_file(&env, "edition.md", "un document pour la revue");
    env.e.run_until_idle(10).unwrap();
    let (_, plan, _, revision) = env.e.review_snapshot(&job.id).unwrap();
    (env, job.id, plan, revision)
}

/// Simule un changement de titre et de chemin dans l’éditeur.
fn rename(plan: &mut WritePlan, dest: &str) {
    let WriteOp::CreateNote { path, .. } = &mut plan.ops[0] else { panic!("création attendue") };
    *path = dest.to_string();
}

/// Un fichier créé depuis l’aperçu du nouveau titre ne doit pas recevoir un ajout non approuvé.
#[test]
fn newly_created_note_after_edited_preview_causes_conflict() {
    let (env, id, mut plan, revision) = pending(false);
    let path = "01-Cours/Nouveau titre.md";
    rename(&mut plan, path);
    let shown = env.e.preview_edited_snapshot(&id, plan.clone(), Some(&revision)).unwrap();
    assert_eq!(shown.preview[0].before, None);
    plan.base = shown.base;
    let other = "# Note créée dans Obsidian\n";
    std::fs::write(env.vault.join(path), other).unwrap();

    let result = env.e.approve_review(&id, Some(plan), Some(&revision));
    assert_eq!(std::fs::read_to_string(env.vault.join(path)).unwrap(), other);
    assert!(matches!(result, Err(SyError::Conflict(_))));
    assert_eq!(env.e.queue.get(&id).unwrap().unwrap().state, JobState::NeedsReview);
    assert!(env.e.queue.undo_for_job(&id).unwrap().is_empty());
}

/// Plusieurs opérations sur une nouvelle destination reprennent le contenu avant la première.
#[test]
fn renamed_note_requires_the_exact_existing_content_shown_in_the_diff() {
    let (env, id, mut plan, revision) = pending(true);
    let path = "01-Cours/Lien existant.md";
    rename(&mut plan, path);
    let first = "# Été\r\n";
    std::fs::write(env.vault.join(path), first).unwrap();
    let edit = env.e.preview_edited_snapshot(&id, plan.clone(), Some(&revision)).unwrap();
    assert_eq!(edit.preview.len(), 2);
    assert_eq!(edit.base, [(path.to_string(), Some(sy_ingest::sha256_hex(first.as_bytes())))]);
    plan.base = edit.base;
    let changed = "# Été\r\nNouveau contenu\r\n";
    std::fs::write(env.vault.join(path), changed).unwrap();
    assert!(matches!(env.e.approve_review(&id, Some(plan.clone()), Some(&revision)), Err(SyError::Conflict(_))));
    assert_eq!(std::fs::read_to_string(env.vault.join(path)).unwrap(), changed);
    let updated = env.e.preview_edited_snapshot(&id, plan.clone(), Some(&revision)).unwrap();
    plan.base = updated.base;
    assert_eq!(env.e.approve_review(&id, Some(plan), Some(&revision)).unwrap().state, JobState::Applied);
    assert_eq!(std::fs::read_to_string(env.vault.join(path)).unwrap(), updated.preview.last().unwrap().after);
}

/// Une opération de lien qui suivait la création doit rester sur la même note.
#[test]
fn renamed_note_keeps_its_links_in_the_preview() {
    let (env, id, mut plan, _) = pending(true);
    let path = "01-Cours/Nouveau titre.md";
    rename(&mut plan, path);
    let shown = env.e.preview_edited(&id, plan).unwrap();
    assert_eq!(shown.len(), 2);
    assert!(shown.iter().all(|op| op.path == path));
    assert!(shown[1].after.contains("01-Cours/Groupes"));
}

/// Le refus ne doit ni relire la note verrouillée, ni écrire dans le coffre.
#[test]
fn rejected_plan_does_not_depend_on_the_destination_being_writable() {
    let (env, id, mut plan, _) = pending(false);
    rename(&mut plan, "99-Interdit/Note.md");
    env.e.queue.put_json(&id, "plan", &plan).unwrap();
    assert!(matches!(env.e.review_snapshot(&id), Err(SyError::FolderNotAllowed(_))));
    let rejected = env.e.review_target(&id, ReviewAction::Reject).unwrap();
    assert!(rejected.paths.is_empty());
    assert!(env.e.review_target(&id, ReviewAction::Approve).is_err());
    assert_eq!(env.e.review_target(&id, ReviewAction::SendToInbox).unwrap().paths, ["00-Inbox/"]);
    env.e.reject_revision(&id, Some(&rejected.revision)).unwrap();
    assert_eq!(job(&env, &id).state, JobState::Cancelled);
    assert!(env.e.queue.undo_for_job(&id).unwrap().is_empty());
    assert!(env.e.review_target(&id, ReviewAction::Reject).is_err());
}

/// Un aperçu lié à la bonne révision fournit les empreintes exactes à l’approbation.
#[test]
fn edited_approval_uses_the_preview_base_and_carries_links_to_the_new_path() {
    let (env, id, mut plan, revision) = pending(true);
    let path = "01-Cours/Été.md";
    rename(&mut plan, path);
    assert!(matches!(env.e.preview_edited_snapshot(&id, plan.clone(), Some("périmée")), Err(SyError::Conflict(_))));
    let edit = env.e.preview_edited_snapshot(&id, plan.clone(), Some(&revision)).unwrap();
    assert_eq!(edit.base, [(path.to_string(), None)]);
    assert!(matches!(env.e.approve_review(&id, Some(plan.clone()), Some(&revision)), Err(SyError::Conflict(_))));
    plan.base = edit.base;
    let result = env.e.approve_review(&id, Some(plan), Some(&revision)).unwrap();
    assert_eq!(result.state, JobState::Applied);
    assert_eq!(std::fs::read_to_string(env.vault.join(path)).unwrap(), edit.preview.last().unwrap().after);
    assert!(!env.vault.join("01-Cours/Sous-groupes.md").exists());
    env.e.undo_job(&id).unwrap();
    assert!(!env.vault.join(path).exists());
}
