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
        T001["T-001 · Presets embarqués"] --> T002["T-002 · sy bundlé + install 1 clic"]
        T002 --> T003["T-003 · Auto-updater 1 clic"]
        T004["T-004 · Autostart + daemon install"]
        T005["T-005 · Pont agent-brain"]
        T010["T-010 · Nettoyage ULB/docs"]
        T011["T-011 · Synchro Git multi-machines"]
    end
    subgraph V2["Vague 2 · Mémoire Vivante & Puissance (V2)"]
        T007["T-007 · Briefing sy context"] --> T006["T-006 · Serveur MCP natif"]
        T006 --> T009["T-009 · Recherche hybride"]
        T008["T-008 · Consolidation sy garden"]
        T012["T-012 · Capture Web + SSRF"]
        T013["T-013 · Résilience SQLite/crash"]
        T014["T-014 · Observabilité coûts LLM"]
        T015["T-015 · Multi-clients & exports"]
        T016["T-016 · Batch review & diff inline"]
        T017["T-017 · UI Plugins WASM"]
    end
    subgraph V3["Vague 3 · Pixel-Perfect, Perf & Distribution (V3)"]
        T018["T-018 · Polish UI pixel-perfect"]
        T019["T-019 · Accessibilité WCAG AA"]
        T020["T-020 · Perf 10k notes & Cortex 3D"]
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

### T-001 · Embarquer les `presets/` par défaut dans le binaire `sy` (CLI 100 % autonome)
- statut : en revue
- propriétaire : Jrcanas @ feat/t-001-embedded-presets
- dépend de : —
- phase : 6
- critère de fin : un binaire `sy` copié seul dans un dossier vide `/tmp/test-sy/` sans dossier `presets/` à proximité exécute `sy init`, `sy run`, `sy capture` et `sy doctor` avec succès ; les presets utilisateur dans `<config>/presets/` restent prioritaires ; `just lint && just test` verts avec test d’intégration dédié
- notes : corrige le constat critique C-002 ; débloque `T-002` et `agent-brain T-010`

**Plan d’implémentation** :
1. **Embarquement sans friction** :
   - Créer un petit module (ex. dans `sy-config` ou un module partagé de `sy-engine` + `sy-onboarding`) qui embarque tous les fichiers de `presets/` à la compilation via un `build.rs` générant une table statique `&[(&str, &str)]` (zéro nouvelle dépendance externe, 100 % compatible `deny.toml` et reproductible !).
   - Inclure `cargo:rerun-if-changed=../../presets` dans le `build.rs` pour que toute modification d’un preset recompile automatiquement.
2. **Résolution à 3 niveaux** :
   - Pour tout chargement de preset (prompts dans `crates/sy-engine/src/prompts.rs`, questionnaire dans `crates/sy-onboarding`, presets de profils/pipelines/fournisseurs dans `sy-engine` / `sy-config`) :
     1. `<config>/presets/<chemin>` (surcharge utilisateur — toujours prioritaire),
     2. dossier disque `presets_dir` (si `SY_PRESETS` est défini ou présent à côté du binaire / dans le bundle Tauri),
     3. table embarquée dans le binaire (fallback garanti, jamais d’échec « prompt introuvable »).
3. **Diagnostic** :
   - Dans `sy doctor`, afficher clairement la source des presets (`user` / `disk` / `embedded`).
4. **Tests** :
   - Ajouter un test d’intégration dans `crates/sy-cli/tests/` lançant `sy` avec un `SY_HOME` vide et `SY_PRESETS=/chemin/inexistant` (ou sans `presets/` sur disque), vérifiant que `sy init`, `sy doctor` et une passe de capture/distillation avec LLM simulé réussissent.

---

### T-002 · Embarquer la CLI `sy` dans l’app desktop + bouton « Installer la CLI `sy` » (1 clic)
- statut : à faire
- propriétaire : —
- dépend de : T-001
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

### T-004 · Lancement automatique au démarrage (`autostart` + `sy daemon install`)
- statut : en revue
- propriétaire : Jrcanas @ feat/t-004-autostart-daemon
- dépend de : —
- phase : 6
- critère de fin : l’app desktop expose un interrupteur « Lancer au démarrage (minimisé dans la barre de menus) » fonctionnel sur macOS/Linux/Windows ; `sy daemon install` et `sy daemon uninstall` créent et retirent proprement un agent `launchd` (macOS) ou `systemd --user` (Linux) ; `just lint && just test` verts
- notes : garantit que les captures d’agents en file SQLite sont distillées automatiquement sans penser à ouvrir Synapse

