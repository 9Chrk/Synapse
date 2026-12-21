import { describe, expect, it } from "vitest";
import { PAGES } from "../nav";
import { EMPTY } from "./empty";
import { EMPTY_EN } from "./empty.en";
import { GLOSSARY } from "./glossary";
import { GLOSSARY_EN } from "./glossary.en";

const sources = import.meta.glob("../**/*.tsx", { query: "?raw", import: "default", eager: true }) as Record<string, string>;

function used(re: RegExp): { file: string; key: string }[] {
  const out: { file: string; key: string }[] = [];
  for (const [file, src] of Object.entries(sources)) for (const m of src.matchAll(re)) out.push({ file, key: m[1] });
  return out;
}

/** Termes d'aide référencés dans les écrans : `<Help term>`, et `help` sur `Panel` ou `Block`. */
function helpUses() {
  return [...used(/<Help\s+term="([^"]+)"/g), ...used(/<(?:Panel|Block)\b[^>]*?\bhelp="([^"]+)"/gs)];
}

describe("glossaire", () => {
  it("états vides : mêmes clés et mêmes destinations en anglais (T-025)", () => {
    expect(Object.keys(EMPTY_EN).sort()).toEqual(Object.keys(EMPTY).sort());
    for (const [k, e] of Object.entries(EMPTY)) expect(EMPTY_EN[k].action?.to).toBe(e.action?.to);
  });
  it("existe en anglais pour chaque terme, et seulement ceux-là (T-025)", () => {
    expect(Object.keys(GLOSSARY_EN).sort()).toEqual(Object.keys(GLOSSARY).sort());
    for (const e of Object.values(GLOSSARY_EN)) {
      expect(e.label.trim()).not.toBe("");
      expect(e.text.trim()).not.toBe("");
    }
  });

  it("définitions non vides, courtes", () => {
    for (const [k, e] of Object.entries(GLOSSARY)) {
      expect(e.label.trim(), k).not.toBe("");
      expect(e.text.trim().length, k).toBeGreaterThan(20);
      expect(e.text.length, k).toBeLessThan(330);
    }
  });
  it("les termes de base sont là", () => {
    for (const k of ["coffre", "pipeline", "revue", "sensibilite", "budget", "routage", "thermique"]) expect(GLOSSARY[k], k).toBeDefined();
  });
  it("chaque terme utilisé dans le code existe", () => {
    const uses = helpUses();
    expect(uses.length).toBeGreaterThanOrEqual(8);
    for (const u of uses) expect(GLOSSARY[u.key], `${u.key} (${u.file})`).toBeDefined();
  });
  it("aucun terme du glossaire inutilisé (hors visite)", () => {
    const keys = new Set(helpUses().map((u) => u.key));
    const unused = Object.keys(GLOSSARY).filter((k) => !keys.has(k));
    expect(unused).toEqual([]);
  });
});

describe("états vides", () => {
  it("textes complets, pages existantes", () => {
    for (const [k, e] of Object.entries(EMPTY)) {
      expect(e.title.trim(), k).not.toBe("");
      expect(e.why.trim(), k).not.toBe("");
      if (e.action) expect(PAGES.some((p) => p.id === e.action!.to), k).toBe(true);
    }
  });
  it("chaque kind utilisé existe", () => {
    for (const u of used(/<Empty\s+kind="([^"]+)"/g)) expect(EMPTY[u.key], u.key).toBeDefined();
  });
});
