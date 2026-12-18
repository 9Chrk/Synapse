import { describe, expect, it } from "vitest";

const fsModule = "node:fs";
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as { readFileSync(path: string, encoding: "utf8"): string };
const sheets = Object.keys(import.meta.glob("/src/**/*.css")).map((name) => {
  const path = name.slice(1);
  const css = readFileSync(path, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return { path, css };
});

/** Signale le fichier et chaque valeur non couverte par la palette ou la grille. */
function literals(pattern: RegExp) {
  return sheets.filter(({ path }) => !/\/(tokens\.css|cortex\/|ascii\/)/.test(path))
    .flatMap(({ path, css }) => [...css.replace(/@(?:container|media)[^{]*/g, "").matchAll(pattern)].map(([value]) => path + " " + value));
}

describe("Jetons visuels communs", () => {
  it("contrôle toutes les feuilles du produit", () => {
    expect(sheets.some(({ path }) => path.endsWith("features/dashboard/dashboard.css"))).toBe(true);
    expect(sheets.some(({ path }) => path.endsWith("design/controls.css"))).toBe(true);
  });

  it("ne fige aucune couleur hors de la palette", () => {
    expect(literals(/#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\(/gi)).toEqual([]);
  });

  it("utilise les dimensions de la DA sauf pour les seuils de changement de disposition", () => {
    expect(literals(/\b\d+(?:\.\d+)?px\b/g)).toEqual([]);
  });
});
