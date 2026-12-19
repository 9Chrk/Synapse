# sy-plan

**Rôle** : étape `Plan` — transforme une décision (règle) ou une sortie LLM **validée** en `WritePlan` : chemin construit par le code (slug unique), frontmatter (`title`, `type`, `tags`, `source` → archive brute, `sy_job`…), liens filtrés sur les notes existantes, `base` = empreintes pour détecter les modifications concurrentes. `redirect_to_inbox`, `rebase`.

**Tests** : `cargo test -p sy-plan`

**Revue** — `follow_renames` applique en une passe les changements de nom ou de dossier aux liens et ajouts du plan. Les cibles de maintenance restent inchangées. `bind_preview` garde les empreintes des notes d’origine et utilise le contenu avant la première opération pour les nouvelles cibles.

**Invariant** : `from_distill` re-valide la sortie (stricte) ; l’artefact `distill` stocké par `sy-engine` est déjà normalisé (`DistillOutput::normalize`).

**Actions (D4)** : `actions.rs` — `build_action(ActionInput)` (dispatcher) et un constructeur par action (`enrich`, `split`, `merge`, `tag_link`, `journal`, `tasks` ; `create` = `from_distill`). Jamais de suppression : enrichir/fusionner = `AppendSection`. `tasks` écrit de vraies cases `- [ ]` via `AppendSection` (`AppendBullet` produit `- date : …`). Tests golden : `tests/golden/<action>.{input,plan}.json` (`UPDATE_GOLDEN=1` pour régénérer) + application bout en bout par `sy-vault` (`tests/actions_golden.rs`). Recette : `docs/extending/add-action.md`.

**Cours** : `courses.rs` — `build_course_plan(CourseInput)` : fiche support (`CreateNote`, ou `AppendSection` datée si elle existe) + MOC cours / thème / année (`CreateNote` si absent + `AppendBullet`), **en ajout seulement**. Toute note cible `sy_lock` / `kb_lock` est sautée à la planification (`CoursePlan::skipped_locked`) pour que le job ne soit pas refusé par `sy-vault`. Dépend de `sy-ingest` (helpers purs).
