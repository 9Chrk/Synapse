#!/bin/sh
# Contrôle d'une release téléchargée (T-024) : tous les assets attendus sont là et
# SHA256SUMS correspond. Ne publie rien.
#
#   scripts/check-release-assets.sh DOSSIER VERSION [--signed]
#
# --signed : exige aussi latest.json (mises à jour signées, ADR 0009) avec les 4 plateformes.
set -eu
[ $# -ge 2 ] || { echo "usage : $0 DOSSIER VERSION [--signed]" >&2; exit 2; }
dir=$1
version=$(printf '%s' "$2" | sed 's/^sy-v//; s/^v//')
signed=${3:-}
fail=0
# Signale un asset manquant sans arrêter le contrôle.
need() {
  # shellcheck disable=SC2086
  if ! ls $1 >/dev/null 2>&1; then echo "✗ manquant : $2 ($1)"; fail=1; else echo "✓ $2"; fi
}
cd "$dir"
need "*_${version}_universal.dmg" "installeur macOS (dmg universel)"
need "*_${version}_x64*.msi" "installeur Windows (msi)"
need "*_${version}_amd64.AppImage" "AppImage Linux"
need "*_${version}_amd64.deb" "paquet Debian"
need "sy-macos-universal.tar.gz" "CLI sy macOS"
need "sy-windows-x86_64.zip" "CLI sy Windows"
need "sy-linux-x86_64.tar.gz" "CLI sy Linux"
need "*.cdx.json" "SBOM CycloneDX"
need "SHA256SUMS" "sommes de contrôle"
if [ -f SHA256SUMS ]; then
  if command -v sha256sum >/dev/null 2>&1; then check="sha256sum -c --quiet"; else check="shasum -a 256 -c --quiet"; fi
  if $check SHA256SUMS; then echo "✓ SHA256SUMS cohérent"; else echo "✗ SHA256SUMS ne correspond pas"; fail=1; fi
fi
if [ "$signed" = "--signed" ]; then
  need "latest.json" "manifeste de mise à jour"
  if [ -f latest.json ]; then
    for p in darwin-aarch64 darwin-x86_64 windows-x86_64 linux-x86_64; do
      if grep -q "\"$p\"" latest.json; then echo "✓ latest.json : $p"; else echo "✗ latest.json sans $p"; fail=1; fi
    done
    grep -q "\"version\": *\"$version\"" latest.json || { echo "✗ latest.json : version différente de $version"; fail=1; }
  fi
fi
[ "$fail" = 0 ] && echo "release $version complète" || { echo "release $version incomplète"; exit 1; }
