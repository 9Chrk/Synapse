# Contribuer à Synapse

Merci de contribuer à Synapse. Ce guide décrit les vérifications locales et les frontières d’architecture à respecter.

## Mise en place

```bash
git clone https://github.com/9Chrk/synapse.git
cd synapse
just setup
just ci   # doit être vert avant toute modification
```

## Frontières non négociables

Consultez [`AGENTS.md`](AGENTS.md) et [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) :

- **Réseau** : uniquement dans `crates/sy-llm`.
- **Écriture dans un coffre** : uniquement dans `crates/sy-vault` via un `WritePlan`.
- **Sous-process** : uniquement dans `crates/sy-agents`.
- **Secrets** : uniquement dans `crates/sy-secrets` (trousseau OS).
- **`unsafe` interdit** dans tout le workspace.

## Branches, commits et PR

- **Jamais de travail direct sur `main`.** Une branche par tâche, une PR par branche.
- Petits commits en français (1 à 2 phrases), sans attribution IA.
- Si un type partagé Rust/TS change, lancer `just gen-bindings` et commiter `app/ui/src/ipc/generated/`.
- Avant d’ouvrir la PR : `just lint` et `just test` verts, et mise à jour de `CHANGELOG.md` si le changement est visible pour l’utilisateur.
