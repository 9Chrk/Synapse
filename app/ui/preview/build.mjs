/** Assemble une visite interactive autonome. Ne lit ni profil local ni configuration de production. */
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import react from "@vitejs/plugin-react";

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const repository = resolve(root, "../..");
const preview = join(here, "api.ts");

/** Redirige l’interface vers le simulateur. L’entrée autonome ne réexporte que les formateurs du bureau. */
function isolate() {
  return {
    name: "synapse-offline-demo",
    enforce: "pre",
    resolveId(source, importer) {
      if (source.startsWith("@tauri-apps/")) return "\0desktop-disabled";
      if (!importer || !source.startsWith(".") || resolve(importer) === preview) return;
      if (resolve(dirname(importer), source) === join(root, "src/ipc/api")) return preview;
    },
    load(id) {
      if (id === "\0desktop-disabled") {
        return 'export function listen(){throw new Error("Hors ligne")} export const invoke=listen, getCurrentWebview=listen;';
      }
    },
  };
}

/** Crée un seul module de démarrage, une feuille de styles et les décors isolés. */
async function compile() {
  const bundle = await build({
    root,
    mode: "offline-demo",
    base: "./",
    configFile: false,
    envDir: false,
    publicDir: false,
    plugins: [isolate(), react()],
    define: { localStorage: "globalThis.examplePreferences" },
    logLevel: "warn",
    worker: { format: "es" },
    experimental: {
      renderBuiltUrl(file, { hostType }) {
        if (hostType === "js" && file.endsWith(".js")) {
          return { runtime: "globalThis.exampleWorkers[" + JSON.stringify(file) + "]" };
        }
      },
    },
    build: {
      target: "es2022",
      modulePreload: false,
      sourcemap: false,
      write: false,
      cssCodeSplit: false,
      assetsInlineLimit: 1_000_000,
      chunkSizeWarningLimit: 3000,
      rolldownOptions: {
        input: join(here, "main.ts"),
        output: { codeSplitting: false, format: "es" },
      },
    },
  });
  const workers = {};
  let main = "", css = "";
  for (const asset of bundle.output) {
    if (asset.type === "chunk" && asset.isEntry) {
      if (Object.keys(asset.modules).some((path) => /\/@tauri-apps\/|\/ipc\/mock\.ts$/.test(path.replaceAll("\\", "/")))) {
        throw new Error("La démo inclut un module du bureau ou un simulateur inattendu.");
      }
      // Le parseur HTML normalise les retours à la ligne avant de vérifier les empreintes CSP.
      main = asset.code.replace(/\r\n?/g, "\n");
    } else if (asset.fileName.endsWith(".css")) {
      css = asset.source.toString();
    } else if (/^(engraving\.)?worker-[\w-]+\.js$/.test(basename(asset.fileName))) {
      workers[asset.fileName] = "data:text/javascript;base64," + Buffer.from(asset.source).toString("base64");
    } else {
      throw new Error("Ressource non intégrée à la démo : " + asset.fileName);
    }
  }
  if (!css || !main || Object.keys(workers).length !== 2 || !main.includes("exampleWorkers")) {
    throw new Error("Ressources incomplètes pour la démo autonome.");
  }
  if (/localStorage|__TAURI_INTERNALS__|<\x2fscript|XMLHttpRequest|\bfetch\(/i.test(main)) {
    throw new Error("La démo n’est pas isolée des API du poste.");
  }
  return { css, code: "globalThis.exampleWorkers=" + JSON.stringify(workers) + ";\n" + main };
}

/** N’autorise que les deux scripts effectivement inclus dans cette version du fichier. */
function hash(source) {
  return "'sha256-" + createHash("sha256").update(source).digest("base64") + "'";
}

/** Inclut les licences de l’interface et de toutes les bibliothèques embarquées. */
function notices() {
  const sources = [
    join(repository, "LICENSE"), join(root, "src/design/fonts/OFL.txt"),
    ...["react", "react-dom", "scheduler", "three"].map((name) => join(root, "node_modules", name, "LICENSE")),
  ];
  return sources.map((file) => readFileSync(file, "utf8")).join("\n\n").replaceAll("-->", "→");
}

/** Enferme les exemples dans un document d’origine opaque, sans stockage persistant. */
function render({ css, code }) {
  const icon = "data:image/svg+xml;base64," + readFileSync(join(root, "public/favicon.svg"), "base64");
  const fonts = readFileSync(join(root, "src/design/fonts/Geist.woff2"), "base64");
  const child = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Synapse</title><style>'
    + css + '</style></head><body><div id="root"></div><script type="module">' + code + "</script></body></html>";
  const controls = readFileSync(join(here, "host.js"), "utf8").replace(/\r\n?/g, "\n");
  const policy = "default-src 'none'; script-src " + hash(controls) + " " + hash(code)
    + "; worker-src data: blob:; style-src 'unsafe-inline'; font-src data:; frame-src 'self' about:;"
    + " img-src data: blob:; base-uri 'none'; connect-src 'none'; form-action 'none'; object-src 'none'";
  const page = readFileSync(join(here, "shell.html"), "utf8")
    .replace("@CSP@", policy)
    .replace("@ICON@", icon)
    .replace("@FONT@", fonts)
    .replace("@CONTENT@", Buffer.from(child).toString("base64"))
    .replace("@JS@", () => controls);
  return page + "\n<!-- Présentation hors ligne adaptée de Synapse. Composants et licences\n" + notices() + "\n-->\n";
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--check")) {
  console.log("Usage : just demo [--check]\nCrée un HTML autonome dans target/synapse-v1/demo.*/.\n--check vérifie l’assemblage en mémoire sans écrire de fichier.");
  process.exit(args.length === 1 && args[0] === "--help" ? 0 : 2);
}
const page = render(await compile());
if (args[0] === "--check") {
  console.log("✓ Démo autonome assemblée et isolée du bureau");
  process.exit(0);
}
const target = join(repository, "target/synapse-v1");
mkdirSync(target, { recursive: true });
const destination = join(mkdtempSync(join(target, "demo.")), "Synapse-demo.html");
writeFileSync(destination, page, { flag: "wx" });
console.log(destination);
