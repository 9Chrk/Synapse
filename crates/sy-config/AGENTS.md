# sy-config

**Rôle** : profil utilisateur `profile.toml` (coffres, dossiers autorisés, watchers, fournisseurs, routage, politique LLM, masquage, app), chemins de l'app (`AppPaths`, `SY_HOME`), migrations de version, import de `kb/config.json` (`kb_import`).

**Invariants**
- `Profile::validate()` refuse : ids invalides/dupliqués, dossiers avec traversée, regex invalides, fournisseur `local` hors boucle locale, API distante sans HTTPS, règle `route` vers un dossier non autorisé, **toute valeur ressemblant à une clé** (les secrets vont au trousseau).
- `VaultCfg.git_push` exige `git_backup` (sauvegarde `sy backup` ; le push est un opt-in, ADR 0007).
- Sauvegarde atomique (temp + rename) après validation.
- Données de l'app hors des coffres (dossiers standard de l'OS).

**Étendre** : nouveau champ → struct + `#[serde(default)]` + règle dans `validate()` + test ; changement incompatible → `PROFILE_VERSION` + branche dans `migrate()`.

**Profil v2** : `ProviderCfg.enabled` (défaut true) et `priority` (défaut 100, plus petit = d'abord) ; migration v1→v2 = simple bump de version.

**Thermique (E1)** : `app.thermal_mode` (`ThermalMode` de `sy-types`, défaut `balanced`, `#[serde(default)]` : un ancien profil se charge sans le champ).

**Synchro Git distante** : `app.auto_sync_remote` (`bool`, défaut `false`, `#[serde(default)]` : synchro au démarrage + toutes les 20 min pour les coffres `git_push = true`).

**Démarrage** : `app.launch_at_login` (`bool`, défaut `false`, `#[serde(default)]`).

**Tests** : `cargo test -p sy-config`

**Routage par contenu (D2)** : `llm_route.rs` — `[llm.classifier]`, `[[llm.routes]]` (`LlmRoute`, `RouteWhen`, `OneOrMany`, `RouteReview`), `write_action` sur watchers/règles ; validé par `validate_llm_routes`.

`WatcherCfg.mirror` : branché dans `sy-engine` (routage miroir, voir son `AGENTS.md`) ; exclusif avec `folder`.

**Multi-coffres** (`vaults.rs`) : l'app gère N coffres indépendants, un coffre = une config.
- `Profile.default_vault` (optionnel) : reçoit le dépôt « Automatique » sans règle, le texte, la CLI ; absent ⇒ premier coffre (`default_vault_id()`).
- Surcharges par coffre : `VaultCfg.llm_policy`, `llm_routing`, `note_types` ; `Profile::for_vault(id)` donne le profil effectif (utilisé par `sy-engine::profile_for(job)` et le lint).
- `detect_vaults(profile, dir)` : lecture seule, un niveau — `vault` / `parent { vaults }` / `none` ; repère les coffres déjà enregistrés.
- `add_vault`, `rename_vault` (cascade : dossiers suivis, règles, capture, défaut), `remove_vault` (refusé tant qu'une source y mène) : **profil seul**, jamais de fichier de coffre touché. `Engine::rename_vault` renomme aussi la base (`Queue::rename_vault`).
- `normalize_vault_path` : `~/…` sous le dossier personnel, répare la saisie `~/Users/moi/…`.

**Presets embarqués** (`build.rs`, `presets.rs`) : tous les fichiers de `presets/` sont embarqués à la compilation via `EMBEDDED_PRESETS`. Résolution à 3 niveaux (`read_preset`, `list_presets`) : `<config>/presets/` (`PresetOrigin::User`) > dossier disque (`PresetOrigin::Disk`) > binaire (`PresetOrigin::Embedded`). `presets_source_summary` alimente `sy doctor`.

**Budget** — Les plafonds monétaires doivent être finis et positifs ou nuls. Appliquer la même validation aux éditions TOML, au questionnaire et à la CLI.

**Concurrence** — `save_checked_with` vérifie l’empreinte sur disque sous verrou avant d’appeler la préparation. Une préparation refusée laisse le profil sur disque intact. Ne pas reprendre le verrou de ce profil dans la fonction de préparation.
