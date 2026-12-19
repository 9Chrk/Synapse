#!/bin/sh
# Manifeste de mise à jour `latest.json` (T-003, ADR 0009), lu par sy-llm::update.
#
#   scripts/update-manifest.sh fragment INSTALLEUR TAG CLÉ... > fragment.json
#     Signe INSTALLEUR avec la clé minisign du projet (`tauri signer sign`, secrets
#     TAURI_SIGNING_PRIVATE_KEY[_PASSWORD]) et écrit un fragment
#     { "CLÉ": { "url": …, "signature": … } } pour chaque clé de plateforme (darwin-aarch64…).
#   scripts/update-manifest.sh merge VERSION NOTES_FICHIER FRAGMENT... > latest.json
#     Fusionne les fragments en { version, notes, pub_date, platforms }.
#
# Sans clé privée, `fragment` s'arrête proprement (code 3) : pas de manifeste, pas de mise à jour.
set -eu
cd "$(dirname "$0")/.."
repo_url="https://github.com/9Chrk/Synapse/releases/download"

case "${1:-}" in
  fragment)
    [ $# -ge 4 ] || { echo "usage : $0 fragment INSTALLEUR TAG CLÉ..." >&2; exit 2; }
    file=$2 tag=$3
    shift 3
    if [ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" ]; then
      echo "TAURI_SIGNING_PRIVATE_KEY absent : installeur non signé, aucun manifeste" >&2
      exit 3
    fi
    [ -f "$file" ] && [ -s "$file" ] && [ ! -L "$file" ] || { echo "installeur vide ou introuvable : $file" >&2; exit 1; }
    app/ui/node_modules/.bin/tauri signer sign "$file" >/dev/null
    sig=$(cat "$file.sig")
    url="$repo_url/$tag/$(basename "$file")"
    for key in "$@"; do printf '%s\n' "$key"; done |
      jq -R --arg url "$url" --arg sig "$sig" -n '[inputs] | map({(.): {url: $url, signature: $sig}}) | add'
    ;;
  merge)
    [ $# -ge 4 ] || { echo "usage : $0 merge VERSION NOTES_FICHIER FRAGMENT..." >&2; exit 2; }
    version=$2 notes=$3
    shift 3
    jq -es --arg v "$version" --rawfile notes "$notes" --arg date "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
      'if ([.[] | keys[]] | sort) == ["darwin-aarch64","darwin-x86_64","linux-x86_64","windows-x86_64"]
       and all(.[] []; (.signature | type == "string" and length > 0) and (.url | type == "string" and length > 0))
       and ($notes | test("[^[:space:]]"))
       then {version: $v, notes: ($notes | .[0:2000]), pub_date: $date, platforms: (add)}
       else error("Manifeste incomplet ou plateforme en double") end' "$@"
    ;;
  *)
    echo "usage : $0 fragment|merge …" >&2
    exit 2
    ;;
esac
