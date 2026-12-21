/** Audit reproductible de la démo, sans profil réel, avec un navigateur et un serveur propres à cette exécution. */
import { execFile, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runJourneys } from "./ui-journeys.mjs";
import { runOffline } from "./ui-offline.mjs";
import { runCortex } from "./ui-cortex.mjs";
import { measureScreen } from "./ui-measures.mjs";

const pages = ["home", "drop", "review", "queue", "history", "watch", "routing", "models", "vaults", "settings",
  "machine", "audit", "howto", "search", "onboarding", "notifications", "palette"];
const sizes = [[720, 520], [1180, 780], [1440, 900], [2560, 1440]];
const args = new Set(process.argv.slice(2));
const session = "sy-audit-" + process.pid;
const dir = resolve(process.env.SY_UI_OUT || join(tmpdir(), session));
const report = [];
const images = args.has("--screenshots") || args.has("--capture");
const modes = ["--quick", "--stress", "--capture", "--journeys", "--cortex", "--offline"];
if (modes.filter((arg) => args.has(arg)).length > 1 || [...args].some((arg) => ![...modes, "--help", "--screenshots", "--macos"].includes(arg))) {
  throw new Error("Choisis un seul mode d’audit. Voir just audit-ui --help.");
}
if (args.has("--help")) {
  console.log("node scripts/audit-ui.mjs [--quick|--stress|--capture|--journeys|--cortex|--offline] [--screenshots] [--macos]\n--macos  Simuler la zone de titre native de la fenêtre Tauri.\n--quick  Deux formats   --stress  Volumes et erreurs   --capture  Images dans les deux thèmes   --journeys  Parcours interactifs\n--cortex  Mesurer la scène WebGL au premier plan, hors écran et en mouvement réduit.\n--offline  Créer et tester le fichier HTML autonome, sans serveur ni réseau.\nSY_UI_OUT définit le dossier des résultats. Par défaut, la matrice complète est vérifiée.");
  process.exit(0);
}

/** Pilote uniquement la session headless dédiée et traite chaque échec de commande. */
async function batch(commands) {
  const result = await new Promise((accept, reject) => {
    const child = execFile("agent-browser", ["--session", session, "batch", "--json", "--omit-command", "--bail"], {
      encoding: "utf8", timeout: 60000,
      env: { ...process.env, AGENT_BROWSER_DEFAULT_TIMEOUT: "10000" },
    }, (error, stdout, stderr) => {
      if (error && !stdout) reject(error);
      else accept({ stdout, stderr, status: error?.code ?? 0 });
    });
    child.stdin.on("error", reject);
    child.stdin.end(JSON.stringify(commands));
  });
  if (!result.stdout) throw new Error(result.stderr || "Aucun résultat de Chromium");
  const data = JSON.parse(result.stdout);
  const failed = data.find((item) => !item.success);
  if (failed || result.status !== 0) throw new Error((failed?.error || result.stderr) + " (" + commands[failed?.index ?? 0][0] + ")");
  return data.map((item) => item.result);
}

/** Construit les quatre formats de référence ou un passage ciblé sur les cas difficiles. */
function matrix() {
  if (args.has("--capture")) return [sizes[0], sizes[2]].flatMap((size) =>
    ["dark", "light"].map((theme) => ({ scenario: "showcase", size, theme, reduced: true })));
  if (args.has("--stress")) return ["long", "empty", "errors", "avalanche", "many"].flatMap((scenario) =>
    [sizes[0], sizes[2]].map((size, i) => ({ scenario, size, theme: i ? "dark" : "light", reduced: !i })));
  if (args.has("--quick")) return [sizes[0], sizes[2]].map((size, i) => ({ scenario: "showcase", size, theme: i ? "dark" : "light", reduced: !i }));
  return sizes.flatMap((size) => ["dark", "light"].flatMap((theme) =>
    [false, true].map((reduced) => ({ scenario: "showcase", size, theme, reduced }))));
}

