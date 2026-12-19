# sy-agents — SEULS sous-process

**Installation locale** — `cli_install` crée un lien depuis un paquet stable et une copie sous Windows ou depuis un montage temporaire. `cli_install/managed.rs` vérifie l’empreinte du lien ou de la copie avant toute mise à jour. Un emplacement étranger est conservé. `installer::stage_installer` réserve un nom libre dans le dossier des téléchargements.

> **Nom trompeur, à lire d'abord.** Ce crate ne configure pas tes agents de code (Claude Code,
> Codex) : ça, c'est le dépôt séparé `agent-brain`. Ici, Synapse **lance** des
> binaires externes dans un bac à sable : des agents CLI utilisés comme **moteurs LLM** (au même
> titre qu'une API), les outils OCR / transcription, et `git`. C'est le **seul** crate autorisé à
> créer un sous-process (`scripts/check-boundaries.sh`). Nom conservé pour ne pas casser les
> branches en cours ; un renommage (`sy-proc`) reste possible plus tard.

**Rôle** : agents CLI comme fournisseurs (`AgentProvider` + `adapters` : claude-code, codex, gemini, générique), outils locaux optionnels (`tools` : tesseract, whisper-cli), snapshot `git` local (`git`), installation/gestion du service de fond OS (`daemon` : `launchctl` macOS / `systemctl --user` Linux), remise de l’installeur de mise à jour vérifié à l’OS (`installer` : `~/Downloads`, nom contrôlé, `open` / `xdg-open` / `explorer.exe`, ADR 0009), et installation de la CLI `sy` embarquée dans l’app (`cli_install` : lien atomique `~/.local/bin/sy`, copie sous Windows, sans sous-process ; ne remplace jamais un `sy` posé par un autre outil).

**Fournisseurs agents CLI** : Synapse exige `sandbox-exec` sous macOS ou Bubblewrap avec namespaces sous Linux. Ces mécanismes masquent les chemins configurés. Le processus reçoit un répertoire de travail temporaire et une liste limitée de variables d'environnement. Le délai couvre l'exécution et la lecture des sorties. Claude Code reçoit `--tools ""`.

**Limite assumée** : le réseau de l'agent n'est pas filtrable par l'app (affiché dans l'UI). Contenu `secret` refusé.

**Étendre** : `docs/extending/add-agent-adapter.md`.

**Adaptateurs** : `claude-code`, `codex`, `gemini`, `qwen-code` (`qwen`, fork Gemini CLI ; drapeaux à vérifier contre un vrai binaire), `generic`. `detect_agents()` cherche claude/codex/gemini/qwen.

**Sauvegarde** : `git::backup` (commit local, jamais d'`init`) et `git::sync_remote` (`fetch` + `pull --rebase --autostash` si `origin` en avance + `push` conditionnel vers `origin` ; en cas de conflit, `rebase --abort` immédiat et `SyncReport.conflict = true`) : seule exception réseau, opt-in par coffre (`git_push`), voir ADR 0007.

**Tests** : `cargo test -p sy-agents` (faux agents shell : env, cwd, kill d'arbre, annulation, parsing).

**OCR** (`tools.rs`, ADR 0008) : `ocr_image(png, langue, délai, annulation)` (image en mémoire écrite dans un dossier temporaire privé, tesseract via `run_sandboxed`) ; **jamais de PDF** brut. Langue `fra+eng` si l'app est en français et `fra` est installé (`--list-langs`, mis en cache), sinon `eng`. `ocr_status()` alimente `sy doctor` ; `OCR_MISSING` est le message actionnable quand tesseract est absent. Tests : faux `tesseract` shell via `ocr_image_with`.

**Transcription**. `transcribe_bytes` remet à Whisper une copie du média ingéré
dans un dossier temporaire privé. Le fichier d’origine peut avoir été déplacé
depuis l’ajout.
