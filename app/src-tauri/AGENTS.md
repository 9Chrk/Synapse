# app/src-tauri

**Ressources** — Le paquet fournit le dossier `presets` via `resource_dir`. En distribution, si le questionnaire sur disque manque, le moteur dispose de la table embarquée. La recherche dans le dépôt de compilation est réservée au développement.

**Rôle** : shell Tauri 2. Commandes IPC **minces** (`src/lib.rs`, aucune logique métier), pont d'événements `sy-event`, tray dynamique (`src/tray.rs`, voir ci-dessous), raccourci global ⌘/Ctrl+Shift+P, notifications discrètes (≤ 1 / 30 s), fermeture = reste dans le tray.

**Sécurité** : CSP stricte (`tauri.conf.json` : `connect-src ipc: http://ipc.localhost`, aucun domaine distant), `freezePrototype`, capabilities minimales (`capabilities/default.json` : pas de http/shell/fs/updater). `set_secret` est en écriture seule.

`job_location(job, states)` retrouve la page d’un traitement. Le rang absent indique que son état ne correspond plus au filtre. L’interface montre la nouvelle destination avant toute décision.

Les commandes de revue `approve`, `reject` et `send_to_inbox` exigent `expectedRevision`. Pour `batch_review`, transmettre la table des révisions confirmées par identifiant. Le mode sans révision est réservé aux commandes internes du moteur et de la CLI.

`review_target` résume chaque destination du lot avant confirmation. `preview_edited` exige aussi `expectedRevision` et renvoie le diff avec la base que l’interface doit restituer à `approve`.

Les contrôles et la copie du binaire `sy` passent par `spawn_blocking` pour laisser la fenêtre réactive pendant la lecture des exécutables.

`install_update` exige la version affichée (`expectedVersion`), jamais une URL. En mode `download_only`, la fenêtre reste ouverte et le chemin du fichier vérifié est rendu au front.

**Commandes de file** : `retry`, `cancel`, `purge` (→ `PurgeReport`), `undo_job`, `undo_hours`.

**Historique** : `history(limit, offset?)`, `history_diff(job, path)` (lecture seule) et `open_in_obsidian(job, path)`. Cette dernière obtient l'URL via `Engine::obsidian_url_for` (chemin validé contre le journal d'annulation du job), vérifie qu'elle commence par `obsidian://open?` puis l'ouvre avec `tauri-plugin-opener` **appelé uniquement depuis Rust** (`app.opener().open_url`). Le plugin est enregistré mais aucune permission `opener:*` n'est donnée à la fenêtre (`check-boundaries.sh` l'interdit) : le front ne peut rien ouvrir lui-même. Aucun réseau (schéma d'application local) ; pas de `process::Command` dans le code du projet.

**Thermique (E1)** : `thermal_status` et `set_thermal_mode(mode)` (persiste `app.thermal_mode`) ; le setup lance `Engine::spawn_thermal(OsProbe)` et garde le handle dans `AppState`. L'événement `system_changed` passe par le pont `sy-event`. Pas d'écran UI pour l'instant (`api.ts` / `mock.ts` seulement).

**Tray (E2)** : `src/tray.rs` ne fait que dessiner `Engine::tray_summary()` (logique et libellés dans `sy-engine/src/tray.rs`). Titre `⟡` au repos, `⟡ N` avec N jobs actifs ; menu : jobs en cours + étape (5 max), tokens du jour, dernier résultat, sous-menu thermique (4 cases Performance / Équilibré / Silencieux / Auto + régime actuel), pause globale, une case de pause par fournisseur (`pause:provider:<id>`), Ouvrir, Quitter. Info-bulle = même résumé (Windows/Linux). **Mise à jour par événements** : `bridge_events` envoie un signal (JobUpdated, UsageRecorded, PauseChanged, SystemChanged) à un fil dédié qui reconstruit le menu au plus toutes les 500 ms (rafales fusionnées) ; au repos il dort sur le canal, aucun sondage. **Animation** : seulement si des jobs sont actifs, le titre alterne ⟡ ◇ ⟡ ◆ toutes les 700 ms (menu non reconstruit). Recette : `docs/ARCHITECTURE.md` §18.

**Ajouter une commande** : fonction `#[tauri::command]` → `generate_handler!` → `app/ui/src/ipc/api.ts` (+ `mock.ts`). Voir `docs/extending/add-screen.md`.

**Synchro Git & Profil** : `backup_vaults(vault?, push?)` déclenche sauvegarde/synchro distante, et `export_profile` / `import_profile` ouvrent le sélecteur `tauri-plugin-dialog` avant de déléguer lecture/écriture à `sy_config::Profile::{load, save}`.

**Autostart / démarrage minimisé** : `tauri-plugin-autostart` enregistré uniquement côté Rust (aucune capacité `autostart:*` dans `capabilities/default.json`), lance avec `--minimized` (`starts_minimized`), fenêtre `main` cachée par défaut (`visible: false` sauf démarrage normal ou mode récupération), IPC `set_launch_at_login(enabled)`.

**Pont `agent-brain`** : `detect_agent_brain()` et le paramètre optionnel `from_brain` de `finish_onboarding` permettent à l'onboarding UI de pré-remplir coffres et `[capture]` en 1 clic depuis `~/.config/agent-brain/profile.conf`.

**Profils** — `save_profile` et `save_profile_json` reçoivent le brouillon et son original `expected`. Le moteur compare la base en mémoire sous verrou et vérifie aussi l’empreinte sur disque. `finish_onboarding` valide les réponses puis confie la préparation des coffres à `Engine::install_onboarding_profile`. Les commandes IPC ne doivent pas créer les dossiers des coffres elles-mêmes.
