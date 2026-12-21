#!/bin/sh
# Vérifie le bundle final ou sa copie réextraite, sans ouvrir de fenêtre ni utiliser un coffre existant.
set -eu
[ "$#" -eq 1 ] || { echo "Usage : sh scripts/check-macos-app.sh CHEMIN/Synapse.app" >&2; exit 2; }
app=$(cd "$1" && pwd -P)
cd "$(dirname "$0")/.."
info="$app/Contents/Info.plist"
bin="$app/Contents/MacOS"
version=$(node -p "require('./app/ui/package.json').version")
test "$(/usr/bin/plutil -extract CFBundleIdentifier raw -o - "$info")" = org.synapse.desktop
test "$(/usr/bin/plutil -extract CFBundleShortVersionString raw -o - "$info")" = "$version"
test "$(/usr/bin/plutil -extract CFBundleExecutable raw -o - "$info")" = synapse-app
test "$(/usr/bin/plutil -extract CFBundleIconFile raw -o - "$info")" = icon.icns
for exe in "$bin/sy" "$bin/synapse-app"; do
  test -x "$exe" && test ! -L "$exe" || exit 1
  /usr/bin/lipo "$exe" -verify_arch arm64 x86_64
  /usr/bin/codesign --verify --strict --all-architectures "$exe"
done
/usr/bin/codesign --verify --deep --strict --all-architectures "$app"

# La liste de Git est indépendante des fichiers non suivis présents sur la machine de compilation.
node - "$app" <<'JS'
const { execFileSync } = require("node:child_process");
const { readdirSync, lstatSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const contents = join(process.argv[2], "Contents");
const resources = join(contents, "Resources");
assert.deepEqual(readdirSync(join(contents, "MacOS")).sort(), ["sy", "synapse-app"]);
const files = execFileSync("git", ["ls-files", "-z", "--", "presets", "plugins", "docs/extending"],
  { encoding: "utf8" }).split("\0").filter(Boolean);
assert.ok(files.includes("presets/pricing.toml") && files.includes("docs/extending/add-screen.md"));
const expected = new Set(["icon.icns", ...files]);
/** Refuse une ressource étrangère au dépôt ou un lien qui sortirait du bundle. */
function verify(folder) {
  for (const name of readdirSync(join(resources, folder))) {
    const relative = join(folder, name);
    const file = join(resources, relative);
    const stat = lstatSync(file);
    if (stat.isDirectory()) { verify(relative); continue; }
    assert.ok(stat.isFile() && expected.delete(relative), "Ressource inattendue dans le paquet");
    const source = relative === "icon.icns" ? "app/src-tauri/icons/icon.icns" : relative;
    assert.ok(readFileSync(file).equals(readFileSync(source)), "Ressource modifiée : " + source);
  }
}
verify("");
assert.equal(expected.size, 0, "Ressources manquantes dans le paquet");
console.log("✓ App universelle, icône Synapse et " + files.length + " ressources de distribution conformes");
JS

node scripts/test-bundled-cli.mjs "$bin/sy" --presets "$app/Contents/Resources/presets"
if [ "$(uname -m)" = arm64 ] && [ -x /Library/Apple/usr/libexec/oah/libRosettaRuntime ]; then
  echo "Vérification de la tranche Intel sous Rosetta"
  node scripts/test-bundled-cli.mjs "$bin/sy" --intel --presets "$app/Contents/Resources/presets"
fi