**Plan d’implémentation** :
1. **Configuration (`crates/sy-config`)** :
   - Ajouter `pub launch_at_login: bool` (défaut `false`, `#[serde(default)]`) dans `AppCfg`.
2. **App Desktop (`app/src-tauri`)** :
   - Ajouter `tauri-plugin-autostart = "2"` dans `app/src-tauri/Cargo.toml` (côté Rust uniquement, zéro permission front).
   - Supporter l’argument `--minimized` au lancement de l’app : démarre le moteur, les watchers et l’icône de barre de menus sans afficher la fenêtre principale au premier plan.
   - Configurer l’autostart avec `--minimized` via commande IPC `set_launch_at_login(enabled: bool)` (synchronise `profile.toml` + `app.autolaunch()`).
   - Exposer l’interrupteur dans Réglages et dans la dernière étape de l’onboarding.
3. **CLI headless (`crates/sy-cli` + `crates/sy-agents`)** :
   - Étendre `Cmd::Daemon` avec des sous-commandes optionnelles (`sy daemon` garde le comportement actuel au premier plan ; `sy daemon install`, `sy daemon uninstall`, `sy daemon status`).
   - Générer le fichier `~/Library/LaunchAgents/org.synapse.daemon.plist` (macOS) ou `~/.config/systemd/user/synapse.service` (Linux) pointant vers `current_exe()`.
   - Toute invocation de `launchctl` / `systemctl` passe par `crates/sy-agents` (respect strict de la frontière sous-process !).
4. **Tests** : tests unitaires sur la génération du plist / unit systemd (contenu exact, échappement des chemins) + test de parsing du flag `--minimized`.

---

### T-005 · Pont automatique `agent-brain` → Synapse (`sy init --from-brain` + onboarding pré-rempli)
- statut : en revue
- propriétaire : Jrcanas @ feat/t-005-agent-brain-bridge
- dépend de : —
- phase : 6
- critère de fin : `sy-onboarding` détecte et lit `~/.config/agent-brain/profile.conf` (sans exécuter de shell) ; `sy init --from-brain` génère un `profile.toml` valide avec les coffres et `[capture]` déjà câblés ; l’onboarding de l’app propose un pré-remplissage 1 clic quand le profil `agent-brain` est présent ; tests unitaires et d’intégration verts
- notes : supprime la double configuration pour un ami qui vient de lancer `brain setup`

**Plan d’implémentation** :
1. **Lecteur sûr de `profile.conf` (`crates/sy-onboarding/src/brain_bridge.rs`)** :
   - Localiser `${BRAIN_PROFILE}` ou `${XDG_CONFIG_HOME:-~/.config}/agent-brain/profile.conf`.
   - Parser en Rust pur (ligne par ligne, `KEY='value'` / `KEY="value"` / commentaires `#`, **jamais d’exécution shell**).
   - Extraire : `MEMORY`, `OBSIDIAN_HOME`, `AGENT_VAULT`, `PERSONAL_VAULT`, `EXTRA_VAULTS`, `HOOKS`.
   - Construire une structure `BrainImportPreview` (dérivée `Serialize`/`Deserialize`/`ts_rs::TS`) contenant les coffres détectés, leurs chemins résolus, et la config `[capture]` recommandée :
     - coffre `agent` → `git_backup = true`, politique de capture `auto_apply` (protégée par `sy undo`), dossiers standards (`01-Projets`, `02-Architecture`, `03-Debug-Runbooks`, `04-APIs`),
     - coffre `personal` (si `MEMORY=agent+personal`) → `prefs_vault = "personal"`, politique `review` (jamais d’écriture silencieuse dans le coffre perso sans validation), dossiers (`00-Inbox`, `01-Cours`, `03-Ressources`).
2. **CLI (`crates/sy-cli`)** :
   - Ajouter `--from-brain` (et `--brain-profile <chemin>`) à `sy init`.
   - En mode `--from-brain`, pré-remplir le profil (tout en laissant choisir le fournisseur LLM par défaut — ex. auto-détection Ollama ou choix rapide) et afficher un résumé clair des coffres reliés.
