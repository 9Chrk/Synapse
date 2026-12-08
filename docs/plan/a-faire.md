# À faire — Synapse

## Consignes pour les agents cloud

Objectif de cette vague (`v0.2.0`) : rendre **Synapse** 100 % autonome, installable et mettable à jour en **un clic** par un ami (sans jamais compiler Rust), parfaitement couplé à `agent-brain`, et doté d’une **vraie mémoire vivante** (MCP natif, contexte riche, consolidation, recherche hybride, synchro multi-machines).

**Règles non négociables avant de toucher une ligne de code** :
1. Lire [`AGENTS.md`](../../AGENTS.md) et l’`AGENTS.md` de chaque crate modifié.
2. **1 tâche = 1 branche dédiée (`feat/t-NNN-...` ou `fix/t-NNN-...`) = 1 PR.** Jamais de commit direct sur `main`.
3. **Zéro attribution IA** dans les commits, PRs et fichiers. Commits en français : `type(portée): message`.
4. **Frontières vérifiées par la CI (`scripts/check-boundaries.sh`, `clippy.toml`, `deny.toml`)** :
   - Réseau uniquement dans `crates/sy-llm` (toute exception — ex. auto-updater — exige un ADR dans `docs/adr/` et une règle explicite documentée dans `scripts/check-boundaries.sh`, jamais de permission `http`/`updater`/`shell` exposée au front !).
   - Écriture dans un coffre **uniquement** via `WritePlan` + `crates/sy-vault`.
   - Sous-process **uniquement** dans `crates/sy-agents`.
   - Secrets **uniquement** dans `crates/sy-secrets`, jamais logués ni renvoyés par IPC.
   - `unsafe` interdit (`forbid`).
   - Vérifier la licence et l’épinglage dans `deny.toml` avant d’ajouter toute crate externe (préférer la stdlib ou les crates déjà présentes dans le workspace).
5. **Vérifications obligatoires avant d’ouvrir la PR** :
   ```bash
   just lint
   just test
   just gen-bindings   # si un type partagé sy-types ou IPC a changé
   ```

```mermaid
flowchart LR
    subgraph V1["Vague 1 · Autonomie & Zéro Friction (V1)"]
        T001["✓ T-001 · Presets embarqués"] --> T002["T-002 · sy bundlé + install 1 clic"]
        T002 --> T003["T-003 · Auto-updater 1 clic"]
        T004["✓ T-004 · Autostart + daemon install"]
        T005["✓ T-005 · Pont agent-brain"]
        T010["✓ T-010 · Nettoyage ULB/docs"]
        T011["✓ T-011 · Synchro Git multi-machines"]
    end
    subgraph V2["Vague 2 · Mémoire Vivante & Puissance (V2)"]
        T007["✓ T-007 · Briefing sy context"] --> T006["T-006 · Serveur MCP natif"]
        T006 --> T009["T-009 · Recherche hybride"]
        T008["✓ T-008 · Consolidation sy garden"]
        T012["✓ T-012 · Capture Web + SSRF"]
        T013["✓ T-013 · Résilience SQLite/crash"]
        T014["✓ T-014 · Observabilité coûts LLM"]
        T015["✓ T-015 · Multi-clients & exports"]
        T016["✓ T-016 · Batch review & diff inline"]
        T017["✓ T-017 · UI Plugins WASM"]
    end
    subgraph V3["Vague 3 · Pixel-Perfect, Perf & Distribution (V3)"]
        T018["T-018 · Polish UI pixel-perfect"]
        T019["T-019 · Accessibilité WCAG AA"]
        T020["✓ T-020 · Perf 10k notes & Cortex 3D"]
        T021["T-021 · i18n FR/EN & multi-OS"]
        T022["T-022 · Tour, Aide & Captures auto"]
        T023["T-023 · Tests E2E & Fuzzing"]
        T024["T-024 · Distribution & Release V1/V3"]
        T018 --> T022
        T019 --> T023
        T020 --> T023
        T021 --> T022
        T022 --> T024
        T023 --> T024
    end
    T003 --> T024
    T009 --> T023
```

