# sy-plugins

**Rôle** : hôte WebAssembly (`wasmi`) pour des transformations texte → texte exécutées après `redact`.

**Sandbox par construction** : aucun import autorisé (ni WASI, ni FS, ni réseau, ni horloge), carburant borné (boucle infinie ⇒ arrêt), mémoire ≤ 64 Mo (`TEST_MAX_MEMORY` = 8 Mo / `TEST_FUEL` = 20 M / `TEST_MAX_INPUT` = 256 Ko via `process_sandbox_test`), sortie bornée et vérifiée, permissions déclarées (`text` seulement). La sortie repasse par le masquage des secrets.

**ABI** : `memory`, `sy_alloc(i32)->i32`, `sy_process(i32,i32)->i64` (ptr<<32|len). Plugins livrés : `plugins/majuscules`, `plugins/espaces`, `plugins/normaliser-frontmatter`, `plugins/nettoyer-transcript`.

**Étendre** : `docs/extending/add-plugin.md`.

**Tests** : `cargo test -p sy-plugins`
