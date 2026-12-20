// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Backend, CortexGraphData, Status } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));
vi.mock("../notifications/NotificationsProvider", () => ({
  useNotifications: () => ({ failures: 0, failureGroups: [], openCenter: vi.fn() }),
}));
vi.mock("./cortex/Cortex", () => ({ Cortex: () => <div data-graph /> }));

import { Dashboard } from "./Dashboard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => vi.useRealTimers());

/** Un vrai coffre peut exister avant le premier import. */
function graph(id = "cours", withNote = false): CortexGraphData {
  return {
    vaults: id ? [{ id, name: id, path: "/" + id, note_count: Number(withNote) }] : [],
    nodes: withNote ? [{
      id: id + "::A", title: "A", path: "A", vault: id, folder: "", tags: [], excerpt: "",
      updated_at: null, words: 1, in_links: 0, out_links: 0, is_hub: false,
    }] : [],
    edges: [], total_notes: Number(withNote), truncated: false, ambiguous_links: 0, unresolved_links: 0,
  };
}

/** Pilote séparément le premier état du moteur et la réponse de lecture du graphe. */
function mount() {
  const host = document.createElement("div");
  const root = createRoot(host);
  const go = vi.fn();
  const onVaultCounts = vi.fn();
  const cortexGraph = vi.fn<Backend["cortexGraph"]>();
  const b = { cortexGraph };
  /** Émet l'état demandé, en conservant la même connexion au moteur. */
  async function render(id?: string, applied = 0, active = true) {
    const vaults: Status["vaults"] = id ? [[id, "/" + id, true]] : [];
    state.store = {
      b, jobs: [], feed: [], globalPaused: false, toast: vi.fn(), refresh: vi.fn(),
      status: id === undefined ? null : { counts: { applied }, vaults },
    };
    await act(async () => root.render(<Dashboard go={go} ascii={false} active={active} setAscii={vi.fn()} onVaultCounts={onVaultCounts} />));
  }
  return { host, go, onVaultCounts, cortexGraph, render, close: () => act(() => root.unmount()) };
}

describe("Chargement du cortex", () => {
  it("réserve la première section au cortex et garde la même scène lors des retours sur l’accueil", async () => {
    const app = mount();
    try {
      await app.render();
      expect(app.host.querySelector(".hm-intro + .hm-cortex-section .hm-cortex-field[aria-busy=true]")).toBeTruthy();
      const ingestion = app.host.querySelector(".hm-cortex-section + .hm-ingestion-section");
      expect(ingestion).toBeTruthy();
      app.cortexGraph.mockResolvedValue(graph("cours", true));
      await app.render("cours");
      const scene = app.host.querySelector(".hm-cortex-field [data-graph]");
      expect(scene).toBeTruthy();
      await app.render("cours", 0, false);
      await app.render("cours");
      expect(app.host.querySelector("[data-graph]")).toBe(scene);
      expect(app.host.querySelector(".hm-ingestion-section")).toBe(ingestion);
      expect(app.cortexGraph).toHaveBeenCalledOnce();
    } finally { app.close(); }
  });

  it("attend le profil puis propose le premier import sans inventer de notes", async () => {
    const app = mount();
    try {
      app.cortexGraph.mockResolvedValue(graph());
      await app.render();
      expect(app.cortexGraph).not.toHaveBeenCalled();
      expect(app.host.textContent).not.toContain("Aucun coffre");
      await app.render("cours");
      await app.render("cours");
      expect(app.cortexGraph).toHaveBeenCalledTimes(1);
      expect(app.host.textContent).toContain("0 notes · 1 coffre");
      expect(app.host.textContent).toContain("premier import");
      await act(async () => app.host.querySelector<HTMLButtonElement>(".hm-cortex-empty button")!.click());
      expect(app.go).toHaveBeenCalledWith("drop");
    } finally { app.close(); }
  });

  it("distingue l'échec de lecture d'un profil sans coffre et permet de réessayer", async () => {
    const app = mount();
    try {
      app.cortexGraph.mockRejectedValueOnce(new Error("hors ligne")).mockResolvedValueOnce(graph(""));
      await app.render("");
      expect(app.host.textContent).toContain("Graphe des notes indisponible");
      expect(app.host.textContent).not.toContain("Aucun coffre");
      await act(async () => app.host.querySelector<HTMLButtonElement>(".hm-cortex-empty button")!.click());
      expect(app.host.textContent).toContain("Aucun coffre");
      await act(async () => app.host.querySelector<HTMLButtonElement>(".hm-cortex-empty button")!.click());
      expect(app.go).toHaveBeenCalledWith("vaults");
    } finally { app.close(); }
  });

  it("regroupe les écritures, conserve les données en cas d'erreur et retire les compteurs d'un autre profil", async () => {
    vi.useFakeTimers();
    const app = mount();
    try {
      const first = graph("cours", true);
      app.cortexGraph.mockResolvedValueOnce(first).mockRejectedValueOnce(new Error("lecture")).mockResolvedValueOnce(graph("travail"));
      await app.render("cours");
      expect(app.host.textContent).toContain("1 note · 1 coffre");
      await app.render("cours", 1);
      await app.render("cours", 2);
      expect(app.cortexGraph).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(1200).then(() => {}));
      expect(app.cortexGraph).toHaveBeenCalledTimes(2);
      expect(app.host.textContent).toContain("Graphe non actualisé");
      expect(app.onVaultCounts).toHaveBeenLastCalledWith(first.vaults);
      await app.render("travail");
      expect(app.onVaultCounts).toHaveBeenLastCalledWith(graph("travail").vaults);
      expect(app.host.textContent).not.toContain("1 note ·");
      expect(app.host.textContent).not.toContain("Graphe non actualisé");
    } finally { app.close(); }
  });
});
