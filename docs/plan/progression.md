# Progression — Synapse

## 2026-12-20 · Accueil, revue et contrôles de la candidate

- Le Cortex ouvre l’accueil. Les liens entrants et sortants du coffre sont distingués des traits de placement. En cas de perte du rendu 3D, la carte 2D et le clavier permettent de continuer à consulter les notes. Le logo mauve, le favicon et les icônes de bureau sont ceux d’origine.
- La revue présente la destination avant validation. Les décisions individuelles et groupées vérifient que la proposition consultée est toujours la bonne. La confirmation groupée reste accessible dans une fenêtre de 720 × 520.
- Sur macOS, `just ci` passe avec 766 tests Rust et 479 tests de l’interface. La compilation de production ne signale aucun avertissement. L’audit npm est vierge et les neuf avertissements Rust du 19 décembre restent suivis.
- WebKit passe également les 272 contrôles de présentation et les 170 cas de charge, d’erreur ou d’état vide. Un refus de création du Worker, un transfert de canevas impossible ou une erreur du décor ne bloquent plus la fenêtre ni la recherche. La palette conserve la commande choisie quand une note arrive tardivement.
- Dans Chromium headless, les 272 contrôles de présentation, 170 cas de charge, d’erreur ou d’état vide et 140 étapes interactives passent. Deux essais WebGL vérifient le défilement, le zoom, la rotation, l’arrêt du rendu hors champ et la réduction des animations. Les captures du guide ont été renouvelées avec des données fictives.
- La CI peut construire les paquets Windows et Linux sans signature avec l’option `packages=true`. Elle extrait les paquets et teste la CLI embarquée. La [procédure de diffusion](../RELEASE.md) distingue ces essais des contrôles de signature et d’installation sur machine vierge.

## 2026-12-19 · Intégration de la candidate 1.0.0

La branche `9chrk/feat/synapse-v1-rc` réunit la refonte, les parcours de bout en bout et la préparation de la distribution. Le logo, le favicon et les icônes de l’application reprennent les fichiers mauves d’origine. La revue et les réglages protègent les modifications concurrentes. L’assistant permet de commencer sans service d’IA avec validation de chaque écriture.

- `just ci` et le build de production réussissent sur macOS avec 748 tests Rust et 450 tests d’interface. L’audit npm est vierge. L’audit Rust conserve neuf avertissements, dont celui de GLib dans la pile GTK de Linux.
- Dans Chromium headless, la démo passe 272 contrôles de présentation, 170 cas de charge, d’erreur ou d’état vide et 112 étapes interactives. Les deux thèmes et la réduction des animations sont couverts.
- `just mac-candidate` produit un ZIP de test. L’application extraite est contrôlée avec ses ressources et sa CLI sur Apple Silicon et sous Rosetta. L’essai utilise un profil temporaire, depuis l’import jusqu’à l’annulation et à la purge.
- La [procédure de diffusion](../RELEASE.md) décrit les essais natifs sur les trois systèmes et les signatures à réunir. L’archive locale porte une signature ad hoc. Aucun tag ni aucune version publique n’ont été créés.

## 2026-12-18 · T-018, refonte prête pour revue

La navigation, le premier démarrage, l’accueil, la revue, la recherche et les réglages partagent les mêmes composants et jetons. L’emblème mauve de Synapse est conservé. Les captures du guide proviennent de la démo et les polices sont locales. Le contrôle de Vite 8.3.7 est isolé dans la PR #33.

- `just ci` vérifie le moteur, le front, les frontières et la concordance des types. La suite Rust a exécuté 728 tests sur macOS. Le dernier passage d’interface compte 446 tests. Le build Vite ne produit aucun avertissement.
- `just audit-ui --screenshots` vérifie 17 vues dans quatre formats, deux thèmes et deux réglages d’animation. `just audit-ui --stress --macos` ajoute les erreurs, les écrans vides, les grands volumes et les textes longs. `just audit-ui --journeys` vérifie 102 étapes interactives, de l’assistant bilingue à la validation d’un plan.
- `just audit` ne signale plus de vulnérabilité npm. Rust signale neuf avertissements autorisés par la configuration du dépôt.
- Prochaine étape sur une branche d’intégration dédiée, réunir T-023 et la préparation de T-024, puis tester le paquet local sur un profil vierge. La publication et la signature ne sont pas acquises.

## 2026-12-10 · `T-025` (i18n de tous les écrans)

