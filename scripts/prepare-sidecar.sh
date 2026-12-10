#!/bin/sh
# Prépare le binaire `sy` embarqué dans le bundle Tauri (T-002).
# Usage : scripts/prepare-sidecar.sh [BINAIRE] [TRIPLET]
#   BINAIRE : sy déjà compilé (défaut : compile sy-cli en release puis target/release/sy)
#   TRIPLET : triplet Rust attendu par Tauri (défaut : celui de l'hôte ; universal-apple-darwin pour un .app universel)
# Résultat : app/src-tauri/binaries/sy-<TRIPLET>[.exe], lu par tauri.cli.conf.json (externalBin).
set -eu
cd "$(dirname "$0")/.."
triple=${2:-$(rustc -vV | sed -n 's/^host: //p')}
case "$triple" in *windows*) ext=.exe ;; *) ext= ;; esac
if [ -n "${1:-}" ]; then
  bin=$1
else
  cargo build --release --locked -p sy-cli
  bin=target/release/sy$ext
fi
[ -f "$bin" ] || { echo "binaire sy introuvable : $bin" >&2; exit 1; }
mkdir -p app/src-tauri/binaries
cp "$bin" "app/src-tauri/binaries/sy-$triple$ext"
chmod +x "app/src-tauri/binaries/sy-$triple$ext"
echo "binaire embarqué : app/src-tauri/binaries/sy-$triple$ext"