3. **App desktop (`app/src-tauri` + `app/ui`)** :
   - Ajouter une commande IPC `detect_agent_brain() -> Option<BrainImportPreview>`.
   - Dans l’onboarding UI, si `detect_agent_brain()` retourne un résultat, afficher une carte en haut de l’étape Coffres : *« Profil `agent-brain` détecté (AgentVault, PersonalVault) — Pré-remplir automatiquement »*.
4. **Tests** : fixtures `profile.conf` (quotes simples, apostrophes échappées `'\''`, `~`, espaces, `MEMORY=none`, `MEMORY=agent`, `MEMORY=agent+personal`).

---

### T-006 · Serveur MCP natif `sy mcp` (remplace `npx mcp-obsidian`, zéro Node, sécurisé par `sy-vault`)
- statut : à faire
- propriétaire : —
- dépend de : T-007 (recommandé pour exposer un `get_project_context` enrichi)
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

### T-007 · Enrichir `sy context --hook` pour un vrai briefing mémoire au `SessionStart`
- statut : en revue
- propriétaire : Jrcanas @ feat/t-007-enriched-context
- dépend de : —
- phase : 6
- critère de fin : `sy context --hook` injecte un briefing compact et borné (≤ 4 500 caractères par défaut) combinant fiche projet, dernier récap de session, jusqu’à 3 notes liées (`03-Debug-Runbooks/`, `02-Architecture/`, `04-APIs/`), préférences techniques durables et fallback `docs/plan/` (`phases.md`, `a-faire.md`, `constats.md`) ; tests unitaires complets verts
- notes : remplace l’implémentation actuelle limitée à 25 lignes + anciens `task_plan.md` dans `crates/sy-cli/src/capture.rs`

**Plan d’implémentation** :
1. **Moderniser le fallback local (`crates/sy-cli/src/capture.rs`)** :
   - Lire en priorité `docs/plan/phases.md` (frontmatter `phase:` + `nom:`), les tâches `en cours` dans `docs/plan/a-faire.md` et les constats ouverts dans `docs/plan/constats.md`.
   - Conserver le fallback legacy `task_plan.md` / `findings.md` / `progress.md` uniquement si `docs/plan/` n’existe pas.
2. **Enrichir le contexte issu du coffre (`crates/sy-engine` + `crates/sy-cli/src/capture.rs`)** :
   - Déplacer la logique de construction du contexte dans `crates/sy-engine/src/context.rs` (pour qu’elle soit partagée entre `sy context --hook` et `sy mcp` `get_project_context` !).
   - Assembler les sections par ordre de priorité dans un budget de caractères configurable (`capture.context_max_chars`, défaut `4500`) :
     1. **Fiche projet** (`01-Projets/<projet>.md`) : en-tête + faits clés récents (sans répéter le frontmatter YAML).
     2. **Dernier récapitulatif de session** : repérer le dernier bloc daté / dernière note de récap liée au projet (prochaines étapes & décisions).
     3. **Notes techniques liées (max 3)** : chercher dans `03-Debug-Runbooks/`, `02-Architecture/` et `04-APIs/` les notes qui mentionnent `[[<projet>]]` ou le tag du projet (ou via FTS5 `Engine::search` limité à ce coffre), afficher titre + chemin + 2–3 lignes clés.
     4. **Préférences techniques durables** (si `prefs_vault` est configuré) : extraire uniquement les 5–8 lignes les plus utiles de `03-Ressources/profil-et-preferences.md` (sans jamais fuiter de données sensibles).
     5. **Rappel d’accès** : mentionner `search_memory` (MCP) / `sy search "<mots-clés>"`.
3. **Performance** : rester largement sous 100 ms (lecture locale + SQLite FTS5 uniquement, aucun appel LLM).
4. **Tests** : tests unitaires purs sur le respect strict du budget de taille, la sélection des 3 notes liées les plus pertinentes, le fallback `docs/plan/` et l’absence de plantage si le coffre est vide ou absent.

---

