/** Teste le binaire réellement distribué, dans un répertoire neuf et sans configuration personnelle. */
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import assert from "node:assert/strict";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { intel: { type: "boolean" }, presets: { type: "string" }, help: { type: "boolean" } },
});
const { intel, presets } = values;
if (values.help || positionals.length !== 1 || (intel && process.platform !== "darwin") || presets === "") {
  console.log("Usage : node scripts/test-bundled-cli.mjs CHEMIN_DU_BINAIRE_SY [--intel] [--presets DOSSIER_ATTENDU]");
  process.exit(values.help ? 0 : 2);
}
const executable = resolve(positionals[0]);
const version = JSON.parse(readFileSync(new URL("../app/ui/package.json", import.meta.url), "utf8")).version;
const root = mkdtempSync(join(tmpdir(), "synapse-essai-"));
const home = join(root, "profil neuf");
const vault = join(root, "Coffre de démonstration");
const cwd = join(root, "démarrage");
mkdirSync(cwd);
const env = {
  HOME: root, USERPROFILE: root, SY_HOME: home, SY_SECRETS: "memory",
  XDG_CONFIG_HOME: root, XDG_DATA_HOME: root, LOCALAPPDATA: root, APPDATA: root,
  LANG: "en_US.UTF-8", PATH: process.env.PATH, SystemRoot: process.env.SystemRoot,
  TMPDIR: root, TEMP: root, TMP: root,
};

/** Teste le binaire installé ou sa copie portable, y compris sous Rosetta. */
function invoke(program, ...args) {
  const command = intel ? "/usr/bin/arch" : program;
  const params = intel ? ["-x86_64", program, ...args] : args;
  return execFileSync(command, params, { cwd, env, encoding: "utf8", timeout: 45_000, windowsHide: true }).trim();
}

/** Une invocation représente une nouvelle ouverture, avec les mêmes données éphémères. */
function run(...args) {
  return invoke(executable, ...args);
}

/** Refuse une commande qui renvoie un texte libre à la place du contrat JSON. */
function json(...args) {
  return JSON.parse(run("--json", ...args));
}

console.log("Essai de la CLI dans " + root);
assert.equal(run("--version"), "sy " + version);
if (presets) {
  // Le chemin attendu ne doit jamais guider la recherche de la CLI.
  const found = JSON.parse(run("doctor", "--bundle"));
  assert.equal(found.presets_source, "disk", "La CLI n’a pas trouvé les ressources du paquet.");
  assert.equal(realpathSync.native(found.presets_dir), realpathSync.native(presets), "La CLI a choisi un autre dossier de ressources.");
  console.log("✓ Ressources du paquet retrouvées sans SY_PRESETS");
  const portable = join(cwd, process.platform === "win32" ? "sy.exe" : "sy");
  copyFileSync(executable, portable, constants.COPYFILE_EXCL);
  try {
    const isolated = JSON.parse(invoke(portable, "doctor", "--bundle"));
    assert.equal(isolated.presets_source, "embedded", "La copie autonome dépend encore de ressources externes.");
    console.log("✓ Copie autonome indépendante du dossier de compilation");
  } finally {
    unlinkSync(portable);
  }
} else {
  env.SY_PRESETS = join(root, "absent");
}
const answers = join(root, "answers.json");
writeFileSync(answers, JSON.stringify({
  vault_path: vault, usage: ["cours", "perso"], structure: ["keep"], llm_mode: ["none"], automation: ["review"],
}));
run("init", "--answers", answers);
run("profile", "validate");
assert.deepEqual(json("status").allowed_hosts, []);
assert.ok(existsSync(vault), "Le coffre sélectionné doit être créé.");
console.log("✓ Profil neuf et mode sans IA");

const source = join(root, "chapitre-1.md");
const text = "# Chapitre 1\nExemple de symétrie autour du centre.\n";
writeFileSync(source, text);
const id = run("add", source).match(/^\+\s+(\S+)/)?.[1];
assert.ok(id, "Dépôt non reconnu.");
run("run");
const dest = join(vault, "01-Cours", "Chapitre 1.md");
assert.ok(!existsSync(dest), "Écriture prématurée avant revue.");
assert.ok(JSON.stringify(json("review", "list")).includes(id));
assert.ok(run("review", "show", id).includes("01-Cours/Chapitre 1.md"));
assert.match(run("review", "approve", id), /applied/);
assert.match(readFileSync(dest, "utf8"), /symétrie/);
run("reindex");
// Le moteur renvoie le chemin Obsidian de la note, sans le suffixe Markdown.
assert.ok(json("search", "symétrie").results.some((hit) => hit.path === "01-Cours/Chapitre 1"));
console.log("✓ Dépôt, revue explicite, écriture et recherche après redémarrage");
run("undo", id);
assert.ok(!existsSync(dest), "La note aurait dû disparaître après annulation.");
assert.equal(readFileSync(source, "utf8"), text);
run("reindex");
const afterUndo = json("search", "symétrie").results;
assert.ok(!afterUndo.some((hit) => hit.path === "01-Cours/Chapitre 1"));
assert.ok(afterUndo.some((hit) => hit.path.startsWith("99-Archives/")), "L’annulation conserve l’archive brute.");
run("purge", id);
run("reindex");
assert.deepEqual(json("search", "symétrie").results, [], "La purge doit retirer aussi la copie de l’index.");
assert.equal(readFileSync(source, "utf8"), text);
assert.deepEqual(json("audit"), []);
console.log("✓ Annulation puis purge de la copie, original intact et aucun appel réseau enregistré par Synapse");

env.SY_PRESETS = join(root, "absent");
assert.equal(JSON.parse(run("doctor", "--bundle")).presets_source, "embedded");
run("profile", "validate");
console.log("✓ Repli sur les préréglages intégrés sans dossier sur le disque");