- **Fait** : chaque écran lit ses textes via `useT()` ; dictionnaires par écran dans `app/ui/src/i18n/screens/` ; tables de libellés stockées en clés (`Key`) et traduites à l'affichage ; aides pures avec paramètre `t: TFn = frT` ; contenus longs en double fichier (`glossary.en.ts`, `empty.en.ts`, `tour/steps.en.ts`, `howto/steps.en.ts`) avec tests de parité ; heures et nombres dans la locale de l'interface ; toasts du store suivant la langue. Contenu fourni par le moteur marqué `data-i18n-data`.
- **Vérifié** : `english.test.tsx` (menu, onglets, guide, notifications, palette, visite, questionnaire), 403 tests UI, `just lint`, `just test`.
- **Suite** : `T-023`, puis préparation de `T-024`. `T-018` attend la DA.

## 2026-12-10 · `T-022` (aide intégrée, visite guidée et captures automatisées)

- **Fait** : glossaire, états vides (`plugins`) et « Comment ça marche » couvrent les fonctions de la V2 ; test `features/tour/steps.test.ts` (chaque cible `data-tour` posée dans un écran) ; le test du glossaire lit aussi `help` sur `Block` ; `scripts/capture-screenshots.sh` + `just captures` régénèrent `docs/captures/*.jpg` depuis `dev:mock` en headless (`agent-browser`, 1280×800).
- **Vérifié** : `just lint`, `just test`, `just captures` (6 captures relues).
- **Suite** : `T-025`, `T-023`, puis préparation de `T-024`. `T-018` attend la DA ; relancer `just captures` après.

## 2026-12-10 · `T-023` (E2E et corpus adversarial)

- **Fait** : scénario `crates/sy-cli/tests/e2e_full_lifecycle.rs` avec un modèle local simulé (serveur Ollama minimal sur 127.0.0.1) : aucun modèle réel du poste n'est sollicité, et le test vérifie que le jeton masqué ne part jamais vers le modèle. Corpus adversarial : `sy-ingest/tests/adversarial.rs` (bruit, troncatures, bombe zip, entrées hostiles, imbrication), `sy-config/tests/adversarial.rs` (profils tronqués, mutés, hostiles, import `kb`), `sy mcp` (flux tronqué, géant, binaire, traversée).
- **Défauts trouvés et corrigés** : `html2text` quadratique en profondeur (220 Ko de `<div>` imbriqués → 10 s) → repli linéaire au-delà de 256 niveaux ; le parseur `toml` déborde la pile vers 200 niveaux de `[` (abandon du processus) → `sy_types::toml_depth::check` avant chaque analyse de TOML externe.
- **Vérifié** : `just lint`, `just test`.
- **Suite** : préparation de `T-024`. `T-018` attend la DA.

## 2026-12-10 · `T-024` (outillage de release, rien de publié)

- **Fait** : `scripts/release-notes.sh` (section du CHANGELOG → corps de la release, tag refusé sans notes), `scripts/package-manifests.sh` (Cask Homebrew + manifeste Winget 1.6, SHA-256 calculés), `scripts/check-release-assets.sh` (assets complets, `SHA256SUMS` cohérent, `latest.json` 4 plateformes) ; branchés dans `synapse-release.yml` (jobs `distribution-manifests`, `verify-assets`) ; autotest `scripts/test-release-scripts.sh` dans `just lint`. `docs/RELEASE.md` et `INSTALL.md` à jour.
- **Reste** : livraison `sy-v1.0.0` — passer les versions à 1.0.0, clés minisign et certificats en secrets, tag, puis pousser le Cask (tap `9Chrk/homebrew-tap`) et la PR Winget. Après la DA et T-018.

## 2026-12-10 · CI locale (`just ci-local`) et correctifs de dépendances

