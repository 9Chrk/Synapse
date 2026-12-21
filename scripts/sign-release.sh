#!/usr/bin/env bash
# Signe tous les installeurs et leurs métadonnées en une seule passe, dans le job de publication.
set -euo pipefail
cd "$(dirname "$0")/.."
tag=${GITHUB_REF_NAME:?tag de publication attendu}
version=${tag#sy-v}
: "${TAURI_SIGNING_PRIVATE_KEY:?identité de signature de mise à jour absente}"
test -s notes.md
test ! -e dist/SHA256SUMS
test ! -e dist/latest.json
root=$(mktemp -d)
export LC_ALL=C

# La signature du manifeste couvre aussi le numéro de version et les associations par OS.
sh scripts/update-manifest.sh fragment "dist/Synapse_${version}_universal.dmg" "$tag" darwin-aarch64 darwin-x86_64 > "$root/mac.json"
sh scripts/update-manifest.sh fragment "dist/Synapse_${version}_x64_en-US.msi" "$tag" windows-x86_64 > "$root/win.json"
sh scripts/update-manifest.sh fragment "dist/Synapse_${version}_amd64.AppImage" "$tag" linux-x86_64 > "$root/linux.json"
sh scripts/update-manifest.sh merge "$version" notes.md "$root/mac.json" "$root/win.json" "$root/linux.json" > dist/latest.json
app/ui/node_modules/.bin/tauri signer sign dist/latest.json >/dev/null

# SHA256SUMS inclut les signatures précédentes, jamais lui-même ni sa propre signature.
(cd dist && sha256sum -- *) > "$root/SHA256SUMS"
mv "$root/SHA256SUMS" dist/
app/ui/node_modules/.bin/tauri signer sign dist/SHA256SUMS >/dev/null
