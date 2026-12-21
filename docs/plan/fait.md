# Fait — Synapse

| Id | Tâche | Statut | Date | PR | Notes |
| --- | --- | --- | --- | --- | --- |
| T-025 | i18n FR / EN de tous les écrans | fait | 2026-12-10 | (PR T-025) | Dictionnaires par écran (`i18n/screens/`), glossaire, états vides, visite et guide bilingues ; `english.test.tsx` parcourt menu, onglets, guide, notifications, palette, visite et questionnaire sans mot français. Contenu venu du moteur (presets, questions QCM, messages Rust) reste en français |
| T-022 | Visite guidée, aide intégrée et captures README automatisées | fait | 2026-12-10 | (PR T-022) | Glossaire et Howto couvrent MCP, consolidation, synchro Git, revue en lot, CLI, recherche hybride, mises à jour ; test des cibles `data-tour` ; `just captures` (agent-browser headless). Captures à relancer après la DA (T-018) |
| T-023 | Suite E2E et corpus adversarial | fait | 2026-12-10 | (PR T-023) | `e2e_full_lifecycle.rs` (agent-brain → capture → revue → recherche → MCP → consolidation → undo → sauvegarde sur deux machines, modèle local simulé) ; corpus adversarial `sy-ingest`, `sy-config`, `sy mcp` (sy-vault déjà couvert) ; deux défauts corrigés : HTML imbriqué quadratique, débordement de pile du parseur TOML. CI : macOS + Linux exécutent, Windows compile seulement |
| T-021 | Internationalisation FR / EN et polissage multi-OS | fait | 2026-12-10 | #28 | Socle i18n typé, sélecteur de langue, coquille, Palette, mises à jour ; fenêtre et tray adaptés à Windows et Linux ; migration des autres écrans : T-025 |
| T-019 | Accessibilité WCAG AA et navigation clavier | fait | 2026-12-10 | #27 | Hors DA : focus trap, touche ?, audit a11y de chaque écran, contrastes AA testés (thème sombre unique) ; dépendance T-018 levée par l'utilisateur (DA plus tard) |
| T-003 | Mises à jour signées en un clic (opt-in) | fait | 2026-12-10 | #26 | Réseau via sy-llm::update (pas de tauri-plugin-updater), minisign, installeur ouvert par sy-agents ; clé publique à générer (docs/RELEASE.md) |
| T-002 | CLI sy embarquée + installation en un clic | fait | 2026-12-10 | #25 | externalBin via tauri.cli.conf.json, sy_agents::cli_install, carte Réglages + fin onboarding |
| T-009 | Recherche hybride locale (FTS5 + embeddings Ollama, RRF) et affichage du mode actif | fait | 2026-12-10 | #24 | Socle RRF déjà en place ; ajout de `search_report` (CLI, MCP, écran Recherche) et réglage du modèle dans Modèles. Embeddings OpenAI-compatibles non inclus (local uniquement) |
| CI-LOCALE | CI locale sans quota GitHub (`just ci-local`) : poste + conteneur Linux, contrôle de compilation Windows (mingw), statuts `local-ci/*` | fait | 2026-12-10 | #22, #23 | #22 : `serde_json` 1.0.157 (RUSTSEC-2026-0649, -0650, -0659) · Résout C-005 |
| T-000 | Socle v0.1.0 : 17 crates Rust, CLI `sy`, app Tauri 2 + Cortex 3D, garde-fous, workflow release | fait | 2026-12-07 | #1, #2, #3 | Tag `sy-v0.1.0` |
| T-010 | Nettoyage des références personnelles (`Accueil ULB`, `INSTALL.md` legacy) | fait | 2026-12-08 | #6 | `318a651` · Résout C-004 |
| T-001 | Embarquer `presets/` par défaut dans le binaire `sy` (`user > disk > embedded`) | fait | 2026-12-08 | #7 | `fa4006c` · Résout C-002 |
| T-007 | Briefing mémoire enrichi `sy context --hook` + `context.rs` | fait | 2026-12-08 | #11 | `ed75fb2` |
| T-005 | Pont automatique `agent-brain` → Synapse (`sy init --from-brain` + onboarding) | fait | 2026-12-08 | #8 | `8dae736` |
| T-004 | Lancement automatique au démarrage (`autostart` `--minimized` + `sy daemon install`) | fait | 2026-12-08 | #9 | `dbab5fc` |
| T-011 | Synchro Git multi-machines (pull avant push) & import/export profil UI | fait | 2026-12-08 | #10 | `a1cb0ca` · Résout C-003 |
| T-013 | Résilience SQLite, reprise après crash, backup `.bak-vN` & `sy db compact` | fait | 2026-12-08 | #12 | `5a46aa7` |
| T-015 | Ingestion multi-agents (Gemini CLI, JSONL générique) & exports ZIP Notion/ChatGPT dédupliqués | fait | 2026-12-08 | #15 | `f4a4d17` |
| T-012 | Capture Web opt-in propre, garde-fou SSRF (`sy-llm`) & `sy add-url` | fait | 2026-12-08 | #13 | `1b1e054` |
| T-008 | Consolidation mémoire `sy garden --consolidate` (`WritePlan` annulable) & capture fluide | fait | 2026-12-08 | #14 | `5666346` |
| T-014 | Observabilité coûts LLM, alertes budget 80 % & export CSV/JSON Audit/Usage | fait | 2026-12-08 | #16 | `f2743e4` |
| T-016 | Revue par lots (`batch_review`), filtres, édition inline & raccourcis clavier | fait | 2026-12-08 | #17 | `eaea08f` |
| T-017 | Gestionnaire de plugins WASM dans l’UI & plugins `normaliser-frontmatter` / `nettoyer-transcript` | fait | 2026-12-08 | #18 | `332dd16` |
| T-020 | Performance 10 000+ notes, index SQLite v4, pagination UI & sobriété Cortex 3D | fait | 2026-12-08 | #19 | `be69e99` |
| T-006 | Serveur MCP natif `sy mcp` (stdio JSON-RPC 2.0, 6 outils, jail `sy-vault`, `WritePlan`, `sy undo`) | fait | 2026-12-08 | #21 | Zéro Node/réseau ; débloque `agent-brain T-011` et `T-009` |
