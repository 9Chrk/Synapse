#!/bin/sh
# Jobs de CI de Synapse : mêmes commandes que .github/workflows/synapse-ci.yml, lancés par
# scripts/ci-local.sh sur l'hôte ou dans le conteneur Linux (sh ci/steps.sh job…).
set -u
UI=app/ui
# Caches persistants entre deux exécutions (fournis par ci-local.sh).
export CARGO_TARGET_DIR="${CI_CACHE:-.}/target"
export npm_config_cache="${CI_CACHE:-.}/npm"
export SY_SECRETS=memory
[ "${CI_LOCAL:-}" != linux ] || export CARGO_HOME="${CI_CACHE}/cargo" PATH="/usr/local/cargo/bin:$PATH"

# ui_deps : installe les dépendances UI une seule fois par exécution.
ui_deps() { [ -d "$UI/node_modules" ] || npm --prefix "$UI" ci --no-audit --no-fund; }

# job_lint : format, clippy strict et frontières des crates.
job_lint() {
  mkdir -p "$UI/dist"
  cargo fmt --all --check
  cargo clippy --locked --workspace --all-targets -- -D warnings
  ./scripts/check-boundaries.sh
}

# job_test_core : tests du cœur (unitaires, sécurité, bout en bout, zéro réseau).
job_test_core() { cargo test --locked --workspace --exclude synapse-app; }

# job_ui : tests, typecheck et build de l'interface.
job_ui() {
  ui_deps
  npm --prefix "$UI" test -- --run
  npm --prefix "$UI" run typecheck
  npm --prefix "$UI" run build
}

# job_tauri_check : compilation de l'app Tauri.
job_tauri_check() { mkdir -p "$UI/dist"; cargo check --locked -p synapse-app; }

# job_bindings : les types TypeScript générés depuis Rust sont à jour.
job_bindings() {
  rm -rf "$UI/src/ipc/generated"
  cargo test -q --locked -p sy-types -p sy-engine --features ts export_bindings
  perl -pi -e 's/\bbigint\b/number/g' "$UI"/src/ipc/generated/*.ts
  if [ -n "$(git status --porcelain -- "$UI/src/ipc/generated")" ]; then
    git status --short -- "$UI/src/ipc/generated"
    return 1
  fi
}

# job_supply_chain : licences, sources et avis de sécurité (Rust et npm).
job_supply_chain() {
  cargo deny check
  ui_deps
  npm --prefix "$UI" audit --audit-level=low
}

# job_windows_check : le cœur compile pour Windows (compilation croisée x86_64-pc-windows-gnu).
job_windows_check() {
  cargo check --locked --workspace --exclude synapse-app --target x86_64-pc-windows-gnu
}

# shellcheck source=ci/steps-lib.sh
. ci/steps-lib.sh
