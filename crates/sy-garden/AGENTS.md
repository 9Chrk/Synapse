# sy-garden

**Rôle** : `lint` (champs requis par type, liens cassés, orphelines, hors dossiers autorisés), `autolink_plan` (`AddLink` quand une note mentionne le titre d'une autre), `graph_json` (couleurs par dossier, fusion avec la config existante), `consolidate_plan` (`sy garden --consolidate` : déduplication de puces Jaccard, archivage des récaps datés > N jours, mise à jour bornée de `00-Index/MEMORY.md`). Port de `kb/linker.py`, `lint.py`, `graph.py`.

**Invariants** : lecture seule ; toute écriture = `WritePlan` appliqué par `sy-vault` ; idempotent.

**Tests** : `cargo test -p sy-garden`
