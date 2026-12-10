# Constats — Synapse

## Ouverts

<!-- Aucun constat ouvert. -->

## Résolus

### C-005 · GitHub Actions bloquées (quota épuisé) : toute la CI passe au rouge sans exécuter de test
- résolu par : CI locale `just ci-local` (PR #23) qui rejoue `synapse-ci.yml` sur le poste et dans un conteneur Linux, et publie les statuts `local-ci/*`.

### C-001 · Modifications UI locales non commitées sur le poste principal (31 fichiers `app/ui/src/`)
- résolu par : PR de finition UI + `docs/plan/` mergée avant le lancement des agents cloud (63 fichiers de tests / 350 tests UI + `tsc` + frontières verts).

### C-002 · L’archive CLI `sy` publiée en release ne contient pas `presets/`
- résolu par : `T-001` (PR #7, `fa4006c` — embarquement des `presets/` par défaut dans le binaire avec résolution `user > disk > embedded`).

### C-003 · `backup.rs` ne tire pas les commits distants quand il n’y a aucun commit local, et `git_push` n’est pas planifié automatiquement
- résolu par : `T-011` (PR #10, `a1cb0ca` — `git fetch` + `pull --rebase --autostash` sûr même sans commit local, réindexation auto, `auto_sync_remote` et UI Coffres/Réglages).

### C-004 · Référence personnelle `Accueil ULB` en dur dans `sy-plan` et anciens chemins dans `INSTALL.md`
- résolu par : `T-010` (PR #6, `318a651` — remplacement par `Accueil`, mise à jour d’`INSTALL.md` vers `~/.agents/hooks/`).
