# sy-cli (`sy`)

**Ressources** — `src/resources.rs` respecte `SY_PRESETS` puis cherche les préréglages livrés près de `sy`, notamment dans `usr/lib/<application>/presets` sur Linux. Seul le mode de développement peut consulter le dépôt de compilation. Pour chaque paquet, `scripts/test-bundled-cli.mjs --presets` compare le chemin de `sy doctor --bundle` au dossier réellement extrait et teste aussi une copie autonome.

**Rôle** : CLI headless, même cœur que l'app. `sy --help`. Commandes : `init`, `status`, `add`, `text` (hooks), `capture`, `context`, `guard`, `run`, `daemon`, `queue`, `review list|show|approve|reject|inbox`, `retry`, `cancel`, `undo`, `purge`, `pause|resume`, `thermal`, `backup`, `sync`, `secrets set|delete|has`, `test-provider`, `lint`, `garden`, `audit`, `route-test`, `import-kb-config`, `profile show|export|import|validate`, `doctor`, `search <mots…> [--vault ID] [--limit N]`, `reindex [--vault ID]` (code dans `src/search.rs`). `--json` partout.

`SY_HOME` (dossier unique), `SY_SECRETS=memory`, `SY_PRESETS` (optionnel : repli automatique sur les presets embarqués ; `sy doctor` affiche `user`, `disk` ou `embedded`). Appelé avec `SY_CHILD=1` (depuis un agent lancé par l'app), `sy add/text/capture` ne fait rien (anti-boucle).

**Hooks d'agents** : `sy guard` (PreToolUse, n'ouvre ni profil ni base ; parité avec `hooks/guard.py` dans `guard_tests.rs`), `sy capture --hook --event <Event>`, `sy context` (SessionStart), `sy backup [--vault] [--no-push]`.

**Tests** : `cargo test -p sy-cli` — scénario complet + test **zéro réseau** (proxy espion) + `tests/embedded_presets.rs` (exécution autonome sans `presets/` disque).

`sy sync <watcher> [--run]` : scan one-shot d'un dossier suivi (met en file les fichiers éligibles ; `--run` les traite). Test : `tests/sync.rs`.

`sy retry <job>` ou `sy retry --failed` (échecs + jobs ignorés faute d'OCR/transcription ; affiche « N jobs relancés », `--json` : `{"relances": N}`) ; l'un des deux est obligatoire.

Après `sy run`, la CLI affiche les fournisseurs en pause et la commande
`sy resume provider:<id>`. Le compteur inclut les réessais.

`sy daemon [install|uninstall|status]` : en avant-plan sans sous-commande, ou installe/retire/interroge le service `launchd` (macOS) / `systemd --user` (Linux) via `sy_agents::daemon`.

`sy init --from-brain [--brain-profile <chemin>] [--force]` : importe coffres et `[capture]` depuis `~/.config/agent-brain/profile.conf` (test `tests/brain_bridge.rs`).

`sy mcp` (`src/mcp.rs`) : serveur MCP natif sur stdio (JSON-RPC 2.0, zéro Node, zéro réseau). Expose `search_memory` (réponse `{ query, mode, count, results }`, `mode` = `hybrid` ou `full_text`, comme `sy --json search`), `get_project_context`, `list_vaults`, `list_notes`, `read_note` et `propose_note` (masquage des secrets, jail `sy-vault`, `WritePlan`, annulation `sy undo`, refus d'écriture si `SY_CHILD` ou `never_llm`). Tests : `tests/mcp.rs`.

**Initialisation** — La CLI et l’assistant partagent `Engine::install_onboarding_profile`. Comparer le profil avec sa base avant de préparer les coffres. Pour un essai sans données réelles, utiliser un `SY_HOME` temporaire et `SY_SECRETS=memory`.
