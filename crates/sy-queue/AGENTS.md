# sy-queue

**Rôle** : base interne SQLite (WAL) : jobs + états, artefacts par étape (reprise), pauses persistées, usage (tokens/coût), journal d'annulation, audit réseau.

**Invariants**
- Requêtes paramétrées uniquement (test d'injection SQL).
- Jamais de secret ni de contenu envoyé à un fournisseur (l'audit garde un hash).
- `recover()` remet en file les jobs `running` sous le verrou exclusif du moteur. Les intentions d'écriture sont rapprochées des fichiers avant la reprise.
- `reserve_budget` arbitre les appels LLM dans une transaction immédiate. `settle_budget` remplace la réservation par l'usage mesuré dans une seule transaction. `cloud_cost_for_month`, `usage_breakdown` / `usage_breakdown_at` et `recent_usage_with_pipeline` agrègent les coûts par jour, fournisseur et pipeline.
- Déduplication par contenu (sha256) + coffre.
- `reject_review_checked` compare l’état et les octets du plan dans la même requête SQLite. Un conflit laisse intacts le traitement et son journal d’annulation.

- **Recherche** (`search.rs`) : FTS5 `notes_fts` + `notes_fts_meta` (empreintes) dans la base interne, jamais dans un coffre. API `index_note`, `vault_fingerprints`, `index_notes_batch` (transaction `IMMEDIATE` avec requêtes préparées), `remove_missing`, `indexed_count`, `search` ; `sanitize_fts_query` : saisie libre sans erreur de syntaxe. Score = -bm25 (grand = meilleur), titre x5, tags x2. Index reconstructible.
- `job_location(id, states)` lit l’état et le rang dans le même instantané SQLite, dans l’ordre de `list_states_paged`. Un traitement hors filtre conserve son état avec un rang absent.
- **Pagination & index (schéma v4)** : `list_paged`, `list_states_paged`, `list_egress_paged` avec index sur `jobs(state, updated_at DESC)`, `jobs(updated_at DESC)`, `audit(at DESC)`, `usage(at DESC, provider)` et `undo(job_id, id)`.

**Étendre** : nouvelle table → `SCHEMA` (+ `SCHEMA_VERSION` si incompatible).

**Tests** : `cargo test -p sy-queue`

- Déduplication : un job `failed`/`skipped` de même sha + coffre est renvoyé (pas de recréation à chaque scan) ; seul `cancelled` (dont purgé) libère le contenu. `next_free_runnable()` (étapes avant `Classify`, sans fenêtre) et `list_all_in_state(état)` alimentent le moteur.

La relance compare l’état et l’étape courants au job lu par le moteur.
`update_retry` enregistre la transition et le contenu brut restauré dans la
même transaction SQLite.

**Résilience & entretien (T-013)** :
- `Queue::open` réessaie uniquement `SQLITE_BUSY` pendant au plus 5 secondes pour la promotion WAL, dont SQLite peut refuser l’attente native. La version future reste vérifiée avant tout PRAGMA d’écriture et la migration conserve sa transaction `IMMEDIATE`.
- `Queue::open` crée atomiquement une sauvegarde `<db>.bak-v<old>` avant toute migration de schéma sur une base non vide (3 sauvegardes max conservées).
- `Queue::prune_old_raw_artifacts` et `Queue::compact` suppriment uniquement `raw`/`doc`/`redacted` des jobs `applied`/`skipped` antérieurs à la date seuil puis exécutent `PRAGMA wal_checkpoint(TRUNCATE); VACUUM;` (jamais de suppression d'`undo`, `audit`, `purges`, `jobs`, `plan` ou `applied`).
- `Queue::integrity_check` exécute `PRAGMA integrity_check(10)` (exposé par `sy doctor`).
