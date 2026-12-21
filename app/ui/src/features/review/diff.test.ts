import { describe, expect, it } from "vitest";
import { diffLines } from "./diff";

describe("diff", () => {
  it("création = tout ajouté", () => {
    expect(diffLines("", "a\nb").map((l) => l.kind)).toEqual(["add", "add"]);
  });
  it("ajout en fin de note", () => {
    const d = diffLines("# t\ncorps", "# t\ncorps\n\n## Ajout\nx");
    expect(d.filter((l) => l.kind === "same").length).toBe(2);
    expect(d.filter((l) => l.kind === "add").map((l) => l.text)).toEqual(["", "## Ajout", "x"]);
    expect(d.some((l) => l.kind === "del")).toBe(false);
  });
  it("modification d'une ligne", () => {
    const d = diffLines("updated: 2000\nx", "updated: 2026\nx");
    expect(d.map((l) => l.kind)).toEqual(["del", "add", "same"]);
  });
});

describe("diff borné et fidèle", () => {
  it("n’ajoute aucune ligne fantôme quand le contenu final est vide", () => {
    expect(diffLines("", "")).toEqual([]);
    expect(diffLines("un\ndeux", "").map((line) => line.kind)).toEqual(["del", "del"]);
  });

  it("isole un changement au centre d’un long document", () => {
    const prefix = "en commun\n".repeat(9000);
    const suffix = "\nfin".repeat(2000);
    const result = diffLines(prefix + "avant" + suffix, prefix + "après" + suffix);
    expect(result.filter((line) => line.kind !== "same")).toEqual([{ kind: "del", text: "avant" }, { kind: "add", text: "après" }]);
  });

  it("conserve l’intégralité des deux textes hors budget de comparaison", () => {
    const before = "début\n" + "avant\n".repeat(2300) + "fin";
    const after = "début\n" + "après\n".repeat(2300) + "fin";
    const rows = diffLines(before, after);
    expect(rows.filter((line) => line.kind !== "add").map((line) => line.text).join("\n")).toBe(before);
    expect(rows.filter((line) => line.kind !== "del").map((line) => line.text).join("\n")).toBe(after);
  });
});
