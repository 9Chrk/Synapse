# Publier une release signée

Les mises à jour de Synapse ne s'installent que si l'installeur est signé avec **ta** clé minisign (ADR 0009 dans `docs/ARCHITECTURE.md`). Tant que la clé n'est pas générée, l'app vérifie les versions mais refuse d'installer.

## Une seule fois : la paire de clés

1. Génère la paire, protégée par un mot de passe :

   ```bash
   npx tauri signer generate -w ~/.tauri/synapse.key
   ```

2. Colle la **clé publique** (fichier `~/.tauri/synapse.key.pub`, une ligne base64) dans `crates/sy-llm/update.pub`, sous les commentaires, puis ouvre une PR.
3. Ajoute deux secrets au dépôt GitHub (Settings › Secrets › Actions) : `TAURI_SIGNING_PRIVATE_KEY` (contenu de `~/.tauri/synapse.key`) et `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
4. Garde la clé privée hors du dépôt et sauvegardée : sans elle, plus aucune mise à jour ne pourra être signée.

Facultatif : les secrets Apple (`APPLE_CERTIFICATE`, `APPLE_ID`…) et Windows (`WINDOWS_CERTIFICATE`…) signent les binaires pour l'OS ; ils sont indépendants de minisign.

## À chaque version

1. Mets la même version dans `Cargo.toml` (workspace) et `app/src-tauri/tauri.conf.json`, et renomme `## [Non publié]` en `## [1.0.0] — AAAA-MM-JJ` dans `CHANGELOG.md` (rouvre une section `## [Non publié]` vide au-dessus). Vérifie : `sh scripts/release-notes.sh 1.0.0`.
2. Pousse le tag : `git tag sy-v1.0.0 && git push origin sy-v1.0.0`.
3. `synapse-release.yml` :
   - refuse le tag si les versions divergent ou si le CHANGELOG n'a pas de section pour cette version ;
   - construit les installeurs (CLI `sy` embarquée), les signe, et publie dans une release **brouillon** : corps = notes du CHANGELOG, `latest.json`, archives CLI, `SHA256SUMS`, SBOM ;
   - produit l'artefact `distribution-manifests` (Cask Homebrew + manifeste Winget, SHA-256 calculés) ;
   - contrôle la release (`scripts/check-release-assets.sh`) : un asset manquant ou une somme fausse fait échouer le job.
4. Relis la release puis publie-la : les apps qui ont activé les mises à jour la verront dans les 12 h.
5. Distribution (à la main, une fois la release publiée) :
   - **Homebrew** : copie `homebrew/synapse.rb` de l'artefact dans `Casks/` du dépôt `9Chrk/homebrew-tap` (à créer la première fois), puis pousse. Les utilisateurs installent avec `brew install --cask 9chrk/tap/synapse`.
   - **Winget** : ouvre une PR sur `microsoft/winget-pkgs` avec les trois fichiers de `winget/`, rangés sous `manifests/9/9Chrk/Synapse/<version>/` (`winget validate` avant). Un `.msi` non signé peut être refusé par la revue Winget.

## Signature des binaires (macOS, Windows)

Indépendante de minisign. Sans ces secrets, les installeurs sortent **non signés** (avertissement Gatekeeper / SmartScreen à l'ouverture).

- **macOS** : certificat « Developer ID Application » exporté en `.p12`, encodé en base64 → `APPLE_CERTIFICATE` ; son mot de passe → `APPLE_CERTIFICATE_PASSWORD` ; `APPLE_SIGNING_IDENTITY` (nom exact du certificat). Notarisation : `APPLE_ID`, `APPLE_PASSWORD` (mot de passe d'application), `APPLE_TEAM_ID`.
- **Windows** : certificat de signature de code `.pfx` en base64 → `WINDOWS_CERTIFICATE`, mot de passe → `WINDOWS_CERTIFICATE_PASSWORD`.

## Vérifier sans publier

- `sh scripts/test-release-scripts.sh` (lancé par `just lint`) teste notes, manifestes et contrôle des assets sur des fichiers factices.
- Contrôle d'une release déjà téléchargée : `sh scripts/check-release-assets.sh <dossier> 1.0.0 [--signed]`.

```mermaid
flowchart LR
  T[tag sy-v*] --> B[build x3 OS]
  B --> S[tauri signer sign]
  S --> M[latest.json]
  M --> R[release brouillon]
  R --> C[contrôle des assets]
  R --> D[manifestes Homebrew / Winget]
  R -->|publiée| A[app : vérifie, télécharge, contrôle la signature, ouvre l'installeur]
```
