#!/bin/sh
# Manifestes de distribution (T-024), prêts à pousser à la main ; rien n'est publié ici.
#
#   scripts/package-manifests.sh VERSION DMG MSI SORTIE
#
# Écrit dans SORTIE :
#   - homebrew/synapse.rb : Cask pour un tap personnel (`brew install --cask 9chrk/tap/synapse`) ;
#   - winget/9Chrk.Synapse*.yaml : manifeste Winget 1.6 (version, installeur, locale) pour
#     une PR sur microsoft/winget-pkgs.
# Les URL pointent vers la release GitHub `sy-vVERSION` ; les SHA-256 sont calculés ici.
set -eu
[ $# -eq 4 ] || { echo "usage : $0 VERSION DMG MSI SORTIE" >&2; exit 2; }
case "$1" in sy-v*) version=${1#sy-v} ;; v*) version=${1#v} ;; *) version=$1 ;; esac
dmg=$2 msi=$3 out=$4
for f in "$dmg" "$msi"; do [ -f "$f" ] && [ -s "$f" ] && [ ! -L "$f" ] || { echo "installeur vide ou introuvable : $f" >&2; exit 1; }; done
case "$version" in *[!0-9.]*|'') echo "version invalide : $version" >&2; exit 1 ;; esac
printf '%s\n' "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || exit 1
[ "${dmg##*/}" = "Synapse_${version}_universal.dmg" ] && [ "${msi##*/}" = "Synapse_${version}_x64_en-US.msi" ] || {
  echo "Les noms des installeurs doivent correspondre à la version et à la plateforme." >&2
  exit 1
}

repo="https://github.com/9Chrk/Synapse"
base="$repo/releases/download/sy-v$version"

# SHA-256 hexadécimal d'un fichier (sha256sum sous Linux, shasum sous macOS).
sha256() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}
dmg_name=$(basename "$dmg")
msi_name=$(basename "$msi")
dmg_sha=$(sha256 "$dmg")
msi_sha=$(sha256 "$msi" | tr '[:lower:]' '[:upper:]')

mkdir -p "$out/homebrew" "$out/winget"
cat > "$out/homebrew/synapse.rb" <<RUBY
cask "synapse" do
  version "$version"
  sha256 "$dmg_sha"

  url "$base/$dmg_name"
  name "Synapse"
  desc "Ingestion sûre vers des coffres Obsidian, avec revue des écritures"
  homepage "$repo"

  depends_on macos: ">= :big_sur"

  app "Synapse.app"
  binary "#{appdir}/Synapse.app/Contents/MacOS/sy"

  zap trash: [
    "~/Library/Application Support/org.synapse.Synapse",
    "~/Library/Application Support/org.synapse.desktop",
    "~/Library/Caches/org.synapse.desktop",
    "~/Library/WebKit/org.synapse.desktop",
  ]
end
RUBY

id="9Chrk.Synapse"
mv_="1.6.0"
cat > "$out/winget/$id.yaml" <<YAML
PackageIdentifier: $id
PackageVersion: $version
DefaultLocale: fr-FR
ManifestType: version
ManifestVersion: $mv_
YAML
cat > "$out/winget/$id.installer.yaml" <<YAML
PackageIdentifier: $id
PackageVersion: $version
InstallerType: wix
Installers:
  - Architecture: x64
    InstallerUrl: $base/$msi_name
    InstallerSha256: $msi_sha
ManifestType: installer
ManifestVersion: $mv_
YAML
cat > "$out/winget/$id.locale.fr-FR.yaml" <<YAML
PackageIdentifier: $id
PackageVersion: $version
PackageLocale: fr-FR
Publisher: 9Chrk
PublisherUrl: https://github.com/9Chrk
PackageName: Synapse
PackageUrl: $repo
License: Apache-2.0
LicenseUrl: $repo/blob/main/LICENSE
ShortDescription: Ingestion sûre vers des coffres Obsidian, avec revue des écritures.
ReleaseNotesUrl: $repo/releases/tag/sy-v$version
ManifestType: defaultLocale
ManifestVersion: $mv_
YAML
echo "manifestes écrits dans $out (Homebrew : $dmg_name, Winget : $msi_name)"
