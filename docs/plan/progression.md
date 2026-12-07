# Progression — Synapse

## 2026-12-07 · Création de `docs/plan/` et feuille de route v0.2.0 (vague cloud)

- **Fait** : création du plan de projet (`docs/plan/README.md`, `phases.md`, `a-faire.md`, `fait.md`, `constats.md`, `progression.md`) aligné sur la convention `agent-brain`. Rédaction détaillée des 11 tâches (`T-001` à `T-011`) couvrant : `sy` autonome (`presets/` embarqués), installation 1 clic de `sy` depuis l’app, auto-updater 1 clic signé minisign, lancement au démarrage, pont `agent-brain` → Synapse, serveur MCP natif `sy mcp`, briefing `sy context` enrichi, consolidation `sy garden`, recherche hybride locale (FTS5 + embeddings), nettoyage des références personnelles et synchro Git multi-machines.
- **Vérifié** : `./scripts/check-boundaries.sh`, `npm --prefix app/ui run typecheck`, `npm --prefix app/ui test -- --run` (63 fichiers / 350 tests verts) et `npm --prefix app/ui run build` verts.
- **Constats** : C-001 résolu (31 fichiers UI commités dans la même PR) ; ouverts : C-002 (`presets/` manquant en release CLI), C-003 (pull distant sauté sans commit local dans `backup.rs`), C-004 (`Accueil ULB` dans `courses.rs` et `INSTALL.md` legacy).
- **Suite** : exécuter `T-001` à `T-011` en branches/PR dédiées (agents cloud).
