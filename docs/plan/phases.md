---
phase: 6
nom: Finition
depuis: 2026-12-07
---

# Phases — Synapse

```mermaid
timeline
    title Synapse
    v0.1.0 : Socle Rust, CLI sy, App Tauri 2, Cortex 3D, Release v0.1.0
    Vague 1 (V1) : Autonomie complète, Auto-update 1 clic, Pont agent-brain, Multi-machines
    Vague 2 (V2) : MCP natif, Mémoire vivante, Recherche hybride, Batch review, Résilience
    Vague 3 (V3) : Polish pixel-perfect, WCAG AA, Perf 10k notes, i18n FR/EN, Distribution
    Livraison : Contrôles natifs, signatures puis publication de la v1.0.0
```

## Vague 1 — Autonomie & zéro friction (V1)

- [x] CLI `sy` 100 % autonome (presets embarqués dans le binaire) — `T-001` (PR #7)
- [x] CLI `sy` embarquée dans l’app desktop + installation en 1 clic — `T-002` (#25)
- [x] Auto-updater en 1 clic (notif discrète + signature minisign + audit, zéro permission front) — `T-003` (#26)
- [x] Lancement au démarrage (`autostart` minimisé + `sy daemon install`) — `T-004` (PR #9)
- [x] Pont automatique `agent-brain` → Synapse (`sy init --from-brain` + onboarding pré-rempli) — `T-005` (PR #8)
- [x] Zéro référence personnelle en dur (`Accueil ULB`, chemins `agent-config/` legacy) — `T-010` (PR #6)
- [x] Synchronisation Git multi-machines automatique (pull avant push + UI Coffres & import/export profil) — `T-011` (PR #10)

## Vague 2 — Mémoire vivante, fiabilité & productivité (V2)

- [x] Serveur MCP natif `sy mcp` (remplace `npx mcp-obsidian`, zéro Node, écriture via `WritePlan`) — `T-006`
- [x] Briefing mémoire `sy context --hook` enrichi et aligné sur `docs/plan/` — `T-007` (PR #11)
- [x] Consolidation mémoire & hygiène dans `sy garden` + politique capture fluide — `T-008` (PR #14)
- [x] Recherche hybride locale (FTS5 + embeddings sémantiques RRF) — `T-009` (#24)
- [x] Capture Web propre & sécurisée (URL → note distillée + garde-fou SSRF) — `T-012` (PR #13)
- [x] Résilience SQLite, reprise après crash & entretien auto (`sy db compact`) — `T-013` (PR #12)
- [x] Observabilité des coûts LLM, alertes budget 80 % & export CSV/JSON — `T-014` (PR #16)
- [x] Ingestion enrichie & capture multi-agents (Gemini CLI, exports Notion/ChatGPT/Claude) — `T-015` (PR #15)
- [x] Revue par lots (batch review), raccourcis clavier & édition inline des `WritePlan` — `T-016` (PR #17)
- [x] Gestionnaire de plugins WASM dans l’UI + 2 plugins utiles — `T-017` (PR #18)

## Vague 3 — Pixel-perfect, accessibilité, performance & distribution (V3)

- [x] Refonte des écrans et dialogues en clair et sombre, contrôles de 720 à 2 560 px, compilation sans avertissement — `T-018` (branche de revue)
- [x] Accessibilité WCAG AA complète & navigation 100 % clavier — `T-019` (#27)
- [x] Performance gros coffres (10 000+ notes), virtualisation & sobriété Cortex 3D — `T-020` (PR #19)
- [x] Support i18n propre (FR / EN) & polissage natif macOS / Windows / Linux — `T-021` (#28)
- [x] Visite guidée (`Tour`), centre d’aide (`Howto`) & script de captures README — `T-022` (#29)
- [x] Écrans et aide en français et anglais — `T-025` (#30)
- [ ] Suite E2E complète, tests adversariaux parsers & CI 3 OS bétonnée — `T-023`
- [ ] Distribution complète (Homebrew Cask, Winget, notes de release auto) & livraison `v1.0.0` — `T-024`

## Phase 7 — Livraison finale

- [ ] `just ci` vert sur macOS, Linux et Windows (incluant `zero_network`, E2E et `check-boundaries.sh`)
- [x] `README.md`, `INSTALL.md`, `docs/ARCHITECTURE.md`, `docs/RELEASE.md` et `CHANGELOG.md` à jour pour la candidate 1.0.0
- [x] Archive macOS universelle d'essai extraite et vérifiée, CLI Apple Silicon et Intel sous Rosetta
- [ ] Identités de diffusion, clé publique de mise à jour et essais sur machines vierges
- [ ] Release `sy-v1.0.0` publiée avec installeurs, `latest.json` signé, `sy` autonome, Cask/Winget et `SHA256SUMS`
