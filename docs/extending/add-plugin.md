# Écrire un plugin WASM

Un plugin transforme le texte d'un job après `redact`. Il est **sans accès** : aucun import n'est autorisé (pas de fichiers, réseau, horloge), carburant et mémoire bornés.

```
plugins/mon-plugin/
├── plugin.toml
└── mon-plugin.wasm   (ou .wat)
```
```toml
name = "mon-plugin"
version = "0.1.0"
description = "…"
stage = "redact"
permissions = ["text"]
module = "mon-plugin.wasm"
```
ABI :
```wat
(export "memory" (memory 1))
(export "sy_alloc"   (func (param i32) (result i32)))       ;; réserve n octets
(export "sy_process" (func (param i32 i32) (result i64)))   ;; texte UTF-8 → (ptr<<32 | len)
```
Exemples livrés : `plugins/majuscules`, `plugins/espaces`, `plugins/normaliser-frontmatter`, `plugins/nettoyer-transcript`. En Rust : `cargo build --target wasm32-unknown-unknown`, `#[no_mangle] extern "C"` + aucune dépendance qui importe WASI.

Installation : dossier copié dans `<config>/plugins/` (prioritaire) puis nom ajouté à `plugins = [...]` d'un pipeline (ou activé par pipeline depuis **Réglages → Plugins WASM**).
**Vérifier** : `cargo test -p sy-plugins`. La sortie repasse par le masquage des secrets.
