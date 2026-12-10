# Synapse — Architecture

> **Synapse** (préfixe `sy` pour les crates et la CLI).
> « Obsidian » est une marque déposée : l'app n'est ni officielle ni affiliée.

Une app desktop installable (macOS / Windows / Linux) qui centralise **toute
l'ingestion de données vers des coffres Obsidian** : glisser-déposer, dossiers
surveillés, LLM (API ou agent CLI) avec compteur de tokens et bouton pause,
revue des écritures, jardinage du graphe. Elle remplace l'ancien pipeline Python `kb`, spécifique à une machine, pour que
**n'importe qui puisse la recréer** en suivant l'installation.

---

## 1. Principes non négociables

| # | Principe | Conséquence concrète |
|---|---|---|
| P1 | **Local-first, zéro réseau propre** | L'app n'ouvre **aucune connexion** sauf vers les fournisseurs LLM que l'utilisateur a lui-même déclarés. Pas de télémétrie, pas de polices CDN, pas de mise à jour auto par défaut. |
| P2 | **Le LLM propose, le code écrit** (hérité de `kb/`) | Le LLM rend du JSON validé par schéma ; seul le module `sy-vault` touche aux fichiers du coffre. |
| P3 | **Tout est un plan de modifications (`WritePlan`)** | Chaque écriture est un plan affichable, révisable, appliqué de façon atomique et annulable. |
| P4 | **Couche brute immuable** | Le fichier d'origine est archivé tel quel ; toute note dérivée garde `source:` → tout est recréable. |
| P5 | **Configuration > code** | Coffres, dossiers, règles, pipelines, prompts, questionnaire : fichiers déclaratifs. On ne touche au code que pour un *nouveau type de capacité*. |
| P6 | **Frontières vérifiées par la CI** | Réseau, écriture disque et secrets sont confinés à un crate chacun, et la CI casse si quelqu'un contourne. |
| P7 | **Lisible par un agent** | Chaque dossier a un `AGENTS.md` (rôle, invariants, comment étendre). Une table « je veux X → je modifie Y » à la racine. |

---

## 2. Choix techniques

