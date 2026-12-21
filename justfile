# Synapse — tâches. `just --list` pour tout voir.
set shell := ["bash", "-euo", "pipefail", "-c"]

ui := "app/ui"

# Vérifie toolchain + dépendances système, installe les dépendances UI.
setup:
    ./scripts/check-toolchain.sh
    rustup show active-toolchain
    npm --prefix {{ui}} ci --include=dev --prefer-offline
    @if [[ "$(uname -s)" == Linux ]]; then echo "Linux : sudo apt install libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libssl-dev (voir README)"; fi

# App en mode développement (fenêtre Tauri + rechargement à chaud).
dev:
    cd app/src-tauri && ../ui/node_modules/.bin/tauri dev

# UI seule dans un navigateur, avec backend simulé (aucune donnée réelle).
ui:
    npm --prefix {{ui}} run dev

# Assemble un seul HTML de démonstration autonome, sans données locales ni accès au bureau.
demo *args:
    node app/ui/preview/build.mjs {{args}}

# Crée et contrôle le ZIP à partager (démo, galerie et guide, sans données personnelles).
demo-kit:
    python3 -B scripts/demo_kit.py

# Régénère les captures du README (docs/captures/*.jpg) depuis le mode démo, en headless.
captures *args:
    sh scripts/capture-screenshots.sh {{args}}

# Contrôle les interfaces en Chromium headless, sur des données de démonstration. Voir just audit-ui --help.
audit-ui *args:
    node scripts/audit-ui.mjs {{args}}

# Toute la batterie : Rust (unitaires, sécurité, bout en bout, zéro réseau) + UI.
test:
    mkdir -p {{ui}}/dist
    cargo test --workspace
    cargo test --locked -p sy-llm --example verify_release
    npm --prefix {{ui}} test
    npm --prefix {{ui}} run typecheck
    node app/ui/preview/build.mjs --check

# CI complète locale : poste + conteneur Linux (voir docs/ci-locale.md). Ex. : just ci-local --report
ci-local *args:
    sh scripts/ci-local.sh {{args}}

# Synchronise le questionnaire du mode démo avec les textes et choix réellement embarqués.
gen-questionnaire:
    cargo run --quiet -p sy-onboarding --example questionnaire_ui > {{ui}}/src/ipc/mock-questionnaire.ts.tmp && mv {{ui}}/src/ipc/mock-questionnaire.ts.tmp {{ui}}/src/ipc/mock-questionnaire.ts

# Lints + garde-fous de frontières.
lint:
    node scripts/design-tokens.mjs --check
    cargo run --quiet -p sy-onboarding --example questionnaire_ui -- --check
    mkdir -p {{ui}}/dist
    cargo fmt --all --check
    cargo clippy --workspace --all-targets -- -D warnings
    ./scripts/check-boundaries.sh
    sh scripts/test-release-scripts.sh

# Audit supply-chain (nécessite le réseau pour la base d'avis).
audit:
    cargo deny check
    cargo audit
    npm --prefix {{ui}} audit --audit-level=low

# Régénère les types TypeScript depuis Rust (ts-rs). Ne jamais éditer app/ui/src/ipc/generated à la main.
gen-bindings:
    sh scripts/bindings.sh

# Archive les symboles (.dSYM / .dwp / .pdb) et écrit l'identité du build (target/release/build-id.txt).
build-id:
    #!/usr/bin/env bash
    set -euo pipefail
    shopt -s nullglob
    mkdir -p target/release/symbols
    version=$(awk '/^\[workspace\.package\]/{s=1;next} /^\[/{s=0} s && /^[[:space:]]*version[[:space:]]*=/{sub(/#.*/,""); sub(/.*=[[:space:]]*"/,""); sub(/".*/,""); print; exit}' Cargo.toml)
    git_rev=$(git rev-parse HEAD 2>/dev/null || echo "unknown")
    host_target=$(rustc -vV | awk '/^host:/ { print $2 }')
    built_at=$(date -u +"%Y-%m-%dT%H:%M:%SZ")
    out="target/release/build-id.txt"
    {
      echo "version=${version:-unknown}"
      echo "git_rev=${git_rev}"
      echo "target=${host_target:-unknown}"
      echo "built_at=${built_at}"
    } > "$out"
    for sym in target/release/*.dSYM target/*/release/*.dSYM target/release/*.dwp target/release/*.pdb; do
      [ -e "$sym" ] || continue
      name=$(basename "$sym")
      rm -rf "target/release/symbols/$name"
      cp -R "$sym" "target/release/symbols/$name"
      echo "symbol_archived=target/release/symbols/$name" >> "$out"
    done
    if command -v dwarfdump >/dev/null 2>&1; then
      for item in target/release/sy target/release/synapse target/release/symbols/*.dSYM target/release/bundle/macos/*.app/Contents/MacOS/*; do
        [ -e "$item" ] || continue
        dwarfdump --uuid "$item" 2>/dev/null >> "$out" || true
      done
    elif command -v readelf >/dev/null 2>&1; then
      for bin in target/release/sy target/release/synapse; do
        [ -f "$bin" ] || continue
        bid=$(readelf -n "$bin" 2>/dev/null | awk '/Build ID:/ { print $3; exit }' || true)
        [ -n "$bid" ] && echo "build_id(${bin})=${bid}" >> "$out"
      done
    fi
    echo "identité de build : $out"

# Installeur pour l'OS courant (.dmg/.app, .msi, .AppImage/.deb/.rpm), CLI `sy` embarquée.
build: setup
    sh scripts/prepare-sidecar.sh
    cd app/src-tauri && ../ui/node_modules/.bin/tauri build --config tauri.cli.conf.json
    {{just_executable()}} build-id

# ZIP universel d’essai, signature locale et contrôle après extraction (macOS, sans publication).
mac-candidate *args:
    bash scripts/macos-candidate.sh {{args}}

# CLI headless `sy` en release.
cli:
    cargo build --release -p sy-cli
    {{just_executable()}} build-id
    @echo "binaire : target/release/sy"

# Exerce un sy déjà compilé dans un profil temporaire isolé, sans réseau ni trousseau de l’OS.
test-bundled-cli bin="target/release/sy":
    node scripts/test-bundled-cli.mjs "{{bin}}"

# Diagnostic de l'installation (profil, coffres, trousseau, fournisseurs, outils).
doctor:
    cargo run -q -p sy-cli -- doctor

# CI locale complète.
ci: lint test
    sh scripts/bindings.sh --check
    cargo deny check bans licenses sources

