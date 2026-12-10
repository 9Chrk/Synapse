# Journal des modifications

Toutes les évolutions notables de Synapse sont consignées ici.

Le format suit [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et le projet respecte le [versionnage sémantique](https://semver.org/lang/fr/).

## [Non publié]

### Ajouté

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
