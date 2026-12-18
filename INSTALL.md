# Installation

## Utilisateur final
Les installateurs et leurs sommes SHA-256 sont disponibles après publication d'une release. Si aucune release n'est publiée, utiliser le parcours depuis les sources ci-dessous.

1. Télécharger l'installeur de ta plateforme dans les Releases GitHub : `.dmg` (macOS), `.msi` (Windows), `.AppImage` / `.deb` / `.rpm` (Linux). Vérifier le `SHA256SUMS` publié à côté.
2. Lancer l'app → le questionnaire s'ouvre (≈ 3 min) → c'est prêt.
3. Si tu as choisi une API : écran **LLM** → saisir la clé (elle va au trousseau de l'OS), renseigner les identifiants de modèles.
4. Si tu as choisi le local : installer [Ollama](https://ollama.com) et `ollama pull qwen2.5:7b` (ou le modèle indiqué).

Gestionnaires de paquets (quand les manifestes de la release ont été poussés, voir `docs/RELEASE.md`) :

```bash
brew install --cask 9chrk/tap/synapse
```

```powershell
winget install 9Chrk.Synapse
```

La CLI seule existe aussi en archive autonome : `sy-macos-universal.tar.gz`, `sy-windows-x86_64.zip`, `sy-linux-x86_64.tar.gz`.

> Tant que les binaires ne sont pas signés, macOS demande un clic droit → Ouvrir (Windows : « Informations complémentaires » → Exécuter quand même).

## Mises à jour manuelles
Synapse n'effectue **aucune mise à jour automatique** : les montées de version sont manuelles.
1. Télécharger le nouvel installeur depuis les Releases GitHub et vérifier sa somme dans `SHA256SUMS` (ou recompiler avec `just build` / `just cli`).
2. Installer la nouvelle version par-dessus la précédente : `profile.toml`, la file SQLite, le trousseau de l'OS et les coffres Obsidian sont conservés tels quels.
3. Le champ `app.updates` de `profile.toml` est actuellement **réservé** et ne déclenche ni vérification réseau ni téléchargement automatique.

## Depuis les sources (macOS, Windows, Linux)
Prérequis :
- Rust stable (`rustup`), Node.js 24 LTS (24.15.0 ou plus récent), [`just`](https://github.com/casey/just).
- macOS : Xcode Command Line Tools.
- Windows : Visual Studio Build Tools (C++), WebView2 (déjà présent sur Windows 11).
- Linux (Debian/Ubuntu) : `sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev build-essential libdbus-1-dev`.

```bash
git clone https://github.com/9Chrk/synapse && cd synapse
just setup     # vérifie cargo/rustup/node/npm (+ Xcode CLT sur macOS), installe les dépendances UI
just dev       # app en mode dev
just test      # Rust + UI + tests de sécurité + test « zéro réseau »
just build     # installeur pour l'OS courant (target/release/bundle/)
just cli       # binaire headless target/release/sy
```

`just build` réinstalle les dépendances UI depuis `app/ui/package-lock.json` avant de lancer Tauri, y compris après un `git pull`.

## Mode headless / serveur
```bash
sy init                         # ou: sy init --answers reponses.json
sy daemon                       # watchers + worker (service launchd / systemd)
```
Exemple systemd (`~/.config/systemd/user/synapse.service`) :
```ini
[Service]
ExecStart=%h/.cargo/bin/sy daemon
Restart=on-failure
[Install]
WantedBy=default.target
```

## Où sont mes données ?
Hors des coffres (pour ne pas polluer la synchro Obsidian), dossiers standard de l'OS :
- macOS : `~/Library/Application Support/org.synapse.Synapse/` (config + données)
- Linux : `~/.config/synapse/` et `~/.local/share/synapse/`
- Windows : `%APPDATA%\synapse\Synapse\`
`SY_HOME=/un/dossier` force un emplacement unique (mode portable). `sy doctor` affiche les chemins.

Venant de « Vault Keeper » : au premier lancement, les anciens dossiers `vault-keeper` sont déplacés vers ceux-ci, la base `vk.sqlite` devient `sy.sqlite` et les clés API du trousseau sont reprises (service `vault-keeper` → `synapse`). Les hooks d'agent appelant `vk` / `VK_*` sont à repointer vers `sy` / `SY_*`.

## Recréer un setup sur une autre machine
```bash
sy profile export mon-setup.toml          # sans aucun secret
# … sur la nouvelle machine
sy profile import mon-setup.toml && sy secrets set <fournisseur>
```
Les presets personnalisés vivent dans `<config>/presets/` : les copier aussi.

## Depuis le pipeline `kb/` de ce dépôt (migration officielle)
```bash
sy import-kb-config ~/.agents/legacy/kb/config.json --dry-run   # profil TOML + avertissements, rien n'est écrit
sy import-kb-config ~/.agents/legacy/kb/config.json             # coffres, dossiers, couleurs, graphe, note_types,
                                                         # règles, Ollama, motifs secrets, seuils de capture
```
Avant de désactiver les jobs launchd de `kb`, vérifier l'ingestion et la restauration sur une copie du coffre.
Pour désactiver les jobs, utiliser `launchctl list | grep obsidian`, puis `launchctl bootout gui/$UID/<label>`.
Avec `git_backup = true`, l'app et `sy daemon` vérifient la sauvegarde Git locale toutes les dix minutes.
Pour retrouver l'envoi distant depuis `kb`, activer aussi `git_push = true` sur les coffres concernés
et planifier explicitement `sy backup`.
Correspondance complète : [`docs/architecture/MIGRATION-KB.md`](docs/architecture/MIGRATION-KB.md).

## Hooks Claude Code et Codex
Les hooks sont fournis par `agent-brain` (`~/.agents/hooks/`, petits scripts POSIX sh sans Python) et appellent `sy` :

| Événement | Script | Commande |
|---|---|---|
| `SessionStart` | `~/.agents/hooks/sy-session-start.sh` | `sy context --hook` (fiche projet / fichiers de suivi) |
| `PreToolUse` (Claude Code) | `~/.agents/hooks/sy-guard.sh` | `sy guard` (code 2 = bloqué) |
| `Stop`, `PreCompact`, `SessionEnd` | `~/.agents/hooks/sy-capture.sh [--client codex] <Event>` | `sy capture --hook --event <Event>` (mise en file, quelques ms) |
| `PostToolUse` (`Write\|Edit`, Claude Code) | `~/.agents/hooks/post-tool-format.sh` | ruff / prettier (facultatif) |

Méthode recommandée : utiliser le CLI d’`agent-brain` (sélectionne les groupes `format`, `guards`, `synapse` sans écraser tes hooks existants) :

```bash
~/.agents/brain setup          # configuration interactive (dont hooks Synapse)
~/.agents/brain apply          # réapplique le profil vers ~/.claude et ~/.codex
~/.agents/brain doctor         # vérifie sy, jq et la validité des JSON
```

- **Claude Code** : `brain` fusionne les entrées de `~/.agents/hooks/claude-settings.sy.json` dans `~/.claude/settings.json`.
- **Codex** : `brain` fusionne les entrées de `~/.agents/hooks/codex-hooks.sy.json` dans `~/.codex/hooks.json` (`sy-session-start.sh` sur `SessionStart` et `sy-capture.sh --client codex Stop` sur `Stop`).

`sy` doit être dans le `PATH` (`just cli`, puis copier `target/release/sy` dans `~/.local/bin`),
ou indiqué par `SY_BIN`. Les jobs de capture sont traités par l'app ou `sy daemon` ; sans eux,
`SY_CAPTURE_RUN=1` fait lancer `sy run` en arrière-plan par le hook. Les agents lancés par
Synapse portent `SY_CHILD=1` : leurs propres hooks ne relancent pas de capture.

**Diagnostic local (non bloquant)** : `sy-capture.sh` sort toujours avec le code `0` afin de ne
jamais bloquer le client hôte. En cas d'anomalie (par ex. `status=binary_missing`), il écrit une
ligne structurée sans contenu de conversation dans
`${SY_HOME:-${XDG_STATE_HOME:-~/.local/state}/synapse}/hook-diagnostics.log` (borné à
200 lignes ; surchargeable via `SY_HOOK_LOG`).
