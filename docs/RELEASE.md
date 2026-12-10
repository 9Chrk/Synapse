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

1. Mets la même version dans `Cargo.toml` (workspace) et `app/src-tauri/tauri.conf.json`, et complète `CHANGELOG.md`.
2. Pousse le tag : `git tag sy-v1.0.0 && git push origin sy-v1.0.0`.
3. `synapse-release.yml` construit les installeurs (CLI `sy` embarquée), les signe, publie `latest.json`, les archives CLI, `SHA256SUMS` et le SBOM dans une release **brouillon**.
4. Relis la release puis publie-la : les apps qui ont activé les mises à jour la verront dans les 12 h.

```mermaid
flowchart LR
  T[tag sy-v*] --> B[build x3 OS]
  B --> S[tauri signer sign]
  S --> M[latest.json]
  M --> R[release brouillon]
  R -->|publiée| A[app : vérifie, télécharge, contrôle la signature, ouvre l'installeur]
```
