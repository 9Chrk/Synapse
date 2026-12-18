import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { AppearanceProvider, asciiEnabled, initAppearance, normalizeAppearance, useAppearance } from "./appearance";
import { ditherRow } from "../ascii/Dither";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Simule deux réglages dans le même rendu pour vérifier que l'un n'annule pas l'autre. */
function Controls() {
  const appearance = useAppearance();
  return <button onClick={() => { appearance.update({ theme: "light" }); appearance.update({ grain: 12 }); }}>
    {appearance.theme} · {appearance.grain} · {appearance.dither}
  </button>;
}

afterEach(() => {
  localStorage.removeItem("sy.appearance");
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.style.removeProperty("--grain");
});

describe("Apparence", () => {
  it("respecte le profil tant que l’utilisateur ne choisit pas son réglage sur ce poste", () => {
    expect(asciiEnabled(null)).toBe(true);
    expect(asciiEnabled(null, false)).toBe(false);
    expect(asciiEnabled("invalide", false)).toBe(false);
    expect(asciiEnabled(false, true)).toBe(false);
    expect(asciiEnabled(true, false)).toBe(true);
  });

  it("borne les densités et tolère les préférences corrompues", () => {
    expect(normalizeAppearance({ theme: "?", dither: 500, grain: -20 })).toEqual({ theme: "dark", dither: 100, grain: 0 });
    expect(normalizeAppearance(null)).toEqual(normalizeAppearance({ grain: Infinity, dither: "0" }));
    localStorage.setItem("sy.appearance", "invalide");
    initAppearance();
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("applique le dernier thème avant React et conserve les modifications simultanées", () => {
    localStorage.setItem("sy.appearance", JSON.stringify({ theme: "light", dither: 46 }));
    initAppearance();
    expect(document.documentElement.dataset.theme).toBe("light");
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      act(() => root.render(<AppearanceProvider enabled><Controls /></AppearanceProvider>));
      act(() => host.querySelector("button")!.click());
      expect(host.textContent).toBe("light · 12 · 46");
      expect(document.documentElement.style.getPropertyValue("--grain")).toBe("0.12");
      expect(JSON.parse(localStorage.getItem("sy.appearance")!)).toEqual({ theme: "light", grain: 12, dither: 46 });
    } finally { act(() => root.unmount()); }
  });

  it("rend une trame stable à phase constante et entièrement vide à densité nulle", () => {
    expect(ditherRow(120, 4, 50, 0, 0)).toBe(" ".repeat(120));
    const row = ditherRow(120, 4, 50, 0, 1);
    expect(row).toHaveLength(120);
    expect(row.trim()).not.toBe("");
    expect(row).toEqual(ditherRow(120, 4, 50, 0, 1));
  });
});