| Couche | Choix | Pourquoi | Alternative écartée |
|---|---|---|---|
| Shell desktop | **Tauri 2** | Binaire ~10 Mo, webview native, modèle de *capabilities* (permissions IPC fines), CSP stricte, packaging mac/win/linux intégré, sidecars supportés. | Electron (150 Mo, Node complet dans le process = surface d'attaque large). |
| Cœur | **Rust** (workspace de crates) | Un seul binaire, pas de runtime Python à embarquer, concurrence sûre (watchers + file + LLM en parallèle), frontières de modules vérifiables à la compilation. | Garder Python en sidecar PyInstaller : possible en transition (§14) mais lourd et fragile à signer. |
| UI | **React + TypeScript + Vite**, CSS tokens (pas de framework UI lourd) | C'est la stack que tous les agents de code connaissent le mieux → extension facile. | Svelte/Solid : plus légers mais moins « agent-friendly ». |
| Typage IPC | **tauri-specta** : types TS générés depuis Rust | Une seule source de vérité ; l'agent ne peut pas désynchroniser front et back. | Types écrits à la main. |
| Stockage interne | **SQLite** (rusqlite, WAL) | File de jobs, journal d'annulation, compteurs de tokens, audit. Déjà le choix de `kb/queue.py`. | — |
| Secrets | **keyring** (Keychain macOS / Credential Manager Windows / Secret Service Linux) | Les clés API ne touchent jamais le disque en clair. | Fichier chiffré maison. |
| Watchers | **notify** + debounce | Cross-platform (FSEvents / ReadDirectoryChanges / inotify). | Polling. |
| Plugins (v2) | **WebAssembly (wasmtime + WASI sans réseau)** | Extensions écrites dans n'importe quel langage, *sandboxées par construction*. | Scripts Python/JS arbitraires (trop dangereux). |
| Outils | `just` (tâches), `cargo-deny`, `clippy`, `vitest`, `playwright` | Reproductible, vérifiable. | — |

Écarts retenus : cœur synchrone (ADR 0003), ts-rs (ADR 0004), wasmi (ADR 0005).

---

## 3. Vue d'ensemble

```
┌──────────────────────────── App Tauri (1 process) ─────────────────────────────┐
│                                                                                │
│  UI WebView (React)            IPC typé (commandes + événements)               │
│  ┌──────────────────────┐     ┌────────────────────────────────────────────┐   │
│  │ Fond ASCII (Worker)  │◄────│  sy-app : commandes minces, tray, hotkeys  │   │
│  │ Drop zone · Feed     │────►│  (aucune logique métier ici)               │   │
│  │ LLM live · Revue     │     └───────────────┬────────────────────────────┘   │
│  │ Watchers · QCM       │                     │ bus d'événements (tokio)       │
│  └──────────────────────┘                     ▼                                │
│        CSP: connect-src ipc: only   ┌────────────────────────────────────┐     │
│                                     │          sy-engine (orchestrateur) │     │
│                                     └──┬──────┬──────┬──────┬──────┬─────┘     │
│                                        │      │      │      │      │           │
│   sy-watch ─► sy-ingest ─► sy-route ─► sy-llm ─► sy-plan ─► sy-vault ─► sy-garden
│   (dossiers)  (convertir)  (règles)    (SEUL     (WritePlan) (SEUL      (liens,  │
│                                         réseau)              écriture)  index)  │
│        ▲                                  │                     │              │
│   sy-queue (SQLite : jobs, pause, budgets, journal, audit)  ◄────┘              │
│   sy-secrets (keyring)   sy-config (profil TOML + schéma)   sy-onboarding (QCM) │
└──────────────────────────────────────┬─────────────────────────────────────────┘
                                       │ uniquement vers les cibles déclarées
            ┌──────────────────────────┼──────────────────────────────┐
            ▼                          ▼                              ▼
   API HTTP (Anthropic, OpenAI,   Local (Ollama, LM Studio,     Agent CLI en sous-process
   Mistral, OpenRouter, …)        llama.cpp server)             (claude, codex, gemini…)
                                                                → son réseau = le sien
```

Le même cœur est exposé en **CLI headless `sy`** (serveurs, Linux sans GUI,
scripts, et surtout : un agent peut tester une modification sans lancer l'UI).

---

## 4. Arborescence du dépôt (pensée pour les agents)

Carte à jour : [`AGENTS.md`](../AGENTS.md) (carte des crates, « je veux X → je modifie Y ») et [`README.md`](../README.md) (structure).

Règle d'or : **un crate = une responsabilité = un `AGENTS.md`** qui contient
*rôle, API publique, invariants, comment l'étendre, tests à lancer*.

---

## 5. Modèle de données central

```rust
// sy-types (extrait)
struct Job { id, kind: JobKind, source: SourceRef, state: JobState,
             stage: Stage, attempts, priority, est_tokens, created_at }

enum JobState { Queued, Running, Paused, WaitingBudget, NeedsReview,
                Applied, Failed, Cancelled }

enum Stage { Detect, Convert, Archive, Redact, Route, Distill,
             Plan, Review, Apply, Garden }

struct WritePlan { job_id, vault, ops: Vec<WriteOp>, confidence: f32,
                   rationale: String, provider_usage: Vec<Usage> }

enum WriteOp {
  CreateNote   { path, frontmatter, body },
  AppendSection{ path, heading, body },
  AppendBullet { path, section, bullet },        // daté, anti-doublon
  AddLink      { from, to, label },
  MoveToInbox  { path, reason },
  // jamais : Delete, Overwrite (hors note créée par le même plan)
}

struct Usage { provider, model, input_tokens, output_tokens, cached_tokens,
               cost_estimate, measured: bool /* false = estimé */, job_id, at }
```

Les types font foi : `crates/sy-types`.

Le `WritePlan` est **le contrat** entre l'intelligence (LLM, règles, plugins) et
le disque. Tout ce qui veut écrire produit un plan ; `sy-vault` est le seul à
l'appliquer.

---

## 6. Pipeline d'ingestion

```
drop / watcher / CLI
   │
   ▼
Detect ─► Convert ─► Archive ─► Redact ─► Route ─► Distill ─► Plan ─► Review ─► Apply ─► Garden
 type,     texte      brut       secrets   règles   LLM JSON   ops     auto ou   atomique  liens,
 hash,     + méta     immuable   + labels  puis LLM  validé    + diff  humain    + journal index
 dédup
```

* Chaque étape est **idempotente** et son résultat persisté → reprise après crash,
  pause, ou budget épuisé, sans refaire les étapes déjà faites.
* **Route** : règles déterministes d'abord (extension, dossier source, regex de
  titre, mots-clés — comme l'ancien `routing` de `kb/config.json`), LLM seulement si aucune
  règle ne tranche. Classement et routage LLM : [§17](#17-routage-llm-par-contenu-et-actions).
* **Review** : selon la politique du dossier/coffre — `auto` (si confiance ≥ seuil),
  `review` (défaut à l'installation) ou `never_llm` (règles seulement).
* Les pipelines sont décrits en TOML (`presets/pipelines/*.toml`) : on peut retirer
  `Distill` (archivage pur), ajouter une étape plugin, changer le prompt, etc.

Synchro de cours : dossier surveillé `mirror = true`, `sy sync <watcher>` (verrou `kb_lock` respecté).

Convertisseurs v1 : `md/txt` (natif), `pdf` (pdfium embarqué), `docx/odt` (XML
du zip), `html` (readability → markdown, **sans télécharger les images
distantes**), `csv/json`, export ChatGPT/Claude (port de `importers/chatgpt.py`).
Optionnels si présents localement : OCR (`tesseract`), audio (`whisper.cpp`).
**Une URL déposée n'est pas téléchargée par l'app** : elle est confiée à l'agent
CLI de l'utilisateur s'il l'autorise, sinon refusée (P1).

---

## 7. LLM : fournisseurs, agents, tokens, pause

### 7.1 Trois familles derrière un seul trait

Pseudo-code d'origine ; le contrat réel est `sy_types::Provider`, synchrone (ADR 0003).

| Famille | Exemples | Transport | Mesure des tokens |
|---|---|---|---|
| API HTTP | Anthropic, OpenAI, Mistral, Groq, OpenRouter, tout endpoint « OpenAI-compatible » | HTTPS via le client de `sy-llm` | Champ `usage` de la réponse (exact) |
| Local | Ollama, LM Studio, llama.cpp server | HTTP `127.0.0.1` | `prompt_eval_count` / `eval_count` (exact) |
| Agent CLI | `claude -p`, `codex exec`, `gemini`, … | sous-process, stdin/stdout JSON | Parsé de la sortie JSON de l'agent si dispo (`usage`, `total_cost_usd`…), sinon **estimé** et marqué comme tel |

Sélection, priorités, routage par contenu, relecture/vote : [§17](#17-routage-llm-par-contenu-et-actions) (fait foi).

Ajouter un fournisseur = un fichier `crates/sy-llm/src/providers/<nom>.rs` (ou, pour
un endpoint OpenAI-compatible, **zéro code** : une entrée dans le profil).

### 7.2 Compteur et budgets

* Chaque appel émet un `Usage` → SQLite → événement UI en temps réel.
* Écran **LLM** : par fournisseur, jobs en cours, tokens/min (sparkline), tokens et
  coût du jour / du mois, modèle utilisé, dernier appel, latence.
* Budgets par fournisseur : `daily_tokens`, `monthly_cost`, mode `soft` (alerte)
  ou `hard` (passe en `WaitingBudget`).
* Avant chaque appel : estimation (`est_tokens`) affichée dans la file
  (« 12 jobs en attente ≈ 48 k tokens »), pour décider en connaissance de cause.
* Prix : `presets/pricing.toml` local, modifiable ; jamais récupéré en ligne.

### 7.3 Pause (économie de tokens)

Trois niveaux, tous persistés (survivent au redémarrage) :

1. **Global** — tray, raccourci `⌘/Ctrl+Shift+P`, bouton dans l'en-tête.
2. **Par fournisseur** — « pause Anthropic, continue Ollama ».
3. **Par source** — un watcher ou un coffre.

En pause, **l'ingestion continue jusqu'à `Redact`** (conversion, archivage,
règles déterministes : gratuits) et les jobs attendent avant `Distill`. Option
« repli local » : si le cloud est en pause et qu'un modèle local existe, on le
route vers lui. Un appel en cours peut être annulé (kill du process / abort HTTP).

### 7.4 Agent CLI comme backend — bac à sable

* Lancé avec **outils désactivés** (comme `kb/llm.py` : `--tools ""`), sortie JSON
  contrainte par schéma, `cwd` = dossier temporaire vide, environnement nettoyé
  (liste blanche de variables), timeout, kill de l'arbre de processus.
* L'agent **ne reçoit jamais le chemin du coffre** ni d'accès en écriture : il
  rend du JSON, `sy-vault` écrit.
* Limite assumée et affichée : l'app ne peut pas filtrer le réseau *de l'agent* —
  c'est l'agent choisi par l'utilisateur, qui gère son propre fournisseur.

---

## 8. Sécurité

### 8.1 Garde-fou réseau (P1) — en profondeur

Exception : `git push` opt-in des coffres (ADR 0007).

| Couche | Mécanisme |
|---|---|
| Compilation | `deny.toml` (cargo-deny `bans` + `wrappers`) : `reqwest`, `hyper`, `ureq`, `tokio::net`… autorisés **uniquement** comme dépendances de `sy-llm`. Un autre crate qui les importe → CI rouge. |
| Lint | `clippy.toml` `disallowed-methods` : `std::net::*`, `std::process::Command` hors `sy-agents`, `std::fs::write/remove*` hors `sy-vault`/`sy-queue`. |
| Exécution | `sy-llm` construit les clients avec une **liste blanche d'hôtes** dérivée des fournisseurs déclarés ; refus des redirections vers un autre hôte ; HTTPS obligatoire sauf `127.0.0.1/::1`. |
| WebView | CSP : `default-src 'self'; connect-src ipc: http://ipc.localhost; img-src 'self' data: blob:; script-src 'self'` — aucune URL distante, polices embarquées, pas de plugin Tauri `http`/`shell` exposé au front. |
| Mises à jour | Désactivées par défaut. Si l'utilisateur les active : signées (minisign), affichées comme **la seule exception** dans l'écran Sécurité. |
| Preuve | Écran **Audit** : chaque sortie réseau (heure, fournisseur, hôte, octets, tokens, hash du payload — jamais le contenu). Test d'intégration qui lance l'app sous un proxy espion et échoue si un hôte non déclaré est contacté. |

### 8.2 Pare-feu de contexte (ce qui part vers un LLM)

* Chaque dossier surveillé / coffre / sous-dossier porte une **sensibilité** :
  `public`, `private`, `secret`. `secret` ⇒ uniquement fournisseurs `local`.
  Exemple : `04-Administratif` ou un dossier « Santé » ne quitte jamais la machine.
* **Redact** avant tout envoi : regex (reprise de `secrets_regex` : IBAN, n° de
  registre national, `sk-…`, `ghp_…`, `AKIA…`) + détecteur d'entropie + règles
  utilisateur. Le texte masqué est ce qui part ; l'original reste local.
* Option « voir ce qui part » : en mode revue, aperçu exact du prompt avant envoi.

### 8.3 Secrets

* Clés API saisies dans un champ **écriture seule** → `sy-secrets` → keyring OS.
  Le front ne peut jamais relire une clé (aucune commande IPC ne la renvoie).
* Jamais dans le profil TOML, les logs, l'audit, les rapports de bug, les exports.
* Logs passés dans le même `scrub()` que le contenu.

### 8.4 Intégrité des coffres (`sy-vault`)

* **Jail** : chemin canonicalisé, doit rester sous la racine d'un coffre
  enregistré ; refus des liens symboliques sortants, de `..`, des chemins absolus
  venant du LLM, des noms réservés Windows.
* Dossiers autorisés déclarés dans le profil (comme `kb`) ; sinon → `00-Inbox`.
* Écriture atomique (fichier temp + rename), verrou par coffre, contrôle de
  `mtime` (si Obsidian/sync a modifié le fichier entre-temps → replanifier).
* **Journal d'annulation** : chaque op appliquée stocke l'état avant → « Annuler ce
  job » / « Annuler les 24 dernières heures ». Option snapshot `git` local avant
  chaque lot (sans push, sauf si l'utilisateur le configure).
* Jamais de suppression ni de réécriture d'une note existante ; notes verrouillées
  par `sy_lock: true` (équivalent de `kb_lock`) intouchables.

### 8.5 Injection de prompt

Les documents ingérés sont **des données, jamais des instructions** : prompt
système dédié, sortie strictement validée par schéma (longueurs max, enums,
chemins relatifs uniquement), aucune sortie LLM n'est exécutée, les liens et
chemins proposés repassent par le jail. Le rendu Markdown dans l'UI passe par un
sanitizer (pas de HTML brut, pas d'images distantes).

### 8.6 Modèle de menace (résumé)

| Menace | Mitigation principale |
|---|---|
| Fuite de clé API | keyring, écriture seule, scrub des logs |
| Exfiltration réseau par l'app ou une dépendance | §8.1 (compilation + exécution + CSP + test proxy) |
| Données sensibles envoyées au cloud | sensibilité par dossier, redact, aperçu |
| Doc piégé (prompt injection) | schéma strict, pas d'exécution, jail |
| Corruption du coffre | WritePlan, atomique, mtime, undo, git snapshot |
| Path traversal / symlink | jail canonicalisé |
| Plugin malveillant (v2) | WASM sans réseau, accès FS via API hôte uniquement, permissions déclarées |
| Supply chain | lockfiles, `cargo-deny`/`cargo-audit`/`npm audit` en CI, SBOM, builds reproductibles, binaires signés + checksums |
| XSS dans la webview | CSP, sanitizer, pas de `dangerouslySetInnerHTML` (règle ESLint) |

---

## 9. Interface

### 9.1 Écrans

| Écran | Contenu |
|---|---|
| **Accueil** | Grande zone de dépôt au centre sur le fond ASCII ; à droite le fil d'activité (jobs qui avancent étape par étape) ; en-tête : état LLM, tokens du jour, bouton Pause global. |
| **Dossiers suivis** | Liste des watchers : chemin, coffre cible, pipeline, sensibilité, politique (auto/revue), filtres glob, pause individuelle, dernier fichier vu. |
| **LLM** | Cartes fournisseurs (API / local / agent CLI) : statut, modèle, tokens live, coût, budget, pause, test de connexion. Ajouter : formulaire guidé par type. |
| **File** | Jobs par état, estimation tokens, réessayer / annuler / prioriser. |
| **Revue** | Diff des `WritePlan` (avant/après Markdown), confiance, justification, aperçu du prompt envoyé ; accepter / modifier / rejeter / envoyer en Inbox. |
| **Coffres** | Coffres enregistrés, dossiers autorisés + couleurs graphe, rapport qualité (port de `lint`), jardinage manuel. |
| **Règles** | Routage déterministe éditable, avec test « où irait ce fichier ? ». |
| **Audit & Sécurité** | Journal des sorties réseau, hôtes autorisés, état du keyring, exceptions actives. |
| **Configuration (QCM)** | Rejouer le questionnaire, exporter/importer le profil. |

Palette de commandes `⌘/Ctrl+K`, tout au clavier, icône de tray (pause, état,
ouvrir), notifications natives discrètes (fin de lot, budget atteint, revue en attente).

Écran **Historique** (fichiers écrits par job, diff, ouvrir dans Obsidian) : tray dynamique et régulation : [§18](#18-régulation-thermique).

### 9.2 Fond ASCII animé

Moteur dans `app/ui/src/ascii/` : grille de caractères (`" .·:-=+*#%@"`) pilotée
par un champ de bruit (simplex), rendue dans un **Web Worker + OffscreenCanvas**
(le thread UI reste fluide). L'animation **reflète l'état réel** :

| État | Rendu |
|---|---|
| Repos | dérive lente, faible densité |
| Fichier survolé | les glyphes convergent vers la zone de dépôt |
| Ingestion | une onde part du centre à chaque job ; densité ∝ jobs actifs |
| LLM actif | flux de glyphes dont la vitesse ∝ tokens/s |
| Pause | gel + atténuation |
| Erreur | bref glitch couleur d'alerte |

30 fps max, arrêt quand la fenêtre est masquée, respect de
`prefers-reduced-motion`, interrupteur dans les réglages, mode économie sur
batterie. Thèmes clair/sombre par tokens CSS, police mono embarquée.

---

## 10. Onboarding par QCM

Le questionnaire est **une donnée** (`presets/questionnaire.yaml`) : ajouter une
question ne demande aucun code.

```yaml
- id: usage
  question: "À quoi va servir ton coffre principalement ?"
  kind: multi
  options:
    - { id: cours,    label: "Cours / études",           effects: [{ preset: profiles/etudiant.toml }] }
    - { id: dev,      label: "Mémoire technique de dev", effects: [{ preset: profiles/dev.toml }] }
    - { id: recherche,label: "Recherche / lectures",     effects: [{ preset: profiles/chercheur.toml }] }
    - { id: perso,    label: "Vie perso / admin",        effects: [{ set: { vaults.main.folders.Administratif.sensitivity: secret } }] }

- id: llm_mode
  question: "Quel moteur d'IA veux-tu utiliser ?"
  kind: single
  options:
    - { id: local, label: "100 % local (Ollama…) — rien ne sort", effects: [{ set: { llm.policy: local_only } }] }
    - { id: api,   label: "Clé API (Anthropic, OpenAI, Mistral…)" }
    - { id: agent, label: "Mon agent CLI (Claude Code, Codex, Gemini…)" }
    - { id: none,  label: "Pas d'IA : classement par règles seulement", effects: [{ set: { pipeline.distill: off } }] }
  next: { api: api_setup, agent: agent_detect }   # branchements conditionnels
```

Questions v1 (≈ 10, < 3 min) : usage · coffre existant ou nouveau · structure
(PARA, Zettelkasten, Johnny.Decimal, dossiers par matière, « garde la mienne » →
détection auto des dossiers) · moteur d'IA · sensibilité des données · niveau
d'automatisation (tout valider / auto si confiance haute / auto total) · types de
fichiers · langue des notes · dossiers à surveiller · budget mensuel.

Sortie : un **profil TOML lisible** (`~/…/synapse/profile.toml`), commenté,
versionné (migrations), exportable — c'est ce fichier qu'on partage pour
« recréer mon setup ».

**Dernière question : « Un besoin que ces options ne couvrent pas ? »** → texte
libre → l'app génère `CUSTOM_NEEDS.md` (besoin, profil actuel anonymisé, liste des
points d'extension pertinents tirée de `docs/extending/`) + un prompt prêt à
coller dans l'agent de l'utilisateur. L'agent sait alors exactement où travailler.

---

## 11. Profil (configuration utilisateur)

```toml
version = 1

[[vaults]]
id = "main"
path = "~/Obsidian/Main"
archive_dir = "99-Archives"
inbox_dir = "00-Inbox"
  [vaults.folders."01-Cours"]
  color = "#38bdf8"; default_type = "fiche"; sensitivity = "private"
  [vaults.folders."04-Administratif"]
  sensitivity = "secret"                       # jamais vers un LLM cloud

[[watchers]]
path = "~/Documents/Cours"
vault = "main"; pipeline = "cours-pdf"; policy = "review"; include = ["*.pdf","*.md"]

[[providers]]
id = "anthropic"; kind = "api"; flavor = "anthropic"
model_fast = "<modèle rapide>"; model_smart = "<modèle fort>"
budget = { monthly_cost = 5.0, mode = "hard" }
# la clé est dans le keyring, référencée par l'id

[[providers]]
id = "ollama"; kind = "local"; base_url = "http://127.0.0.1:11434"; model_fast = "qwen2.5:7b"

[[providers]]
id = "claude-cli"; kind = "agent"; command = "claude"; adapter = "claude-code"

[llm]
policy = "local_first"          # local_only | local_first | cloud_first
routing = { classify = "ollama", distill = "anthropic", recap = "claude-cli" }
```

Les identifiants de modèles ne sont **jamais codés en dur** : ils viennent du
profil (proposés par le QCM, modifiables).

---

## 12. Extensibilité : « l'agent sait où travailler »

### 12.1 Trois niveaux, du plus simple au plus puissant

| Niveau | Pour | Où | Code ? |
|---|---|---|---|
| 1. Config | nouveau dossier, règle, couleur, budget, watcher | `profile.toml` / UI | non |
| 2. Recette | nouveau pipeline, prompt, schéma de sortie, question QCM, preset | `presets/` (ou copie dans le dossier utilisateur, prioritaire) | non |
| 3. Capacité | nouveau format de fichier, fournisseur, adaptateur d'agent, étape de pipeline, écran | crate concerné / `features/` ; v2 : plugin WASM | oui |

### 12.2 Table de routage pour agents

Voir [`AGENTS.md`](../AGENTS.md), section « Je veux X → je modifie Y ».

### 12.3 Contrats qui empêchent de casser

* Traits Rust stables (`Converter`, `Provider`, `AgentAdapter`, `Stage`) avec
  tests de conformité génériques : une nouvelle implémentation hérite gratuitement
  de la batterie de tests.
* Tests *golden* : tests bout en bout de `sy-engine` (LLM simulé) vers le `WritePlan`
  attendu, pour que tout changement de comportement soit visible dans le diff .
* `just doctor` : vérifie toolchain, keyring, fournisseurs, droits sur les coffres.
* Bindings TS générés : impossible de désynchroniser UI et cœur.

---

## 13. Installation & reproductibilité

Installation (utilisateur final et depuis les sources) : voir le [README](../README.md#installation).

Données de l'app hors coffres (pour ne pas polluer la synchro Obsidian) :
dossiers standard de l'OS (`directories` crate) — `config/` (profil),
`data/` (SQLite, journal, audit), `logs/`.

Démarrage auto optionnel (login item / tâche planifiée / autostart XDG) ; l'app
vit dans le tray. Mode headless : `sy daemon` (service systemd / launchd possible).

---

## 14. Migration depuis `kb`

`sy import-kb-config <chemin>/kb/config.json --dry-run` convertit l'ancienne configuration Python
en `profile.toml` (coffres, dossiers, couleurs, règles, Ollama, motifs de secrets, seuils de capture).
Le pipeline Python lui-même n'existe plus.

---

## 15. Feuille de route

Jalons M0–M7 livrés (M6 : signature en attente de certificats).

---

## 16. Décisions

**Tranchées**

* Nom : **Synapse** (préfixe technique `sy` ; les anciens dossiers, clés du trousseau, base `vk.sqlite` et marqueurs `vk_*` de « Vault Keeper » sont repris automatiquement).

* Rust natif, sans sidecar Python (ADR 0002).
* Licence Apache-2.0 (README).
* Mises à jour auto désactivées par défaut.
* Politique d'écriture `review` par défaut ; le QCM propose de passer en `auto` (`presets/questionnaire.yaml`).

**Ouvertes**

* Plugin Obsidian compagnon : pas en v1 ; plus tard, plugin local (IPC sur socket local) pour « envoyer cette note à Synapse ».

---

## 17. Routage LLM par contenu et actions

Contrat de conception du lot D. Les frontières ne changent pas : réseau = `sy-llm`,
sous-process = `sy-agents`, écriture de coffre = `WritePlan` appliqué par `sy-vault`,
**le LLM propose, le code écrit**.

### D1 — Plusieurs fournisseurs actifs

`[[providers]]` gagne deux champs (profil v2, migration automatique depuis v1) :

```toml
[[providers]]
id = "ollama"
enabled = true     # défaut true ; false = ignoré par la sélection et le routage
priority = 10      # défaut 100 ; plus petit = essayé d'abord (à type égal)
```

* `sy_llm::select` ignore les fournisseurs `enabled = false`. Un fournisseur routé mais
  désactivé se comporte comme un fournisseur en pause : repli **local uniquement**
  (si `llm.local_fallback`), jamais de bascule silencieuse vers le cloud.
* À type égal (ordre de la politique `local_first`…), tri par `priority` puis ordre de déclaration.
* `Engine::toggle_provider(id, enabled)` → profil sauvegardé, effet immédiat (la sélection
  relit le profil à chaque appel). IPC : `toggle_provider`.

### D2 — Étape `Classer` et table de routage

Nouvelle étape `classify` (entre `redact` et `route`, optionnelle dans un pipeline).

```
redact ──► classify ──► route ──► distill(action) ──► plan(action) ──► review ──► apply
             │             └ règles déterministes (sy-route), action choisie
             └ Classification { kind, lang, sensitivity, length, has_code, has_math, source }
```

* **Calcul déterministe** (toujours, pur, `sy-route::classify`) : `length`
  (`short` < 2 000 car. ≤ `medium` < 20 000 ≤ `long`), `has_code`, `has_math`,
  `lang` (mots-outils), `kind` (extension + mots-clés), `sensitivity` (indices).
* **LLM optionnel** (`LlmTask::Classify`, petit modèle) : ne fournit que `kind`, `lang`,
  `sensitivity` via un schéma JSON strict (`ClassifyOutput::validate`). La sensibilité
  finale = **max**(dossier/règle/watcher, heuristique, LLM) : le LLM peut la relever,
  jamais la baisser.
* `[llm.classifier] mode = "auto" | "heuristic" | "llm"` (défaut `auto` = LLM seulement si
  un fournisseur **local** actif est disponible, sinon heuristique). Toute erreur du
  classeur LLM (pause, sortie invalide, réseau) ⇒ repli heuristique, jamais d'échec du job.

Table déclarative, premier match gagne :

```toml
[[llm.routes]]
name = "cours-fr-long"
when = { kind = ["cours"], lang = "fr", length = ["medium", "long"] }
provider = "anthropic"
model = "claude-sonnet-5-5"           # optionnel, sinon model_smart/model_fast
action = "split"                      # optionnel (D4)
review = { provider = "ollama", mode = "review" }   # optionnel : « plusieurs »

[[llm.routes]]
name = "code"
when = { has_code = true }
provider = "ollama"
action = "tag_link"
```

`when` : `kind`, `lang`, `sensitivity`, `length` (chaîne ou liste = « l'un de »),
`has_code`, `has_math` (booléens). Champ absent = indifférent.

Résolution (`sy_llm::route::resolve`) :

1. Première route qui correspond **et** dont le fournisseur est utilisable (actif, pas en
   pause, autorisé par la politique, **autorisé pour la sensibilité**). `secret` ⇒ seul un
   fournisseur `local` est utilisable, quelle que soit la route ; un relecteur non local
   est retiré.
2. Sinon `select(Distill, sensibilité)` (comportement v0.1).

Mode « plusieurs » (`review.mode`) :

* `review` : le rédacteur produit la sortie ; le relecteur reçoit le document + le brouillon
  et renvoie une version corrigée **au même schéma** ; si elle est invalide on garde le brouillon.
* `vote` : les deux produisent indépendamment ; s'ils diffèrent sur le dossier / la cible,
  le job passe en **revue humaine** (`NeedsReview`), sinon on garde la sortie la plus sûre
  (`confidence`).

**Coût estimé avant envoi** : `Provider::estimate` + `pricing` → artefact `estimate` et
événement `CostEstimated` émis avant l'appel ; `Engine::explain_route(nom, texte)` donne
classification + route + estimation **sans aucun appel LLM** (pour l'UI).

### D4 — Actions

`ActionKind` : `create` (défaut, v0.1), `enrich`, `split`, `merge`, `tag_link`, `journal`, `tasks`.

| Action | Sortie LLM (schéma strict) | `WritePlan` produit par le code |
|---|---|---|
| `create` | `DistillOutput` | `CreateNote` |
| `enrich` | `target` (note existante du catalogue), `heading`, `body` | `AppendSection` « {heading} — {date} » |
| `split` | `moc_title`, `folder`, `notes[1..=12]{title, body, tags}` | N × `CreateNote` + MOC `CreateNote` qui lie chaque note |
| `merge` | `targets[2..=5]` (notes existantes), `title`, `folder`, `body` | `CreateNote` fusionnée (`merged_from`) + `AppendSection` « Fusionnée dans [[…]] » dans chaque original (**aucune suppression**) |
| `tag_link` | `title`, `folder`, `tags`, `links` | `CreateNote` dont le corps est le **texte d'origine** (le LLM ne réécrit rien) |
| `journal` | `summary` (≤ 1 200 car.), `tags` | `CreateNote` / ajout daté dans `{journal_dir}/{AAAA-MM-JJ}.md` |
| `tasks` | `tasks[≤50]{text, due?}` — optionnel | extraction déterministe des `- [ ]` + tâches LLM → `AppendBullet` dans `tasks_note` |

* Choix de l'action : `write_action` du watcher > `write_action` de la règle (`[[routing.rules]]`)
  > `action` de la route `[[llm.routes]]` > `create`.
* Validation : cibles **dans le catalogue** transmis au LLM (jamais un chemin inventé),
  dossiers autorisés, longueurs bornées, chemins relatifs sûrs ; tests golden
  (`crates/sy-plan/tests/golden/`).
* Prompts : `presets/prompts/actions/<action>.md`.

### D3 / D5

* Adaptateur `qwen-code` (binaire `qwen`) dans `sy-agents` : même bac à sable, sortie JSON,
  outils désactivés. Preset Ollama `qwen3` pour classer / résumer (recommandé).
* Détection (`Engine::detect_llms`) : Ollama sur la boucle locale (`GET /api/tags`, refuse
  tout hôte non loopback, 0 redirection) + CLI dans le `PATH` (`claude`, `codex`, `gemini`, `qwen`).

---

## 18. Régulation thermique

But : Synapse tourne en tâche de fond et ne doit pas faire hurler les ventilateurs.
Une sonde **en lecture seule** (`crates/sy-system`) lit l'état de la machine ; un
**gouverneur pur** (même crate, aucune IO) en déduit un *régime* ; le moteur
(`crates/sy-engine/src/thermal.rs`) applique ce régime.

### Limite assumée

La vitesse réelle des ventilateurs **n'est pas lisible** sans droits administrateur
sur Apple Silicon (ni de façon portable ailleurs). On se fonde donc sur :

| OS | Signal thermique | Charge CPU | Secteur / batterie |
|---|---|---|---|
| macOS | `NSProcessInfo.thermalState` (nominal / fair / serious / critical) via `objc2-foundation` (API sûre) | `sysinfo` | `starship-battery` |
| Linux | max de `/sys/class/thermal/thermal_zone*/temp` (m°C) → niveau | `sysinfo` | `/sys/class/power_supply/*/{type,online,status,capacity}` |
| Windows | aucun (niveau `Unknown`) | `sysinfo` | `starship-battery` |

Seuils Linux (température max des zones) : < 70 °C `Nominal`, < 80 `Fair`, < 90 `Serious`, sinon `Critical`.
Tout ce qui ne se lit pas vaut `Unknown` / `None` : le gouverneur l'ignore (jamais d'erreur bloquante).

### Types (`sy-types/src/system.rs`, exportés en TS)

```rust
enum ThermalMode  { Performance, Balanced /*défaut*/, Quiet, Auto }   // profil : app.thermal_mode
enum ThermalLevel { Nominal, Fair, Serious, Critical, Unknown }
enum PowerSource  { Ac, Battery, Unknown }
struct SystemSample { thermal: ThermalLevel, cpu_load: Option<f32> /*0–100*/, power: PowerSource,
                      battery_percent: Option<f32>, logical_cores: Option<u32> }
enum Regime { Full, Reduced, Minimal, Paused }            // ordonné
struct LocalHints { num_thread: Option<u32>, num_ctx: Option<u32> }   // Default = None/None
struct Throttle { max_concurrent_jobs: u8, local_llm_paused: bool, local: LocalHints, cooldown_ms: u64 }
struct ThermalStatus { mode, regime, throttle, sample: Option<SystemSample>,
                       cpu_load_smoothed: Option<f32>, reason: String, fan_speed_readable: bool /*toujours false*/ }
```

### Régimes → bridage

| Régime | jobs | LLM local | `num_thread` Ollama | `num_ctx` | pause entre jobs |
|---|---|---|---|---|---|
| `Full` | 1 | actif | défaut Ollama | défaut | 0 |
| `Reduced` | 1 | actif | max(2, cœurs/2) | 4096 | 2 s |
| `Minimal` | 1 | actif | max(1, cœurs/4) | 2048 | 10 s |
| `Paused` | 0 | **en pause** | max(1, cœurs/4) | 2048 | 30 s |

`max_concurrent_jobs` : le moteur n'exécute qu'**un** job à la fois (pas de parallélisme) ;
`0` = le worker ne démarre plus de job. Les appels API distants ne chauffent pas la
machine mais `Paused` arrête tout (OCR, conversions, etc. chauffent aussi).

### Cible par mode

Le CPU est en partie **auto-induit** (Ollama lui-même) : le CPU seul ne peut jamais
mettre en pause, sinon boucle pause → refroidit → reprise → chauffe. Seul l'état
thermique de l'OS peut mener à `Paused`.

| Mode | Nominal / Unknown | Fair | Serious | Critical | CPU lissé (bascule de Schmitt) |
|---|---|---|---|---|---|
| Performance | Full | Full | Full | **Paused** | ignoré |
| Balanced | Full | Full | Minimal | Paused | ≥ 85 % → au moins Reduced (relâché < 65 %) |
| Quiet | Reduced (plancher) | Minimal | Paused | Paused | ≥ 60 % → au moins Minimal (relâché < 40 %) |
| Auto | secteur : Balanced ; batterie : Quiet ; batterie ≤ 20 % : Paused |

Lissage CPU : moyenne mobile exponentielle, α = 0,3 par échantillon.

### Hystérésis et délai minimal (anti-oscillation)

* **Montée immédiate** : si la cible est plus sévère que le régime courant, on y passe
  au premier échantillon.
* **Descente lente** : la cible plus douce doit tenir **en continu** `CALM_MS = 60 s`
  ET le régime courant doit avoir duré `MIN_DWELL_MS = 120 s` ; on descend alors
  d'**un seul cran**, ce qui relance les deux délais.
* Les seuils CPU ont un écart de 20 points entre armement et relâchement.
* **Changement de mode** par l'utilisateur : appliqué immédiatement dans les deux sens.
* Échantillonnage : toutes les 5 s sur secteur, 15 s sur batterie.

### Intégration moteur (`sy-engine/src/thermal.rs`)

* `Engine` porte un `Arc<Thermal>` (gouverneur + sonde derrière des `Mutex`). Par défaut
  la sonde est `NullProbe` (tout `Unknown`) : **aucun test ne dépend de la machine**.
* `Engine::spawn_thermal(probe)` (appelé par l'app et `sy daemon`, pas par `spawn_daemon`)
  lance le fil d'échantillonnage ; `Engine::thermal_tick_at(now_ms)` fait un pas (tests :
  `SimulatedProbe` + horloge injectée).
* Pause **thermique** du LLM local : en mémoire, jamais persistée, distincte de la pause
  utilisateur ; fusionnée dans `paused_providers()` (fournisseurs `kind = local`). L'appel en
  cours se termine, le suivant attend. Jamais de bascule silencieuse vers le cloud. À la
  reprise, les jobs `Paused` sont remis en file.
* Ollama reçoit `LlmRequest.local` (`num_thread`, `num_ctx`) ajoutés à `options` si présents.
* Le worker du daemon applique `cooldown_ms` après chaque **pas** de traitement (un job à plusieurs
  étapes attend donc plusieurs fois : bridage volontairement plus fort) et ne démarre aucun job si
  `max_concurrent_jobs = 0`.
* Porte thermique : les étapes LLM (Route, Classify, Distill) refusent d'entrer tant que le LLM local
  est en pause thermique (`SyError::Paused`), même sans routage explicite, pour qu'aucune politique
  (`LocalFirst`…) ne bascule vers le cloud pendant la pause.
* Limite connue : à la reprise thermique, tous les jobs `Paused` sont remis en file ; ceux qu'une pause
  utilisateur retient y retournent aussitôt (bruit d'événements, pas d'effet sur le résultat).
* `Event::SystemChanged { status }` : émis seulement si le régime ou le mode change.
* API : `thermal_status()`, `set_thermal_mode(mode)` (persiste `app.thermal_mode`).
* IPC : `thermal_status`, `set_thermal_mode`.

### Recette manuelle (tray, Lot E2)

À faire à la main (l'app Tauri n'est pas testée par la CI). Logique couverte par `cargo test -p sy-engine tray`.

**macOS**
1. Au repos, la barre de menus affiche `⟡` (sans nombre).
2. Déposer 3 fichiers : le titre passe à `⟡ 3` (puis décroît) et le glyphe alterne discrètement (⟡ ◇ ⟡ ◆, ~0,7 s) tant que des jobs tournent ; l'animation s'arrête à `⟡` au repos.
3. Le menu liste les jobs en cours avec leur étape (5 max, puis « … et N autres »), les tokens du jour (ex. `12,3 k`) et le dernier résultat (terminé / à revoir / échec + titre).
4. Sous-menu « Thermique » : choisir Silencieux ; la coche suit et `sy thermal` affiche le mode `quiet`. Refaire avec Performance, Équilibré, Auto. Le régime actuel est affiché (désactivé) dans le sous-menu.
5. Pause globale : cocher ; un nouveau job s'arrête après masquage (`sy status`), la case reste cochée. Décocher : reprise.
6. Pause par fournisseur : cocher un fournisseur ; il n'est plus choisi (`sy status`) ; la raccourci ⌘⇧P reste synchronisé avec la case « Pause globale ».
7. État thermique réel : lancer une charge CPU (ex. `yes > /dev/null` ×N) en mode Silencieux et vérifier avec `sy thermal` que le régime monte (Reduced puis Minimal) et que le menu l'indique après quelques secondes.
8. Mode Auto, débrancher le secteur : le régime passe à Reduced (batterie → Quiet) ; rebrancher : retour progressif (délais d'hystérésis de ce document).
9. Aucune activité CPU au repos : le fil du tray reste bloqué (pas de rafraîchissement sans événement).

**Windows / Linux**
1. Pas de titre dans la zone de notification : survoler l'icône affiche l'info-bulle (jobs actifs, tokens du jour, mode et régime, pause globale, dernier résultat).
2. Le menu contient les mêmes entrées ; vérifier modes, pauses et Quitter. Linux : certains environnements (GNOME sans extension AppIndicator) n'affichent pas le tray.

---

## 19. Interface Liquid Glass

> Regroupe et finalise les travaux des brouillons **#17** (audit & spécification) et **#18** (fondations matériaux & fenêtre macOS) sur l'architecture courante de Synapse (Vagues 1–4, Cortex 3D Option A).

### Principes directeurs

1. **Opt-in strict (désactivé par défaut)** : le thème **Obsidienne** reste le thème par défaut au premier démarrage. L'utilisateur active Liquid Glass à volonté depuis **Réglages → Apparence → Liquid Glass (Apple)** (ou via `⌘K` → *Activer Liquid Glass*).
   - Clé `localStorage` : `sy.liquid_glass` (`false` par défaut).
   - Attribut racine : `html[data-material="liquid-glass"]` (absent lorsque désactivé → zéro impact CSS/GPU).
2. **Hiérarchie optique « Verre Fumé Obsidienne »** (sombre, Apple Pro / visionOS dark) :
   - **Niveau 0 (Canvas)** : obsidienne profonde `#040507`, faisceaux diagonaux de lumière (`body::before`) que les dalles réfractent, grain fractal SVG inline à 1,4 % ([Grain.tsx](../app/ui/src/components/Grain.tsx)). Le fond ASCII reste masqué sous le texte (`MASKED` / `MASKED_TEXT`) pour la lisibilité ; ses couleurs suivent `data-material` en direct.
   - **Niveau 1 (Dalles de verre fumé)** : barre latérale, barre d'outils, panneaux, cartes, palette `⌘K`, tiroirs, toasts, dock & inspecteur Cortex, composeur de Recherche. Masse sombre absorbante (`blur(26px) saturate(175%) brightness(0.85)` + teinte noire basse opacité).
   - **Biseau cristal 1 px directionnel** : `border: 1px solid transparent` + double couche `padding-box` / `border-box` (arête spéculaire haut-gauche → côtés sombres → rebond bas-droite), ménisque supérieur, densité d'ombre interne basse et ombre portée nette.
   - **`.content` transparent** : plus de voile intermédiaire ni de *Backdrop Root* Chromium (`overflow` + `border-radius`) ; chaque dalle floute directement le canvas.
   - ⚠️ CSS : dans un `background:` multi-couches, une couleur brute n'est valide que sur la **dernière** couche ; les couches intermédiaires utilisent `linear-gradient(c, c) padding-box`.
3. **Contrôles « titane fumé »** :
   - Bouton principal en cristal titane fumé (fini le bleu vif), segmentés et champs en puits d'onyx encastrés, interrupteur actif en améthyste fumée lumineuse.
4. **Intégration fenêtre macOS (Tauri v2)** :
   - `titleBarStyle: "Overlay"`, `hiddenTitle: true`, `transparent: true`, `windowEffects: { effects: ["sidebar"], state: "followsWindowActiveState" }`, `data-tauri-drag-region` + permission `core:window:allow-start-dragging`.
   - Détection plateforme sans IPC ([platform.ts](../app/ui/src/platform.ts)) : décalage `padding-left: 84px` sous Tauri macOS pour les feux de signalisation.
5. **Accessibilité** :
   - Respect automatique de `prefers-reduced-transparency: reduce` (surfaces opaques, flou et grain désactivés) et `prefers-reduced-motion: reduce`.

---

## 20. Décisions d'architecture (ADR)

### ADR 0001 — Tauri 2 pour le shell desktop

**Statut** : accepté (v0.1). **Contexte** : app installable sur 3 OS, surface d'attaque minimale.
**Décision** : Tauri 2 (webview native, capabilities, CSP, bundler intégré) plutôt qu'Electron (≈150 Mo, Node complet dans le process).
**Conséquences** : binaire léger ; Linux nécessite WebKitGTK ; Tauri tire `reqwest`/`hyper` seulement pour Android/iOS — `deny.toml` restreint l'analyse aux cibles desktop.

### ADR 0002 — Cœur Rust natif, `kb` Python non embarqué

**Décision** : cœur en crates Rust ; le pipeline Python `kb/` reste indépendant (il peut devenir client via `sy text` / `sy add`). Pas de sidecar PyInstaller.
**Conséquences** : un seul binaire signé ; frontières vérifiées à la compilation ; la logique de `kb/vaultlib.py` a été portée dans `sy-vault::render` (mêmes règles d'ajout daté / anti-doublon).

### ADR 0003 — Cœur synchrone + threads (écart à l'architecture)

**Contexte** : l'architecture proposait `async_trait` + tokio.
**Décision** : cœur synchrone (std threads, `ureq`), un worker séquentiel. Les appels LLM sont exécutés dans un thread et rendus annulables via `run_cancellable` (la pause coupe un appel en < 1 s, testé).
**Pourquoi** : moins de dépendances (pas de tokio/hyper dans le cœur → `deny.toml` peut bannir `hyper`/`reqwest`), code plus lisible pour les agents. Le débit est limité par le LLM, pas par l'IO.
**Revoir si** : besoin de plusieurs appels LLM en parallèle (ajouter N workers, la file SQLite le permet déjà).

### ADR 0004 — Types TypeScript générés par ts-rs (écart : tauri-specta)

**Décision** : les types de domaine (`sy-types`, `Status`) sont générés par `ts-rs` (`just gen-bindings`) dans `app/ui/src/ipc/generated`. Les signatures de commandes restent écrites à la main dans `api.ts` (une ligne par commande).
**Pourquoi** : tauri-specta v2 était en RC ; ts-rs est stable et ne dépend pas de Tauri. Les `u64` sont exposés en `number` (post-traitement) — valeurs < 2^53.

### ADR 0005 — Plugins : wasmi sans import (écart : wasmtime + WASI)

**Décision** : interpréteur `wasmi` (pur Rust), **aucun import** autorisé (pas même WASI), carburant + mémoire bornés, ABI texte → texte.
**Pourquoi** : sandbox par construction plus forte que WASI sans réseau ; wasmtime ajoute ~10 Mo et un JIT. Les performances suffisent pour des transformations de texte.
**Revoir si** : plugins lourds (OCR, embeddings) → wasmtime avec une API hôte explicite.

### ADR 0006 — Empreinte SHA-256 plutôt que mtime pour les conflits

**Décision** : chaque `WritePlan` porte `base` = SHA-256 des fichiers ciblés au moment de la planification ; `sy-vault` refuse d'appliquer si le disque diffère (`Conflict` → replanification + revue). L'annulation vérifie aussi l'empreinte de ce qui a été écrit.
**Pourquoi** : les mtime sont peu fiables avec iCloud/Syncthing/Obsidian Sync (horodatages réécrits, résolution FAT).

### ADR 0007 — `git push` des coffres : seule sortie réseau hors `sy-llm`, opt-in

**Contexte** : le pipeline Python poussait les coffres vers GitHub toutes les heures (`hooks/git_backup_vaults.sh`). Le lot F remplace ce script par `sy backup`, alors que le principe P1 réserve tout le réseau à `sy-llm`.
**Décision** : `sy-agents::git::sync_remote` lance `git pull --rebase --autostash` puis `git push` vers `origin`, dans le bac à sable des sous-process (`GIT_TERMINAL_PROMPT=0`, SSH en `BatchMode`, liste blanche de sous-commandes, jamais `--force`, rebase abandonné en cas de conflit). Elle n'est appelée que pour un coffre `git_push = true` (qui exige `git_backup = true`) et peut être coupée par `sy backup --no-push`. Chaque synchronisation est inscrite dans l'audit réseau (`sy audit`, fournisseur `git`). `snapshot` et `backup` restent sans réseau (le helper local refuse `push`/`fetch`/`pull`/`clone`/`remote`/`submodule`).
**Pourquoi** : la destination est le dépôt de l'utilisateur lui-même, choisi par lui ; aucun contenu ne part vers un tiers que l'utilisateur n'a pas configuré. Réimplémenter le protocole git dans `sy-llm` serait disproportionné.
**Conséquences** : désactivé par défaut (y compris après `sy import-kb-config`) ; à activer coffre par coffre. Le filtrage réseau de `sy-llm` (liste blanche d'hôtes) ne s'applique pas au sous-process git.

### ADR 0008 — PDF : réparation de xref + rasterisation `hayro` pour l'OCR

**Contexte** : deux bugs réels. (1) Un PDF scanné (image seule) renvoyait `NeedsTool("ocr")` et le moteur passait le PDF brut à tesseract, qui ne lit pas les PDF (« Pdf reading is not supported / Leptonica Error in pixRead ») : 208 jobs échoués. (2) Un PDF à table xref cassée (`Xref(Start)`, « invalid start value ») faisait échouer `pdf-extract` sans aucun repli (« PDF illisible »).
**Options** : `pdftoppm` / poppler (absent de la machine, dépendance système à installer) ; repli natif macOS (`sips` : 1re page seulement ; PDFKit : Swift/FFI, macOS seul) ; `pdfium-render` (bibliothèque dynamique à fournir, FFI) ; `mupdf` (C + AGPL, incompatible avec nos licences) ; `hayro` (Rust pur, `forbid(unsafe)`, Apache-2.0 OR MIT, analyseur tolérant aux xref cassées).
**Décision** : `hayro` dans `sy-ingest` (pur, en mémoire : `pdf::PdfRaster`). Le texte direct (`pdf-extract`) passe d'abord, puis une **réparation de xref** bornée (`pdf::repair_xref` : un scan linéaire des `N G obj`, catalogue retrouvé par `/Type /Catalog`, nouvelle xref classique + trailer ajoutés en fin de fichier), puis, si le texte reste vide ou le PDF illisible mais ouvrable par hayro, `NeedsTool("ocr")`. Le moteur rasterise chaque page depuis l'artefact `raw` (échelle 2, côté max 3500 px), `sy-agents::tools::ocr_image` lance tesseract image par image (`fra+eng` si l'app est en français et `fra` installé). Un PDF n'est plus jamais passé à tesseract.
**Conséquences** : binaire un peu plus gros (hayro, vello_cpu, image) ; rendu moins complet que poppler mais suffisant pour des scans ; OCR borné (`sy_ingest::pdf::limits` : 200 pages, 20 min par document, 120 s par page) avec troncature signalée dans les métadonnées ; pages en échec notées `[page N : OCR impossible]` sans faire échouer le document ; tesseract absent ⇒ job `Skipped` avec la commande d'installation (`sy retry --failed` pour relancer). Les PDF dont les objets sont tous compressés (`ObjStm`) ne sont pas réparables : ils passent directement par l'OCR rasterisé. `sy doctor` diagnostique tesseract, les données `fra` et la rasterisation.

### ADR 0009 — Mises à jour : réseau dans `sy-llm`, signature minisign, installeur remis à l'OS

**Contexte** : T-003 demande des mises à jour en un clic. Le plugin `tauri-plugin-updater` embarque son propre client HTTP (`reqwest`), refusé par `deny.toml` : le principe P1 réserve tout le réseau à `sy-llm`.
**Options** : (a) autoriser `tauri-plugin-updater` par exception ; (b) faire passer la vérification et le téléchargement par le client gardé de `sy-llm`, vérifier la signature nous-mêmes et confier l'installeur à l'OS.
**Décision** : (b). `sy-llm::update` interroge un manifeste unique figé à la compilation (`…/releases/latest/download/latest.json`), HTTPS seul, liste blanche fixe (`github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`) revérifiée à chaque redirection (5 au plus), DNS filtré, tailles plafonnées, chaque requête inscrite dans l'audit (`provider = "updater"`). L'installeur n'est rendu qu'après vérification **minisign** avec la clé publique embarquée (`crates/sy-llm/update.pub`) ; clé absente ⇒ installation refusée. `sy-agents::installer` le dépose dans `~/Downloads` (nom strictement contrôlé, écriture atomique) et l'ouvre (`open`, `xdg-open`, `explorer.exe`) ; l'app se ferme. Le front n'a que trois commandes IPC (`check_for_update`, `install_update`, `set_auto_updates`) et ne fournit jamais d'URL ; aucune permission `updater:` ni plugin updater (contrôlé par `check-boundaries.sh`).
**Conséquences** : opt-in (`app.updates = false` par défaut, aucune requête sans lui ; « Vérifier maintenant » reste une action explicite), au plus une vérification automatique toutes les 12 h (`meta` SQLite), jamais bloquante hors ligne. L'utilisateur termine l'installation dans l'installeur de son OS (glisser le `.app`, assistant `.msi`) plutôt qu'un remplacement silencieux. `synapse-release.yml` signe les installeurs (`tauri signer sign`, secrets `TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]`) et publie `latest.json` ; sans clé, la release n'a pas de manifeste et l'app reste en mise à jour manuelle. Procédure : `docs/RELEASE.md`.

---

## 21. Garanties de sécurité

### Signaler une vulnérabilité
Ouvrir un *security advisory* privé sur le dépôt GitHub (pas d'issue publique). Réponse visée sous 7 jours.

### Garanties et où elles sont appliquées

| Garantie | Mécanisme | Preuve automatisée |
|---|---|---|
| Le client HTTP contrôle les connexions de Synapse | Liste blanche fournisseur+hôte+port+schéma, HTTPS hors boucle locale, aucune redirection, DNS filtré et aucun proxy implicite. Voir les options réseau ci-dessous. | Tests de `sy-llm` pour les hôtes déclarés et les redirections. Test du parcours local dans `sy-cli/tests/zero_network.rs`. |
| Pas de télémétrie ni ressource distante dans l'UI | CSP `connect-src ipc: http://ipc.localhost`, polices système, capabilities minimales (pas de http/shell/fs/updater) | `scripts/check-boundaries.sh` |
| Clés API protégées | Trousseau OS (`sy-secrets`), écriture seule depuis l'UI, `Secret` non affichable, profil refusé s'il contient une clé | `sy-secrets` tests, `sy-config` `rejects_secret_in_profile`, test CLI `secrets_never_echoed…` |
| Données sensibles non envoyées | Sensibilité par coffre/dossier/watcher ; `secret` ⇒ fournisseurs locaux uniquement ; dossiers secrets jamais proposés à un LLM cloud ; masquage (clés, IBAN, registre national, JWT, clés privées, cartes Luhn, entropie, motifs utilisateur) ; aperçu exact du prompt | `sy-engine` `secret_vault_never_goes_to_cloud`, `secrets_are_masked_before_sending`, `deterministic_rule_auto_applies_without_llm` |
| Document piégé (prompt injection) | Prompt système « donnée, jamais instruction » ; sortie JSON validée (enum de dossiers, longueurs, chemins relatifs) ; jamais exécutée ; chemins construits par le code ; liens filtrés sur notes existantes | `prompt_injection_cannot_escape_vault`, `sy-types` distill tests |
| Intégrité des coffres | `sy-vault` seul écrivain : jail canonicalisé (symlinks, `..`, absolus, UNC, noms Windows), dossiers autorisés, plan tout-ou-rien, écriture atomique, verrou, empreinte anti-conflit, jamais d'écrasement, `sy_lock`, undo, snapshot git optionnel | `sy-vault/tests/security.rs` + unitaires |
| Chemins protégés des agents CLI | `sandbox-exec` sur macOS ou Bubblewrap avec namespaces sur Linux. Le lancement exige un mécanisme disponible. Les chemins masqués comprennent les coffres configurés, les répertoires de Synapse et certains répertoires de clés. | Tests de délai et d'environnement dans `sy-agents` |
| Archives brutes et sauvegarde distante | Le routage choisit le coffre avant l'archivage. Un transfert vers un coffre moins sensible est refusé. Le dossier d'archives doit fournir le niveau de protection requis. Un coffre avec un périmètre marqué `secret` est éligible à la sauvegarde Git locale uniquement. | `cross_vault_archive_cannot_lower_source_sensitivity` |
| Plugins sans pouvoir | WASM sans aucun import, carburant et mémoire bornés | `sy-plugins` tests |
| Fichiers hostiles | Tailles max, bombes zip, PDF malformés isolés, pas d'entités XML externes, HTML sans scripts ni téléchargement | `sy-ingest` tests |
| XSS dans la webview | Aucun HTML interprété (texte en `<pre>`), interdiction de `dangerouslySetInnerHTML`/`innerHTML`/`eval` | `scripts/check-boundaries.sh` |
| Supply chain | Lockfiles, `cargo deny` (bans, licences, sources), `cargo audit`, `npm audit`, `unsafe` interdit | CI |

### Limites assumées
- Les fournisseurs agents CLI peuvent joindre leur propre réseau. Le confinement masque les chemins déclarés par Synapse. Les autres ressources accessibles au compte peuvent rester accessibles à l'agent. Les fournisseurs locaux et API restent disponibles sous Windows.
- La capture d'URL permet de joindre un hôte HTTPS public lorsqu'elle est activée. La sauvegarde Git distante contacte le remote `origin` choisi pour le coffre si l'utilisateur a activé le push et que le périmètre du coffre le permet.
- Les versions antérieures ont pu archiver des originaux avant le routage. Pour un coffre déjà synchronisé, vérifier les archives existantes et l'historique du remote avant de réactiver le push.
- Le masquage est heuristique : marque les dossiers vraiment sensibles en `secret`.
- Un fournisseur cloud reçoit le texte masqué du document (c'est le principe) : vérifie sa politique de rétention.
- Le catalogue de titres de notes (hors dossiers secrets) est envoyé au LLM pour proposer des liens.
- Les binaires non signés déclenchent les avertissements de l'OS tant que la signature n'est pas configurée.

### Modèle de menace
Voir [§8.6](#86-modèle-de-menace-résumé).
