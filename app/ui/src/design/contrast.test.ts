import { describe, expect, it } from "vitest";

// Vitest vide les imports CSS (même `?raw`) : relit tokens.css depuis le disque. Import dynamique typé
// à la main pour ne pas ajouter les types Node à l'UI (tests exécutés depuis app/ui).
type NodeFs = { readFileSync(path: string, encoding: "utf8"): string };
const fsModule = "node:fs";
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as NodeFs;
const css = readFileSync("src/design/tokens.css", "utf8");

/** Tokens hexadécimaux du bloc `:root` de tokens.css. */
function rootTokens(): Record<string, string> {
  const root = css.slice(css.indexOf(":root"), css.indexOf("}", css.indexOf(":root")));
  const out: Record<string, string> = {};
  for (const m of root.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-f]{6})\b/gi)) out[m[1]] = m[2];
  return out;
}

/** Luminance relative WCAG 2.x d'une couleur `#rrggbb`. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Rapport de contraste WCAG entre deux couleurs. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("Contrastes WCAG AA des tokens (T-019)", () => {
  const t = rootTokens();
  const surfaces = ["bg", "bg-side", "bg-panel", "bg-raised", "bg-sunken", "bg-hi"];

  it("le texte (fg, fg-muted, fg-faint) atteint 4,5:1 sur toutes les surfaces", () => {
    const fails: string[] = [];
    for (const fg of ["fg", "fg-muted", "fg-faint"]) {
      for (const bg of surfaces) {
        const r = contrast(t[fg], t[bg]);
        if (r < 4.5) fails.push(`--${fg} sur --${bg} : ${r.toFixed(2)}:1`);
      }
    }
    expect(fails).toEqual([]);
  });

  it("les couleurs d'état et d'accent atteignent 3:1 (contrôles, icônes, grands textes) partout", () => {
    const fails: string[] = [];
    for (const fg of ["signal", "ok", "warn", "danger"]) {
      for (const bg of surfaces) {
        const r = contrast(t[fg], t[bg]);
        if (r < 3) fails.push(`--${fg} sur --${bg} : ${r.toFixed(2)}:1`);
      }
    }
    expect(fails).toEqual([]);
  });

  it("calcule les rapports de référence WCAG", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 0);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 1);
  });
});
