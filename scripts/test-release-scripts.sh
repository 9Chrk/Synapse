#!/bin/sh
# Autotest des scripts de release (T-024) sur des assets factices, dans un dossier temporaire.
# Lancé par `just lint` : aucun réseau, aucune publication.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$root/target"
tmp=$(mktemp -d "$root/target/release-tests.XXXXXXXX")
ok() { echo "✓ $1"; }
ko() { echo "✗ $1" >&2; exit 1; }

# 1. Notes : section exacte, sans la suivante ; version absente refusée.
cat > "$tmp/CHANGELOG.md" <<'MD'
# Journal
## [Non publié]
- à venir
## [1.2.3] — 2026-12-10
### Ajouté
- Une fonction.

## [1.2.2] — 2026-12-01
- Ancienne.
MD
notes=$(sh "$root/scripts/release-notes.sh" sy-v1.2.3 "$tmp/CHANGELOG.md")
[ "$notes" = "$(printf '### Ajouté\n- Une fonction.')" ] || ko "notes inattendues : $notes"
sh "$root/scripts/release-notes.sh" 9.9.9 "$tmp/CHANGELOG.md" 2>/dev/null && ko "version absente acceptée"
ok "release-notes.sh"

# 2. Manifestes : SHA-256 des fichiers et URL de la release.
mkdir -p "$tmp/dl"
printf 'dmg' > "$tmp/dl/Synapse_1.2.3_universal.dmg"
printf 'msi' > "$tmp/dl/Synapse_1.2.3_x64_en-US.msi"
sh "$root/scripts/package-manifests.sh" 1.2.3 "$tmp/dl/Synapse_1.2.3_universal.dmg" "$tmp/dl/Synapse_1.2.3_x64_en-US.msi" "$tmp/out" >/dev/null
dmg_sha=$( (sha256sum "$tmp/dl/Synapse_1.2.3_universal.dmg" 2>/dev/null || shasum -a 256 "$tmp/dl/Synapse_1.2.3_universal.dmg") | cut -d' ' -f1)
grep -q "sha256 \"$dmg_sha\"" "$tmp/out/homebrew/synapse.rb" || ko "cask sans le bon SHA-256"
grep -q 'releases/download/sy-v1.2.3/Synapse_1.2.3_universal.dmg' "$tmp/out/homebrew/synapse.rb" || ko "cask sans la bonne URL"
grep -q 'InstallerSha256: [0-9A-F]\{64\}$' "$tmp/out/winget/9Chrk.Synapse.installer.yaml" || ko "winget sans SHA-256 majuscule"
for f in 9Chrk.Synapse.yaml 9Chrk.Synapse.installer.yaml 9Chrk.Synapse.locale.fr-FR.yaml; do
  grep -q 'PackageVersion: 1.2.3' "$tmp/out/winget/$f" || ko "winget $f sans version"
done
sh "$root/scripts/package-manifests.sh" '1.2;rm' "$tmp/dl/Synapse_1.2.3_universal.dmg" "$tmp/dl/Synapse_1.2.3_x64_en-US.msi" "$tmp/x" 2>/dev/null && ko "version invalide acceptée"
ok "package-manifests.sh"

# 3. Les fragments sont complets et non ambigus. Aucun appel au programme de signature ici.
printf '%s\n' '{"darwin-aarch64":{"url":"mac","signature":"a"},"darwin-x86_64":{"url":"mac","signature":"a"}}' > "$tmp/mac.json"
printf '%s\n' '{"linux-x86_64":{"url":"linux","signature":"b"}}' > "$tmp/linux.json"
printf '%s\n' '{"windows-x86_64":{"url":"win","signature":"c"}}' > "$tmp/win.json"
sh "$root/scripts/update-manifest.sh" merge 1.2.3 "$tmp/CHANGELOG.md" "$tmp/mac.json" "$tmp/linux.json" "$tmp/win.json" > "$tmp/latest.json"
sh "$root/scripts/update-manifest.sh" merge 1.2.3 "$tmp/CHANGELOG.md" "$tmp/mac.json" "$tmp/win.json" >/dev/null 2>&1 && ko "fragment absent accepté"
sh "$root/scripts/update-manifest.sh" merge 1.2.3 "$tmp/CHANGELOG.md" "$tmp/mac.json" "$tmp/linux.json" "$tmp/win.json" "$tmp/win.json" >/dev/null 2>&1 && ko "plateforme en double acceptée"
ok "update-manifest.sh"
python3 -B "$root/scripts/test_release_assets.py"
python3 -B "$root/scripts/test_stage_release.py"
python3 -B "$root/scripts/test_native_packages.py"
python3 -B "$root/scripts/test_demo_kit.py"
