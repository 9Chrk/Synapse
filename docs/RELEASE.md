# Préparer et vérifier la version 1.0.0 de Synapse

La branche d’intégration permet de tester une candidate. Le tag `sy-v1.0.0`, la publication GitHub et la soumission aux gestionnaires de paquets sont des opérations distinctes. La création d’une archive locale n’en déclenche aucune.

## Vérification avant partage

Sur la révision à livrer, lancer `Synapse CI` sur GitHub Actions et contrôler les tests de macOS, Windows et Linux. Sur le poste, exécuter également les commandes suivantes.

```bash
just setup
just ci
just audit
npm --prefix app/ui run build
just audit-ui
just audit-ui --macos --stress
just audit-ui --journeys
just audit-ui --offline
just audit-ui --cortex --macos
scripts/check-release-version.sh sy-v1.0.0
sh scripts/release-notes.sh sy-v1.0.0
```

Les commandes `audit-ui` demandent `agent-browser`. Elles démarrent un serveur local éphémère et un navigateur headless dédié. Elles contrôlent les états vides, les grands volumes, les erreurs, les thèmes, les raccourcis, le démarrage et le graphe. Le backend est simulé. Pour le repli Linux et les limites de la compilation Windows croisée, voir [CI locale](ci-locale.md).

Le contrôle `--cortex` demande WebGL 2. Il mesure les images réellement soumises pendant la rotation et le zoom. Il vérifie aussi le défilement, l’absence de rendu hors champ et la réduction des animations. La cadence dépend de la machine. Le parcours `--journeys` teste le passage à la carte 2D et le retour en 3D.

### Préparer une découverte hors ligne

`just demo-kit` utilise Python 3 et les outils de l’audit d’interface. Il assemble `Synapse-decouverte.zip` dans un dossier neuf de `target/synapse-v1/`. La liste des fichiers autorisés comprend uniquement `LIRE-MOI.txt`, `Synapse-demo.html` et `Synapse-visite.html`. Le parcours hors ligne et les 68 captures de démonstration doivent réussir avant la création du ZIP. Cette version de découverte utilise des exemples et ne contient aucun exécutable de bureau.

### Relire les avis de dépendances

