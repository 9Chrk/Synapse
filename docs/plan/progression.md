# Progression — Synapse

## 2026-12-07 · Extension de la feuille de route complète A → Z (V1 → V3, T-001 à T-024)

- **Fait** : enrichissement de `docs/plan/a-faire.md` et `docs/plan/phases.md` avec l’ensemble des tâches V2 et V3 (`T-012` à `T-024`) : capture Web SSRF-safe, résilience SQLite/crash, observabilité coûts LLM, multi-agents/exports Notion, batch review clavier + édition inline, UI plugins WASM, audit pixel-perfect 16 écrans, accessibilité WCAG AA, perf 10 000+ notes & Cortex 3D, i18n FR/EN + multi-OS, Tour/Aide/captures automatisées, E2E + fuzzing et distribution Homebrew/Winget.
- **Vérifié** : documentation seule, aucun code modifié.
- **Suite** : exécution autonome par vagues (`V1` → `V2` → `V3`) par les agents cloud.

## 2026-12-07 · Création de `docs/plan/` et feuille de route v0.2.0 (vague cloud)

- **Fait** : création du plan de projet (`docs/plan/README.md`, `phases.md`, `a-faire.md`, `fait.md`, `constats.md`, `progression.md`) aligné sur la convention `agent-brain`. Rédaction détaillée des 11 tâches (`T-001` à `T-011`) couvrant : `sy` autonome (`presets/` embarqués), installation 1 clic de `sy` depuis l’app, auto-updater 1 clic signé minisign, lancement au démarrage, pont `agent-brain` → Synapse, serveur MCP natif `sy mcp`, briefing `sy context` enrichi, consolidation `sy garden`, recherche hybride locale (FTS5 + embeddings), nettoyage des références personnelles et synchro Git multi-machines.
- **Vérifié** : `./scripts/check-boundaries.sh`, `npm --prefix app/ui run typecheck`, `npm --prefix app/ui test -- --run` (63 fichiers / 350 tests verts) et `npm --prefix app/ui run build` verts.
- **Constats** : C-001 résolu (31 fichiers UI commités dans la même PR) ; ouverts : C-002 (`presets/` manquant en release CLI), C-003 (pull distant sauté sans commit local dans `backup.rs`), C-004 (`Accueil ULB` dans `courses.rs` et `INSTALL.md` legacy).
- **Suite** : exécuter `T-001` à `T-011` en branches/PR dédiées (agents cloud).
