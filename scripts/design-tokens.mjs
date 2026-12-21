/** Génère la feuille de style de Synapse depuis les jetons de la maquette, sans dépendance. */
import { readFileSync, writeFileSync } from "node:fs";

const source = new URL("../docs/design/tokens.json", import.meta.url);
const target = new URL("../app/ui/src/design/tokens.css", import.meta.url);
const tokens = JSON.parse(readFileSync(source, "utf8"));

/** Résout les références DTCG et échoue explicitement si la palette est incomplète. */
function resolve(value) {
  return value.replace(/\{([\w.-]+)\}/g, (_, path) => {
    const primitive = path.split(".").reduce((o, name) => o?.[name], tokens);
    if (!primitive?.$value) throw new Error("Jeton absent " + path);
    return primitive.$value;
  });
}

/** Décline un groupe de jetons en propriétés personnalisées. */
function group(prefix, values) {
  return Object.entries(values).map(([name, v]) => `  --${prefix}${name}: ${resolve(v.$value)};`).join("\n");
}

/** Dérive les surfaces d’interaction des couleurs de chaque thème. */
function theme(name) {
  const values = tokens.theme[name];
  const base = (key) => resolve(values[key].$value);
  return `  color-scheme: ${name};
${group("", values)}
  --glyph: ${base("text-muted")}38;
  --glyph-hot: ${base("text-muted")}72;
  --glyph-hot2: ${base("text-muted")};
  --scrim: color-mix(in srgb, ${resolve("{color.neutral.950}")} ${name === "dark" ? 64 : 32}%, transparent);`;
}

const aliases = {
  "font-ui": "font-sans", "bg-side": "surface", "bg-panel": "surface", "bg-raised": "surface",
  "bg-sunken": "bg", "bg-hi": "surface-raised", fg: "text", "fg-muted": "text-muted", "fg-faint": "text-muted",
  divider: "border", "shell-line": "border", signal: "accent", "signal-deep": "accent",
  ok: "success", warn: "warning", ring: "focus", "nav-icon": "text-muted", "shadow-pop": "shadow-overlay",
  "radius-xs": "radius-micro", "radius-sm": "radius-control", radius: "radius-control",
  "radius-lg": "radius-container", "radius-pill": "radius-micro",
  "ctrl-sm": "size-control-sm", ctrl: "size-control", "ctrl-lg": "size-control-lg",
  "side-w": "size-sidebar", "side-w-collapsed": "size-sidebar-collapsed",
  "ease-out": "ease-enter", "ease-spring": "ease-standard", motion: "motion-base",
};
const groups = ["font", "font-size", "line-height", "letter-spacing", "border-width", "space", "radius", "size", "shadow"];
const output = `/* Produit par scripts/design-tokens.mjs à partir de docs/design/tokens.json. */
:root {
${theme("dark")}
${groups.map((key) => group(key + "-", tokens[key])).join("\n")}
${group("motion-", tokens.motion.duration)}
${group("motion-", tokens.motion.reading)}
${group("ease-", tokens.motion.easing)}
${Object.entries(aliases).map(([key, token]) => `  --${key}: var(--${token});`).join("\n")}
${["ok", "warn", "danger", "signal", "accent"].flatMap((key) =>
  ["soft", "line"].map((kind) => `  --${key}-${kind}: color-mix(in srgb, var(--${key}) ${kind === "soft" ? 10 : 35}%, transparent);`)
).join("\n")}
  --space-5: calc(var(--space-4) + var(--space-1));
  --hover: color-mix(in srgb, var(--text) 5%, transparent);
  --active: color-mix(in srgb, var(--text) 9%, transparent);
  --facet: none;
  --shadow: none;
  --shadow-sm: none;
  --signal-glow: none;
  --ticker-h: var(--size-control-sm);
  --stagger: calc(var(--motion-instant) / 4);
  --grain: 0.3;
}
:root[data-theme="light"] {
${theme("light")}
}
@media (prefers-reduced-motion: reduce) {
  :root {
${Object.keys(tokens.motion.duration).map((name) => `    --motion-${name}: 0ms;`).join("\n")}
    --stagger: 0ms;
  }
}
`;

if (process.argv.includes("--check")) {
  if (output !== readFileSync(target, "utf8")) throw new Error("Relancer node scripts/design-tokens.mjs");
} else {
  writeFileSync(target, output);
}
