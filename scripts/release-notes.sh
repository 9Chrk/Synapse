#!/bin/sh
# Notes de version (T-024) : imprime la section `## [VERSION]` de CHANGELOG.md, sans son
# titre, jusqu'à la section suivante. Sert de corps à la release GitHub et à latest.json.
#
#   scripts/release-notes.sh VERSION [CHANGELOG]      (VERSION : 1.0.0, ou un tag sy-v1.0.0)
#
# Code 1 si la section est absente ou vide : on ne publie pas une version sans notes.
set -eu
[ $# -ge 1 ] || { echo "usage : $0 VERSION [CHANGELOG]" >&2; exit 2; }
case "$1" in sy-v*) version=${1#sy-v} ;; v*) version=${1#v} ;; *) version=$1 ;; esac
case "$version" in *[!0-9.]*|'') echo "Version non valide." >&2; exit 2 ;; esac
printf '%s\n' "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || exit 2
changelog=${2:-"$(dirname "$0")/../CHANGELOG.md"}
[ -f "$changelog" ] || { echo "CHANGELOG introuvable : $changelog" >&2; exit 1; }

notes=$(awk -v v="$version" '
  /^## / { inside = (index($0, "## [" v "]") == 1); if (inside) found++; next }
  inside && /[^[:space:]]/ {
    if (started && blank) print ""
    started=1; blank=0; print; next
  }
  inside { blank=1 }
  END { if (found != 1) exit 1 }
' "$changelog") || { echo "Section de version manquante ou répétée." >&2; exit 1; }

if [ -z "$(printf '%s' "$notes" | tr -d '[:space:]')" ]; then
  echo "aucune note pour la version $version dans $changelog" >&2
  exit 1
fi
printf '%s\n' "$notes"
