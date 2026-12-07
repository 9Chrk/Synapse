---
phase: 6
nom: Finition
depuis: 2026-12-07
---

# Phases — Synapse

```mermaid
timeline
    title Synapse
    v0.1.0 : Phase 0-5 — Cœur Rust, CLI sy, App Tauri, Cortex 3D, Release v0.1.0
    2026-12-07 : Phase 6 — Autonomie complète, Auto-update 1 clic, MCP natif & Mémoire vivante (v0.2.0)
    à venir : Phase 7 — Livraison v0.2.0 prête pour un second utilisateur
```

## Phase 6 — Finition & autonomie complète (v0.2.0)

- [ ] CLI `sy` 100 % autonome (presets embarqués dans le binaire, fonctionne hors dépôt) — `T-001`
- [ ] CLI `sy` embarquée dans l’app desktop + installation en 1 clic — `T-002`
- [ ] Auto-updater en 1 clic (notif discrète + signature minisign + audit, zéro permission updater côté front) — `T-003`
- [ ] Lancement au démarrage (`autostart` + `sy daemon install`) — `T-004`
- [ ] Pont automatique `agent-brain` → Synapse (`sy init --from-brain` + onboarding pré-rempli) — `T-005`
- [ ] Serveur MCP natif `sy mcp` (remplace `npx mcp-obsidian`, zéro Node, écriture via `WritePlan`) — `T-006`
- [ ] Briefing mémoire `sy context --hook` enrichi et aligné sur `docs/plan/` — `T-007`
- [ ] Consolidation mémoire & hygiène dans `sy garden` + politique capture fluide — `T-008`
- [ ] Recherche hybride locale (FTS5 + embeddings sémantiques RRF) — `T-009`
- [ ] Zéro référence personnelle en dur (`Accueil ULB`, chemins `agent-config/` legacy) — `T-010`
- [ ] Synchronisation Git multi-machines automatique (pull avant push + UI Coffres & import/export profil) — `T-011`

## Phase 7 — Livraison v0.2.0

- [ ] `just ci` vert sur macOS, Linux et Windows (incluant `zero_network` et `check-boundaries.sh`)
- [ ] `README.md`, `INSTALL.md`, `CHANGELOG.md` et `docs/RELEASE.md` à jour
- [ ] Release `sy-v0.2.0` publiée avec installeurs, `latest.json` signé, `sy` autonome et `SHA256SUMS`