/** Ouvre le véritable écran par sa préférence persistée, puis attend les polices et la fin du démarrage. */
async function inspect(url, id, { scenario, size: [width, height], theme, reduced }) {
  const overlay = ["notifications", "palette"].includes(id);
  const screen = overlay ? "home" : id;
  const file = [scenario, width, theme, reduced ? "fixed" : "motion", id].join("-");
  const sample = screen === "onboarding" ? "empty&vaults=0" : scenario;
  const settings = { "sy.appearance": JSON.stringify({ theme }), "sy.screen": JSON.stringify(screen), "sy.tour.v1": "done" };
  const commands = [
    ["errors", "--clear"],
    ["eval", "Object.entries(" + JSON.stringify(settings) + ").forEach(([k, v]) => localStorage.setItem(k,v))"],
    ["open", url + "?scenario=" + sample + "&check=" + file],
    ["wait", "--fn", `document.fonts.status === 'loaded' && !document.querySelector('.splash') && !!document.querySelector('[data-screen-ready="${screen}"]')`],
  ];
  if (args.has("--macos")) commands.push(["eval", "document.documentElement.classList.add('platform-macos')"]);
  if (screen === "onboarding") commands.push(["wait", ".onb .onb-vp-title"]);
  if (screen === "home" && scenario === "showcase") commands.push(["wait", ".review-summary .diff"], ["wait", "[data-cortex-count]"]);
  if (screen === "search" && args.has("--capture")) {
    commands.push(["wait", "#search-q"], ["fill", "#search-q", "groupes"], ["press", "Enter"], ["wait", ".hit-open"]);
  }
  if (overlay) commands.push(["click", `[data-tour="${id}"]`], ["wait", '[role="dialog"]']);
  commands.push(["wait", reduced ? "100" : "470"], ["eval", "(" + measureScreen.toString() + ")()"], ["errors"]);
  if (images) commands.push(["screenshot", join(dir, file + ".png")]);
  const result = await batch(commands);
  const measured = result.find((item) => item.result?.issues)?.result;
  if (!measured) throw new Error("Mesure absente " + file);
  const { motion, viewport, issues } = measured;
  if (measured.page !== screen || measured.theme !== theme || motion !== reduced || viewport[0] !== width || viewport[1] !== height) issues.push("Scénario non appliqué");
  const errors = result.at(-1 - Number(images)).errors ?? [];
  if (errors.length) issues.push("Erreur JavaScript (" + errors.length + ")");
  report.push({ file, ...measured });
  if (issues.length) console.warn(file, issues.join(", "));
}

/** Ouvre le fichier autonome ou lance un serveur de démonstration limité à la boucle locale. */
async function run() {
  mkdirSync(dir, { recursive: true });
  let server;
  try {
    if (args.has("--offline")) {
      try { await runOffline({ batch, images, dir, report }); }
      finally { writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2)); }
      return;
    }
    const root = fileURLToPath(new URL("../app/ui/", import.meta.url));
    process.chdir(root);
    process.env.VITE_SY_MOCK = "1";
    const { createServer } = await import("../app/ui/node_modules/vite/dist/node/index.js");
    server = await createServer({ root, envFile: false, server: { host: "127.0.0.1", port: 5199, strictPort: false, hmr: false }, logLevel: "error" });
    await server.listen();
    const url = server.resolvedUrls.local[0];
    console.log("Rapport dans " + dir);
    await batch([["open", url + "?scenario=showcase"]]);
    if (args.has("--journeys") || args.has("--cortex")) {
      const audit = args.has("--cortex") ? runCortex : runJourneys;
      try { await audit({ batch, url, images, dir, report, macos: args.has("--macos") }); }
      finally { writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2)); }
      if (!report.length || report.some((item) => item.issues.length)) process.exitCode = 1;
      return;
    }
    for (const entry of matrix()) {
      const [width, height] = entry.size;
      await batch([["set", "viewport", String(width), String(height)], ["set", "media", entry.theme, ...(entry.reduced ? ["reduced-motion"] : [])]]);
      for (const id of pages) {
        try { await inspect(url, id, entry); }
        catch (error) {
          console.error(id, error.message);
          report.push({ ...entry, page: id, issues: [error.message] });
        }
      }
      writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
      console.log(report.length + " contrôles, " + report.filter((item) => item.issues.length).length + " à corriger");
    }
    if (report.some((item) => item.issues.length)) process.exitCode = 1;
  } finally {
    spawnSync("agent-browser", ["--session", session, "close"], { timeout: 10000 });
    await server?.close();
  }
}
await run();
