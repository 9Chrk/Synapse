# sy-types

`CliInstallStatus` distingue le mode copie (`uses_copy`) et la possibilité d’installer (`can_install`). Le texte explicatif n’est jamais un critère d’autorisation.

`UpdateInfo.download_only` indique si l’utilisateur doit lancer le fichier téléchargé lui-même. Cette décision dépend de la plateforme du moteur.

**Rôle** : types de domaine partagés par tous les crates et par l'UI (via ts-rs) : `Job`, `Stage`, `WritePlan`, `WriteOp`, `Usage`, `Event`, `PauseScope`, `EgressRecord`, `Sensitivity`, `DistillOutput`, trait `Provider`, `CancelToken`, `OllamaProbe` / `DetectedAgent` / `LlmDetection` (détection LLM), `BrainImportPreview` / `BrainVaultPreview` / `BrainVaultRole` (pont `agent-brain`).

**Invariants**
- Aucune IO (ni fichier, ni réseau, ni process). Seule horloge : `now_iso()` / `today()`.
- `WriteOp` n'a ni `Delete` ni `Overwrite` arbitraires ; ses mutations ciblées (`ReplaceMarkedBlock`, `PruneBullets`, `ArchiveSection`) sont strictement bornées et intégralement réversibles via `sy undo`.
- `ProviderKind::allows(Secret)` n'est vrai que pour `Local`.
- `toml_depth::check` (pur, linéaire) précède **tout** `toml::from_str` d'un texte externe (profil, presets, pipelines, plugins, tarifs) : le parseur `toml` est récursif et une imbrication de quelques centaines de `[` fait déborder la pile.
- `DistillOutput::validate` est la barrière contre une sortie LLM malveillante : longueurs, enums, chemins relatifs (`is_safe_relative`).
- `DistillOutput::normalize(default_type)` (pure) est appelée **avant** `validate` : tags (minuscules, sans `#`, espaces → `-`, dédoublonnés, ≤ 8 × 40 car.) et `note_type` (≤ 30 car., repli `default_type`) sont corrigés au lieu de rejeter le job. `validate` reste strict ; ses messages sont lisibles en français (affichés dans l’UI).

**Étendre** : ajouter un champ → `just gen-bindings` (types TS régénérés). Ajouter une étape → `Stage::ALL` + `sy-engine/src/pipeline.rs`.

**Tests** : `cargo test -p sy-types`

**Actions (D4)** : `actions.rs` — `ActionKind` (`create, enrich, split, merge, tag_link, journal, tasks`), sorties strictes (`deny_unknown_fields`), `ActionCtx` (dossiers autorisés + catalogue des notes offert au LLM), `ActionOutput::{parse, json_schema, validate, normalize}`, `extract_checkbox_tasks`. Toute cible doit être dans le catalogue, tout dossier autorisé, tout chemin `is_safe_relative`. Ajouter une action : `docs/extending/add-action.md`.

**Classification (D2)** : `classify.rs` — `DocKind`, `LengthClass::of`, `Classification`, `ClassifyOutput` (strict, `validate`, `json_schema`), `merge_llm` : sensibilité finale = max (le LLM relève, ne baisse jamais). `LlmRequest.model` impose un modèle (route).
