// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { PluginsOverview } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { PluginsSection } from "./PluginsSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setTextarea(el: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function setSelect(el: HTMLSelectElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("Gestionnaire de plugins WASM (T-017)", () => {
  it("affiche les plugins découverts, bascule l'état par pipeline et exécute un test en bac à sable", async () => {
    const initial: PluginsOverview = {
      pipelines: ["ingest-default", "transcript"],
      plugins: [
        {
          name: "normaliser-frontmatter",
          version: "0.1.0",
          description: "Normalise les tags YAML.",
          stage: "redact",
          permissions: ["text"],
          path: "/tmp/plugins/normaliser-frontmatter",
          user_installed: false,
          enabled: false,
          pipelines: [],
          error: null,
        },
        {
          name: "nettoyer-transcript",
          version: "0.1.0",
          description: "Supprime timestamps et hésitations.",
          stage: "redact",
          permissions: ["text"],
          path: "/tmp/plugins/nettoyer-transcript",
          user_installed: true,
          enabled: true,
          pipelines: ["transcript"],
          error: null,
        },
        {
          name: "casse-plugin",
          version: "",
          description: "",
          stage: "redact",
          permissions: [],
          path: "/tmp/plugins/casse-plugin",
          user_installed: true,
          enabled: false,
          pipelines: [],
          error: "plugin casse-plugin : syntaxe WAT invalide",
        },
      ],
    };

    const togglePlugin = vi.fn(async (_name: string, pipe: string, enabled: boolean): Promise<PluginsOverview> => ({
      ...initial,
      plugins: initial.plugins.map((p) =>
        p.name === "normaliser-frontmatter"
          ? { ...p, enabled, pipelines: enabled ? [pipe] : [] }
          : p,
      ),
    }));
    const testPlugin = vi.fn(async (name: string, sample: string) => ({
      plugin: name,
      output: name === "nettoyer-transcript" ? "bonjour propre." : sample.toUpperCase(),
      duration_ms: 4,
      changed: true,
    }));
    const toast = vi.fn();

    state.store = {
      toast,
      b: {
        listPlugins: vi.fn(async () => initial),
        togglePlugin,
        testPlugin,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<PluginsSection />);
      });

      expect(host.textContent).toContain("normaliser-frontmatter");
      expect(host.textContent).toContain("nettoyer-transcript");
      expect(host.textContent).toContain("Utilisateur");
      expect(host.textContent).toContain("Intégré");
      expect(host.textContent).toContain("syntaxe WAT invalide");

      // Basculer `normaliser-frontmatter` sur `ingest-default`
      const sw = host.querySelector('button[aria-label="Activer normaliser-frontmatter sur ingest-default"]') as HTMLButtonElement;
      expect(sw.getAttribute("aria-checked")).toBe("false");
      await act(async () => {
        sw.click();
      });
      expect(togglePlugin).toHaveBeenCalledWith("normaliser-frontmatter", "ingest-default", true);
      expect(sw.getAttribute("aria-checked")).toBe("true");
      expect(toast).toHaveBeenCalledWith("Plugin normaliser-frontmatter activé sur ingest-default", "ok");

      // Changer de plugin vers `nettoyer-transcript` et tester en bac à sable
      const sel = host.querySelector('select[aria-label="Plugin à tester"]') as HTMLSelectElement;
      await act(async () => {
        setSelect(sel, "nettoyer-transcript");
      });
      const ta = host.querySelector('textarea[aria-label="Texte d\'entrée du plugin"]') as HTMLTextAreaElement;
      await act(async () => {
        setTextarea(ta, "[00:00:01] Euh, bonjour propre.");
      });
      const runBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Exécuter en bac à sable") as HTMLButtonElement;
      await act(async () => {
        runBtn.click();
      });

      expect(testPlugin).toHaveBeenCalledWith("nettoyer-transcript", "[00:00:01] Euh, bonjour propre.");
      expect(host.textContent).toContain("bonjour propre.");
      expect(host.textContent).toContain("4 ms");
      expect(host.textContent).toContain("modifié");

      // Gestion d'erreur du bac à sable
      testPlugin.mockRejectedValueOnce(new Error("carburant épuisé"));
      await act(async () => {
        runBtn.click();
      });
      expect(host.textContent).toContain("carburant épuisé");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
