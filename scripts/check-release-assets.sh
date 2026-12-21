#!/bin/sh
# Usage : sh scripts/check-release-assets.sh DOSSIER VERSION [--signed]
# Les fichiers non signés ne sont admis que pour vérifier un assemblage de développement.
set -eu
[ "$#" -eq 2 ] || { [ "$#" -eq 3 ] && [ "$3" = --signed ]; } || {
  echo "Usage : $0 DOSSIER VERSION [--signed]" >&2
  exit 2
}
root=$(cd "$(dirname "$0")/.." && pwd)
folder=$(cd "$1" && pwd -P)
cd "$root"
python3 -B scripts/release_assets.py "$folder" "$2" ${3:+"$3"}
if [ "${3:-}" = --signed ]; then
  cargo run --locked --quiet -p sy-llm --example verify_release -- "$folder"
else
  echo "Contrôle local sans signature. Ce résultat ne valide pas une publication."
fi
