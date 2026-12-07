# Plan du projet — Synapse

`docs/plan/` est la **seule** source de vérité sur l’avancement des évolutions de Synapse. Plusieurs agents (notamment des agents cloud travaillant en parallèle sur des branches distinctes) peuvent s’y coordonner sans se marcher dessus.

| Fichier | Contenu | Qui écrit |
| --- | --- | --- |
| `phases.md` | Phase courante et critères de sortie cochables (lu par les hooks `agent-brain`) | l’agent qui remplit un critère |
| `a-faire.md` | Tâches détaillées à faire ou en cours, avec dépendances et plan technique | tout agent |
| `fait.md` | Tâches terminées, avec la PR qui les a livrées | l’agent qui termine |
| `progression.md` | Journal daté, une entrée par session de travail | tout agent, en fin de session |
| `constats.md` | Découvertes, pièges, dettes, questions ouvertes | tout agent |

## Format d’une tâche

```markdown
### T-012 · Titre clair
- statut : à faire | en cours | bloquée | en revue
- propriétaire : — | <agent ou personne> @ <branche>
- dépend de : T-001 | —
- phase : 6
- critère de fin : commande, test ou comportement vérifiable
- notes : contexte, lien vers constats C-NNN
```

## Protocole multi-agents (spécifique Synapse)

1. **Avant de commencer** : `git pull`, lire `AGENTS.md`, `docs/plan/phases.md`, `docs/plan/constats.md` puis `docs/plan/a-faire.md`. Ne prendre qu’une tâche `à faire` dont toutes les dépendances sont dans `fait.md`.
2. **Réserver** : passer la tâche en `en cours`, remplir `propriétaire : <nom> @ <branche>`, puis commiter sur une **branche dédiée** (`feat/t-NNN-...` ou `fix/t-NNN-...`). Ne **jamais** commiter ni pousser sur `main`.
3. **Frontières non négociables** (vérifiées par `just lint` / `scripts/check-boundaries.sh` / `cargo deny`) :
   - Réseau : uniquement dans `crates/sy-llm` (ou exception documentée par ADR explicite, ex. ADR 0007 pour `git` et futur ADR pour l’auto-updater côté Rust uniquement).
   - Écriture coffre : uniquement `crates/sy-vault` via `WritePlan`.
   - Sous-process : uniquement `crates/sy-agents`.
   - Secrets : uniquement `crates/sy-secrets` (jamais dans les logs, profils, audit, UI).
   - `unsafe` interdit (`forbid`).
   - Zéro attribution IA dans les commits (`Co-Authored-By`, etc.).
4. **Vérifications obligatoires avant d’ouvrir la PR** :
   - `just lint` (rustfmt, clippy `-D warnings`, `scripts/check-boundaries.sh`)
   - `just test` (workspace Rust, sécurité, `zero_network`, Vitest + typecheck UI)
   - `just gen-bindings` si un type partagé `sy-types` ou commande IPC a changé
   - Mise à jour de l’`AGENTS.md` du crate touché et des docs (`README.md`, `INSTALL.md`, `CHANGELOG.md`) si pertinent
5. **Terminer** : une fois la PR mergée, déplacer la tâche de `a-faire.md` vers `fait.md` et ajouter une entrée dans `progression.md`.