---

## En cours

<!-- Aucune tâche en cours. -->

---

## À faire

### T-002 · Embarquer la CLI `sy` dans l’app desktop + bouton « Installer la CLI `sy` » (1 clic)
- statut : à faire
- propriétaire : —
- dépend de : T-001 (fait)
- phase : 6
- critère de fin : le bundle Tauri inclut le binaire `sy` ; la commande IPC `cli_status` / `install_cli` crée un lien (macOS/Linux) ou copie vérifiée (Windows) vers `~/.local/bin/sy` sans sous-process shell ; bouton dédié présent dans Réglages et fin d’onboarding ; `just lint && just test && just gen-bindings` verts
- notes : quand l’app se met à jour via `T-003`, le lien `~/.local/bin/sy` pointe automatiquement vers la nouvelle version de `sy`

**Plan d’implémentation** :
1. **Packaging du binaire `sy` dans le bundle Tauri** :
   - Compiler `sy-cli` avant `tauri build` (ajouter l’étape dans `justfile` et `.github/workflows/synapse-release.yml`) et inclure le binaire dans le bundle Tauri (`externalBin` ou `bundle.resources` — vérifier le chemin exact à l’exécution dans `app/src-tauri/src/lib.rs`, ex. à côté de l’exécutable principal `Synapse` dans `Contents/MacOS/sy` sur macOS).
   - Conserver aussi les archives CLI standalone (`sy-macos-universal.tar.gz`, etc.) dans `synapse-release.yml` pour les serveurs/headless.
2. **Commandes IPC côté Rust (`app/src-tauri/src/cli_install.rs`)** :
   - Définir `CliInstallStatus` dans `sy-types` (dérivé `ts_rs::TS`) : `installed: bool`, `in_path: bool`, `target_path: String`, `bundled_path: Option<String>`, `needs_path_hint: Option<String>`.
   - `cli_status()` : vérifie si le binaire embarqué existe, si `~/.local/bin/sy` pointe dessus (ou correspond au même hash sur Windows) et si `~/.local/bin` est dans `PATH`.
   - `install_cli()` : crée `~/.local/bin` si besoin, crée un lien symbolique atomique (`symlink` vers un nom temporaire puis `rename`) sur macOS/Linux (ou copie atomique sur Windows), **sans aucun appel shell** (respect de la frontière `sy-agents` !).
   - Si `~/.local/bin` n’est pas dans `PATH`, renvoyer l’instruction courte prête à copier (`export PATH="$HOME/.local/bin:$PATH"`).
3. **UI (`app/ui`)** :
   - Créer un composant isolé `CliInstallCard.tsx` affichant l’état (`Installée et dans le PATH` / `Non installée` / `Mise à jour disponible`) + bouton 1 clic **« Installer la CLI `sy` »**.
   - L’intégrer proprement dans l’écran **Réglages** (`Settings.tsx`) et dans l’étape finale de l’onboarding.
4. **Tests** : tests unitaires Rust sur `install_cli` dans un `tempdir` (création, réinstallation idempotente, lien déjà présent) + `just gen-bindings` + Vitest.

---

### T-003 · Auto-updater en 1 clic dans Synapse (notification discrète + signature minisign + audit)
- statut : à faire
- propriétaire : —
- dépend de : T-002
- phase : 6
- critère de fin : quand `profile.app.updates = true`, Synapse vérifie les releases signées côté Rust uniquement (aucune permission `updater:` exposée au front), affiche une notification discrète avec bouton « Mettre à jour et relancer », vérifie la signature minisign, journalise dans `sy audit`, redémarre sur la nouvelle version et resynchronise `sy` si copié ; `synapse-release.yml` produit `latest.json` + `.sig` ; `just lint && just test` (y compris `zero_network` et `check-boundaries.sh`) verts
- notes : respect strict du modèle de sécurité de Synapse (ADR obligatoire avant implémentation)