### T-008 · Consolidation & hygiène mémoire dans `sy garden` + politique capture fluide
- statut : en revue
- propriétaire : Jrcanas @ feat/t-008-garden-consolidate
- dépend de : —
- phase : 6
- critère de fin : `sy garden --consolidate` détecte et fusionne les faits quasi-doublons dans les fiches projet, archive/synthétise les récaps > 30 jours, met à jour `00-Index/MEMORY.md` proprement via `WritePlan` annulable (jamais d’écriture directe hors `sy-vault`) ; les presets de capture d’`AgentVault` appliquent les captures en `auto_apply` par défaut (annulables par `sy undo`) tout en gardant `PersonalVault` en `review` ; `just lint && just test` verts
- notes : empêche le coffre de devenir un grenier illisible après plusieurs semaines de sessions d’agents

**Plan d’implémentation** :
1. **Passe de consolidation déterministe (`crates/sy-garden/src/consolidate.rs`)** :
   - **Déduplication de faits** : dans chaque fiche projet (`01-Projets/*.md`), détecter les puces quasi-identiques (normalisation casse/accents/ponctuation + similarité Jaccard sur mots/trigrammes ≥ 0.80) et ne garder que la version la plus récente/complète.
   - **Rotation des récaps anciens** : si une fiche projet contient des sections de récaps datées de plus de 30 jours (configurable `garden.archive_recaps_after_days = 30`), les déplacer dans `01-Projets/Archives/<projet>-YYYY.md` avec un lien `[[...]]` depuis la fiche principale.
   - **Entretien de `00-Index/MEMORY.md`** : régénérer une section bornée entre marqueurs `<!-- sy:memory:start -->` et `<!-- sy:memory:end -->` (sans jamais toucher au texte écrit à la main autour !) listant les projets actifs, les 10 derniers runbooks/ADR, et un compteur de notes orphelines.
2. **Application sûre via `WritePlan`** :
   - Tout changement généré par `sy garden --consolidate` passe par `sy-plan` → `WritePlan` → `sy-vault` (atomique, empreinte SHA-256, annulable par `sy undo <job>`).
   - Supporter `--dry-run` pour prévisualiser les fusions proposées.
3. **Politique capture par défaut** (`crates/sy-config` + `presets/`) :
   - Vérifier que le preset / onboarding configure les captures de sessions (`pipeline = "capture"`) vers `AgentVault` avec une politique fluide (`auto_apply`, filet de sécurité = `sy undo` + `git_backup`), tout en conservant la revue manuelle (`review`) pour les documents déposés (PDF, cours, etc.) et pour toute écriture vers `PersonalVault`.
4. **Tests** : tests unitaires dans `sy-garden` (doublons fusionnés, récaps > 30j déplacés, texte manuel autour des marqueurs `MEMORY.md` 100 % préservé, `sy undo` restaure l’état initial à l’octet près).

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

### T-010 · Nettoyage des dernières références personnelles (`Accueil ULB`, `INSTALL.md` legacy)
- statut : en revue
- propriétaire : Jrcanas @ fix/t-010-clean-personal-refs
- dépend de : —
- phase : 6
- critère de fin : plus aucune chaîne `Accueil ULB` en dur dans le code de production ; `INSTALL.md` aligné sur `agent-brain/hooks/` (plus d’anciens chemins `agent-config/hooks/`) ; `just lint && just test` verts
- notes : résout le constat C-004 ; rapide et sans risque

**Plan d’implémentation** :
1. **`crates/sy-plan/src/courses.rs`** :
   - Lignes 270 et 314 : remplacer `[[00-Index/MEMORY|Accueil ULB]]` par `[[00-Index/MEMORY|Accueil]]` (et mettre à jour les tests correspondants de `sy-plan`).
2. **`INSTALL.md`** :
   - Lignes 81–98 : remplacer toutes les références `agent-config/hooks/...` par `~/.agents/hooks/...` (dépôt `agent-brain`), et renvoyer vers `brain setup` / `brain apply` comme méthode recommandée.
3. **Audit rapide** : vérifier avec `grep` qu’aucun autre libellé personnel non-test ne reste dans `crates/`, `app/ui/src/` ou `presets/`.

---

