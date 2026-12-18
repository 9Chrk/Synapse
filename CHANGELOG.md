# Journal des modifications

Toutes les évolutions notables de Synapse sont consignées ici.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet respecte le [versionnage sémantique](https://semver.org/lang/fr/).

## [Non publié]

## [1.0.0] — Candidate en cours de vérification

### Ajouté

- **Toute l'interface en anglais (T-025)** : chaque écran, le glossaire `?`, les états vides, la visite guidée, « Comment ça marche », le questionnaire de démarrage, les notifications et les toasts suivent **Réglages › Langue de l'interface** ; dates, heures et nombres dans la locale choisie. Un test parcourt l'app en anglais et échoue au moindre texte français. Le contenu produit par le moteur (presets, questions, messages de `sy`) reste en français.
- **Aide et visite guidée à jour (T-022)** : bulles `?` pour le serveur MCP, la consolidation, la synchro Git, la revue en lot, la CLI `sy`, la recherche hybride et les mises à jour ; étapes « Comment ça marche » et visite guidée correspondantes ; état vide expliqué pour les plugins. Un test vérifie que chaque étape de la visite vise un élément réel. `just captures` régénère les captures du README depuis le mode démo, en headless.
- **Filet de sécurité avant la V1 (T-023)** : scénario de bout en bout via `sy` (agent-brain, ingestion, capture, revue, recherche, MCP, consolidation, undo, sauvegarde partagée entre deux machines) avec un modèle local simulé ; corpus adversarial sur la conversion, le profil et le serveur MCP (aucun panic).
- **Outillage de release (T-024)** : notes de version tirées du CHANGELOG, Cask Homebrew et manifeste Winget générés à chaque release, contrôle automatique des assets et des sommes avant publication.
- **Interface FR / EN (T-021)** : dictionnaires typés (`app/ui/src/i18n/`, parité des clés vérifiée par TypeScript et par test), sélecteur **Réglages › Langue de l'interface** appliqué sans redémarrage (`profile.app.language`). Coquille, navigation, Palette et mises à jour traduits ; les autres écrans suivront (T-025). Raccourcis `⌘` / `Ctrl+` et exemples de chemins adaptés à l'OS.
- **Accessibilité (T-019)** : hook `useFocusTrap` (tiroir de note : Tab bouclé, Échap, focus rendu), aide-mémoire des raccourcis par la touche `?` (groupe « Raccourcis globaux » de la Palette), audit automatisé de chaque écran (contrôles nommés, champs étiquetés, images avec `alt`) et test de contraste WCAG AA des jetons ; étiquette ajoutée au sélecteur « Politique IA » des coffres.
- **Mises à jour signées (opt-in)** : `sy-llm::update` (manifeste figé, liste blanche GitHub revérifiée à chaque redirection, audit `updater`), signature minisign obligatoire (`crates/sy-llm/update.pub`), installeur déposé et ouvert par `sy-agents::installer`. Commandes IPC `check_for_update`, `install_update`, `set_auto_updates` ; vérification au démarrage au plus toutes les 12 h ; bandeau « Mettre à jour et relancer » et panneau **Réglages › Mises à jour**. `synapse-release.yml` signe les installeurs et publie `latest.json` (ADR 0009, `docs/RELEASE.md`).
- **CLI `sy` embarquée** : l’installeur contient le binaire `sy` (`externalBin`, `scripts/prepare-sidecar.sh`). Commandes IPC `cli_status` / `install_cli` (`sy_agents::cli_install`, sans shell) : lien atomique `~/.local/bin/sy` (copie vérifiée sous Windows), idempotent, qui ne remplace jamais un `sy` installé autrement ; ligne `PATH` prête à copier. Carte **CLI sy** dans Réglages et en fin d’onboarding.
- **Mode de recherche affiché** : `Engine::search_report` indique si la recherche a été hybride (FTS5 + embeddings locaux fusionnés par RRF) ou en plein texte seul ; affiché par `sy search` (« Mode : … »), `search_memory` (champ `mode`) et l’écran Recherche (pastille « Hybride » / « Plein texte »). Le modèle d’embeddings se règle dans **Modèles › Recherche sémantique** (commande IPC `set_embed_model`, nom validé).

### Modifié

- **Refonte de l’interface** — Navigation repliable, accueil avec suivi du traitement et révision directe, affichage clair ou sombre et réglage du fond ASCII. Les prismes mauves de Synapse sont conservés. Les commandes et les dialogues se parcourent au clavier.
- **Premier démarrage** — Parcours bilingue, choix explicite du coffre et du modèle API, validation du budget, reprise des réponses sur erreur et dossier surveillé facultatif. Le mode sans IA fonctionne sans clé.
- **Revue et réglages** — Vérification du plan affiché avant application, protection contre les doubles validations et détection des modifications concurrentes du profil TOML. Les grandes différences s’affichent par pages.
- **Développement** — Vite passe à la version 8.3.7. Le guide et les contrôles d’affichage utilisent des données de démonstration isolées.
- HTML imbriqué à l'excès (au-delà de 256 niveaux) : converti par retrait linéaire des balises au lieu de `html2text`, quadratique en profondeur (un fichier hostile bloquait le worker).
- Un TOML imbriqué à l'excès (profil, preset, pipeline, plugin, tarifs) est refusé avec une erreur claire au lieu de faire déborder la pile du processus.

- Windows / Linux : fenêtre opaque avec bordure et ombre natives (`tauri.windows.conf.json`, `tauri.linux.conf.json`) au lieu de la fenêtre transparente prévue pour l'effet macOS ; icône du tray en couleur (l'icône « template » noire était invisible sur une barre des tâches sombre).
- `app.updates` n'est plus « réservé » : il active la vérification automatique des mises à jour de l'app desktop (`sy doctor` et l'écran Audit le décrivent).
- `sy --json search` renvoie désormais un objet `{ query, mode, count, results }` (au lieu d’un tableau), aligné sur `search_memory`.

- **CI locale** `scripts/ci-local.sh` (`just ci-local`) : rejoue `synapse-ci.yml` sur le poste et dans un conteneur Linux (Docker / Colima), avec compilation croisée Windows, et publie les statuts `local-ci/*` sur la PR. Le workflow GitHub passe en déclenchement manuel.

## [0.1.0] — 2026-12-07

### Ajouté

- Application desktop Tauri 2 (macOS, Windows, Linux) et CLI `sy` pour l’ingestion locale vers des coffres Obsidian.
- Sélecteur natif OS de fichiers et de dossiers dans l’écran **Déposer** et dans **Sources** (`tauri-plugin-dialog`).
- Renommage libre des sources surveillées (`inbox`, nouvelles sources nommées d’après le dossier choisi).
- Détection automatique en 1 clic des modèles locaux (Ollama) et agents CLI dans **Modèles**, avec modèles recommandés pré-remplis pour les fournisseurs API.
- Publication du binaire CLI `sy` dans les releases GitHub aux côtés des installeurs desktop et de `SHA256SUMS`.

### Modifié

- **Accueil / Cortex** : retrait des trois boutons superflus de la barre du cortex (seul le sélecteur `Cortex | Graphe | Isolé` reste affiché).
- **Notifications** : les erreurs et blocages vont uniquement dans le tiroir latéral **Notifications** ; seuls les retours courts d’actions réussies s’affichent en toast éphémère.
- **Recherche** : exécution uniquement sur **Entrée** (ou clic sur envoyer) ; les boutons `tag:` et `folder:` insèrent le préfixe sans lancer la recherche.
- **À réviser & En cours** : barre de décision dédiée et aérée pour les plans d’écriture ; distinction clarifiée entre *Annuler* (interrompre le traitement) et *Purger l’archive* (suppression irréversible).
- **Aiguillage** : présentation lisible et repliable des règles par défaut (édition détaillée à la demande).
- **Réglages** : réorganisation en 3 blocs cohérents (*Apparence et interface*, *Configuration et prise en main*, *Avancé — Profil TOML* replié par défaut).

[0.1.0]: https://github.com/9Chrk/synapse/releases/tag/sy-v0.1.0