**Plan d’implémentation** :
1. **ADR de sécurité (`docs/adr/0008-auto-updater.md`)** :
   - Documenter précisément le modèle de menace et les garanties :
     - Opt-in / désactivable via `profile.app.updates` (défaut `false` en CLI/headless et tests `zero_network`, activable en 1 clic à l’onboarding / Réglages).
     - **Zéro permission `updater:` dans `app/src-tauri/capabilities/`** : le front ne peut jamais fournir d’URL ni appeler l’updater directement ; il invoque uniquement deux commandes IPC Rust (`check_for_update`, `install_update`).
     - Endpoint unique figé à la compilation : `https://github.com/9Chrk/synapse/releases/latest/download/latest.json` (HTTPS obligatoire).
     - **Signature cryptographique minisign obligatoire** (`pubkey` embarquée dans `tauri.conf.json`) : toute archive non signée ou altérée est refusée avant extraction.
     - Chaque requête de vérification ou téléchargement est inscrite dans `sy audit` (`provider = "updater"`, `host = "github.com"`).
2. **Backend Tauri (`app/src-tauri/`)** :
   - Ajouter `tauri-plugin-updater = "2"` et `tauri-plugin-process = "2"` dans `app/src-tauri/Cargo.toml` (vérifier `deny.toml`).
   - Configurer `bundle.createUpdaterArtifacts = true` et `plugins.updater` (`endpoints`, `pubkey` placeholder documenté si clé non encore générée par Jawad) dans `app/src-tauri/tauri.conf.json`.
   - Créer `app/src-tauri/src/updater.rs` exposant :
     - `UpdateInfo` (dans `sy-types`, `ts_rs::TS`) : `current_version`, `latest_version`, `notes`, `published_at`, `available`.
     - `check_for_update` : refuse si `!profile.app.updates` (sauf appel manuel explicite « Vérifier maintenant » confirmé par l’utilisateur), interroge le plugin côté Rust, enregistre l’événement dans `sy-queue` (`record_egress`), émet l’événement Tauri `synapse://update-available` si une nouvelle version est disponible.
     - `install_update` : télécharge avec suivi de progression (`synapse://update-progress`), vérifie la signature, installe, resynchronise `sy` si nécessaire (Windows/copie), puis relance via `app.restart()`.
   - Tâche d’arrière-plan au démarrage : si `profile.app.updates == true`, attendre 8 secondes puis vérifier silencieusement (au plus 1 fois toutes les 12 heures, timestamp en `meta` SQLite). Ne jamais bloquer ni lever de pop-up d’erreur en cas d’absence de réseau !
   - Mettre à jour `scripts/check-boundaries.sh` si nécessaire pour documenter l’autorisation ciblée de `tauri_plugin_updater` dans `app/src-tauri/src/updater.rs` tout en **maintenant l’interdiction stricte** de `"updater:"` dans `app/src-tauri/capabilities/`.