### T-011 · Synchronisation Git multi-machines automatique & import/export profil dans l’UI
- statut : en revue
- propriétaire : Jrcanas @ feat/t-011-git-sync-profile-ui
- dépend de : —
- phase : 6
- critère de fin : `sy backup` et la boucle périodique de l’app/`sy daemon` peuvent tirer (`git pull --rebase --autostash` sûr) les commits distants même sans commit local ; les conflits sont détectés proprement (abort + notification claire sans perte de données) ; l’écran Coffres expose la config `git_backup`/`git_push` + bouton « Synchroniser maintenant » ; l’écran Réglages expose « Exporter / Importer un profil (sans secrets) » ; `just lint && just test` verts
- notes : résout le constat C-003 ; rend le multi-machines (ex. MacBook ↔ PC fixe) transparent

**Plan d’implémentation** :
1. **Pull avant push sûr (`crates/sy-agents/src/git.rs` + `crates/sy-engine/src/backup.rs`)** :
   - Dans `crates/sy-engine/src/backup.rs`, corriger la condition de ligne 99 : quand `push && cfg.git_push` (et coffre non marqué `Secret`), effectuer aussi un `git fetch origin` + `git pull --rebase --autostash` si le remote a des commits en avance, **même si aucun commit local n’a été créé** (pour récupérer les notes poussées depuis une autre machine !).
   - En cas de conflit lors du rebase : exécuter `git rebase --abort` immédiatement pour laisser le coffre propre, journaliser dans `sy audit`, et renvoyer un état clair `conflict: true` + message actionnable (affiché dans `NotificationCenter` de l’app).
   - Si des fichiers ont été tirés depuis le remote, déclencher une réindexation FTS5 incrémentale du coffre pour que `sy search` et le Cortex 3D voient aussitôt les nouvelles notes !
2. **Planification automatique dans l’app et `sy daemon`** :
   - Dans la boucle périodique existante (qui lance déjà le commit local toutes les 10 minutes), si le profil a `git_push = true` sur un coffre et `app.auto_sync_remote = true` (nouvelle option dans `sy-config`, défaut `false` pour compatibilité ascendante, activable en 1 clic), exécuter la synchro distante périodiquement (ex. toutes les 15–30 minutes et au démarrage de l’app), en respectant strictement la garde `Sensitivity::Secret`.
3. **UI (`app/ui`)** :
   - Dans **Coffres** (`Vaults`) : ajouter un encart de synchronisation Git par coffre (interrupteurs `Commit local auto`, `Synchroniser avec origin`, indicateur du dernier statut + bouton **« Synchroniser maintenant »** appelant une commande IPC `backup_vault`).
   - Dans **Réglages** (`Settings`) : ajouter **« Exporter mon profil (sans secrets) »** et **« Importer un profil »** via `tauri-plugin-dialog` + commandes IPC `export_profile` / `import_profile` (réutilisant la logique déjà existante de `sy profile export/import`).
4. **Tests** : test d’intégration git avec un bare remote + 2 clones (`machine_a`, `machine_b`) : A commit+push → B sans commit local lance `backup(push=true)` → B récupère la note de A et la trouve via `Engine::search` ; test de conflit provoqué → `rebase --abort` propre, aucune corruption.

---

## Vague 2 — Fiabilité, Ingestion avancée & Productivité (V2)

### T-012 · Capture Web propre & sécurisée (URL → note distillée + garde-fou SSRF)
- statut : en revue
- propriétaire : Jrcanas @ feat/t-012-web-capture-ssrf
- dépend de : —
- phase : 6
- critère de fin : coller une URL `https://…` dans **Déposer** ou `sy add-url` (quand `app.allow_url_fetch = true`) extrait proprement l’article principal en Markdown (sans bruit de navigation/scripts), respecte un garde-fou SSRF strict dans `crates/sy-llm` (blocage IP privées/loopback/link-local/metadata cloud, HTTPS seul, redirections validées, taille et timeout bornés), trace la sortie dans `sy audit`, et les tests SSRF + `zero_network.rs` sont verts
- notes : l’écran `Drop.tsx` mentionne déjà la capture Web ; cette tâche la rend robuste et irréprochable en sécurité

**Plan d’implémentation** :
1. **Garde-fou réseau SSRF (`crates/sy-llm`)** :
   - Vérifier que toute récupération d’URL passe exclusivement par `crates/sy-llm`, refuse tout schéma autre que `https://`, résout le DNS et rejette toute IP privée/loopback/link-local/multicast/CGNAT (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `::1`, `fc00::/7`, `fe80::/10`), plafonne la taille de réponse (ex. 5 Mio) et le timeout (15 s), et journalise dans `sy audit`.
