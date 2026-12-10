// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { SyProvider } from "./store";
import { PAGES, inMenu } from "./nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("./ascii/AsciiBackground", () => ({ AsciiBackground: () => null }));
vi.mock("./components/Splash", () => ({ Splash: () => null }));
vi.mock("./components/Grain", () => ({ Grain: () => null }));

/** Nom accessible approché (WAI-ARIA accname, cas utiles ici). */
function accessibleName(el: HTMLElement): string {
  const labelledby = el.getAttribute("aria-labelledby");
  if (labelledby) return labelledby.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
  return (el.getAttribute("aria-label") ?? el.textContent ?? el.getAttribute("title") ?? "").trim();
}

/** Champ avec étiquette : aria-label(ledby), <label for>, label englobant, ou placeholder à défaut. */
function hasLabel(el: HTMLElement): boolean {
  if (el.getAttribute("aria-label") || el.getAttribute("aria-labelledby") || el.getAttribute("title")) return true;
  if (el.id && document.querySelector(`label[for="${CSS.escape(el.id)}"]`)) return true;
  return !!el.closest("label");
}

/** Problèmes d'accessibilité de l'écran courant. */
function audit(root: HTMLElement): string[] {
  const issues: string[] = [];
  root.querySelectorAll<HTMLElement>('button, [role="button"], [role="switch"], a[href]').forEach((el) => {
    if (!accessibleName(el)) issues.push(`contrôle sans nom accessible : ${el.outerHTML.slice(0, 120)}`);
  });
  root.querySelectorAll<HTMLElement>('input:not([type="hidden"]):not([hidden]), select, textarea').forEach((el) => {
    if (!hasLabel(el)) issues.push(`champ sans étiquette : ${el.outerHTML.slice(0, 120)}`);
  });
  root.querySelectorAll<HTMLImageElement>("img").forEach((el) => {
    if (!el.hasAttribute("alt")) issues.push(`image sans alt : ${el.outerHTML.slice(0, 120)}`);
  });
  return issues;
}

describe("Accessibilité de chaque écran (T-019)", () => {
  it("tout contrôle a un nom, tout champ une étiquette, toute image un alt", async () => {
    window.matchMedia ??= ((q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as typeof window.matchMedia;
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<SyProvider><App /></SyProvider>));
    await act(async () => new Promise((r) => setTimeout(r, 50)));

    const report: string[] = [];
    let visited = 0;
    const menu = PAGES.filter(inMenu);
    for (const page of menu) {
      const nav = [...host.querySelectorAll<HTMLElement>("nav button, nav a")].find((el) => accessibleName(el).includes(page.label));
      if (!nav) continue;
      visited++;
      await act(async () => nav.click());
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      for (const issue of audit(host)) report.push(`[${page.id}] ${issue}`);
    }
    act(() => root.unmount());
    host.remove();
    expect(visited).toBe(menu.length);
    expect([...new Set(report)]).toEqual([]);
  });

  it("la touche ? ouvre l'aide-mémoire des raccourcis, Échap la ferme", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => root.render(<SyProvider><App /></SyProvider>));
    await act(async () => new Promise((r) => setTimeout(r, 50)));
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "?", bubbles: true })));
    const input = host.querySelector<HTMLInputElement>('[role="combobox"]');
    expect(input?.value).toBe("Raccourcis");
    expect(host.textContent).toContain("Raccourcis globaux");
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector('[role="combobox"]')).toBeNull();
    act(() => root.unmount());
    host.remove();
  });
});
