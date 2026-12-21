# Image de la CI locale de Synapse (scripts/ci-local.sh linux) : Rust stable, Node 24,
# dépendances système de Tauri (Linux) et chaîne mingw pour vérifier la compilation Windows.
FROM rust:1-bookworm
ENV LANG=C.UTF-8 LC_ALL=C.UTF-8
RUN apt-get update \
 && apt-get install -y --no-install-recommends libwebkit2gtk-4.1-dev libayatana-appindicator3-dev \
    librsvg2-dev libssl-dev libdbus-1-dev perl git ca-certificates gcc-mingw-w64-x86-64 python3 jq \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node:24-bookworm-slim /usr/local/bin/node /usr/local/bin/node
COPY --from=node:24-bookworm-slim /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm \
 && ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx \
 && rustup toolchain install stable --profile minimal -c clippy -c rustfmt -t x86_64-pc-windows-gnu \
 && rustup default stable \
 && cargo install --locked cargo-deny \
 && git config --system --add safe.directory '*' \
 && useradd -m ci && mkdir -p /cache && chown ci /cache
# Utilisateur non root : des tests vérifient le comportement sur des dossiers illisibles.
USER ci
