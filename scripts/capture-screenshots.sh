#!/bin/sh
# Régénère les captures du README (docs/captures/*.jpg) depuis le mode démo de l'UI.
#
# - Démarre `vite` en mode démo (`VITE_SY_MOCK=1`, backend simulé, aucune donnée personnelle).
# - Pilote un Chromium headless avec `agent-browser` (session isolée, jamais le navigateur actif).
# - Taille fixe 1280×800, thème du système de la session headless, visite guidée marquée comme vue.
#
# Usage : sh scripts/capture-screenshots.sh [dossier_de_sortie]   (défaut : docs/captures)
# Prérequis : `npm --prefix app/ui ci` et `agent-browser` dans le PATH.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${1:-"$ROOT/docs/captures"}
PORT=${SY_CAPTURE_PORT:-5199}
URL="http://127.0.0.1:$PORT/"
SESSION="sy-captures-$$"
AB="agent-browser --session $SESSION"

# Capture <fichier> <id de page nav.ts>. Liste figée : l'ordre et les noms sont ceux du README.
CAPTURES="accueil:home recherche:search deposer:drop revue:review aiguillage:routing modeles:models"

# Convertit une capture PNG en JPEG (qualité 85) avec l'outil disponible : ImageMagick, sinon `sips` (macOS).
to_jpeg() {
  if command -v magick >/dev/null 2>&1; then
    magick "$1" -quality 85 "$2"
  elif command -v sips >/dev/null 2>&1; then
    sips -s format jpeg -s formatOptions 85 "$1" --out "$2" >/dev/null
  else
    echo "ni ImageMagick ni sips : impossible de produire $2" >&2
    exit 1
  fi
}

command -v agent-browser >/dev/null 2>&1 || { echo "agent-browser introuvable dans le PATH" >&2; exit 1; }
mkdir -p "$OUT"
TMP=$(mktemp -d)

# Serveur de démo, arrêté à la sortie quoi qu'il arrive (avec la session navigateur).
cd "$ROOT/app/ui"
[ -x node_modules/.bin/vite ] || { echo "dépendances UI absentes : npm --prefix app/ui ci" >&2; exit 1; }
VITE_SY_MOCK=1 ./node_modules/.bin/vite --host 127.0.0.1 --port "$PORT" --strictPort >/dev/null 2>&1 &
VITE_PID=$!
# Ferme la session navigateur et arrête le serveur de démo.
cleanup() {
  $AB close >/dev/null 2>&1 || true
  kill "$VITE_PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT INT TERM

# Attend que le serveur réponde (30 s au plus).
i=0
until curl -sf "$URL" >/dev/null 2>&1; do
  i=$((i + 1))
  [ "$i" -gt 60 ] && { echo "le serveur de démo n'a pas démarré sur $URL" >&2; exit 1; }
  sleep 0.5
done

$AB set viewport 1280 800 >/dev/null
$AB open "$URL" >/dev/null

for entry in $CAPTURES; do
  file=${entry%%:*}
  page=${entry#*:}
  # Écran à ouvrir et visite guidée déjà vue, puis rechargement : l'app relit ses préférences.
  $AB eval "localStorage.setItem('sy.screen', JSON.stringify('$page')); localStorage.setItem('sy.tour.v1', 'done'); location.reload(); true" >/dev/null
  $AB wait "[data-tour=\"page-head\"], [data-screen-ready=\"$page\"]" >/dev/null
  # Laisse finir les animations d'entrée et le premier rendu du fond.
  $AB wait 1500 >/dev/null
  $AB screenshot "$TMP/$file.png" >/dev/null
  to_jpeg "$TMP/$file.png" "$OUT/$file.jpg"
  echo "✓ $file.jpg ($page)"
done
