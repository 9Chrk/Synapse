import { describe, expect, it } from "vitest";
import { PAGES } from "../../nav";
import { TOUR_TEXT_EN } from "./steps.en";
import { TOUR_STEPS } from "./steps";

// Sources des écrans (hors tests) : une étape dont la cible n'existe nulle part resterait sans projecteur.
const sources = Object.entries(import.meta.glob("../../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>)
  .filter(([file]) => !file.includes(".test."))
  .map(([, src]) => src)
  .join("\n");

/** Vrai si un élément porte la cible : `data-tour="x"` en dur ou `tour="x"` sur un composant (`Panel`, `Section`). */
function hasTarget(target: string): boolean {
  return sources.includes(`data-tour="${target}"`) || sources.includes(`tour="${target}"`);
}

describe("visite guidée", () => {
  it("chaque cible d'étape existe dans un écran", () => {
    for (const s of TOUR_STEPS) expect(hasTarget(s.target), `${s.id} → ${s.target}`).toBe(true);
  });
  it("chaque page d'étape existe dans la navigation", () => {
    for (const s of TOUR_STEPS) if (s.page) expect(PAGES.some((p) => p.id === s.page), `${s.id} → ${s.page}`).toBe(true);
  });
  it("identifiants uniques et textes non vides", () => {
    expect(new Set(TOUR_STEPS.map((s) => s.id)).size).toBe(TOUR_STEPS.length);
    for (const s of TOUR_STEPS) {
      expect(s.title.trim(), s.id).not.toBe("");
      expect(s.body.trim(), s.id).not.toBe("");
    }
  });
  it("chaque étape a son texte anglais, sans étape orpheline (T-025)", () => {
    expect(Object.keys(TOUR_TEXT_EN).sort()).toEqual(TOUR_STEPS.map((s) => s.id).sort());
  });
});
