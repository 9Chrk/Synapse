# Installation

## Démo hors ligne

Si vous avez reçu **Synapse-demo.html**, ouvrez-le dans un navigateur récent sur ordinateur. Aucune installation ni connexion n’est nécessaire. Le bandeau **Démo hors ligne** confirme que vous utilisez des exemples. Les changements disparaissent au rechargement de la page.

1. Dans **Rechercher**, ouvrez une note, puis revenez à la liste avec Échap.
2. Dans **Déposer**, cliquez sur **Essayer un exemple**. Le document est fictif. La démo n’ouvre aucun fichier de votre ordinateur.
3. Dans **À réviser**, examinez une proposition et testez l’approbation. **Recommencer** rétablit les exemples de départ.
4. Choisissez **Premier démarrage** dans le bandeau pour essayer la configuration. Les chemins saisis restent fictifs.

Pour générer ce fichier depuis les sources, installez Node.js et `just`, puis lancez les commandes suivantes à la racine du dépôt.

```sh
npm --prefix app/ui ci
just demo
```

La commande affiche le chemin du fichier à partager. Il est autonome, sans serveur Vite ni application installée. Pour vérifier l’assemblage sans créer de fichier, utilisez `just demo --check`.

Si `agent-browser` est installé, `just audit-ui --offline` produit et teste le fichier directement dans Chromium sans connexion réseau. Le contrôle parcourt la revue, le dépôt fictif, la réinitialisation et le premier démarrage dans les deux langues. Il affiche à la fin le chemin du fichier testé.

Pour préparer le **ZIP Découverte**, installez aussi Python 3 et lancez `just demo-kit`. La commande teste la démo, capture les 17 écrans en deux tailles dans les deux thèmes, puis vérifie le contenu de l’archive. Vous pouvez envoyer le fichier `Synapse-decouverte.zip` indiqué à la fin. Il contient un guide français et anglais, la démo interactive et une galerie en français. Décompressez l’archive avant d’ouvrir les fichiers.

## Premier essai de la candidate 1.0.0

Pour découvrir l’interface avec des données fictives, suivre [la procédure depuis les sources](#depuis-les-sources-macos-windows-linux) puis lancer `npm --prefix app/ui run dev:mock`. L’adresse locale indiquée par Vite accepte `?scenario=showcase`. Cette démonstration ne modifie aucun coffre personnel.

Pour tester l’application installée, créer un **dossier vide**, choisir **Pas d’IA** et **Je valide tout**, et laisser la surveillance de dossiers désactivée. Déposer un fichier Markdown sans données privées. Lire la proposition dans **À réviser** avant de l’approuver. La note doit apparaître dans **Rechercher**.

Dans **Historique**, l’annulation retire les écritures concernées lorsque leur contenu le permet. La copie brute peut rester dans les archives. La purge explicite de cette copie et l’annulation d’une note sont deux opérations différentes. Le fichier d’origine reste à sa place.

## Installer la version publiée

Le statut de chaque plateforme figure dans [le suivi de livraison](docs/plan/phases.md). Un ZIP de test signé localement sert aux vérifications sur la machine de compilation. Pour le partager, attendre le paquet de diffusion validé pour le système concerné.

1. Télécharger l’installeur et `SHA256SUMS` depuis [les versions officielles de Synapse](https://github.com/9Chrk/Synapse/releases). Vérifier que la somme du fichier correspond à sa ligne dans la liste.
2. Sur macOS, ouvrir le DMG universel et glisser Synapse dans Applications. Sur Windows x64, lancer le MSI. Sous Linux x86-64, utiliser le paquet de sa distribution ou l’AppImage.
3. En cas d’alerte sur la signature ou d’empreinte différente, interrompre l’installation. Conserver les protections du système actives.
4. Si une IA est souhaitée, ouvrir **Modèles**. Pour une API, la clé saisie est conservée dans le trousseau du système. Pour un modèle local, installer par exemple [Ollama](https://ollama.com), puis exécuter `ollama pull qwen2.5:7b`. Utiliser **Tester** pour contrôler la connexion.

### Installer la commande `sy`

Dans **Réglages**, choisir **Installer la CLI sy**. Une installation fixe sur Mac ou Linux crée un lien vers la commande embarquée. L’AppImage et la version Windows déposent une copie durable. Pour actualiser cette copie après une mise à jour, revenir au même endroit et choisir **Mettre à jour la CLI sy**. Synapse laisse en place un binaire ou un lien qui appartient à un autre outil.

- Sur Mac et Linux, si nécessaire, exécuter `export PATH="$HOME/.local/bin:$PATH"` dans le terminal. Pour retrouver ce chemin dans les prochains terminaux, ajouter cette ligne à la configuration du shell.
- Sur Windows, ajouter le dossier indiqué par Synapse à la variable **Path** du compte utilisateur, en conservant toutes les entrées existantes. Ouvrir un nouveau terminal.
- Vérifier le résultat avec `sy --version`. La candidate doit répondre `sy 1.0.0`.

La diffusion prévoit aussi les archives autonomes `sy-macos-universal.tar.gz`, `sy-windows-x86_64.zip` et `sy-linux-x86_64.tar.gz`. Homebrew et Winget nécessitent une [publication supplémentaire](docs/RELEASE.md) sur chaque canal.

## Mises à jour

La vérification périodique est désactivée au départ. **Réglages → Mises à jour** propose une vérification manuelle et une option de vérification automatique, au plus une fois toutes les douze heures. Les requêtes apparaissent dans **Réglages → Sécurité**.

Sur une version de diffusion, Synapse vérifie le manifeste, la version choisie et la signature du fichier. Si une nouvelle version paraît entre le contrôle et le clic, vérifier à nouveau avant de continuer. Un téléchargement existant du même nom est conservé.

- **Mac et Windows** — Enregistrer son travail avant de choisir **Ouvrir l’installeur**. Synapse se ferme après l’ouverture et l’installation se termine dans l’assistant du système.
- **Linux** — **Télécharger l’AppImage** affiche le chemin du fichier vérifié et laisse Synapse ouvert. Fermer l’ancienne version avant de lancer ce fichier. Si Synapse a été installé depuis un paquet `.deb` ou `.rpm`, utiliser le même format pour le mettre à jour.

Une candidate dépourvue de la clé publique permet de consulter les versions disponibles. L’installation intégrée reste désactivée.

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
