#!/bin/sh
# Régénère les captures du README (docs/captures/*.jpg) depuis le mode démo de l'UI.
#
# - Démarre `vite` en mode démo (`VITE_SY_MOCK=1`, backend simulé, aucune donnée personnelle).
# - Pilote un Chromium headless avec `agent-browser` (session isolée, jamais le navigateur actif).
# - Images en 720×520 et 1440×900, thèmes sombre et clair, visite guidée marquée comme vue.
#
# Usage : sh scripts/capture-screenshots.sh [dossier_de_sortie]   (défaut : docs/captures)
# Prérequis : `npm --prefix app/ui ci` et `agent-browser` dans le PATH.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-"$ROOT/docs/captures"}
# Capture <fichier> <id de page nav.ts>. Liste figée : l'ordre et les noms sont ceux du README.
CAPTURES="accueil:home recherche:search deposer:drop revue:review aiguillage:routing modeles:models"

# Convertit une capture PNG en JPEG (qualité 90) avec l'outil disponible : ImageMagick, sinon `sips` (macOS).
to_jpeg() {
  if command -v magick >/dev/null 2>&1; then
    magick "$1" -quality 90 "$2"
  elif command -v sips >/dev/null 2>&1; then
    sips -s format jpeg -s formatOptions 90 "$1" --out "$2" >/dev/null
  else
    echo "ni ImageMagick ni sips : impossible de produire $2" >&2
    exit 1
  fi
}

mkdir -p "$OUT"
# Les PNG des deux thèmes restent disponibles dans le dossier du rapport pour la revue visuelle.
TMP=$(mktemp -d "${TMPDIR:-/tmp}/synapse-captures.XXXXXXXX")
SY_UI_OUT="$TMP" node "$ROOT/scripts/audit-ui.mjs" --capture
for entry in $CAPTURES; do
  file=${entry%:*}
  page=${entry#*:}
  to_jpeg "$TMP/showcase-1440-dark-fixed-$page.png" "$OUT/$file.jpg"
  echo "✓ $file.jpg ($page)"
done