3. **CI / Release (`.github/workflows/synapse-release.yml` + `docs/RELEASE.md`)** :
   - Passer `TAURI_SIGNING_PRIVATE_KEY` et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` à `tauri-apps/tauri-action@v0` pour produire les `.sig` et `latest.json` automatiquement lors des tags `sy-v*`.
   - Rédiger `docs/RELEASE.md` expliquant en 10 lignes comment Jawad génère sa paire de clés (`npx tauri signer generate`), colle la clé publique dans `tauri.conf.json` et ajoute les secrets GitHub (minisign + optionnel Apple/Windows).
4. **UI (`app/ui`)** :
   - Créer un composant dédié `UpdateBanner.tsx` (et hook `useUpdater.ts`) :
     - Bandeau/notification discret dans `NotificationCenter` + pastille sur l’icône Réglages : *« Synapse vX.Y.Z disponible — Mettre à jour et relancer »*.
     - Barre de progression pendant le téléchargement, affichage condensé des notes de version, état d’erreur propre avec bouton « Réessayer ».
     - Dans `Settings.tsx` : interrupteur « Vérifier automatiquement les mises à jour » (`profile.app.updates`) + bouton « Vérifier maintenant ».
5. **Documentation & messages existants** : mettre à jour `README.md`, `INSTALL.md`, `docs/ARCHITECTURE.md`, ainsi que les deux messages indiquant aujourd’hui que `app.updates` est « réservé » dans `crates/sy-cli/src/main.rs` (ligne ~767) et `app/ui/src/features/audit/Audit.tsx` (ligne ~32).

---

### T-006 · Serveur MCP natif `sy mcp` (remplace `npx mcp-obsidian`, zéro Node, sécurisé par `sy-vault`)
- statut : à faire
- propriétaire : —
- dépend de : T-007 (fait)
- phase : 6
- critère de fin : `sy mcp` implémente un serveur MCP stdio JSON-RPC 2.0 conforme (zéro dépendance Node, zéro accès réseau), expose `search_memory`, `get_project_context`, `list_vaults`, `list_notes`, `read_note` et `propose_note` (qui passe obligatoirement par `WritePlan` + `sy-vault`), et les tests d’intégration JSON-RPC sur stdin/stdout sont verts
- notes : débloque `agent-brain T-011` ; toutes les écritures restent enfermées dans `sy-vault` avec masquage de secrets et `sy undo`

**Plan d’implémentation** :
1. **Protocole MCP stdio (`crates/sy-cli/src/mcp.rs` ou crate `sy-mcp`)** :
   - Ajouter `Cmd::Mcp` dans `crates/sy-cli/src/main.rs` (`sy mcp` démarre le serveur stdio ; `sy mcp --help` fonctionne pour la détection par `agent-brain`).
   - Implémenter les méthodes MCP JSON-RPC 2.0 sur stdin/stdout (1 objet JSON par ligne, logs uniquement sur `stderr`, jamais sur `stdout` !) :
     - `initialize` (retourne `protocolVersion`, `capabilities: { tools: {} }`, `serverInfo: { name: "synapse", version }`),
     - `notifications/initialized`,
     - `ping`,
     - `tools/list` (schémas JSON précis pour chaque outil),
     - `tools/call`.
2. **Les 6 outils MCP** :
   - `search_memory` (`query: string`, `vault?: string`, `limit?: number`, défaut 8) : appelle `Engine::search` (FTS5 / hybride quand T-009 est là) et renvoie titre, coffre, chemin relatif, score et extrait pertinent.
   - `get_project_context` (`cwd?: string`, `project?: string`) : renvoie le briefing mémoire complet du projet (`cmd_context`).
   - `list_vaults` : liste les coffres configurés (id, nombre de notes, politique de revue — jamais les chemins système sensibles hors `~` si inutile).
   - `list_notes` (`vault: string`, `folder?: string`, `limit?: number`) : inventaire compact des notes d’un coffre/dossier.
   - `read_note` (`vault: string`, `path: string`) : lit une note via `sy_vault::Vault` (jail anti-traversée garanti), applique le redactor sur les secrets éventuels si configuré.
   - `propose_note` (`vault: string`, `path: string`, `title: string`, `body: string`, `tags?: string[]`, `links?: string[]`, `mode?: "create" | "append"`) :
     - **Jamais d’écriture brute !**
     - Masque les secrets (`self.redactor()`), valide le chemin et le contenu, construit un `WritePlan` via `sy-plan`, soumet le plan via `Engine::submit_plan` :
       - si la politique du coffre autorise l’auto-apply → appliqué atomiquement via `sy-vault` (avec `job_id` annulable par `sy undo <job_id>`),
       - si le coffre est en `review` → mis en attente dans **À réviser** et renvoie l’état `needs_review` + `job_id`,
       - si le coffre est `never_llm` → refusé proprement avec message explicite.
3. **Sécurité & robustesse** :
   - Respecter `SY_CHILD` et ne jamais déclencher d’appel LLM ni réseau depuis `sy mcp` (hors embedding local optionnel de `search_memory` si activé).
   - Ne jamais paniquer sur un JSON malformé : renvoyer un code d’erreur JSON-RPC standard (`-32700`, `-32602`, `-32603`).
4. **Tests** : test d’intégration dans `crates/sy-cli/tests/mcp.rs` lançant `sy mcp` avec un `SY_HOME` temporaire, envoyant une séquence complète (`initialize` → `tools/list` → `propose_note` → `read_note` → `search_memory` → tentative de traversée `../etc/passwd` bloquée → tentative sur coffre `never_llm` refusée).

---

### T-009 · Recherche hybride locale (FTS5 + embeddings sémantiques RRF)
- statut : à faire
- propriétaire : —
- dépend de : T-006
- phase : 6
- critère de fin : `Engine::search` combine BM25 (FTS5) et similarité cosinus sur embeddings locaux via Reciprocal Rank Fusion (RRF), avec fallback transparent sur FTS5 pur si aucun modèle d’embedding n’est configuré ou joignable ; appels d’embedding strictement confinés à `crates/sy-llm` ; `sy search` et `sy mcp` (`search_memory`) en bénéficient automatiquement ; `zero_network.rs` et `just ci` verts
- notes : permet de retrouver une note sur « JWT 401 » en cherchant « problème d’authentification », 100 % en local avec Ollama

**Plan d’implémentation** :
1. **Contrat d’embedding dans `sy-types` & `sy-llm`** :
   - Ajouter une méthode optionnelle `embed(&self, req: &EmbedRequest) -> SyResult<Vec<f32>>` (ou trait `Embedder`) implémentée **uniquement dans `crates/sy-llm`** (support natif Ollama `/api/embed` / `/api/embeddings` avec `nomic-embed-text` par défaut, et fournisseurs compatibles OpenAI `/v1/embeddings` si configurés).
   - Journaliser tout appel non-localhost dans `sy audit`, respecter la sensibilité (`Secret` → local uniquement !).
2. **Stockage SQLite (`crates/sy-queue`)** :
   - Migration SQLite ajoutant la table `note_embeddings(vault TEXT, path TEXT, model TEXT, content_sha256 TEXT, dim INTEGER, vec BLOB, updated_at TEXT, PRIMARY KEY (vault, path, model))`.
   - Encodage `f32` little-endian compact en BLOB ; calcul cosinus en Rust pur (aucune extension C native, 100 % portable macOS/Windows/Linux, < 5 ms pour 5 000 notes).
3. **Configuration (`crates/sy-config`)** :
   - Ajouter `[search]` optionnel dans `profile.toml` : `embedding_provider: Option<String>`, `embedding_model: Option<String>` (ex. `"nomic-embed-text"`), `hybrid: bool` (défaut `true` si un `embedding_provider` est configuré, sinon `false` = FTS5 pur).
4. **Indexation incrémentale & fusion RRF (`crates/sy-engine/src/search.rs`)** :
   - Lors de `sy reindex` ou après application d’un `WritePlan`, ne recalculer l’embedding d’une note que si `content_sha256` a changé (incrémental, rapide).
   - Dans `Engine::search` :
     - Exécuter FTS5 (top 30).
     - Si embeddings disponibles pour ce coffre et modèle joignable : embed la requête, calculer top 30 cosinus, fusionner par **RRF** (`score = 1/(60 + rank_fts) + 1/(60 + rank_vec)`).
     - Si modèle absent/injoignable/timeout court : fallback silencieux sur FTS5 pur sans jamais échouer la recherche.
5. **UI & CLI** :
   - Afficher le mode actif (`Hybride` / `Plein texte`) dans `sy search --json` et dans l’écran Recherche (`Search.tsx`), et ajouter la config d’embedding dans l’écran **Modèles**.
6. **Tests** : tests unitaires sur encodage/cosinus/RRF avec un embedder factice déterministe, test de fallback FTS5 si l’embedder échoue, et vérification que `zero_network.rs` reste vert.

---

## Vague 3 — Finition Pixel-Perfect, Accessibilité, Performance & Distribution (V3)

### T-018 · Audit & polish Pixel-Perfect UI (16 écrans, thèmes, responsive, zéro warning build)
- statut : à faire
- propriétaire : —
- dépend de : T-002, T-003 (T-004, T-011, T-014, T-016 faits)
- phase : 6
- critère de fin : zéro warning au `npm --prefix app/ui run build` (warning `INEFFECTIVE_DYNAMIC_IMPORT` de `Palette.tsx` corrigé) ; les 16 écrans sont cohérents et sans défaut visuel de `720×520` à `2560×1440` en mode clair, sombre et `prefers-reduced-motion: reduce` ; zéro couleur/espacement magique hors `tokens.css` ; tests Vitest verts
- notes : passe complète de finition visuelle « pixel-perfect » sur toute l’application

**Plan d’implémentation** :
1. **Correction build Vite** : résoudre `[INEFFECTIVE_DYNAMIC_IMPORT]` sur `src/features/history/model.ts` importé dynamiquement par `Palette.tsx` et statiquement ailleurs (soit import statique propre, soit découpage du module).
2. **Audit systématique des 16 écrans (`app/ui/src/features/`)** :
   - Vérifier à `720×520`, `1180×780`, `1440×900` et `2560×1440` en modes clair et sombre : aucun débordement horizontal, aucune superposition avec la barre de titre overlay macOS, aucune troncature cassée sur les titres/chemins longs (`text-overflow: ellipsis` + `title` complet), espacements alignés sur les variables de `tokens.css`.
   - Harmoniser tous les états vides (`Empty`), états de chargement (skeletons cohérents, pas de flash brutal), badges d’état et boutons primaires/secondaires/destructifs.
   - Vérifier que `prefers-reduced-motion: reduce` désactive/calme proprement le Cortex 3D, le fond ASCII et les animations de transition (`Tour` spotlight, `NoteDrawer`).
3. **Tests** : ajouter un test de garde-fou CSS dans Vitest vérifiant l’absence de couleurs hex/rgb en dur hors `tokens.css` / `cortex` / `ascii`.

---

### T-019 · Accessibilité WCAG AA complète & navigation 100 % clavier
- statut : à faire
- propriétaire : —
- dépend de : T-018
- phase : 6
- critère de fin : toute l’application est pilotable au clavier sans piège ni perte de focus ; toutes les modales/tiroirs (`Palette`, `NoteDrawer`, `Onboarding`, `Tour`) ont un focus trap et restaurent le focus à la fermeture ; les contrastes respectent WCAG AA (≥ 4.5:1) en clair et sombre ; tous les boutons-icônes et régions dynamiques ont leurs attributs ARIA corrects ; tests d’accessibilité automatisés verts
- notes : transforme une belle UI en une application de qualité professionnelle

**Plan d’implémentation** :
1. **Focus & clavier** :
   - Hook réutilisable `useFocusTrap` appliqué sur `Palette`, `NoteDrawer`, modales d’ajout (`AddWizard`, ajout coffre/règle) et `Tour`, avec fermeture par `Escape` et restauration du focus sur l’élément déclencheur.
   - Style `:focus-visible` net et cohérent dans `app.css` sur tous les contrôles interactifs (jamais `outline: none` sans remplacement visible).
   - Aide-mémoire des raccourcis clavier accessible par `?` ou depuis la Palette (`⌘K` / `Ctrl+K`).
2. **ARIA & lecteurs d’écran** :
   - Vérifier `aria-label` sur chaque bouton-icône, `aria-live="polite"` sur `NotificationCenter` et les compteurs de progression, hiérarchie de titres `h1` → `h2` → `h3` sans saut, et labels `<label htmlFor>` associés à tous les inputs.
3. **Contrastes** :
   - Auditer et ajuster les tokens `--fg-muted` / `--fg-faint` / badges sur fonds clairs, sombres et `liquid-glass.css` pour garantir ≥ 4.5:1 (texte normal) et ≥ 3:1 (grands textes / contrôles).
4. **Tests** : tests Vitest couvrant le focus trap, la fermeture `Escape`, les `aria-label` et un test de contraste programmatique sur la table des tokens de `tokens.css`.

---

### T-021 · Internationalisation propre (FR / EN) & polissage multi-OS (macOS / Windows / Linux)
- statut : à faire
- propriétaire : —
- dépend de : T-018
- phase : 6
- critère de fin : basculer `profile.app.language` entre `fr` et `en` traduit proprement toute l’interface (zéro clé manquante vérifiée par test) ; les raccourcis (`⌘` vs `Ctrl`), placeholders de chemins et comportements de fenêtre/tray sont adaptés à macOS, Windows et Linux ; tests Vitest verts
- notes : ouvre Synapse aux amis/collaborateurs anglophones et assure une finition native sur les 3 OS

**Plan d’implémentation** :
1. **i18n léger et typé (`app/ui/src/i18n/`)** :
   - Créer un dictionnaire typé `fr.ts` / `en.ts` + hook `useT()` (zéro dépendance lourde, vérification TypeScript stricte que toutes les clés existent dans les deux langues !).
   - Synchroniser avec `profile.app.language` (et sélecteur dans Réglages / Onboarding).
2. **Adaptation multi-OS (`app/ui/src/platform.ts` + `app/src-tauri`)** :
   - Helper `modKey()` (`⌘` sur macOS, `Ctrl` sur Windows/Linux) utilisé partout (Palette, Tour, Réglages, Revue).
   - Placeholders de chemins adaptés à l’OS dans `Drop.tsx` et `Vaults.tsx` (ex. `C:\Users\...\cours.pdf` sur Windows, `~/Documents/cours.pdf` sur macOS/Linux).
   - Vérifier les effets de fenêtre (`transparent` / `titleBarStyle` / `windowEffects`) pour garantir un rendu propre sans bordure cassée sur Windows 11 et Linux WebKitGTK, et icône tray template correcte sur chaque OS.
3. **Tests** : test Vitest vérifiant la parité stricte des clés `fr`/`en` et l’affichage des raccourcis selon la plateforme mockée.

---

### T-022 · Visite guidée (`Tour`), centre d’aide (`Howto`) & génération automatisée des captures README
- statut : à faire
- propriétaire : —
- dépend de : T-018, T-021
- phase : 7
- critère de fin : `Tour`, `glossary.ts`, `empty.ts` et `Howto` couvrent 100 % des nouvelles fonctionnalités (auto-updater, CLI `sy` intégrée, `sy mcp`, recherche hybride, synchro Git, consolidation, batch review) ; un script reproductible génère les captures `docs/captures/*.jpg` depuis le mode démo (`dev:mock`) ; tous les tests verts
- notes : garantit une prise en main autonome et un README visuellement impeccable

**Plan d’implémentation** :
1. **Mise à jour de l’aide intégrée (`app/ui/src/help/` & `features/tour/` & `features/howto/`)** :
   - Mettre à jour `glossary.ts` (ajouter MCP natif, recherche hybride, consolidation, minisign/mises à jour, synchro Git), `empty.ts`, `steps.ts` et `Howto`.
   - Vérifier que chaque `data-tour` référencé dans `steps.ts` existe bien dans le DOM (test Vitest dédié).
2. **Script de captures automatisées (`scripts/capture-screenshots.mjs` ou équivalent)** :
   - Démarrer `npm --prefix app/ui run dev:mock`, ouvrir les écrans clés avec Playwright en taille fixe (`1280×800`, thème cohérent) et régénérer `docs/captures/*.jpg` de façon reproductible sans données personnelles.

---

### T-023 · Suite E2E complète, tests adversariaux / fuzzing parsers & CI bétonnée
- statut : à faire
- propriétaire : —
- dépend de : T-006, T-009, T-019 (T-008, T-011, T-012, T-020 faits)
- phase : 7
- critère de fin : un test d’intégration bout-en-bout exerce tout le cycle (`sy init --from-brain` → ingestion + capture → revue/auto-apply → recherche hybride → `sy mcp` → `sy garden --consolidate` → `sy undo` → `sy backup` multi-machines) ; corpus adversarial de tests sur `sy-ingest`, `sy-vault`, `sy-config` et `sy mcp` sans aucun panic ; `just ci` vert sur Ubuntu, macOS et Windows
- notes : dernier filet de sécurité avant la release V1.0.0

**Plan d’implémentation** :
1. **Scénario E2E unifié (`crates/sy-cli/tests/e2e_full_lifecycle.rs`)** :
   - Part d’un faux profil `agent-brain` + deux coffres temporaires (`AgentVault`, `PersonalVault`) + un bare remote git + LLM/embedder simulé.
   - Enchaîne tout le cycle de vie utilisateur et vérifie chaque invariant (empreintes, undo, masquage de secrets, zéro sortie réseau non déclarée).
2. **Tests adversariaux (zéro panic)** :
   - PDF tronqués/corrompus, archives ZIP zip-bomb / path-traversal (`../../evil.md`), JSON-RPC tronqué/gigantesque sur `sy mcp`, TOML malformé, noms de fichiers réservés Windows (`CON`, `NUL`, caractères nuls), symlinks sortant du coffre.
3. **CI (`.github/workflows/synapse-ci.yml`)** :
   - S’assurer que tous les nouveaux tests (E2E, SSRF, MCP, accessibilité, bindings TS, `check-boundaries.sh`, `cargo deny`) tournent et passent sur les 3 OS sans flakiness.

---

### T-024 · Distribution complète (Homebrew Cask, Winget, notes de release auto) & livraison V1.0.0
- statut : à faire
- propriétaire : —
- dépend de : T-003, T-022, T-023
- phase : 7
- critère de fin : `docs/RELEASE.md` documente la procédure complète (clés minisign, signature/notarisation Apple & Windows, publication tag) ; `.github/workflows/synapse-release.yml` extrait automatiquement les notes de version depuis `CHANGELOG.md` et publie les manifestes Homebrew Cask / Winget (ou artefacts prêts à pousser) ; `README.md`, `INSTALL.md`, `docs/ARCHITECTURE.md` et `CHANGELOG.md` sont 100 % alignés pour `v1.0.0`
- notes : dernière étape pour une distribution grand public sans friction sur macOS, Windows et Linux

**Plan d’implémentation** :
1. **Release workflow (`.github/workflows/synapse-release.yml`)** :
   - Extraire automatiquement la section correspondante de `CHANGELOG.md` comme corps de la GitHub Release.
   - Produire en artefact un fichier `synapse.rb` (Homebrew Cask pointant vers le `.dmg` universal + SHA-256 calculé) et un manifeste Winget YAML pour faciliter la mise à jour d’un tap Homebrew / dépôt Winget.
   - Vérifier que `latest.json`, les `.sig`, les installeurs, les archives CLI `sy` autonomes, les SBOM CycloneDX et `SHA256SUMS` sont tous complets et cohérents.
2. **Documentation finale** :
   - Mettre à jour `README.md`, `INSTALL.md`, `docs/ARCHITECTURE.md`, `docs/RELEASE.md`, `CHANGELOG.md` et cocher tous les critères de `docs/plan/phases.md`.
