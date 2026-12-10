// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { App } from "../App";
import { SyProvider } from "../store";
import { PAGES, inMenu } from "../nav";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("../ascii/AsciiBackground", () => ({ AsciiBackground: () => null }));
vi.mock("../components/Splash", () => ({ Splash: () => null }));
vi.mock("../components/Grain", () => ({ Grain: () => null }));

// Mots français courants d'interface : aucun ne doit rester visible quand l'interface est en anglais.
const FRENCH = /\b(?:le|la|les|des|du|une|aucun|aucune|pour|avec|dans|sur|est|sont|pas|rien|tout|tous|toutes|chaque|ici|ton|ta|tes|ajouter|supprimer|enregistrer|annuler|modifier|voir|fichiers?|coffres?|réglages|modèles?|déposer|dossiers?|règles?|écritures?|en cours|à)\b|[éèêàçùâîôû]/i;

// Données de démonstration (noms de fichiers, contenus de notes, chemins) : elles gardent leur langue.
const DATA = "pre, code, kbd, .diff, .md-view, .hits, .note-drawer, .vx-path, .path, .mono, [data-i18n-data], [translate=\"no\"]";

/** Textes d'interface visibles de l'écran : nœuds texte et attributs lus par l'utilisateur, hors données. */
function uiTexts(root: HTMLElement): string[] {
  const out: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const el = n.parentElement;
    const text = n.textContent?.trim() ?? "";
    if (!el || !text || el.closest(DATA) || el.closest("[hidden], [aria-hidden=\"true\"], script, style")) continue;
    out.push(text);
  }
  root.querySelectorAll<HTMLElement>("[placeholder], [aria-label], [title]").forEach((el) => {
    if (el.closest(DATA)) return;
    for (const a of ["placeholder", "aria-label", "title"]) {
      const v = el.getAttribute(a)?.trim();
      if (v) out.push(v);
    }
  });
  return out;
}

/** Ouvre l'app, bascule l'interface en anglais depuis Réglages, puis renvoie l'hôte et sa racine React. */
async function openInEnglish() {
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
  // Démarrage terminé (accueil affiché), puis bascule confirmée : `<html lang="en">` et menu traduit.
  const settle = async (ok: () => boolean, what: string) => {
    for (let i = 0; i < 250 && !ok(); i++) await act(async () => new Promise((r) => setTimeout(r, 20)));
    if (!ok()) throw new Error(`attente dépassée : ${what} (lang=${document.documentElement.lang}, nav=${host.querySelector('nav [data-page="settings"]')?.textContent})`);
  };
  await settle(() => !!host.querySelector('[data-screen-ready="home"]'), "accueil");
  const button = (label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(label));
  await act(async () => button("Réglages")!.click());
  await settle(() => !!button("English"), "bouton English");
  // Le backend simulé se charge par import dynamique : tant qu'il manque, le clic est ignoré. On réessaie.
  for (let i = 0; i < 100 && document.documentElement.lang !== "en"; i++) {
    await act(async () => button("English")!.click());
    await act(async () => new Promise((r) => setTimeout(r, 50)));
  }
  await settle(() => document.documentElement.lang === "en" && !!host.querySelector('nav [data-page="settings"]')?.textContent?.includes("Settings"), "interface en anglais");
  return { host, root };
}

describe("Interface entièrement en anglais (T-025)", () => {
  it("aucun écran n'affiche de texte français quand la langue est l'anglais", async () => {
    const { host, root } = await openInEnglish();
    const report = new Set<string>();
    // Attend qu'un élément apparaisse (écrans chargés à la demande, machines lentes de la CI).
    const until = async <T,>(find: () => T | null | undefined, what: string): Promise<T> => {
      for (let i = 0; i < 150; i++) {
        const found = find();
        if (found) return found;
        await act(async () => new Promise((r) => setTimeout(r, 20)));
      }
      throw new Error(`introuvable : ${what} (langue de la page : ${document.documentElement.lang}, écran : ${host.querySelector("[data-screen-ready]")?.getAttribute("data-screen-ready")})`);
    };
    let visited = 0;
    for (const page of PAGES.filter(inMenu)) {
      const nav = host.querySelector<HTMLElement>(`nav [data-page="${page.id}"]`);
      if (!nav) continue;
      visited++;
      await act(async () => nav.click());
      await until(() => host.querySelector(`[data-screen-ready="${page.id}"]`), `écran ${page.id}`);
      await act(async () => new Promise((r) => setTimeout(r, 20)));
      for (const text of uiTexts(host)) if (FRENCH.test(text)) report.add(`[${page.id}] ${text.slice(0, 140)}`);
    }
    const scan = (where: string) => {
      for (const text of uiTexts(document.body)) if (FRENCH.test(text)) report.add(`[${where}] ${text.slice(0, 140)}`);
    };
    const wait = () => act(async () => new Promise((r) => setTimeout(r, 30)));
    const click = async (find: () => HTMLElement | null | undefined, what: string) => {
      const el = await until(find, what);
      await act(async () => el.click());
      await wait();
    };
    const byText = (label: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.includes(label));
    const openSettings = async () => {
      await click(() => host.querySelector<HTMLElement>('nav [data-page="settings"]'), "Settings");
      await until(() => host.querySelector('[data-screen-ready="settings"]'), "écran settings");
    };

    // Onglets des pages (Réglages › Machine, Sécurité, Comment ça marche).
    await openSettings();
    const tabCount = (await until(() => (document.querySelectorAll("button.page-tab").length > 1 ? document.querySelectorAll("button.page-tab") : null), "onglets")).length;
    expect(tabCount).toBeGreaterThan(1);
    for (let i = 0; i < tabCount; i++) {
      await click(() => document.querySelectorAll<HTMLElement>("button.page-tab")[i], `onglet ${i}`);
      scan(`tab ${i}`);
    }

    // Pages hors menu et surfaces superposées : guide, centre de notifications, palette, visite, questionnaire.
    await openSettings();
    await click(() => byText("How it works"), "How it works");
    for (let i = 0; i < 20; i++) {
      scan("howto");
      const next = document.querySelector<HTMLButtonElement>('button[aria-label="Next step"]');
      if (!next || next.disabled) break;
      await click(() => next, "Next step");
    }

    await click(() => document.querySelector<HTMLElement>('button[aria-label^="Notifications"]'), "Bell");
    scan("notifications");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    await wait();

    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true })));
    await wait();
    scan("palette");
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    await wait();

    await openSettings();
    await click(() => byText("Restart the guided tour"), "Tour");
    for (let i = 0; i < 30; i++) {
      scan("tour");
      const next = byText("Next");
      if (!next) break;
      await click(() => next, "Tour next");
    }
    const finish = byText("Finish");
    if (finish) await click(() => finish, "Tour finish");

    await openSettings();
    await click(() => byText("Start ✦"), "Onboarding");
    await until(() => document.querySelector(".onb-q"), "questionnaire");
    scan("onboarding");

    act(() => root.unmount());
    host.remove();
    expect(visited).toBe(PAGES.filter(inMenu).length);
    expect([...report]).toEqual([]);
  }, 60_000);
});