2. **Extraction article (`crates/sy-ingest`)** :
   - Nettoyer le HTML (`<script>`, `<style>`, `<nav>`, `<footer>`, `<aside>`) pour extraire titre, auteur/date si présents et contenu principal lisible en Markdown propre, avec l’URL canonique dans le frontmatter (`source_url`).
3. **CLI & UI** :
   - Ajouter `sy add-url <https://...>` (refuse avec message clair si `app.allow_url_fetch = false`).
   - Dans `Drop.tsx`, afficher un badge visuel quand une URL est collée et un lien direct vers Réglages si `allow_url_fetch` est désactivé.
4. **Tests** : tests unitaires SSRF (IP privées, redirections vers loopback, non-HTTPS, payload géant) + tests d’extraction HTML → Markdown.

---

### T-013 · Résilience SQLite, reprise après crash & entretien automatique de la base interne
- statut : en revue
- propriétaire : Jrcanas @ feat/t-013-sqlite-resilience
- dépend de : —
- phase : 6
- critère de fin : au démarrage, les jobs restés `Running` après un crash sont remis en `Queued` proprement ; une sauvegarde `.bak-vN` est créée avant toute migration de schéma ; `sy db compact` (et purge automatique bornée des artefacts bruts terminés > N jours) maintient la base légère ; `sy doctor` vérifie `PRAGMA integrity_check` ; `just lint && just test` verts
- notes : garantit zéro corruption ni croissance infinie de `sy.sqlite` sur plusieurs années d’usage

**Plan d’implémentation** :
1. **Reprise après crash (`crates/sy-queue` + `crates/sy-engine`)** :
   - À l’ouverture de `Engine` (quand aucun autre worker actif ne tient le verrou), détecter les jobs restés en `Running` (process tué/coupure courant) et les repasser proprement en `Queued` avec une entrée dans le journal.
2. **Sauvegarde avant migration (`crates/sy-queue`)** :
   - Avant d’exécuter une migration de schéma SQLite (changement de version), copier `sy.sqlite` vers `sy.sqlite.bak-v<old>` (en conservant les 3 dernières sauvegardes max).
3. **Entretien & diagnostic (`crates/sy-queue`, `crates/sy-cli`)** :
   - Ajouter `sy db compact` (`VACUUM` + purge configurable des artefacts bruts `raw` des jobs `Applied`/`Skipped` plus vieux que `app.artifact_retention_days`, défaut 90 jours, sans jamais supprimer l’historique d’undo ou d’audit).
   - Ajouter `PRAGMA quick_check` / `integrity_check` dans `sy doctor` (avec taille de la base et nombre de jobs par état).
4. **Tests** : test de crash simulé (job laissé en `Running` → repris en `Queued` à la réouverture), test de backup pré-migration et test de compaction.

---

### T-014 · Observabilité avancée des coûts LLM, alertes budget & export Audit/Usage
- statut : en revue
- propriétaire : Jrcanas @ feat/t-014-cost-observability-budget-export
- dépend de : —
- phase : 6
- critère de fin : l’écran **Modèles** affiche la répartition des tokens et coûts par jour/fournisseur/pipeline avec prévision fin de mois ; une alerte discrète (non bloquante) apparaît à 80 % d’un budget configuré ; bouton d’export CSV/JSON pour l’usage et le journal d’audit (`sy audit --export` / UI) ; `just lint && just test && just gen-bindings` verts
- notes : renforce la confiance de l’utilisateur sur sa facture API

**Plan d’implémentation** :
1. **Agrégations (`crates/sy-queue` + `crates/sy-engine`)** :
   - Requêtes SQLite agrégeant `usage` sur les 30 derniers jours : par jour, par fournisseur, par pipeline (`ingest`, `capture`, `garden`, `embed`) + projection linéaire sur le mois en cours.
   - Ajouter un type `UsageBreakdown` dans `sy-types` (`ts_rs::TS`) exposé par commande IPC et `sy status --json`.
2. **Alertes budget douces (`crates/sy-engine/src/budget.rs`)** :
   - Émettre un événement `BudgetWarning { scope, ratio }` une seule fois par période dès que la dépense franchit 80 % du plafond (affiché dans `NotificationCenter`).
