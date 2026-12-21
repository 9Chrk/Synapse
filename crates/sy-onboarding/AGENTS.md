# sy-onboarding

**Rôle** : moteur du QCM `presets/questionnaire.yaml` (single/multi/text/path/number, `next`, `only_if`, effets `preset` / `set`), construction du profil (fusion profonde), détection des dossiers existants, `CUSTOM_NEEDS.md` (besoin + profil anonymisé + recettes pertinentes + prompt prêt à coller).

**Invariants** : presets en chemin relatif sûr ; options inconnues refusées ; profil final validé par `sy-config`.

**Étendre** : `docs/extending/add-question.md` (aucun code).

**Scan du coffre** : `scan_vault_path(&str) -> VaultScan` (`scan.rs`, lecture seule, borné : profondeur 2, 2000 entrées, 50 coffres ; ignore cachés / `node_modules` / liens symboliques) → `Vault | Parent | Empty | Missing | InsideVault | Invalid`.

**Presets d'usage** : `list_usage_presets` / `preview_usage_preset` / `apply_usage_preset` (et variantes `*_with_user`) (`presets.rs`) — ajout sans écrasement, idempotent, résolution `user > disk > embedded` via `sy-config::presets` (`Questionnaire::load` / `build_profile_with_user` inclus) ; le profil est écrit par l'appelant via `sy-config` (`set_profile`). Voir `presets/AGENTS.md`.

**Pont `agent-brain`** : `detect_agent_brain` / `inspect_agent_brain` / `profile_from_brain` / `apply_brain_preview` (`brain_bridge.rs`) — parseur POSIX pur Rust (sans exécution shell) de `~/.config/agent-brain/profile.conf`, câble les coffres (`agent` en `Auto` + `git_backup`, `personal` en `Review`) et `[capture]`.

**Tests** : `cargo test -p sy-onboarding` (valide le questionnaire, les presets livrés et le pont `agent-brain`).

**Questionnaire embarqué** — `Question::check_answer` valide les réponses avant les effets. Les variantes anglaises sont facultatives. Les choix dynamiques et les modèles sont contrôlés dans `src/effects.rs`. Après modification du YAML, lancer `just gen-questionnaire` puis `just lint`.
