"use strict";

const scenario = document.getElementById("scenario");
const holder = document.getElementById("holder");
const reset = document.getElementById("restart");
const encoded = document.getElementById("content").textContent;
const specimen = new TextDecoder().decode(Uint8Array.from(atob(encoded), (ch) => ch.charCodeAt(0)));
const labels = Array.from(document.querySelectorAll("[data-en]"), (node) => [node, node.textContent]);
let frame;

/** Repart des exemples d’origine avec un nouveau contexte isolé et un profil éphémère. */
function restart() {
  const view = document.createElement("iframe");
  view.title = "Synapse · Démonstration interactive";
  // Chromium requiert allow-forms pour émettre submit. La CSP interdit toute destination de formulaire.
  view.setAttribute("sandbox", "allow-scripts allow-forms");
  view.setAttribute("allow", "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'");
  view.name = scenario.value === "first" ? "first" : "example";
  view.srcdoc = specimen;
  frame = view;
  holder.replaceChildren(view);
  holder.scrollTo(0, 0);
}

/** Limite les messages acceptés à la fenêtre active et aux choix d’affichage de la visite. */
function syncAppearance(event) {
  if (event.source !== frame?.contentWindow || event.data?.kind !== "synapse-appearance") return;
  document.documentElement.dataset.theme = event.data.light === true ? "light" : "dark";
  const english = event.data.english === true;
  document.documentElement.lang = english ? "en" : "fr";
  document.title = english ? "Synapse · Offline demo" : "Synapse · Démo hors ligne";
  frame.title = english ? "Synapse · Interactive demo" : "Synapse · Démonstration interactive";
  scenario.setAttribute("aria-label", english ? "Choose where to start" : "Choisir le point de départ");
  reset.title = english ? "Restart the demo" : "Recommencer la démonstration";
  reset.setAttribute("aria-label", reset.title);
  for (const [node, french] of labels) node.textContent = english ? node.dataset.en : french;
}

window.addEventListener("message", syncAppearance);
scenario.addEventListener("change", restart);
reset.addEventListener("click", restart);
for (const type of ["dragover", "drop"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { capture: true });
}
restart();
