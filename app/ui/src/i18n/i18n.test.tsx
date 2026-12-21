// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { PAGES, SECTIONS } from "../nav";
import { isApple, modKey, pathExample } from "../platform";
import { DICTS, langOf, translate, type Key } from "./index";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../ascii/AsciiBackground", () => ({ AsciiBackground: () => null }));
vi.mock("../components/Splash", () => ({ Splash: () => null }));

/** Variables `{x}` d'un gabarit, triées. */
const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("i18n FR / EN (T-021)", () => {
  it("les deux dictionnaires ont exactement les mêmes clés, sans valeur vide ni variable divergente", () => {
    const fr = Object.keys(DICTS.fr).sort();
    expect(Object.keys(DICTS.en).sort()).toEqual(fr);
    for (const k of fr as Key[]) {
      expect(DICTS.fr[k].trim(), k).not.toBe("");
      expect(DICTS.en[k].trim(), k).not.toBe("");
      expect(vars(DICTS.en[k]), k).toEqual(vars(DICTS.fr[k]));
    }
  });

  it("chaque écran et chaque section titrée de la navigation est traduit", () => {
    const missing: string[] = [];
    for (const p of PAGES) {
      for (const k of [`nav.${p.id}`, `nav.${p.id}.blurb`, ...(p.tab ? [`nav.${p.id}.tab`] : [])]) if (!(k in DICTS.fr)) missing.push(k);
    }
    for (const s of SECTIONS) if (s.label && !(`section.${s.id}` in DICTS.fr)) missing.push(`section.${s.id}`);
    expect(missing).toEqual([]);
  });

  it("traduit, interpole et retombe sur le français pour une langue inconnue", () => {
    expect(translate("en", "shell.pending", { n: 3, tokens: "1k" })).toBe("3 pending · 1k tok");
    expect(translate("fr", "shell.pending", { n: 3, tokens: "1k" })).toBe("3 en attente · 1k tok");
    expect(langOf("de")).toBe("fr");
    expect(langOf("en")).toBe("en");
    expect(translate("en", "palette.key", {})).toBe("Key {key}");
  });

  it("adapte raccourcis et chemins à l'OS", () => {
    const mac = { platform: "MacIntel" };
    const win = { platform: "Win32" };
    const linux = { platform: "Linux x86_64" };
    expect(isApple(mac)).toBe(true);
    expect(modKey(mac)).toBe("⌘");
    expect(modKey(win)).toBe("Ctrl+");
    expect(modKey(linux)).toBe("Ctrl+");
    expect(pathExample("Documents/cours.pdf", win)).toBe("C:\\Users\\moi\\Documents\\cours.pdf");
    expect(pathExample("Documents/cours.pdf", linux)).toBe("~/Documents/cours.pdf");
  });

  it("basculer la langue dans Réglages retraduit la coquille aussitôt", async () => {
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const { App } = await import("../App");
    const { SyProvider } = await import("../store");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    /** Attend une commande réellement disponible, sans réessayer un clic ignoré. */
    const waitFor = async (ready: () => boolean) => {
      for (let attempt = 0; attempt < 150 && !ready(); attempt++) {
        await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
      }
      expect(ready()).toBe(true);
    };
    const selectable = (lang: string) => host.querySelector<HTMLButtonElement>(`button[lang="${lang}"]:enabled`);
    try {
      await act(async () => root.render(<SyProvider><App /></SyProvider>));
      await waitFor(() => !!host.querySelector('nav [data-page="settings"]'));
      await act(async () => host.querySelector<HTMLButtonElement>('nav [data-page="settings"]')!.click());
      await waitFor(() => !!selectable("en"));
      await act(async () => selectable("en")!.click());
      await waitFor(() => document.documentElement.lang === "en" && !!selectable("fr"));
      expect(host.textContent).toContain("Settings");
      expect(host.textContent).toContain("Interface language");
      await act(async () => selectable("fr")!.click());
      await waitFor(() => document.documentElement.lang === "fr");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