3. **Export propre** :
   - Ajouter export CSV et JSON (garanti **sans secret**) de l’usage et de `sy audit` via CLI (`sy audit --format csv`) et via bouton dans **Audit** / **Modèles** (`tauri-plugin-dialog`).
4. **UI (`app/ui/src/features/llm/` & `audit/`)** :
   - Mini-histogramme SVG pur (zéro librairie lourde, 100 % tokens CSS) des 14/30 derniers jours + ventilation par pipeline + mise à jour facile de `pricing.toml` via surcharge `<config>/presets/pricing.toml`.

---

### T-015 · Ingestion enrichie & capture multi-agents (Gemini CLI, exports Notion/ChatGPT/Claude)
- statut : en revue
- propriétaire : Jrcanas @ feat/t-015-multi-agent-zip-ingest
- dépend de : —
- phase : 6
- critère de fin : `sy capture` supporte un format générique documenté + Gemini CLI en plus de Claude Code et Codex ; l’ingestion d’exports ZIP (Notion Markdown+CSV, exports ChatGPT/Claude multi-conversations) découpe proprement chaque conversation/page avec déduplication SHA-256 par élément ; tests d’intégration sur fixtures réelles verts
- notes : ouvre Synapse à d’autres outils d’IA sans enfermer l’utilisateur dans un seul client

**Plan d’implémentation** :
1. **Capture multi-agents (`crates/sy-ingest/src/capture.rs` + `crates/sy-cli/src/capture.rs`)** :
   - Ajouter la détection et le parsing des transcripts Gemini CLI et d’un format JSONL générique documenté (`{"role":"user"|"assistant","content":"..."}`), avec tests sur fixtures dédiées.
2. **Imports ZIP multi-éléments (`crates/sy-ingest`)** :
   - Améliorer la gestion des exports Notion (ZIP contenant `.md` + `.csv` + médias liés : nettoyage des suffixes UUID hexadécimaux Notion dans les noms de fichiers/liens) et des exports ChatGPT/Claude volumineux (déduplication par identifiant/hash de conversation pour ne jamais ré-ingérer les 200 anciennes conversations à chaque nouvel export).
3. **Documentation** : mettre à jour `docs/extending/add-converter.md` et la liste des formats supportés dans `README.md`.

---

### T-016 · Revue par lots (batch review), raccourcis clavier & édition inline des `WritePlan`
- statut : en revue
- propriétaire : Jrcanas @ feat/t-016-batch-review-shortcuts-inline-edit
- dépend de : —
- phase : 6
- critère de fin : l’écran **À réviser** permet de filtrer par coffre/origine, de sélectionner plusieurs plans pour les approuver/rejeter/envoyer en Inbox en une action, d’éditer inline le titre/dossier/tags/corps Markdown avec diff mis à jour en temps réel, et de tout piloter au clavier (`j`/`k`/`a`/`r`/`i`/`e`/`u`) ; `sy review approve --all --vault <id>` disponible en CLI ; tests Vitest et Rust verts
- notes : rend la revue quotidienne agréable même après une grosse session d’import

**Plan d’implémentation** :
1. **CLI & Engine (`crates/sy-engine`, `crates/sy-cli`)** :
   - Ajouter `sy review approve --all [--vault <id>] [--pipeline <name>]` et `sy review reject --all ...` (avec `--dry-run` optionnel).
   - Ajouter une commande IPC `batch_review(job_ids: Vec<JobId>, action: ReviewAction)` renvoyant un rapport détaillé (réussites / conflits / erreurs, aucun échec silencieux).
2. **UI (`app/ui/src/features/review/`)** :
   - Cases à cocher + barre d’actions groupées contextuelle (Approuver la sélection, Envoyer en Inbox, Rejeter).
   - Mode édition inline du plan (titre, dossier cible parmi les dossiers autorisés du coffre, tags YAML, contenu Markdown) avec validation côté Rust avant application (`sy-vault`).
   - Raccourcis clavier (inactifs quand un champ texte a le focus) affichés discrètement et listés dans la Palette.
3. **Tests** : tests Vitest sur la sélection multiple, les raccourcis clavier et le mode édition + tests Rust sur `batch_review`.

---

