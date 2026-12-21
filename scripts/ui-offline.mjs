/** Contrôle le fichier autonome dans une session Chromium éphémère, sans serveur ni réseau. */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

/** Exerce les commandes de la visite et celles de sa fenêtre isolée par l’arbre d’accessibilité. */
export async function runOffline({ batch, images, dir, report }) {
  const builder = fileURLToPath(new URL("../app/ui/preview/build.mjs", import.meta.url));
  const html = execFileSync(process.execPath, [builder], { encoding: "utf8", timeout: 60000 }).trim();
  const [, network] = await batch([
    ["open", "about:blank"], ["set", "offline", "on"], ["set", "viewport", "1280", "844"],
    ["open", pathToFileURL(html).href],
  ]);
  if (!network.offline) throw new Error("Impossible de couper le réseau de la démo.");
  const [isolation] = await batch([["eval", `(() => {
    const frame = document.querySelector("iframe");
    const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? "";
    return frame?.getAttribute("sandbox") === "allow-scripts allow-forms" && !frame.contentDocument
      && policy.includes("connect-src 'none'") && policy.includes("form-action 'none'");
  })()`]]);
  if (isolation.result !== true) throw new Error("La fenêtre de démonstration a perdu son isolation.");
  let tree;

  /** Prend les références sur le dernier écran affiché, y compris après un redémarrage de la démo. */
  function ref(name, role = "button") {
    const key = Object.keys(tree.refs).find((key) => tree.refs[key].name === name && tree.refs[key].role === role);
    if (!key) throw new Error("Commande absente de la visite : " + name);
    return "@" + key;
  }

  /** Attend le nouvel état, en conservant une étape exploitable dans le rapport si le contrôle échoue. */
  async function check(id, actions, expected) {
    const record = { file: "offline-" + id, issues: [] };
    report.push(record);
    try {
      if (actions.length) await batch(actions);
      const until = Date.now() + 10000;
      do {
        [tree] = await batch([["snapshot", "-i"]]);
        if (expected.every((pattern) => pattern.test(tree.snapshot))) break;
        await delay(120);
      } while (Date.now() < until);
      const missing = expected.filter((pattern) => !pattern.test(tree.snapshot));
      if (missing.length) {
        const [diagnostics] = await batch([["console"]]);
        if (/blocked form submission|allow-forms/i.test(JSON.stringify(diagnostics))) {
          throw new Error("Chromium a bloqué la validation du formulaire dans la fenêtre isolée.");
        }
        throw new Error("État attendu absent : " + missing.join(", "));
      }
      const [errors] = await batch([["errors"]]);
      if (errors.errors?.length) throw new Error("Erreur JavaScript dans la démonstration");
      record.controls = Object.keys(tree.refs).length;
    } catch (error) {
      record.issues.push(error.message);
      throw new Error(record.file + " — " + error.message);
    } finally {
      if (images) await batch([["screenshot", join(dir, record.file + ".png")]]);
    }
  }

  const home = [/heading "Ta mémoire travaille\."/, /button "À réviser \(2\)"/];
  await check("start", [], home);
  await check("review", [["click", ref("À réviser (2)")]], [/button "Tout sélectionner"/]);
  await check("select", [["click", ref("Tout sélectionner")]], [/button "Approuver la sélection"/]);
  await check("confirm", [["click", ref("Approuver la sélection")]], [/heading "Confirmer la sélection"/, /button "Appliquer \(2\)"/]);
  await check("approved", [["click", ref("Appliquer (2)")]], [/button "À réviser"/]);
  await check("drop", [["click", ref("Déposer")]], [/button "Essayer un exemple"/]);
  await check("example", [["click", ref("Essayer un exemple")]], [/Exemple - Notes de cours 1\.md/]);
  await check("reset", [["click", ref("Recommencer la démonstration")]], home);
  await check("first", [
    ["set", "viewport", "720", "565"], ["select", ref("Choisir le point de départ", "combobox"), "first"],
  ], [/textbox "Où se trouve ton coffre Obsidian \?"/, /button "Choisir un dossier…"/]);
  const ready = [/textbox .*~\/Obsidian\/Perso/, /button "Continuer →" \[ref=/];
  await check("folder", [["click", ref("Choisir un dossier…")]], ready);
  await check("usage", [["click", ref("Continuer →")]], [/heading "À quoi va servir ton coffre/, /button "← Retour"/]);
  await check("back", [["click", ref("← Retour")]], ready);
  await check("english", [["click", ref("EN")]], [
    /button "Restart the demo"/, /textbox "Where is your Obsidian vault\?".*~\/Obsidian\/Perso/, /button "Continue →" \[ref=/,
  ]);
  await check("french", [["click", ref("FR")]], [/button "Recommencer la démonstration"/, ...ready]);
  console.log("✓ " + report.length + " étapes vérifiées sans réseau\n" + html);
}