Sur la candidate du 20 décembre, l’audit npm ne signale aucune vulnérabilité. L’audit Rust conserve huit avis de maintenance et un avis sur la sûreté de `glib 0.18.5`. La pile GTK de Tauri sous Linux dépend de cette version. [RustSec RUSTSEC-2024-0429](https://rustsec.org/advisories/RUSTSEC-2024-0429.html) concerne `VariantStrIter` et indique une correction à partir de `0.20.0`.

Avant diffusion, relancer `just audit` avec la base d’avis à jour. Pour retrouver les dépendances Linux, utiliser la commande suivante.

```bash
cargo tree --locked -p synapse-app --target x86_64-unknown-linux-gnu -e normal -i glib@0.18.5
```

La recherche dans les sources de Synapse et des dépendances parentes n’a identifié aucun appel explicite à `array_iter_str` ni aucun usage explicite de `VariantStrIter`. Ce constat ne couvre pas le code généré et ne permet pas d’exclure tout appel indirect. Réévaluer l’avis avec la prochaine pile GTK compatible, puis rejouer les essais Linux.

### Vérifier les paquets Linux et Windows sans publier

Depuis la branche de la candidate déjà poussée, lancer la CI de test avec son option de construction.

```bash
gh workflow run synapse-ci.yml --ref "$(git branch --show-current)" -f packages=true
```

Pour reprendre une vérification sur un seul système après correction, ajouter `-f platform=linux`, `-f platform=windows` ou `-f platform=macos`. Cette exécution laisse les autres plateformes terminer. La valeur par défaut `all` inclut les contrôles communs de qualité, des types et des dépendances.

Sur chaque environnement natif, la CI extrait les paquets produits par cette compilation, contrôle l’architecture et les ressources puis lance la CLI depuis le dossier extrait. Pour reprendre uniquement cette étape sur ses propres paquets, utiliser `python3 -B scripts/check_native_packages.py linux` ou `python -B scripts/check_native_packages.py windows`. Les paquets de test restent sur le runner. L’essai des signatures et des installeurs destinés au public relève du workflow de diffusion.

Sur les trois systèmes, le contrôle lance `sy doctor --bundle` dans un profil temporaire sans définir `SY_PRESETS`. La CLI doit retrouver le dossier livré avec l’application. Une copie isolée de `sy` doit ensuite fonctionner avec les données intégrées au binaire, même si les sources de compilation sont encore accessibles. Pour tester ces deux cas séparément du reste du paquet, lancer `node scripts/test-bundled-cli.mjs "/chemin/vers/sy" --presets "/chemin/vers/les/ressources/presets"` avec le binaire de distribution.

Sous Linux, l’option `--window` ouvre aussi l’application du paquet Debian dans un écran virtuel Xvfb et une session D-Bus distincte. Un profil neuf et un trousseau en mémoire isolent l’essai. WebKitGTK doit conserver un chemin avec des espaces et un accent après un aller-retour dans le questionnaire. Le dossier ne doit apparaître qu’à la validation finale. Le scénario sélectionne **Cours / études** et **Pas d’IA**, conserve la revue humaine par défaut et laisse le champ de surveillance vide. Une fois la fenêtre fermée, la CLI du même paquet valide le profil enregistré et confirme qu’aucun hôte réseau n’est autorisé.

Pour rejouer cet essai sur Ubuntu, utiliser Python 3.11 ou ultérieur et installer `python3-selenium xvfb xauth dbus-daemon` avec `apt-get install --no-install-recommends`. Ajouter le pilote `webkitgtk-webdriver` (Ubuntu 26.04) ou `webkit2gtk-driver` (Ubuntu 24.04). Lancer ensuite `python3 -B scripts/check_native_packages.py linux --window`.

### Essayer une archive macOS locale

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
just mac-candidate
```

La commande compile les deux architectures, prépare `sy` pour chaque cible, assemble le bundle universel, signe une copie localement et crée un ZIP avec sa somme SHA-256 sous `target/synapse-v1/candidat.*/`. Elle extrait le ZIP et contrôle les deux exécutables, l’icône, les ressources et la version. Elle lance ensuite la CLI extraite dans un profil temporaire, avec trousseau en mémoire. Sur Apple Silicon, si Rosetta est déjà installé, le même essai s’exécute en mode Intel.

Cette signature locale ne certifie pas l’identité de l’éditeur. Pour un autre Mac, attendre l’installeur signé et notarié. Conserver les protections du système actives.

### Essai fonctionnel sur machine vierge

1. Installer le paquet du système, ouvrir Synapse et terminer le questionnaire. Utiliser un dossier vide, **Pas d’IA**, **Je valide tout** et aucun dossier surveillé.
2. Déposer un petit Markdown de démonstration. Dans **À réviser**, vérifier la destination et le contenu avant validation. Retrouver la note après fermeture et réouverture.
3. Vérifier l’annulation dans **Historique**, puis la gestion de la copie brute. Contrôler que le document d’origine est intact et qu’aucun appel inattendu n’apparaît dans **Réglages → Sécurité**.
4. Essayer aussi le refus, la mise en pause et la reprise, la visite au clavier, le thème clair et l’anglais. Vérifier les notifications et le menu natif de la plateforme.
5. Contrôler la CLI réellement installée avec `just test-bundled-cli "/chemin/vers/sy"`. Les dossiers d’essai et les noms de fichiers comportent des espaces et des accents.

## Identités nécessaires pour la diffusion

Le détenteur des certificats configure ces éléments dans les secrets de GitHub Actions. Aucun secret ne doit être copié dans un ticket, un journal de build, le dépôt ou un coffre.

- **Mises à jour**. Pour une première diffusion seulement, générer et sauvegarder une paire minisign protégée à l’aide de `app/ui/node_modules/.bin/tauri signer generate -w ~/.tauri/synapse.key`. Conserver la partie privée hors du projet. Ajouter uniquement la ligne publique de `synapse.key.pub` dans `crates/sy-llm/update.pub` via une PR. Configurer `TAURI_SIGNING_PRIVATE_KEY` et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Conserver la même clé pour les installations existantes.
- **macOS**. Configurer le certificat Developer ID Application au format P12 encodé en base64, son mot de passe et son identité via `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD` et `APPLE_SIGNING_IDENTITY`. La notarisation utilise `APPLE_ID`, `APPLE_PASSWORD` et `APPLE_TEAM_ID`. Le workflow vérifie le ticket agrafé à l’application et l’évaluation de Gatekeeper.
- **Windows**. Configurer le PFX de signature de code en base64 dans `WINDOWS_CERTIFICATE` et sa phrase secrète dans `WINDOWS_CERTIFICATE_PASSWORD`. Le runner GitHub Windows vérifie l’identité Authenticode et l’horodatage de la CLI, de l’application et du MSI.

La clé publique doit être présente avant compilation. L’absence d’une identité nécessaire interrompt la diffusion. Sans clé de mise à jour embarquée, les builds de développement permettent de consulter une version et refusent de l’installer depuis Synapse.

## Du tag au brouillon GitHub

Aligner le workspace Cargo, le verrou Cargo, `tauri.conf.json`, `app/ui/package.json` et son verrou npm. Dater la section `## [1.0.0]` du [journal](../CHANGELOG.md). Une fois les contrôles et la décision de publication acquis, le responsable de version crée le tag sur le commit validé.

```bash
git tag -a sy-v1.0.0 -m "Synapse 1.0.0"
git push origin sy-v1.0.0
```

```mermaid
flowchart TD
  T["Tag validé et clé publique embarquée"] --> B["Compilation native sur trois systèmes"]
  B --> C["Extraction des paquets et essai de la CLI embarquée"]
  C --> A["Cinq installeurs et trois archives CLI"]
  A --> S["Trois inventaires CycloneDX"]
  S --> M["Signatures des installeurs et de latest.json"]
  M --> H["SHA256SUMS puis sa signature"]
  H --> V["Vérification hors ligne avec la clé embarquée"]
  V --> P["Manifestes Homebrew et Winget"]
  V --> D["Brouillon GitHub"]
  D --> R["Téléchargement de contrôle et nouvelle vérification"]
  R --> J["Relecture et décision de publication"]
```

Le workflow `synapse-release.yml` ne donne le droit d’écrire sur GitHub qu’au dernier job. Il publie un **brouillon** une fois les fichiers réunis et vérifiés. Si la relecture du dépôt échoue, garder le brouillon privé et examiner la cause. Les paquets macOS, MSI et AppImage ont chacun une signature détachée. Le manifeste signé couvre la version et les quatre cibles, dont deux pour le DMG universel. Le fichier `SHA256SUMS` couvre les autres fichiers distribués, y compris les archives CLI et les signatures précédentes. Seuls la liste des sommes et sa propre signature sont exclus de ce calcul.

Pour vérifier les fichiers téléchargés depuis la révision correspondante, placer uniquement les pièces jointes du brouillon dans un répertoire vide, sans les archives automatiques de code source.

```bash
sh scripts/check-release-assets.sh ./distribution sy-v1.0.0 --signed
```

Ce contrôle exige les noms et versions attendus, les sommes, les inventaires de l’application, de la CLI et du front, les archives et les signatures. `verify_release` réutilise le vérificateur de Synapse. Le mode sans `--signed` est réservé aux assemblages de développement sans manifeste. `sh scripts/test-release-scripts.sh` teste les cas d’échec hors ligne.

## Après la validation du brouillon

- Publier la version seulement après les essais natifs. Les installations qui ont activé les vérifications périodiques pourront proposer la mise à jour. L’utilisateur décide de lancer l’installeur.
- Récupérer l’artefact `distribution-manifests` de la même exécution. Pour Homebrew, relire et tester `homebrew/synapse.rb` puis le soumettre dans `Casks/` du tap `9Chrk/homebrew-tap`. Pour Winget, vérifier les fichiers de `winget/` avec `winget validate` et les soumettre dans `manifests/9/9Chrk/Synapse/1.0.0/` de `microsoft/winget-pkgs`.
- Vérifier le téléchargement, l’installation et la mise à jour depuis chaque canal avant d’annoncer sa disponibilité. En cas d’incident de distribution, retirer le canal concerné, conserver les preuves de build et publier un correctif avec un numéro supérieur.
