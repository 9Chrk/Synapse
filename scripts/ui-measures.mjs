/** Mesure la vue réellement peinte en Chromium, sans dépendre de l’état interne de React. */
export function measureScreen() {
  const page = document.querySelector("[data-screen-ready]");
  const content = document.querySelector(".content");
  const modal = document.querySelector('[aria-modal="true"]');
  const root = modal || page;
  const problems = [];
  if (!root || !content) throw new Error("Écran absent");
  const rail = document.querySelector(".side-collapsed .side-scroll");
  if (rail && rail.scrollHeight > rail.clientHeight + 1) problems.push("Menu compact tronqué de " + (rail.scrollHeight - rail.clientHeight));
  const nav = document.querySelector(".shell:not(.side-collapsed) .side-scroll");
  if (nav && innerHeight >= 760 && nav.querySelectorAll(".vault-links .nav").length <= 3 && nav.scrollHeight > nav.clientHeight + 1) {
    problems.push("Menu principal tronqué de " + (nav.scrollHeight - nav.clientHeight));
  }
  const drag = document.querySelector(".platform-macos .drag-region")?.getBoundingClientRect();
  if (drag && !modal) {
    for (const button of document.querySelectorAll(".sidebar button, .content button, .content input")) {
      const rect = button.getBoundingClientRect();
      if (rect.height && rect.top < drag.bottom && rect.bottom > drag.top) problems.push("Commande sous la barre de titre");
    }
  }
  const bounds = root.getBoundingClientRect();
  if (bounds.left < -1 || bounds.right > innerWidth + 1) problems.push("Cadre hors fenêtre");
  if (content.scrollWidth > content.clientWidth + 1) problems.push("Débordement de " + (content.scrollWidth - content.clientWidth));
  if (document.documentElement.scrollWidth > innerWidth + 1) problems.push("Débordement document");
  if (modal && (bounds.top < -1 || bounds.bottom > innerHeight + 1)) problems.push("Dialogue trop haut");
  const describe = (element) => element.tagName.toLowerCase() + "." + [...element.classList].join(".");
  const visible = (el) => !!el.getClientRects().length && getComputedStyle(el).visibility !== "hidden";
  const graph = root.querySelector(".cx-stage canvas")?.closest(".cx");
  if (graph && graph.getBoundingClientRect().top < innerHeight && graph.getBoundingClientRect().bottom > 0) {
    const occupied = [];
    for (const el of graph.querySelectorAll(".cx-primary, .cx-neighbor, .cx-ghost, .cx-inspector[aria-hidden=false], .cx-dock")) {
      if (!visible(el)) continue;
      if (getComputedStyle(el).opacity === "0") {
        if (el.tabIndex >= 0) problems.push("Étiquette invisible encore interactive");
        continue;
      }
      const current = el.getBoundingClientRect();
      if (occupied.some((b) => current.left < b.right - 1 && current.right > b.left + 1 && current.top < b.bottom - 1 && current.bottom > b.top + 1)) {
        problems.push("Chevauchement dans le cortex · " + describe(el));
      }
      occupied.push(current);
    }
  }
  const controls = [...root.querySelectorAll("button, a[href], select, textarea, h1, h2, h3")].filter(visible);
  for (const el of controls) {
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (rect.width < 2 || rect.height < 2 || el.closest(".sr-only,[aria-hidden=true]")) continue;
    // Un select natif ne signale pas la coupure de son option dans scrollWidth.
    if (el.matches("select:not([multiple])") && !el.value && el.selectedOptions.length) {
      // Le moteur connaît la largeur de la flèche native. Mesurer un témoin isolé
      // évite de la deviner et de confondre une option ajustée avec une option coupée.
      const sample = el.cloneNode(false);
      sample.removeAttribute("id");
      sample.setAttribute("aria-hidden", "true");
      sample.style.cssText = "position:fixed;visibility:hidden;inset:0 auto auto 0;width:max-content;min-width:0;max-width:none;flex:none";
      sample.append(el.selectedOptions[0].cloneNode(true));
      el.after(sample);
      const needed = sample.getBoundingClientRect().width;
      sample.remove();
      if (needed > rect.width + 1) problems.push("Libellé de filtre tronqué · " + el.selectedOptions[0].textContent.trim());
    }
    if (el.scrollWidth > el.clientWidth + 2 && style.overflowX === "visible" && !el.matches("select, textarea")) {
      problems.push(describe(el) + " dépasse de " + (el.scrollWidth - el.clientWidth));
    }
    // Une table peut défiler dans son cadre. Hors de ce cas, toute commande doit tenir dans la fenêtre.
    if (rect.left < -2 || rect.right > innerWidth + 2) {
      let parent = el.parentElement;
      while (parent && parent !== content && !["auto", "scroll"].includes(getComputedStyle(parent).overflowX)) parent = parent.parentElement;
      if (!parent || parent === content) problems.push(describe(el) + " hors fenêtre");
    }
  }
  for (const cell of root.querySelectorAll("th, td, .stagebar")) {
    if (!visible(cell) || cell.closest("thead")?.offsetWidth === 1) continue;
    if (cell.scrollWidth > cell.clientWidth + 2 && getComputedStyle(cell).overflowX === "visible") {
      problems.push(describe(cell) + " contenu hors cellule de " + (cell.scrollWidth - cell.clientWidth));
    }
  }
  const motion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (motion && document.getAnimations().some((a) => a.playState === "running")) problems.push("Animation CSS en mode réduit");
  if (!document.fonts.check("14px Geist") || !document.fonts.check('12px "Geist Mono"')) problems.push("Police locale indisponible");
  const title = page.querySelector("h1");
  if (!title && !modal) problems.push("Titre absent");
  if (root.querySelector(".page[role=alert]")) problems.push("Composant en erreur");
  return { page: page.dataset.screenReady, theme: document.documentElement.dataset.theme, motion,
    viewport: [innerWidth, innerHeight], controls: controls.length, issues: [...new Set(problems)] };
}
