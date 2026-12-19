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
  bin=${CARGO_TARGET_DIR:-target}/release/sy$ext
fi
[ -f "$bin" ] || { echo "binaire sy introuvable : $bin" >&2; exit 1; }
mkdir -p app/src-tauri/binaries
if [ "$triple" = universal-apple-darwin ]; then
  # tauri-build vérifie d'abord externalBin pour chacune des deux compilations.
  # Le bundle final récupère ensuite le binaire universel qui les réunit.
  /usr/bin/lipo "$bin" -verify_arch arm64 x86_64
  for arch in arm64 x86_64; do
    case "$arch" in arm64) rust_arch=aarch64 ;; x86_64) rust_arch=x86_64 ;; esac
    part="app/src-tauri/binaries/sy-$rust_arch-apple-darwin"
    /usr/bin/lipo "$bin" -thin "$arch" -output "$part"
    chmod +x "$part"
  done
fi
cp "$bin" "app/src-tauri/binaries/sy-$triple$ext"
chmod +x "app/src-tauri/binaries/sy-$triple$ext"
echo "binaire embarqué : app/src-tauri/binaries/sy-$triple$ext"
