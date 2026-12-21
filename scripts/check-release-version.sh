#!/usr/bin/env bash
# SY-63 : vérifie que le tag de release (`sy-vX.Y.Z`) correspond exactement aux
# versions du workspace, de l’application, de l’interface et de son verrou npm.
set -euo pipefail

tag="${1:-}"
if [ -z "$tag" ]; then
  echo "✗ usage : $0 <tag>  (attendu : sy-vX.Y.Z)" >&2
  exit 1
fi

if [[ ! "$tag" =~ ^sy-v((0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*))$ ]]; then
  echo "✗ tag invalide : '$tag' (format attendu : sy-vX.Y.Z)" >&2
  exit 1
fi
tag_version="${BASH_REMATCH[1]}"

sy_root="$(cd "$(dirname "$0")/.." && pwd)"
cargo_toml="$sy_root/Cargo.toml"
tauri_conf="$sy_root/app/src-tauri/tauri.conf.json"

if [ ! -f "$cargo_toml" ]; then
  echo "✗ fichier introuvable : $cargo_toml" >&2
  exit 1
fi
if [ ! -f "$tauri_conf" ]; then
  echo "✗ fichier introuvable : $tauri_conf" >&2
  exit 1
fi

cargo_version=$(awk '
  /^\[workspace\.package\][[:space:]]*(#.*)?$/ { in_pkg=1; next }
  /^\[/ { in_pkg=0 }
  in_pkg {
    sub(/#.*/, "")
    if ($0 ~ /^[[:space:]]*version[[:space:]]*=/) {
      sub(/^[[:space:]]*version[[:space:]]*=[[:space:]]*"/, "")
      sub(/".*$/, "")
      print
      exit
    }
  }
' "$cargo_toml")

if [ -z "$cargo_version" ]; then
  echo "✗ impossible d'extraire [workspace.package].version depuis $cargo_toml" >&2
  exit 1
fi

if command -v jq >/dev/null 2>&1; then
  tauri_version=$(jq -r '.version // empty' "$tauri_conf")
elif command -v python3 >/dev/null 2>&1; then
  tauri_version=$(python3 -c 'import json, sys; print(json.load(open(sys.argv[1])).get("version", ""))' "$tauri_conf")
else
  tauri_version=$(awk '
    /"version"[[:space:]]*:/ {
      sub(/^.*"version"[[:space:]]*:[[:space:]]*"/, "")
      sub(/".*$/, "")
      print
      exit
    }
  ' "$tauri_conf")
fi

if [ -z "$tauri_version" ]; then
  echo "✗ impossible d'extraire .version depuis $tauri_conf" >&2
  exit 1
fi

if [ "$tag_version" != "$cargo_version" ] || [ "$tag_version" != "$tauri_version" ] || [ "$cargo_version" != "$tauri_version" ]; then
  echo "✗ incohérence de version :" >&2
  echo "    tag             : $tag (version $tag_version)" >&2
  echo "    Cargo.toml      : $cargo_version" >&2
  echo "    tauri.conf.json : $tauri_version" >&2
  exit 1
fi

node - "$sy_root" "$tag_version" <<'JS'
const fs = require("node:fs");
const root = process.argv[2];
const version = process.argv[3];
for (const name of ["package.json", "package-lock.json"]) {
  const file = JSON.parse(fs.readFileSync(root + "/app/ui/" + name, "utf8"));
  if (file.version !== version || (name === "package-lock.json" && file.packages?.[""]?.version !== version)) {
    console.error("Version incohérente dans app/ui/" + name);
    process.exit(1);
  }
}
JS
echo "✓ Versions alignées sur $tag_version dans Cargo, Tauri, le front et le verrou npm."
