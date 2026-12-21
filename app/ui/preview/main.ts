import { DICTS, type Dict } from "../src/i18n";

// Ces libellés spécifiques restent hors de l’application installée.
Object.assign(DICTS.fr, {
  "drop.zoneLabel": "Déposer un fichier fictif",
  "drop.zoneRelease": "Utiliser le fichier fictif",
  "drop.zoneIdle": "Dépose un fichier d’exemple",
  "drop.zoneHint": "Clique ici pour créer un exemple de notes de cours.",
  "drop.zoneFoot": "Aucun fichier de ton appareil ne sera ouvert.",
  "drop.browseFiles": "Essayer un exemple",
  "llm.keyPlaceholder": "La saisie de clés est désactivée dans cette démo.",
} satisfies Partial<Dict>);
Object.assign(DICTS.en, {
  "drop.zoneLabel": "Import a sample file",
  "drop.zoneRelease": "Use the sample file",
  "drop.zoneIdle": "Import a sample file",
  "drop.zoneHint": "Click here to try importing sample class notes.",
  "drop.zoneFoot": "No file from your device will be opened.",
  "drop.browseFiles": "Use a sample",
  "llm.keyPlaceholder": "API keys are disabled in this demo.",
} satisfies Partial<Dict>);

const prefs = new Map([
  ["sy.tour.v1", "done"],
  ["sy.appearance", JSON.stringify({ theme: "dark" })],
]);
// Seul le fichier autonome redirige les préférences vers cet objet éphémère.
Object.defineProperty(globalThis, "examplePreferences", { value: {
  getItem: (key: string) => prefs.get(key) ?? null,
  setItem: (key: string, value: string) => prefs.set(key, String(value)),
  removeItem: (key: string) => prefs.delete(key),
  clear: () => prefs.clear(),
} });

/** Synchronise uniquement le thème et la langue avec les commandes de la visite. */
function publishAppearance() {
  const { dataset, lang } = document.documentElement;
  parent.postMessage({ kind: "synapse-appearance", light: dataset.theme === "light", english: lang === "en" }, "*");
}

new MutationObserver(publishAppearance).observe(document.documentElement, {
  attributes: true,
  attributeFilter: ["data-theme", "lang"],
});
// React traite les actions dans la démo. Le navigateur ne doit jamais envoyer un formulaire ni ouvrir un fichier.
for (const type of ["dragover", "drop", "submit"]) {
  document.addEventListener(type, (event) => event.preventDefault(), { capture: true });
}

// Le stockage et les libellés doivent être prêts avant l’initialisation de React.
void import("../src/main");
