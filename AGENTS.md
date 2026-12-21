# AGENTS.md — Synapse

App desktop (macOS / Windows / Linux) + CLI `sy` qui centralise l'ingestion de
données vers des coffres Obsidian : glisser-déposer, dossiers surveillés, LLM
(API, local ou agent CLI) avec compteur de tokens et pause, revue des écritures,
jardinage du graphe. Architecture de référence :
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

## Commandes

| Tâche | Commande |
|---|---|
| Tout tester (Rust + UI) | `just test` |
| Lints + garde-fous | `just lint` |
| CI rapide (poste) | `just ci` |
| CI complète avant merge (poste + conteneur Linux, statuts sur la PR) | `just ci-local --report` (voir `docs/ci-locale.md`) |
| App en dev | `just dev` |
| UI seule (backend simulé) | `just ui` |
| CLI | `cargo run -p sy-cli -- <cmd>` (`sy --help`) |
| Types TS depuis Rust | `just gen-bindings` |
| Captures du README (mode démo, headless) | `just captures` |
| Installeur | `just build` |

Un agent peut tout vérifier **sans lancer l'UI** : `cargo test --workspace` couvre
le pipeline de bout en bout avec un LLM simulé, et la CLI expose toutes les actions.

## Règles non négociables (vérifiées par la CI)

1. **Réseau** : uniquement dans `crates/sy-llm` (client gardé : liste blanche,
   HTTPS, pas de redirection, DNS filtré, audit). Ailleurs : clippy et cargo-deny refusent.
2. **Écriture dans un coffre** : uniquement `crates/sy-vault`, via un `WritePlan`
   (jail, atomique, verrou, empreinte, annulation). Jamais de suppression / réécriture.
3. **Sous-process** : uniquement `crates/sy-agents` (bac à sable).
4. **Secrets** : uniquement `crates/sy-secrets` (trousseau OS). Jamais dans le
   profil, les logs, l'audit, l'UI. Aucune commande IPC ne relit une clé.
5. **Le LLM propose, le code écrit** : sortie JSON validée strictement
   (`DistillOutput::validate`), jamais exécutée ; le document ingéré est une donnée.
6. **`unsafe` interdit** (`forbid` au niveau du workspace).
7. Les exceptions `#![allow(clippy::disallowed_*)]` ne sont permises que dans les
   crates propriétaires d'une frontière (`scripts/check-boundaries.sh`).

## Je veux X → je modifie Y

| Je veux… | Fichiers | Recette |
|---|---|---|
| Nouveau dossier, couleur, budget, watcher, règle | `profile.toml` (UI : Coffres / Règles / Dossiers suivis) — **pas de code** | — |
| Nouveau pipeline, prompt, question QCM, preset | `presets/` (ou `<config>/presets/`, prioritaire) — **pas de code** | `docs/extending/add-question.md`, `add-stage.md` |
| Supporter un format (`.epub`) | `crates/sy-ingest/src/converters.rs` + `Registry::default` + test | `docs/extending/add-converter.md` |
| Ajouter un fournisseur API | rien si OpenAI-compatible (`flavor = "openai"` + `base_url`), sinon `crates/sy-llm/src/providers.rs` | `docs/extending/add-provider.md` |
| Brancher un autre agent CLI | `crates/sy-agents/src/adapters.rs` | `docs/extending/add-agent-adapter.md` |
| Nouvelle étape de pipeline | `crates/sy-types` (`Stage`) + `crates/sy-engine/src/pipeline.rs` | `docs/extending/add-stage.md` |
| Transformation sans toucher au cœur | plugin WASM dans `plugins/<nom>/` | `docs/extending/add-plugin.md` |
| Nouvel écran | `app/ui/src/features/<nom>/` + commande `app/src-tauri/src/lib.rs` + `ipc/api.ts` | `docs/extending/add-screen.md` |
| Ajouter une étape à la visite guidée | `app/ui/src/features/tour/steps.ts` + un `data-tour` sur l'élément | `docs/extending/add-tour-step.md` |
| Ajouter un terme d'aide `?` / un état vide expliqué | `app/ui/src/help/glossary.ts` (+ `<Help term="…" />` ou `help="…"` sur `Panel`) ; `help/empty.ts` (+ `<Empty kind="…" go={go} />`) | — |
| Ajouter un texte traduit (FR / EN) | `app/ui/src/i18n/fr.ts` + `en.ts`, `useT()` dans le composant | `docs/extending/add-translation.md` |
| Changer l'animation | `app/ui/src/ascii/engine.ts` | `docs/extending/ascii.md` |
| Nouveau type partagé avec l'UI | `crates/sy-types` + `just gen-bindings` | — |

## Carte des crates

| Crate | Rôle | Frontière |
|---|---|---|
| `sy-types` | types de domaine purs, contrat `Provider`, `DistillOutput` | aucune IO |
| `sy-config` | profil TOML, validation, migrations, import `kb` | écrit le profil |
| `sy-secrets` | trousseau OS | **seul** accès aux clés |
| `sy-queue` | SQLite : jobs, artefacts, pauses, usage, undo, audit | écrit la base interne |
| `sy-watch` | watchers (notify + debounce + globs) | lecture seule |
| `sy-ingest` | convertisseurs + masquage des secrets | pur |
| `sy-route` | règles déterministes | pur |
| `sy-llm` | fournisseurs HTTP, garde-fou réseau, sélection, prix | **seul** réseau |
| `sy-agents` | agents CLI **comme moteurs LLM**, OCR/whisper, snapshot git (≠ dépôt `agent-brain`) | **seuls** sous-process |
| `sy-plan` | construction des `WritePlan` | pur (lit le coffre) |
| `sy-vault` | jail, écriture atomique, undo | **seule** écriture de coffre |
| `sy-system` | sondes thermique / CPU / batterie + gouverneur de régime pur | lecture seule (OS) |
| `sy-garden` | lint, liens auto, couleurs du graphe | lecture seule |
| `sy-onboarding` | moteur QCM, `CUSTOM_NEEDS.md` | écrit `CUSTOM_NEEDS.md` |
| `sy-plugins` | hôte WASM (wasmi) sans import | sandbox |
| `sy-engine` | orchestrateur, pause, budgets, événements | délègue tout |
| `sy-cli` | binaire `sy` | — |
| `app/src-tauri` | commandes IPC minces, tray, raccourci, notifications | — |
| `app/ui` | React + fond ASCII | CSP stricte, aucun HTML brut |

Chaque crate a son `AGENTS.md` (rôle, API, invariants, extension, tests).

## Avant de rendre la main

- [ ] `just lint` et `just test` verts
- [ ] Ton code fait-il du réseau ? Si oui, il est dans `sy-llm`.
- [ ] Écrit-il dans un coffre ? Si oui, via un `WritePlan` appliqué par `sy-vault`.
- [ ] Manipule-t-il un secret ? Si oui, via `sy-secrets`, jamais logué.
- [ ] Un type partagé a changé ? `just gen-bindings`.
- [ ] Doc mise à jour (`AGENTS.md` du crate, recette `docs/extending/`).
