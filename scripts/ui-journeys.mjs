/** Vérifie les actions dans la vraie interface React, avec le seul backend de démonstration. */
import { join } from "node:path";
import { measureScreen } from "./ui-measures.mjs";

/** Rejoue chaque parcours à la taille minimale et à celle de la maquette. */
export async function runJourneys({ batch, url, images, dir, report }) {
  for (const [width, height, theme] of [[720, 520, "light"], [1440, 900, "dark"]]) {
    const visit = async (id, scenario, skipTour) => {
      const storage = { "sy.appearance": JSON.stringify({ theme }), "sy.screen": JSON.stringify(id) };
      if (skipTour) storage["sy.tour.v1"] = "done";
      await batch([
        ["errors", "--clear"], ["set", "viewport", String(width), String(height)], ["set", "media", theme, "reduced-motion"],
        ["eval", "localStorage.clear(); Object.entries(" + JSON.stringify(storage) + ").forEach(([k,v])=>localStorage.setItem(k,v))"],
        ["open", url + "?scenario=" + scenario + "&journey=" + width], ["wait", "--fn", "!document.querySelector('.splash') && !!document.querySelector('[data-screen-ready]')"],
      ]);
    };
    /** Échoue au premier écran inattendu, conserve l'état courant pour le diagnostic. */
    const check = async (id, commands, expected) => {
      const file = [width, theme, id].join("-");
      const record = { file, issues: [] };
      report.push(record);
      try {
        const steps = [...commands, ["wait", "--fn", expected], ["wait", "140"], ["eval", "(" + measureScreen.toString() + ")()"], ["errors"]];
        if (images) steps.push(["screenshot", join(dir, file + ".png")]);
        const result = await batch(steps);
        const metrics = result.find((item) => item.result?.issues)?.result;
        if (!metrics) throw new Error("Mesure absente");
        Object.assign(record, metrics);
        if (result.at(images ? -2 : -1).errors?.length) record.issues.push("Erreur JavaScript");
        if (record.issues.length) console.warn(file, record.issues.join(", "));
      } catch (error) {
        record.issues.push(error.message);
        if (images) await batch([["screenshot", join(dir, file + "-failure.png")]]);
        throw new Error(file + " " + error.message);
      }
    };
    const exists = (selector) => "!!document.querySelector(" + JSON.stringify(selector) + ")";
    await visit("onboarding", "empty&vaults=0", false);
    await check("start", [], exists("#q-vault_path") + " && " + exists(".onb-actions .btn-primary:enabled"));
    await check("parent", [["fill", ".onb-input", "~/Obsidian"]], exists(".onb-vp-list") + " && " + exists(".onb-actions .btn-primary:disabled"));
    await check("selected", [["click", ".onb-vp-row input"]], exists(".onb-actions .btn-primary:enabled") + " && " + exists(".onb-vp-row.on"));
    const questions = ["usage", "structure", "llm_mode", "local_model", "sensitivity", "automation", "file_types", "watch_dir", "language", "budget", "custom_needs"];
    for (const id of questions) {
      await check("step-" + id, [["click", ".onb-actions .btn-primary"]], exists("#q-" + id));
    }
    await check("ready", [["click", ".onb-actions .btn-primary"]], exists(".onb-done") + " && " + exists(".sidebar"));
    await check("tour-1", [["click", ".onb-actions .btn-primary"]], exists(".tour-spot"));
    const [count] = await batch([["eval", "Number(document.querySelector('.tour-count').textContent.split('/').pop())"]]);
    if (!Number.isInteger(count.result) || count.result < 2 || count.result > 60) throw new Error("Nombre d’étapes invalide");
    for (let n = 2; n <= count.result; n++) {
      await check("tour-" + n, [["click", ".tour-actions .btn-primary"]], "parseInt(document.querySelector('.tour-count')?.textContent) === " + n + " && " + exists(".tour-spot"));
    }
    await check("tour-done", [["click", ".tour-actions .btn-primary"]], "!document.querySelector('.tour-bubble') && localStorage.getItem('sy.tour.v1')==='done'");
    await visit("search", "showcase", true);
    await check("results", [["wait", "#search-q"], ["fill", "#search-q", "groupes"], ["press", "Enter"]], exists(".hit-open"));
    await check("note", [["click", ".hit-open"]], exists(".note-drawer"));
    await check("back", [["press", "Escape"]], "!document.querySelector('.note-drawer') && " + exists(".hit-open"));
    await visit("home", "showcase", true);
    await check("review-before", [], "document.querySelectorAll('.review-summary [aria-pressed]').length === 2 && " + exists(".review-agreement"));
    await check("approved", [["click", ".review-agreement .btn-primary"]], "document.querySelectorAll('.review-summary [aria-pressed]').length === 1 && " + exists(".review-agreement"));
    await check("rejected", [["click", ".review-agreement .btn:not(.btn-primary)"]], "!document.querySelector('.review-agreement') && !document.querySelector('.review-summary [aria-pressed]')");
    await check("pause", [["click", "[data-tour=pause]"]], exists(".pause-btn.paused"));
    await check("resume", [["click", "[data-tour=pause]"]], exists(".pause-btn:not(.paused)"));
    console.log("Parcours vérifiés à " + width + " × " + height);
  }
}