- **Fait** : `scripts/ci-local.sh` et `ci/` rejouent `synapse-ci.yml` sur un clone propre du commit, sur le poste (`test_core`, `ui`, `tauri_check`) et dans un conteneur Linux Docker/Colima (`lint`, `test_core`, `ui`, `tauri_check`, `bindings`, `supply_chain`, `windows_check` par compilation croisée mingw). `--report` publie les statuts `local-ci/host` et `local-ci/linux` sur le commit GitHub. `synapse-ci.yml` passe en déclenchement manuel ; les releases restent sur GitHub Actions. Mise à jour de `serde_json` / `serde` (#22) pour trois avis RUSTSEC.
- **Vérifié** : `sh scripts/ci-local.sh all` : host ✓ (204 s), linux ✓ (1046 s, image froide).
- **Constats** : C-005 (Actions bloquées faute de quota) résolu. Le conteneur tourne en utilisateur non root, car `sy12_unreadable_subdir…` échoue en root (root lit tout).
- **Suite** : `T-009` (affichage du mode de recherche), `T-002`, `T-003`, `T-019`, `T-021`, `T-022`, `T-023`, puis `T-024` (publication soumise à validation). `T-018` attend la DA.

## 2026-12-08 · `T-006` (Serveur MCP natif `sy mcp` sur stdio JSON-RPC 2.0)

- **Fait** : ajout de la façade MCP dans `crates/sy-engine/src/mcp.rs` (`mcp_list_vaults`, `mcp_list_notes`, `mcp_read_note`, `mcp_propose_note`) et du serveur stdio borné dans `crates/sy-cli/src/mcp.rs` (`sy mcp` : `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call` pour `search_memory`, `get_project_context`, `list_vaults`, `list_notes`, `read_note`, `propose_note`). Application stricte via `WritePlan` + `sy-vault`, masquage des secrets (`scrub_secrets`), blocage `never_llm` / `SY_CHILD`, annulation `sy undo`, zéro réseau et zéro Node.
- **Vérifié** : `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `./scripts/check-boundaries.sh`, `cargo test -p sy-engine`, `cargo test -p sy-cli` (`tests/mcp.rs` + `tests/zero_network.rs`).
- **Suite** : enchaîner `agent-brain T-011` (`sy mcp` côté hooks/MCP), `T-009` (recherche hybride RRF) et `T-002` (`sy` bundlé).

## 2026-12-08 · Intégration et fusion de la vague 1 (PR #6 à #19)

- **Fait** : intégration complète, résolution des conflits et fusion dans `main` des 14 PR de la vague (`#6` `T-010`, `#7` `T-001`, `#11` `T-007`, `#8` `T-005`, `#9` `T-004`, `#10` `T-011`, `#12` `T-013`, `#15` `T-015`, `#13` `T-012`, `#14` `T-008`, `#16` `T-014`, `#17` `T-016`, `#18` `T-017`, `#19` `T-020`), incluant la migration SQLite v4 avec index de performance, la découverte des pipelines embarqués dans le gestionnaire WASM et la régénération complète des bindings TypeScript IPC.
- **Vérifié** : `cargo fmt`, `cargo clippy --workspace --all-targets -- -D warnings`, `./scripts/check-boundaries.sh`, `cargo test --workspace` (y compris `perf_10k`), `npm --prefix app/ui test -- --run`, `typecheck`, `vite build` et `export_bindings` verts.
- **Constats** : C-002 (`T-001`), C-003 (`T-011`) et C-004 (`T-010`) résolus et déplacés dans `docs/plan/constats.md`.
- **Suite** : exécution des tâches restantes débloquées (`T-002`, `T-006`, puis `T-003`, `T-009`, Vague 3) depuis `main` (1 tâche = 1 branche = 1 PR).

## 2026-12-07 · Extension de la feuille de route complète A → Z (V1 → V3, T-001 à T-024)

- **Fait** : enrichissement de `docs/plan/a-faire.md` et `docs/plan/phases.md` avec l’ensemble des tâches V2 et V3 (`T-012` à `T-024`) : capture Web SSRF-safe, résilience SQLite/crash, observabilité coûts LLM, multi-agents/exports Notion, batch review clavier + édition inline, UI plugins WASM, audit pixel-perfect 16 écrans, accessibilité WCAG AA, perf 10 000+ notes & Cortex 3D, i18n FR/EN + multi-OS, Tour/Aide/captures automatisées, E2E + fuzzing et distribution Homebrew/Winget.
- **Vérifié** : documentation seule, aucun code modifié.
- **Suite** : exécution autonome par vagues (`V1` → `V2` → `V3`) par les agents cloud.

## 2026-12-07 · Création de `docs/plan/` et feuille de route v0.2.0 (vague cloud)

- **Fait** : création du plan de projet (`docs/plan/README.md`, `phases.md`, `a-faire.md`, `fait.md`, `constats.md`, `progression.md`) aligné sur la convention `agent-brain`. Rédaction détaillée des 11 tâches (`T-001` à `T-011`) couvrant : `sy` autonome (`presets/` embarqués), installation 1 clic de `sy` depuis l’app, auto-updater 1 clic signé minisign, lancement au démarrage, pont `agent-brain` → Synapse, serveur MCP natif `sy mcp`, briefing `sy context` enrichi, consolidation `sy garden`, recherche hybride locale (FTS5 + embeddings), nettoyage des références personnelles et synchro Git multi-machines.
- **Vérifié** : `./scripts/check-boundaries.sh`, `npm --prefix app/ui run typecheck`, `npm --prefix app/ui test -- --run` (63 fichiers / 350 tests verts) et `npm --prefix app/ui run build` verts.
- **Constats** : C-001 résolu (31 fichiers UI commités dans la même PR) ; ouverts : C-002 (`presets/` manquant en release CLI), C-003 (pull distant sauté sans commit local dans `backup.rs`), C-004 (`Accueil ULB` dans `courses.rs` et `INSTALL.md` legacy).
- **Suite** : exécuter `T-001` à `T-011` en branches/PR dédiées (agents cloud).
