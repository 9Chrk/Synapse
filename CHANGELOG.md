# Journal des modifications

Toutes les évolutions notables de Synapse sont consignées ici.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet respecte le [versionnage sémantique](https://semver.org/lang/fr/).

## [Non publié]

## [1.0.0] — Candidate en cours de vérification

### Ajouté

- **Démo hors ligne** — `just demo` crée un fichier HTML autonome qui permet de tester l’interface en français et en anglais avec des exemples. Un redémarrage rétablit l’état de départ.
- **Ressources de la CLI** — Les paquets Linux, Windows et macOS sont contrôlés après extraction. Un exemplaire isolé de `sy` utilise ses préréglages intégrés indépendamment du dossier de compilation.
- **Langue de l’interface (T-025)** — Le choix français ou anglais dans **Réglages** s’applique sans redémarrage à chaque écran, y compris au graphe, à l’aide, aux raccourcis et aux libellés accessibles. Les dates, heures et nombres suivent la langue choisie. Le contenu produit par le moteur, dont les messages de `sy`, peut rester en français.
- **Aide et visite guidée à jour (T-022)** : bulles `?` pour le serveur MCP, la consolidation, la synchro Git, la revue en lot, la CLI `sy`, la recherche hybride et les mises à jour ; étapes « Comment ça marche » et visite guidée correspondantes ; état vide expliqué pour les plugins. Un test vérifie que chaque étape de la visite vise un élément réel. `just captures` régénère les captures du README depuis le mode démo, en headless.
- **Filet de sécurité avant la V1 (T-023)** : scénario de bout en bout via `sy` (agent-brain, ingestion, capture, revue, recherche, MCP, consolidation, undo, sauvegarde partagée entre deux machines) avec un modèle local simulé ; corpus adversarial sur la conversion, le profil et le serveur MCP (aucun panic).
- **Distribution** — `just mac-candidate` crée et vérifie un ZIP universel macOS. Le contrôle des paquets Windows et Linux extrait les fichiers, vérifie les ressources et teste la CLI embarquée. Le workflow de diffusion vérifie aussi les inventaires et les signatures avant de préparer un brouillon GitHub.

- **Accessibilité (T-019)** : hook `useFocusTrap` (tiroir de note : Tab bouclé, Échap, focus rendu), aide-mémoire des raccourcis par la touche `?` (groupe « Raccourcis globaux » de la Palette), audit automatisé de chaque écran (contrôles nommés, champs étiquetés, images avec `alt`) et test de contraste WCAG AA des jetons ; étiquette ajoutée au sélecteur « Politique IA » des coffres.
- **Mises à jour** — Les redirections GitHub sont contrôlées à chaque saut. Le téléchargement vérifie la version choisie et les signatures, puis garde les fichiers homonymes intacts. Sur Linux, l’AppImage est enregistrée sans fermer Synapse. Sans clé publique, seule la consultation est possible.

- **CLI `sy` embarquée** — Une copie durable remplace le lien vers le montage temporaire de l’AppImage. Les binaires et liens personnels sont préservés. Windows affiche le dossier à ajouter au Path utilisateur.
- **Mode de recherche affiché** : `Engine::search_report` indique si la recherche a été hybride (FTS5 + embeddings locaux fusionnés par RRF) ou en plein texte seul ; affiché par `sy search` (« Mode : … »), `search_memory` (champ `mode`) et l’écran Recherche (pastille « Hybride » / « Plein texte »). Le modèle d’embeddings se règle dans **Modèles › Recherche sémantique** (commande IPC `set_embed_model`, nom validé).

### Modifié

- **Interface** — Synapse conserve son emblème mauve. L’accueil s’ouvre sur un grand réseau Cortex, suivi de l’ingestion en cours et de la revue. Le zoom, le recentrage et la pause ont des commandes dédiées. Le graphe s’arrête hors écran et reste navigable en 2D si WebGL est indisponible. Le détail des notes distingue les liens du coffre des regroupements visuels. La navigation se replie et la trame ASCII se règle dans les deux thèmes.
- **Revue et historique** — Une validation aboutie produit une seule confirmation avec annulation. Les lots présentent les destinations et vérifient les révisions avant toute décision, y compris les refus. En cas de conflit, l’éditeur conserve le brouillon. Une note renommée garde ses liens et sa nouvelle cible reste protégée par l’empreinte du contenu relu.
- **Réglages** — Un formulaire ancien ne peut plus écraser une édition plus récente du profil. Une modification de fournisseur conserve les contrôles de rattachement des identifiants.

- **Premier démarrage** — Parcours bilingue, choix explicite du coffre et du modèle API, validation du budget, reprise des réponses sur erreur et dossier surveillé facultatif. Le mode sans IA fonctionne sans clé.
- **Capture web et modèles** — La capture lit uniquement le contenu final d’une réponse HTTP 200. Une redirection d’un fournisseur est identifiée comme un refus dans le journal. Une redirection de la sonde Ollama ne valide plus la connexion.
- **Développement** — Vite passe à la version 8.3.7. Le guide et les contrôles d’affichage utilisent des données de démonstration isolées.
- HTML imbriqué à l'excès (au-delà de 256 niveaux) : converti par retrait linéaire des balises au lieu de `html2text`, quadratique en profondeur (un fichier hostile bloquait le worker).
- Un TOML imbriqué à l'excès (profil, preset, pipeline, plugin, tarifs) est refusé avec une erreur claire au lieu de faire déborder la pile du processus.

- Windows / Linux : fenêtre opaque avec bordure et ombre natives (`tauri.windows.conf.json`, `tauri.linux.conf.json`) au lieu de la fenêtre transparente prévue pour l'effet macOS ; icône du tray en couleur (l'icône « template » noire était invisible sur une barre des tâches sombre).
- `app.updates` n'est plus « réservé » : il active la vérification automatique des mises à jour de l'app desktop (`sy doctor` et l'écran Audit le décrivent).
- `sy --json search` renvoie désormais un objet `{ query, mode, count, results }` (au lieu d’un tableau), aligné sur `search_memory`.

- **CI** — La vérification GitHub est déclenchée à la demande. En cas de quota épuisé, `just ci-local` rejoue les contrôles sur le poste et dans un conteneur Linux. L’option `--report` ajoute les statuts à la PR.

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
