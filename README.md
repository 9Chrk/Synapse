# Synapse

![Rust](https://img.shields.io/badge/Rust-stable-374151?style=flat-square) ![Tauri 2](https://img.shields.io/badge/Tauri-2-4F46E5?style=flat-square) ![React](https://img.shields.io/badge/React-18%20%2B%20TypeScript-4F46E5?style=flat-square) ![SQLite](https://img.shields.io/badge/file-SQLite-059669?style=flat-square) ![Licence Apache-2.0](https://img.shields.io/badge/Licence-Apache--2.0-059669?style=flat-square)

![Synapse, vos documents organisés dans Obsidian](docs/banner.svg)

Synapse est une **application desktop et une CLI qui alimentent des coffres Obsidian**, en local d’abord. Déposez un PDF, un cours, un export ChatGPT ou une session de Claude Code : Synapse le convertit, le classe, propose une note propre, puis l’écrit dans le bon coffre après votre accord.

Le cœur est écrit en **Rust** (un crate par responsabilité), l’interface en **React + TypeScript** dans une fenêtre **Tauri 2**. Le LLM est au choix : 100 % local (Ollama, LM Studio), par clé API (Anthropic, OpenAI, Mistral, OpenRouter…) ou via votre agent CLI (Claude Code, Codex, Gemini). Rien n’est écrit sans plan révisable et annulable.

> **1.0.0 en vérification** · [Essayer Synapse sans données personnelles](INSTALL.md) · [Suivre la préparation des paquets](docs/plan/phases.md)
> « Obsidian » est une marque déposée : Synapse n’est ni officielle ni affiliée.

<a id="captures-decran"></a>

## 📸 Captures d’écran

| Accueil et réseau Cortex | Recherche | Déposer |
|---|---|---|
| ![Réseau Cortex en haut de l’accueil, suivi de l’ingestion](docs/captures/accueil.jpg) | ![Recherche plein texte](docs/captures/recherche.jpg) | ![Glisser-déposer](docs/captures/deposer.jpg) |

| Revue d’un plan d’écriture | Aiguillage | Modèles |
|---|---|---|
| ![Revue d’un WritePlan en diff](docs/captures/revue.jpg) | ![Règles d’aiguillage](docs/captures/aiguillage.jpg) | ![Fournisseurs LLM, tokens et budgets](docs/captures/modeles.jpg) |

Pour essayer ces écrans avec des données fictives, ouvrez [la démo hors ligne](INSTALL.md#démo-hors-ligne) dans un navigateur sur ordinateur. Vous pouvez choisir **Premier démarrage** pour découvrir la configuration ou **Coffres d’exemple** pour tester la recherche, le dépôt et la revue.

---

## 📖 Sommaire

- [Captures d’écran](#captures-decran)
- [Fonctionnalités](#fonctionnalites)
- [Direction artistique](#direction-artistique)
- [Prérequis](#prerequis)
- [Installation](#installation)
- [Lancement](#lancement)
- [Utilisation](#utilisation)
- [Configuration](#configuration)
- [Hooks des agents de code](#hooks)
- [Architecture](#architecture)
- [Flux général](#flux-general)
- [Structure du dépôt](#structure-du-projet)
- [Vérifications](#tests)
- [Feuille de route](#feuille-de-route)
- [Sécurité](#securite)
- [Problèmes fréquents](#problemes-frequents)
- [Documentation](#documentation)
- [Contribuer](#contribuer)
- [Licence](#licence)

<a id="fonctionnalites"></a>

## ✨ Fonctionnalités

- **Glisser-déposer et dossiers surveillés** : PDF (avec réparation de xref et OCR des scans), Word / LibreOffice, Markdown, HTML, CSV / JSON, exports ChatGPT, Claude et Notion (ZIP Markdown + CSV avec déduplication par élément), images (OCR) et audio (transcription) en option.
- **Un LLM au choix** : local (Ollama, LM Studio, llama.cpp), API (Anthropic, OpenAI, Mistral, OpenRouter, tout endpoint compatible OpenAI) ou agent CLI (Claude Code, Codex, Gemini) lancé dans un bac à sable.
- **Aiguillage** : des règles déterministes (regex sur le nom ou le contenu) décident du coffre et du dossier ; le LLM ne tranche que si aucune règle ne s’applique.
- **Plans d’écriture révisables** : chaque écriture est un `WritePlan` affiché en diff, que l’on accepte, modifie, rejette ou annule après coup.
- **Compteur de tokens et budgets** : coût en direct par fournisseur, budgets souples ou stricts, pause globale, par fournisseur ou par source (⌘/Ctrl + Shift + P).
- **Cortex** — L’accueil s’ouvre sur le réseau de notes. Faites glisser le graphe pour le tourner. Pour zoomer, pincez le pavé tactile, utilisez les boutons − et + ou maintenez Ctrl ou ⌘ en tournant la molette. Une molette sans modificateur fait défiler la page vers l’ingestion et la revue. En l’absence de WebGL, la carte 2D conserve la navigation et le détail des notes.
- **Recherche locale** : index plein texte SQLite FTS5 (classement BM25) avec filtres `tag:`, `folder:`, phrase exacte et exclusion.
- **Capture des sessions d’agents** : les hooks de Claude Code, Codex, Gemini CLI ou d'un transcript JSONL générique (`{"role":"user"|"assistant","content":"..."}`) envoient la session à Synapse, qui en extrait les faits durables et un récapitulatif.
- **Jardinage** : liens automatiques entre notes, rapport qualité et couleurs du graphe Obsidian.
- **Sauvegarde git des coffres** : commit local périodique, et push optionnel vers votre propre dépôt — uniquement quand des fichiers ont réellement changé.
- **Onboarding par QCM** : environ trois minutes de questions produisent un `profile.toml` lisible, exportable et réimportable sur une autre machine.

<a id="direction-artistique"></a>

## 🎨 Direction artistique

[La direction artistique 1.4](docs/design/DA.md) guide la mise en page. Synapse conserve son emblème mauve. Les thèmes clair et sombre utilisent Geist pour la lecture et Geist Mono pour les chemins, les compteurs et les différences. Dans **Réglages → Apparence et interface**, vous pouvez ajuster ou couper la trame ASCII. Synapse suit la préférence système de réduction des animations.

<details>
<summary>Palette des deux thèmes</summary>

<!-- palette:start — format figé : seul l'utilisateur modifie ce bloc -->
| Rôle | Token | Dark | Light |
|---|---|---|---|
| Fond | `bg` | `#0A0A0C` | `#FFFFFF` |
| Surface | `surface` | `#121215` | `#F5F5F7` |
| Surface surélevée | `surface-raised` | `#1A1A1E` | `#FFFFFF` |
| Bordure | `border` | `#26262B` | `#D9D9DF` |
| Texte | `text` | `#F5F5F7` | `#121215` |
| Texte secondaire | `text-muted` | `#8E8E99` | `#52525B` |
| Accent | `accent` | `#A598FF` | `#6A58EB` |
| Texte sur accent | `accent-fg` | `#0A0A0C` | `#FFFFFF` |
| Focus | `focus` | `#BDB3FF` | `#6A58EB` |
| Succès | `success` | `#4ADE80` | `#15803D` |
| Avertissement | `warning` | `#FBBF24` | `#A15C07` |
| Danger | `danger` | `#F87171` | `#B91C1C` |
<!-- palette:end -->

</details>

<a id="prerequis"></a>

## 🧰 Prérequis

- **Rust stable** via `rustup` (le canal est fixé par `rust-toolchain.toml`, avec `clippy` et `rustfmt`).
- **Node.js 24 LTS** (24.15.0 ou plus récent) et npm pour l’interface.
- [**just**](https://github.com/casey/just) pour les tâches du projet.
- **macOS** : Xcode Command Line Tools.
- **Windows** : Visual Studio Build Tools (C++) et WebView2 (déjà présent sur Windows 11).
- **Linux (Debian / Ubuntu)** :

```bash
sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev build-essential libdbus-1-dev
```

Facultatif : [Ollama](https://ollama.com) pour un LLM local, `tesseract` pour l’OCR (`tesseract-lang` pour le français), `whisper-cli` pour l’audio. `sy doctor` indique ce qui manque.

<a id="installation"></a>

## 📦 Installation

```bash
git clone https://github.com/9Chrk/synapse.git
cd synapse
just setup
```

`just setup` vérifie la toolchain (et les Xcode CLT sur macOS) puis installe les dépendances de l’interface depuis `app/ui/package-lock.json`.

Pour produire l’installeur de votre système (`.dmg` / `.app`, `.msi`, `.AppImage` / `.deb` / `.rpm`) :

```bash
just build
```

Les paquets locaux sont écrits dans `target/release/bundle/`. Sur Mac, `just mac-candidate` crée et contrôle une archive universelle d’essai, signée localement et sans notarisation. La [procédure de livraison](docs/RELEASE.md) précise les prérequis, les essais natifs et les signatures à réunir avant une diffusion.

Depuis **Réglages** ou à la fin du questionnaire, **Installer la CLI sy** place la commande dans `~/.local/bin`. Une installation fixe sur Mac ou Linux utilise un lien. L’AppImage Linux et Windows utilisent une copie qui reste disponible après fermeture. Une CLI installée par un autre outil est laissée en place.

**Réglages → Mises à jour** permet de consulter les [versions officielles](https://github.com/9Chrk/Synapse/releases) à la demande ou au plus toutes les douze heures. La vérification périodique est désactivée par défaut. Les téléchargements intégrés exigent la clé publique du projet et la signature du manifeste puis du fichier. Sous Linux, Synapse indique le chemin de l’AppImage vérifiée. Sur Mac et Windows, il ouvre l’installeur puis se ferme.

<a id="lancement"></a>

## ▶️ Lancement

| Besoin | Commande |
|---|---|
| Application en développement (fenêtre Tauri, rechargement à chaud) | `just dev` |
| Interface seule dans un navigateur, backend simulé | `just ui` |
| Créer le fichier autonome `Synapse-demo.html` à partager | `just demo` |
| Tester la démo et préparer un ZIP avec visite illustrée et guide | `just demo-kit` |
| Interface avec le backend de démonstration riche | `npm --prefix app/ui run dev:mock` |
| CLI headless en release (`target/release/sy`) | `just cli` |
| Watchers + worker en continu, sans fenêtre | `sy daemon` |

Pour un premier essai, choisissez un **nouveau dossier vide**, le mode **Pas d’IA** et **Je valide tout**. Laissez le dossier à surveiller vide. Déposez un fichier Markdown sans données personnelles et comparez le résultat dans **À réviser**.

Dans **Historique**, ouvrez le dépôt puis cliquez sur **Défaire ces écritures**. L’annulation conserve la copie du fichier dans les archives du coffre. Si vous voulez aussi retirer cette copie, utilisez **Purger** et confirmez. Le fichier source reste à son emplacement.

Avec une API, indiquez le nom exact du modèle pendant la configuration. Ajoutez sa clé dans **Modèles** une fois le profil créé. La clé reste dans le trousseau du système. Vérifiez le tarif associé au modèle et utilisez **Tester** avant de déposer un document. Avec Ollama, choisissez un modèle déjà installé.

Pour un serveur, `sy daemon` peut tourner en service systemd :

```ini
[Service]
ExecStart=%h/.local/bin/sy daemon
Restart=on-failure
[Install]
WantedBy=default.target
```

<a id="utilisation"></a>

## 🎮 Utilisation

La barre latérale donne accès aux coffres, aux commandes, à la pause et aux notifications. Ouvrez la palette avec `⌘K` ou `Ctrl+K`. La touche `?` affiche les raccourcis.

1. Ouvrez **Déposer** et glissez vos fichiers, ou déclarez un dossier surveillé dans **Sources**.
2. Synapse convertit le document, masque les secrets détectés et applique les règles d’**Aiguillage**. Si vous avez activé un modèle, il peut proposer une note structurée.
3. Le plan d’écriture arrive dans **À réviser** : acceptez, éditez ou rejetez. Les règles de confiance peuvent l’appliquer automatiquement.
4. Suivez la file dans **En cours**, retrouvez chaque écriture dans **Historique** et annulez-la si besoin.

La même chose depuis le terminal :

```text
sy init                        questionnaire → profil
sy add cours.pdf               déposer un fichier
sy run | sy daemon             traiter la file | watchers en continu
sy review list|show|approve    revue des plans
sy undo <job> | --hours 24     annuler
sy pause provider:<id>         pause ciblée (sy resume pour reprendre)
sy search "graphe biparti"     recherche (hybride si embeddings locaux, sinon plein texte)
sy garden | sy lint            liens automatiques | rapport qualité
sy backup                      sauvegarde git des coffres
sy secrets set anthropic       clé au trousseau (saisie masquée)
sy status | audit | doctor     état, journal réseau, diagnostic
```

Toutes les commandes acceptent `--json` pour les scripts et les agents.

<a id="configuration"></a>

## ⚙️ Configuration

Toute la configuration tient dans un seul `profile.toml`, rangé hors des coffres pour ne pas polluer la synchronisation Obsidian :

| Système | Emplacement |
|---|---|
| macOS | `~/Library/Application Support/org.synapse.Synapse/` |
| Linux | `~/.config/synapse/` et `~/.local/share/synapse/` |
| Windows | `%APPDATA%\synapse\Synapse\` |

`SY_HOME=/un/dossier` force un emplacement unique (mode portable). `sy doctor` affiche les chemins réels.

Venant de « Vault Keeper » : au premier lancement, les anciens dossiers `vault-keeper` sont déplacés vers ceux-ci, la base `vk.sqlite` devient `sy.sqlite` et les clés API du trousseau sont reprises (service `vault-keeper` → `synapse`). Les hooks d'agent appelant `vk` / `VK_*` sont à repointer vers `sy` / `SY_*`.

Les clés `git_backup` et `git_push` d’un coffre activent la sauvegarde : commit local périodique, puis push vers `origin` seulement si un vrai changement a été commité (un rapport régénéré dont seule la date change ne compte pas).

Pour recréer un setup sur une autre machine :

```bash
sy profile export mon-setup.toml        # sans aucun secret
sy profile import mon-setup.toml && sy secrets set <fournisseur>
```

Venant de l’ancien pipeline Python `kb`, `sy import-kb-config <chemin>/kb/config.json --dry-run` convertit sa configuration en profil.

<a id="hooks"></a>

## 🪝 Hooks des agents de code

Synapse capture les sessions de Claude Code et Codex grâce à de petits scripts shell qui appellent `sy`. Ils ne vivent pas ici mais dans le dépôt [**agent-brain**](https://github.com/9Chrk/agent-brain), cloné dans `~/.agents` :

| Événement | Script | Ce qu’il fait |
|---|---|---|
| `SessionStart` | `hooks/sy-session-start.sh` | affiche la mémoire du projet (`sy context --hook`) |
| `PreToolUse` | `hooks/sy-guard.sh` | bloque `.env`, clés privées et commandes destructives (`sy guard`) |
| `Stop`, `PreCompact`, `SessionEnd` | `hooks/sy-capture.sh` | met la session en file (`sy capture --hook`) |

`sy` doit être dans le `PATH` (bouton **Installer la CLI sy** de l’app, ou copier `target/release/sy` dans `~/.local/bin`) ou désigné par `SY_BIN`.

<a id="architecture"></a>

## 🧬 Architecture

Le cœur est **synchrone** et découpé en crates aux frontières vérifiées par la CI (`scripts/check-boundaries.sh`, `clippy.toml`, `deny.toml`) : un seul crate a le droit au réseau, un seul aux sous-process, un seul écrit dans les coffres.

| Crate | Rôle | Frontière |
|---|---|---|
| `sy-types` | types de domaine, contrat `Provider`, `DistillOutput` | aucune IO |
| `sy-config` | profil TOML, validation, migrations, import `kb` | écrit le profil |
| `sy-secrets` | trousseau du système | seul accès aux clés |
| `sy-queue` | SQLite : jobs, artefacts, pauses, usage, undo, audit | base interne |
| `sy-watch` | dossiers surveillés (notify, debounce, globs) | lecture seule |
| `sy-ingest` | convertisseurs, OCR des PDF, masquage des secrets | pur |
| `sy-route` | règles d’aiguillage déterministes | pur |
| `sy-llm` | fournisseurs HTTP, garde-fou réseau, prix | **seul** réseau |
| `sy-agents` | agents CLI comme moteurs LLM, OCR, whisper, git | **seuls** sous-process |
| `sy-plan` | construction des `WritePlan` | pur |
| `sy-vault` | jail, écriture atomique, undo | **seule** écriture de coffre |
| `sy-garden` | lint, liens automatiques, couleurs du graphe | lecture seule |
| `sy-system` | sondes thermique / CPU / batterie et régime | lecture seule |
| `sy-engine` | orchestration de la file, capture, recherche, sauvegarde | — |
| `sy-onboarding` | moteur du questionnaire | — |
| `sy-plugins` | plugins WASM (`wasmi`, sans aucun import) | sandbox |
| `sy-cli` | binaire `sy` | — |

L’interface (`app/ui`) parle au cœur par IPC Tauri ; ses types sont **générés** depuis Rust par `ts-rs` (`just gen-bindings`). Le shell `app/src-tauri` ne contient que les commandes et l’icône de la barre de menus.

<a id="flux-general"></a>

### Flux général

```mermaid
flowchart TD
    UI["Application Tauri"] --> Engine["sy-engine"]
    CLI["CLI sy"] --> Engine
    Watch["Dossiers suivis · sy-watch"] --> Engine
    Engine --> Queue["File locale · sy-queue"]
    Queue --> Ingest["Conversion et masquage · sy-ingest"]
    Ingest --> Route["Règles · sy-route"]
    Route -->|Sans IA| Plan["Plan d’écriture · sy-plan"]
    Route -->|Modèle autorisé| LLM["sy-llm ou sy-agents"]
    LLM -->|Proposition validée| Plan
    Plan -->|Accord requis| Review["À réviser"]
    Plan -->|Règle automatique| Vault["Écriture · sy-vault"]
    Review -->|Accepter la révision affichée| Vault
    Review -->|Plan ou destination modifiés| Conflict["Relire le diff"]
    Conflict --> Review
    Review -->|Refuser| End["Fin sans appliquer le plan"]
    Vault --> Undo["Historique et annulation"]
```

Le moteur vérifie les destinations et l’empreinte des fichiers avant d’appliquer le plan. Si un fichier a changé dans Obsidian, Synapse demande de relire la modification. Les originaux archivés restent distincts des notes créées.

<a id="structure-du-projet"></a>

## 📂 Structure du dépôt

```text
synapse/
├── crates/                 # Cœur Rust : un crate = une responsabilité = un AGENTS.md
├── app/
│   ├── src-tauri/          # Shell Tauri 2 : commandes IPC, tray, capabilities
│   └── ui/                 # React + TypeScript (Vite), cortex three.js, fond ASCII
├── presets/                # Profils, fournisseurs, pipelines, prompts, questionnaire
├── plugins/                # Exemples de plugins WASM
├── scripts/                # Garde-fous de frontières, toolchain, version de release, CI locale
├── ci/                     # Recette de la CI locale : local.conf, steps.sh, Dockerfile
├── docs/
│   ├── ARCHITECTURE.md     # Architecture, routage LLM, thermique, ADR, sécurité
│   ├── extending/          # Recettes « ajouter un fournisseur, un écran, une action… »
│   └── captures/           # Captures du README
├── .github/workflows/      # CI GitHub (manuelle) et release
├── justfile                # Tâches : setup, dev, test, lint, build, cli
└── AGENTS.md               # Règles et carte « je veux X → je modifie Y »
```

<a id="tests"></a>

## 🧪 Vérifications

```bash
just test     # Rust (unitaires, sécurité, bout en bout, zéro réseau) + UI (Vitest) + typecheck
just lint     # rustfmt, clippy -D warnings, garde-fous de frontières
just audit-ui --quick     # contrôle la démo aux formats compact et bureau
just audit-ui --journeys  # rejoue le premier démarrage, la revue, la recherche et le repli 2D
just audit-ui --offline   # crée la démo autonome et teste le fichier HTML en coupant le réseau
just audit-ui --cortex    # mesure la rotation, le zoom et la pause de la scène WebGL
just captures             # renouvelle les illustrations du guide en local
just audit    # cargo deny, cargo audit, npm audit
just ci       # tout, plus la vérification des bindings TypeScript
just ci-local # poste + conteneur Linux (Docker / Colima), --report pour les statuts sur la PR
```

Le workflow manuel `synapse-ci.yml` vérifie Ubuntu, macOS et Windows. L’option `packages` permet de tester les exécutables extraits des paquets Linux et Windows sans publication. Sur le poste, `just ci` complète ces essais. Si le quota GitHub Actions est épuisé, [la CI locale](docs/ci-locale.md) ajoute les tests Linux en conteneur et la compilation croisée du cœur et de ses tests pour Windows.

Les contrôles visuels utilisent `agent-browser` en mode headless. `just audit-ui --help` décrit les scénarios, les captures et le dossier de sortie. Aucun coffre personnel n’est utilisé.

<a id="feuille-de-route"></a>

## 🗺️ Feuille de route

Le [suivi des phases](docs/plan/phases.md) distingue les fonctionnalités disponibles des contrôles de distribution restant à effectuer sur chaque système. La [procédure de livraison](docs/RELEASE.md) décrit les vérifications avant publication.

<a id="securite"></a>

## 🔒 Sécurité

- **Réseau** — Les requêtes HTTP de Synapse passent par `sy-llm` et apparaissent dans **Réglages → Sécurité** ou `sy audit`. Les fournisseurs déclarés ne peuvent pas rediriger une requête. La capture web explicite et les mises à jour revalident chaque destination. Le push Git est facultatif.
- **Secrets** : les clés vivent dans le trousseau du système ; un profil qui en contient est refusé. Les contenus marqués `secret` ne partent que vers des modèles locaux.
- **Coffres** : `sy-vault` est le seul écrivain — chemins enfermés dans le coffre, plan tout-ou-rien, écriture atomique, jamais d’écrasement, annulation vérifiée par empreinte.
- **Agents CLI** : lancés sous `sandbox-exec` (macOS) ou Bubblewrap (Linux), coffres et clés masqués.
- **Interface** : CSP stricte, aucune ressource distante, aucun HTML interprété.

Le détail des garanties, des limites assumées et du modèle de menace est dans [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md#21-garanties-de-sécurité). Pour signaler une vulnérabilité, ouvrez un *security advisory* privé sur le dépôt.

<a id="problemes-frequents"></a>

## ❗ Problèmes fréquents

### Un PDF scanné reste « ignoré »

L’OCR a besoin de `tesseract` (et des données `fra` pour le français). Installez-le, puis relancez les jobs concernés avec `sy retry --failed`. `sy doctor` vérifie tesseract et la rasterisation.

### Le fournisseur local est injoignable

Vérifiez qu’Ollama tourne (`ollama serve`) et que le modèle du profil est téléchargé (`ollama pull qwen2.5:7b`). L’écran **Modèles** propose un bouton **Tester**.

### Les hooks de Claude Code ne capturent rien

`sy` doit être trouvable par les hooks : vérifiez `which sy` ou définissez `SY_BIN`. Les anomalies sont notées, sans contenu de conversation, dans `~/.local/state/synapse/hook-diagnostics.log`.

### macOS refuse d’ouvrir l’application

Vérifiez la provenance du fichier et sa somme SHA-256. Si le système bloque une version de test non signée ou non notariée, attendez un paquet signé avant de l’installer sur un autre Mac.

<a id="documentation"></a>

## 📄 Documentation

- [Architecture, routage LLM, régulation thermique, décisions et sécurité](docs/ARCHITECTURE.md)
- [Recettes d’extension](docs/extending/) : fournisseur, convertisseur, action, écran, plugin, préréglage…
- [Règles pour les agents de code](AGENTS.md), complétées par l’`AGENTS.md` de chaque crate

<a id="contribuer"></a>

## 🤝 Contribuer

1. Lire [AGENTS.md](AGENTS.md) puis l’`AGENTS.md` du crate concerné.
2. Préférer, dans l’ordre : configuration (`profile.toml`) → préréglage (`presets/`) → plugin WASM → code.
3. Avant une PR : `just lint && just test` (et `just gen-bindings` si un type partagé change).
4. Commits en français : `type(portée): message`.

Un changement qui ajoute du réseau, une écriture de fichier, un sous-process ou un accès aux secrets hors du crate propriétaire est refusé par la CI : c’est voulu.

<a id="licence"></a>

## 📜 Licence

Ce projet est distribué sous licence [Apache-2.0](LICENSE). Les polices Geist et Geist Mono sont fournies sous [SIL Open Font License](app/ui/src/design/fonts/OFL.txt).

[Journal des modifications](CHANGELOG.md) · [Contribuer](CONTRIBUTING.md)
