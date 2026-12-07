# Constats — Synapse

## Ouverts

### C-002 · L’archive CLI `sy` publiée en release ne contient pas `presets/`
- constat : `.github/workflows/synapse-release.yml` n’empaquette que le binaire `sy`, alors que `crates/sy-cli/src/main.rs` (`presets_dir()`) et `crates/sy-engine/src/prompts.rs` lisent `presets/` sur disque (fallback `CARGO_MANIFEST_DIR` inexistant hors machine de build).
- impact : un utilisateur qui télécharge le binaire `sy` seul depuis GitHub Releases ne peut exécuter ni `sy init`, ni `sy run`, ni `sy capture` (distillation).
- piste : résolu par `T-001` (embarquement des presets par défaut dans le binaire).

### C-003 · `backup.rs` ne tire pas les commits distants quand il n’y a aucun commit local, et `git_push` n’est pas planifié automatiquement
- constat : dans `crates/sy-engine/src/backup.rs` ligne 99, `sync_remote` n’est appelé que si `r.committed || sy_agents::git::has_unpushed(&root)`. De plus, le daemon/app appelle `backup(..., push = false)` par défaut.
- impact multi-machines : si la machine A pousse des notes vers `AgentVault`, la machine B ne les reçoit jamais automatiquement tant qu’elle ne fait pas elle-même un commit local ET qu’un job externe appelle `sy backup`.
- piste : résolu par `T-011` (pull périodique sûr + synchro distante optionnelle dans l’app et `sy daemon`).

### C-004 · Référence personnelle `Accueil ULB` en dur dans `sy-plan` et anciens chemins dans `INSTALL.md`
- constat : `crates/sy-plan/src/courses.rs` lignes 270 et 314 écrivent `[[00-Index/MEMORY|Accueil ULB]]` en dur ; `INSTALL.md` lignes 81–98 citent encore `agent-config/hooks/...` au lieu de `agent-brain/hooks/...`.
- piste : résolu par `T-010`.

## Résolus

### C-001 · Modifications UI locales non commitées sur le poste principal (31 fichiers `app/ui/src/`)
- résolu par : PR de finition UI + `docs/plan/` mergée avant le lancement des agents cloud (63 fichiers de tests / 350 tests UI + `tsc` + frontières verts).

<!-- Déplacer ici les constats résolus, avec une ligne « résolu par : T-NNN ». -->
