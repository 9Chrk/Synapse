#!/bin/sh
# Notes de version (T-024) : imprime la section `## [VERSION]` de CHANGELOG.md, sans son
# titre, jusqu'à la section suivante. Sert de corps à la release GitHub et à latest.json.
#
#   scripts/release-notes.sh VERSION [CHANGELOG]      (VERSION : 1.0.0, ou un tag sy-v1.0.0)
#
# Code 1 si la section est absente ou vide : on ne publie pas une version sans notes.
set -eu
[ $# -ge 1 ] || { echo "usage : $0 VERSION [CHANGELOG]" >&2; exit 2; }
version=$(printf '%s' "$1" | sed 's/^sy-v//; s/^v//')
changelog=${2:-"$(dirname "$0")/../CHANGELOG.md"}
[ -f "$changelog" ] || { echo "CHANGELOG introuvable : $changelog" >&2; exit 1; }

notes=$(awk -v v="$version" '
  /^## \[/ { inside = (index($0, "## [" v "]") == 1); next }
  inside { print }
' "$changelog" | sed -e :a -e '/^\n*$/{$d;N;ba' -e '}' | sed '/./,$!d')

if [ -z "$(printf '%s' "$notes" | tr -d '[:space:]')" ]; then
  echo "aucune note pour la version $version dans $changelog" >&2
  exit 1
fi
printf '%s\n' "$notes"
