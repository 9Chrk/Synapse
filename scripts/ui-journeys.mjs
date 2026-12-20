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
    await check("english", [["click", ".onb-lang [lang=en]"]], "document.querySelector('#q-vault_path')?.textContent.includes('Where') && " + exists(".onb-actions .btn-primary:enabled"));
    await check("parent", [["fill", ".onb-input", "~/Obsidian"]], exists(".onb-vp-list") + " && " + exists(".onb-actions .btn-primary:disabled"));
    await check("selected", [["click", ".onb-vp-row input"]], exists(".onb-actions .btn-primary:enabled") + " && " + exists(".onb-vp-row.on"));
    const questions = ["usage", "structure", "llm_mode", "local_model", "sensitivity", "automation", "file_types", "watch_dir", "language", "budget", "custom_needs"];
    for (const id of questions) {
      await check("step-" + id, [["click", ".onb-actions .btn-primary"]], exists("#q-" + id));
      if (id === "llm_mode") {
        await check("api", [["click", ".onb-options label:nth-child(2)"], ["click", ".onb-actions .btn-primary"]], exists("#q-api_provider") + " && " + exists(".onb-actions .btn-primary:disabled"));
        await check("model", [["click", ".onb-options label:first-child"], ["click", ".onb-actions .btn-primary"]], exists("#q-api_model") + " && " + exists(".onb-actions .btn-primary:disabled"));
        await check("model-invalid", [["fill", ".onb-input", "model with spaces"]], exists("#question-error") + " && " + exists(".onb-actions .btn-primary:disabled"));
        await check("model-valid", [["fill", ".onb-input", "provider/example"]], exists(".onb-actions .btn-primary:enabled"));
        await check("switch-provider", [["click", ".onb-actions .btn-ghost"], ["wait", "#q-api_provider"], ["click", ".onb-options label:nth-child(2)"], ["click", ".onb-actions .btn-primary"]], exists("#q-api_model") + " && " + exists(".onb-actions .btn-primary:disabled"));
        await check("back-to-local", [["click", ".onb-actions .btn-ghost"], ["wait", "#q-api_provider"], ["click", ".onb-actions .btn-ghost"], ["wait", "#q-llm_mode"], ["click", ".onb-options label:first-child"]], exists("input[name=llm_mode]:checked"));
      }
      if (id === "budget") {
        await check("budget-invalid", [["fill", ".onb-input", "-1"]], exists("#question-error") + " && " + exists(".onb-actions .btn-primary:disabled"));
        await check("budget-valid", [["fill", ".onb-input", "2,50"]], exists(".onb-actions .btn-primary:enabled"));
      }
    }
    await check("ready", [["click", ".onb-actions .btn-primary"]], exists(".onb-done") + " && " + exists(".sidebar") + " && document.documentElement.lang === 'en'");
    await check("tour-1", [["click", ".onb-actions .btn-primary"]], exists(".tour-spot"));
    const [count] = await batch([["eval", "Number(document.querySelector('.tour-count').textContent.split('/').pop())"]]);
    if (!Number.isInteger(count.result) || count.result < 2 || count.result > 60) throw new Error("Nombre d’étapes invalide");
    for (let n = 2; n <= count.result; n++) {
      await check("tour-" + n, [["click", ".tour-actions .btn-primary"]], "parseInt(document.querySelector('.tour-count')?.textContent) === " + n + " && " + exists(".tour-spot"));
    }
    await check("tour-done", [["click", ".tour-actions .btn-primary"]], "!document.querySelector('.tour-bubble') && localStorage.getItem('sy.tour.v1')==='done'");
    await visit("search", "showcase", true);
    await check("results", [["wait", "#search-q"], ["fill", "#search-q", "groupes"], ["press", "Enter"]],
      "(() => {const title = document.querySelector('.hit-open')?.getBoundingClientRect();return title && title.top >= 0 && title.bottom < document.querySelector('.dock').getBoundingClientRect().top})()");
    await check("keyboard-result", [["press", "End"], ["press", "ArrowDown"]], "document.activeElement === document.querySelector('.hit-open')");
    await check("keyboard-input", [["press", "Escape"]], "document.activeElement === document.querySelector('#search-q') && document.activeElement.value === 'groupes'");
    await check("note", [["click", ".hit-open"]], exists(".note-drawer"));
    await check("back", [["press", "Escape"]], "!document.querySelector('.note-drawer') && " + exists(".hit-open"));
    await visit("vaults", "showcase", true);
    await check("vault-confirm", [["wait", ".vx-danger button:enabled"], ["click", ".vx-danger button"]],
      exists(".confirm-dialog code") + " && document.activeElement === document.querySelector('.confirm-dialog button')");
    await check("vault-cancel", [["press", "Escape"]], "!document.querySelector('.confirm-dialog') && document.activeElement === document.querySelector('.vx-danger button')");
    await visit("review", "showcase", true);
    // Une commande de lot doit être atteignable dès la sélection, même à la hauteur minimale.
    await check("review-select", [["wait", ".review-select-bar button"], ["click", ".review-select-bar button"]],
      "(() => {const actions = [...document.querySelectorAll('.review-bulk button')]; return actions.length >= 3 && actions.every(b => {const box = b.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && box.width > 0 && b.contains(document.elementFromPoint(box.x + box.width/2, box.y + box.height/2));})})()");
    await check("review-confirm", [["click", ".review-bulk .btn-primary"]],
      "document.querySelectorAll('.review-targets li').length === 2 && " + exists(".confirm-dialog .btn-primary:enabled"));
    await check("review-cancel", [["press", "Escape"]], "!document.querySelector('.confirm-dialog') && document.querySelectorAll('.review-item-row').length === 2 && document.activeElement === document.querySelector('.review-bulk .btn-primary')");
    await check("review-commit", [["click", ".review-bulk .btn-primary"], ["wait", ".confirm-dialog .btn-primary:enabled"], ["click", ".confirm-dialog .btn-primary"]],
      "!document.querySelector('.confirm-dialog') && !document.querySelector('.review-item-row') && " + exists(".toast-ok"));
    await visit("home", "showcase", true);
    await check("brand", [], "[...document.querySelectorAll('.brand-row .logo-synapse:not(.logo-mono)')].some(el => el.getBoundingClientRect().width > 0)");
    await check("home-order", [["wait", ".cx .cx-primary, .cx-map-focus"]],
      exists(".hm-intro + .hm-cortex-section + .hm-ingestion-section + .review-summary") + " && document.querySelector('.hm-cortex-field').getBoundingClientRect().height >= innerHeight * 0.55");
    await check("track-file", [
      ["eval", "document.querySelector('.hm-ingestion-section').scrollIntoView({block:'center'})"],
      ["click", ".hm-pipeline-head .hm-link"],
    ], "document.querySelector('.queue-task[aria-current=true]')?.textContent.includes('Cours9.pdf')");
    await visit("home", "showcase", true);
    await check("review-before", [["wait", ".review-agreement"], ["eval", "document.querySelector('.review-summary').scrollIntoView({block:'center'})"]],
      "document.querySelectorAll('.review-summary [aria-pressed]').length === 2 && " + exists(".review-agreement"));
    // En hauteur compacte, le résumé est plus long que la fenêtre, la décision suit le diff.
    const showDecision = ["eval", "document.querySelector('.review-agreement').scrollIntoView({block:'center'})"];
    await check("approved", [showDecision, ["click", ".review-agreement .btn-primary"]], "document.querySelectorAll('.review-summary [aria-pressed]').length === 1 && document.querySelectorAll('.toast-ok').length === 1 && " + exists(".review-agreement"));
    await check("rejected", [showDecision, ["click", ".review-agreement .btn:not(.btn-primary)"]], "!document.querySelector('.review-agreement') && !document.querySelector('.review-summary [aria-pressed]')");
    await check("pause", [["click", "[data-tour=pause]"]], exists(".pause-btn.paused"));
    await check("resume", [["click", "[data-tour=pause]"]], exists(".pause-btn:not(.paused)"));
    await check("cortex", [
      ["wait", ".cx .cx-primary, .cx-map-focus"],
      ["eval", "document.querySelector('.cx').scrollIntoView({block:'center'})"],
    ], exists(".cx-stage canvas") + " || " + exists(".cx-map-focus"));
    const [available] = await batch([["eval", exists(".cx-stage canvas")]]);
    if (available.result) {
      await check("cortex-detail", [["focus", ".cx"], ["press", "i"]], exists(".cx-inspector[aria-hidden=false] .cx-excerpt"));
      await check("cortex-close", [["press", "Escape"]], exists(".cx-inspector[aria-hidden=true]"));
      await check("cortex-graph", [["click", ".cx-seg button:nth-child(2)"]], exists(".cx-seg button:nth-child(2)[aria-selected=true]"));
      await check("cortex-mode", [["press", "ArrowRight"]], exists(".cx-seg button:nth-child(3)[aria-selected=true]"));
      await check("cortex-map", [
        ["eval", "document.querySelector('.cx-stage canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext()"],
      ], exists(".cx-map-focus") + " && !document.querySelector('.cx-stage canvas')");
    } else {
      console.log("WebGL indisponible sur ce moteur, vérification de la carte 2D.");
    }
    await check("cortex-map-next", [["click", ".cx-map-nav button:last-child"]], "document.querySelector('.cx-map-nav span')?.textContent.startsWith('2 /')");
    await check("cortex-map-detail", [["click", ".cx-map-focus"]], exists(".cx-inspector[aria-hidden=false] .cx-close") + " && document.activeElement.matches('.cx-close')");
    await check("cortex-map-close", [["press", "Escape"]], "document.activeElement.matches('.cx-map-focus')");
    if (available.result) {
      await check("cortex-retry", [["click", ".cx-map-head button"]], exists(".cx-stage canvas") + " && " + exists(".cx-seg button:nth-child(3)[aria-selected=true]"));
    }
    console.log("Parcours vérifiés à " + width + " × " + height);
  }
}
