#!/bin/bash
# Prépare une archive d'essai locale, isolée du bundle de publication. Aucune clé requise.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ ${1:-} == --help ]]; then
  echo "Usage : just mac-candidate"
  echo "Prérequis : macOS, just setup et rustup target add aarch64-apple-darwin x86_64-apple-darwin."
  echo "Sortie : target/synapse-v1/candidat.*/. Signature locale uniquement, sans notarisation."
  exit 0
fi
[[ $# == 0 && $(uname -s) == Darwin ]] || { echo "Cette commande s'exécute sur macOS sans argument." >&2; exit 2; }
for arch in aarch64-apple-darwin x86_64-apple-darwin; do
  rustup target list --installed | grep -Fx "$arch" >/dev/null || { echo "Cible manquante. Exécuter rustup target add $arch" >&2; exit 1; }
done
[[ -x app/ui/node_modules/.bin/tauri ]] || { echo "Exécuter just setup avant l’assemblage." >&2; exit 1; }
version=$(node -p "require('./app/ui/package.json').version")
scripts/check-release-version.sh "sy-v$version"
export MACOSX_DEPLOYMENT_TARGET=11.0
export CARGO_TARGET_DIR="$PWD/target/synapse-v1"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-6}"
cargo build --locked --release -p sy-cli --target aarch64-apple-darwin --target x86_64-apple-darwin
/usr/bin/lipo -create "$CARGO_TARGET_DIR/aarch64-apple-darwin/release/sy" "$CARGO_TARGET_DIR/x86_64-apple-darwin/release/sy" -output "$CARGO_TARGET_DIR/sy"
sh scripts/prepare-sidecar.sh "$CARGO_TARGET_DIR/sy" universal-apple-darwin
(
  cd app/src-tauri
  ../ui/node_modules/.bin/tauri build --ci --no-bundle --no-sign --target universal-apple-darwin --config tauri.cli.conf.json -- --locked
  ../ui/node_modules/.bin/tauri bundle --ci --no-sign --target universal-apple-darwin --bundles app --config tauri.cli.conf.json
)

# Ne jamais re-signer un bundle de diffusion. La copie locale part dans son propre répertoire.
out=$(mktemp -d "$CARGO_TARGET_DIR/candidat.XXXXXXXX")
app="$out/Synapse.app"
ditto "$CARGO_TARGET_DIR/universal-apple-darwin/release/bundle/macos/Synapse.app" "$app"
/usr/bin/codesign --force --sign - --timestamp=none "$app/Contents/MacOS/sy"
/usr/bin/codesign --force --sign - --timestamp=none "$app"
archive="Synapse-$version-candidate-macOS-universal.zip"
ditto -c -k --keepParent "$app" "$out/$archive"
(cd "$out" && shasum -a 256 "$archive" > "$archive.sha256" && shasum -a 256 -c "$archive.sha256")
ditto -x -k "$out/$archive" "$out/controle"
sh scripts/check-macos-app.sh "$out/controle/Synapse.app"
echo "Archive locale vérifiée, sans signature Developer ID ni notarisation"
echo "$out/$archive"