### T-017 · Gestionnaire de plugins WASM dans l’UI & plugins utiles prêts à l’emploi
- statut : en revue
- propriétaire : Jrcanas @ feat/t-017-wasm-plugin-manager-and-plugins
- dépend de : —
- phase : 6
- critère de fin : l’UI expose une section Plugins permettant de lister, activer/désactiver par pipeline et tester un plugin WASM sur un texte d’exemple en bac à sable (`wasmi`) ; deux plugins concrets et utiles (`normaliser-frontmatter` et `nettoyer-transcript`) sont livrés dans `plugins/` avec leurs tests ; `just lint && just test` verts
- notes : valorise le moteur sandboxé `sy-plugins` déjà existant sans ouvrir aucune faille

**Plan d’implémentation** :
1. **Commandes IPC (`crates/sy-plugins`, `crates/sy-engine`, `app/src-tauri`)** :
   - `list_plugins()` (nom, chemin, statut activé/désactivé, pipelines associés), `toggle_plugin(name, pipeline, enabled)`, `test_plugin(name, sample_text)` (exécuté en sandbox `wasmi` avec limite stricte de fuel/mémoire).
2. **Deux plugins utiles (`plugins/`)** :
   - `plugins/normaliser-frontmatter/` : normalise les tags (minuscules, sans accents/espaces), trie et déduplique.
   - `plugins/nettoyer-transcript/` : supprime les hésitations/timestamps bruts des transcriptions Whisper avant distillation.
3. **UI (`app/ui/src/features/settings/` ou panneau dédié)** :
   - Carte propre listant les plugins, interrupteurs par pipeline, et zone de test rapide « Entrée → Sortie » avec temps d’exécution en ms.

---

## Vague 3 — Finition Pixel-Perfect, Accessibilité, Performance & Distribution (V3)

### T-018 · Audit & polish Pixel-Perfect UI (16 écrans, thèmes, responsive, zéro warning build)
- statut : à faire
- propriétaire : —
- dépend de : T-002, T-003, T-004, T-011, T-014, T-016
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

### T-020 · Performance sur gros coffres (10 000+ notes), Cortex 3D adaptatif & sobriété énergétique
- statut : en revue
- propriétaire : Jrcanas @ feat/t-020-perf-10k-notes-cortex-lod-power
- dépend de : —
- phase : 6
- critère de fin : l’indexation, la recherche et la navigation UI restent fluides sur un coffre synthétique de 10 000 notes ; les listes longues (**Historique**, **File**, **Recherche**, **Audit**) sont virtualisées/paginées ; le Cortex 3D applique un LOD automatique, se met en pause quand la fenêtre est masquée ou en mode batterie critique, et libère proprement ses ressources WebGL ; temps de démarrage `sy` < 30 ms vérifié
- notes : garantit que Synapse reste aussi rapide après 3 ans d’utilisation qu’au premier jour

**Plan d’implémentation** :
1. **Base de données & index (`crates/sy-queue`, `crates/sy-engine`)** :
   - Vérifier les index SQLite sur `jobs(state, updated_at)`, `audit(at)`, `usage(at, provider)` et `fts` ; ajouter une pagination par curseur/offset propre sur l’historique, la file et l’audit.
   - Écrire un test/benchmark reproductible générant 10 000 notes Markdown factices et mesurant le temps d’indexation incrémentale et de recherche (< 100 ms).
2. **Virtualisation UI (`app/ui`)** :
   - Virtualiser ou paginer avec « Charger plus » fluide les listes longues dans `History.tsx`, `Queue.tsx`, `Audit.tsx` et `Search.tsx` afin de garder < 100 nœuds DOM rendus simultanément.
3. **Cortex 3D & sobriété (`app/ui/src/features/dashboard/cortex/`)** :
   - Plafonner/regrouper intelligemment les nœuds affichés au-delà d’un seuil (ex. 1 500 nœuds max avec agrégation par dossier/cluster) pour maintenir 60 fps sans chauffer le GPU.
   - Mettre la boucle `requestAnimationFrame` en pause dès `document.hidden === true`, fenêtre minimisée, ou régime thermique `quiet`/batterie faible remonté par `sy-system`.
   - Vérifier l’appel complet à `.dispose()` sur toutes les géométries, matériaux, textures et renderer Three.js au démontage.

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
- dépend de : T-006, T-008, T-009, T-011, T-012, T-019, T-020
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
