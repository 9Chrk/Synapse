# Vérification sur GitHub Actions et en local

Lancer en premier le workflow manuel `synapse-ci.yml` sur la branche à vérifier. Il exécute les tests dans les environnements natifs Ubuntu, Windows et macOS. Exécuter également `just ci` sur le poste avant de conclure.

Pour une candidate, cocher **Assembler et contrôler les paquets Linux et Windows sans publication** dans GitHub Actions ou lancer la commande suivante sur une branche déjà poussée.

```bash
gh workflow run synapse-ci.yml --ref "$(git branch --show-current)" -f packages=true
```

Cette option compile les paquets sans identité de signature, les extrait sur le runner natif et teste la CLI embarquée. Aucun paquet d’essai n’est publié. Sur le poste macOS, `just mac-candidate` réextrait et contrôle l’archive universelle.

Quand le quota GitHub Actions est épuisé ou que la facturation bloque les jobs, `scripts/ci-local.sh` rejoue les contrôles sur le poste et dans un conteneur Linux. Le résultat peut être publié comme statut de commit sur la PR. Le contrôle Windows croisé valide la compilation du cœur et laisse l’exécution native à confirmer.

```mermaid
flowchart LR
    A[scripts/ci-local.sh] --> B[clone propre du commit HEAD]
    B --> C[hôte : ci/steps.sh CI_HOST_JOBS]
    B --> D[conteneur Linux ci/Dockerfile : ci/steps.sh CI_LINUX_JOBS]
    C --> E{tous verts ?}
    D --> E
    E -->|--report| F[statut GitHub local-ci/host et local-ci/linux]
    E --> G[journaux ~/.cache/ci-local/NOM/logs]
```

## Utilisation

```bash
sh scripts/ci-local.sh              # hôte + Linux en parallèle
sh scripts/ci-local.sh linux        # conteneur seul
sh scripts/ci-local.sh --report     # publie local-ci/<cible> sur le commit (gh requis)
sh scripts/ci-local.sh --worktree   # inclut les modifications suivies non commitées
```

- **Prérequis** : Docker. Sur macOS, `brew install colima docker docker-buildx`, puis
  déclarer le greffon buildx de Homebrew dans `~/.docker/config.json` :
  `"cliPluginsExtraDirs": ["/opt/homebrew/lib/docker/cli-plugins"]`. Le script démarre
  Colima s'il est arrêté. Sans Docker, la cible `host` fonctionne seule.
- **Fidélité** : le test porte sur un clone propre du commit (pas sur le dossier de travail),
  avec la même URL `origin` qu'un checkout de CI.
- **Caches** : volume Docker `ci-local-<nom>-cache` et `~/.cache/ci-local/<nom>/host`.
- **Image** : étiquetée par l'empreinte de `ci/Dockerfile`, reconstruite quand il change
  (`--rebuild` pour forcer).
- **Statut GitHub** : `--report` utilise l'API des statuts de commit (`gh api`), qui ne
  consomme aucune minute d'Actions.

## Jobs de Synapse

| Cible | Jobs (`ci/local.conf`) |
|---|---|
| `host` (macOS) | `test_core`, `ui`, `tauri_check` |
| `linux` (conteneur) | `lint`, `test_core`, `ui`, `tauri_check`, `bindings`, `supply_chain`, `windows_check` |

`windows_check` compile le cœur et ses tests pour `x86_64-pc-windows-gnu` avec MinGW.
Leur exécution nécessite un système Windows, via `sh scripts/ci-local.sh host`
dans Git Bash ou le workflow `synapse-ci.yml`.

Le workflow de diffusion `synapse-release.yml` reste distinct. Il exige les identités de signature
et prépare un brouillon GitHub qui attend une décision de publication.
