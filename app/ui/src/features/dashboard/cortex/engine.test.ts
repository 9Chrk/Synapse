// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Vector3 } from "three";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { CortexGraphData } from "../../../ipc/api";
import { buildDust } from "./anatomy";
import { buildGraphFromReal, cortexFromVaults } from "./graph";
import { Cortex } from "./Cortex";

const spy = vi.hoisted(() => ({
  renderers: [] as {
    domElement: HTMLCanvasElement;
    render: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    forceContextLoss: ReturnType<typeof vi.fn>;
    renderLists: { dispose: ReturnType<typeof vi.fn> };
    setPixelRatio: ReturnType<typeof vi.fn>;
    setSize: ReturnType<typeof vi.fn>;
  }[],
  controls: [] as {
    camera: import("three").PerspectiveCamera;
    addEventListener: ReturnType<typeof vi.fn>;
    removeEventListener: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  }[],
  texturesDisposed: new Set<object>(),
  materialsDisposed: new Set<object>(),
  geometriesDisposed: new Set<object>(),
}));

vi.mock("three", async (importOriginal) => {
  const actual = await importOriginal<typeof import("three")>();
  class MockWebGLRenderer {
    domElement = document.createElement("canvas");
    setClearColor = vi.fn();
    setPixelRatio = vi.fn();
    setSize = vi.fn();
    render = vi.fn();
    dispose = vi.fn();
    forceContextLoss = vi.fn();
    renderLists = { dispose: vi.fn() };
    constructor() {
      spy.renderers.push(this);
    }
  }
  class MockTexture extends actual.Texture {
    override dispose() {
      spy.texturesDisposed.add(this);
      super.dispose();
    }
  }
  class MockShaderMaterial extends actual.ShaderMaterial {
    constructor(params?: import("three").ShaderMaterialParameters) {
      super(params);
      if (this.uniforms) {
        (this.uniforms as Record<string, import("three").IUniform>).__testTex = { value: new MockTexture() };
      }
    }
    override dispose() {
      spy.materialsDisposed.add(this);
      super.dispose();
    }
  }
  class MockMeshBasicMaterial extends actual.MeshBasicMaterial {
    override dispose() {
      spy.materialsDisposed.add(this);
      super.dispose();
    }
  }
  class MockBufferGeometry extends actual.BufferGeometry {
    override dispose() {
      spy.geometriesDisposed.add(this);
      super.dispose();
    }
  }
  class MockIcosahedronGeometry extends actual.IcosahedronGeometry {
    override dispose() {
      spy.geometriesDisposed.add(this);
      super.dispose();
    }
    override clone() {
      const c = super.clone();
      const orig = c.dispose.bind(c);
      c.dispose = () => {
        spy.geometriesDisposed.add(c);
        orig();
      };
      return c;
    }
  }
  class MockCylinderGeometry extends actual.CylinderGeometry {
    override dispose() {
      spy.geometriesDisposed.add(this);
      super.dispose();
    }
    override clone() {
      const c = super.clone();
      const orig = c.dispose.bind(c);
      c.dispose = () => {
        spy.geometriesDisposed.add(c);
        orig();
      };
      return c;
    }
  }
  return {
    ...actual,
    WebGLRenderer: MockWebGLRenderer,
    Texture: MockTexture,
    ShaderMaterial: MockShaderMaterial,
    MeshBasicMaterial: MockMeshBasicMaterial,
    BufferGeometry: MockBufferGeometry,
    IcosahedronGeometry: MockIcosahedronGeometry,
    CylinderGeometry: MockCylinderGeometry,
  };
});

vi.mock("three/examples/jsm/controls/OrbitControls.js", () => ({
  OrbitControls: class {
    target = new Vector3();
    enableDamping = true;
    dampingFactor = 0.055;
    rotateSpeed = 0.65;
    zoomSpeed = 0.82;
    enablePan = false;
    minDistance = 1.65;
    maxDistance = 7.8;
    autoRotate = false;
    autoRotateSpeed = 0.35;
    update = vi.fn();
    addEventListener = vi.fn();
    removeEventListener = vi.fn();
    dispose = vi.fn();
    constructor(readonly camera: import("three").PerspectiveCamera) {
      spy.controls.push(this);
    }
  },
}));

import { createCortex, type Overlay } from "./engine";

function makeOverlay(): Overlay {
  const ns = ["http", "://www.w3.org/2000/svg"].join("");
  const svg = <T extends SVGElement>(t: string) => document.createElementNS(ns, t) as T;
  return {
    crosshair: svg<SVGGElement>("g"),
    chLeft: svg<SVGLineElement>("line"),
    chRight: svg<SVGLineElement>("line"),
    chTop: svg<SVGLineElement>("line"),
    chBottom: svg<SVGLineElement>("line"),
    reticle: svg<SVGGElement>("g"),
    rings: [svg<SVGCircleElement>("circle")],
    connectors: svg<SVGGElement>("g"),
    ghostCircles: svg<SVGGElement>("g"),
    hoverRing: svg<SVGGElement>("g"),
    hoverCircle: svg<SVGCircleElement>("circle"),
    primaryTag: document.createElement("button"),
    neighborLayer: document.createElement("div"),
    ghostLayer: document.createElement("div"),
    hoverTag: document.createElement("div"),
  };
}

/** Jeu de données minimal pour ajouter ou retirer une note entre deux lectures. */
function tinyData(withEdges = true): CortexGraphData {
  return {
    vaults: [{ id: "main", name: "Main", path: "~/Main", note_count: 2 }],
    nodes: [
      {
        id: "main::01-Cours/A",
        vault: "main",
        path: "01-Cours/A",
        title: "Note A",
        folder: "01-Cours",
        tags: [],
        excerpt: "A",
        in_links: 0,
        out_links: 0,
        words: 10,
        updated_at: "",
        is_hub: true,
      },
      ...(withEdges
        ? [
            {
              id: "main::02-Projets/B",
              vault: "main",
              path: "02-Projets/B",
              title: "Note B",
              folder: "02-Projets",
              tags: [],
              excerpt: "B",
              in_links: 0,
              out_links: 0,
              words: 10,
              updated_at: "",
              is_hub: false,
            },
          ]
        : []),
    ],
    edges: withEdges ? [{ from: "main::01-Cours/A", to: "main::02-Projets/B", kind: "wikilink" }] : [],
    total_notes: withEdges ? 2 : 1,
    truncated: false,
    ambiguous_links: 0,
    unresolved_links: 0,
  };
}

/** Place les notes avec les mêmes règles que dans le tableau de bord. */
function tinyRealGraph(withEdges = true) {
  return buildGraphFromReal(tinyData(withEdges), []);
}

describe("Cortex WebGL engine (pause & dispose)", () => {
  let origRo: typeof globalThis.ResizeObserver;
  let origIo: typeof globalThis.IntersectionObserver;
  let origRaf: typeof globalThis.requestAnimationFrame;
  let origCancelRaf: typeof globalThis.cancelAnimationFrame;
  let rafCalls: number;
  let cancelledRafs: number[];
  let resize: (width: number, height: number) => void;
  let intersect: (visible: boolean) => void;

  beforeEach(() => {
    spy.renderers.length = 0;
    spy.controls.length = 0;
    spy.texturesDisposed.clear();
    spy.materialsDisposed.clear();
    spy.geometriesDisposed.clear();
    rafCalls = 0;
    cancelledRafs = [];

    origRo = globalThis.ResizeObserver;
    origIo = globalThis.IntersectionObserver;
    origRaf = globalThis.requestAnimationFrame;
    origCancelRaf = globalThis.cancelAnimationFrame;

    globalThis.ResizeObserver = class {
      constructor(notify: ResizeObserverCallback) {
        resize = (width, height) => notify([{ contentRect: new DOMRect(0, 0, width, height) } as ResizeObserverEntry], this);
      }
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    };
    globalThis.IntersectionObserver = class {
      constructor(notify: IntersectionObserverCallback) {
        intersect = (isIntersecting) => notify([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
      }
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
      takeRecords = () => [];
      root = null;
      rootMargin = "";
      thresholds = [];
    } as unknown as typeof IntersectionObserver;

    globalThis.requestAnimationFrame = vi.fn(() => ++rafCalls);
    globalThis.cancelAnimationFrame = vi.fn((id: number) => {
      if (id) cancelledRafs.push(id);
    });
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });

  afterEach(() => {
    globalThis.ResizeObserver = origRo;
    globalThis.IntersectionObserver = origIo;
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancelRaf;
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
  });

  it("conserve le contexte et la caméra, et regroupe les nouvelles données hors champ", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const data = cortexFromVaults([], []);
    /** Émet une nouvelle version du même coffre. */
    const render = async (realGraph: CortexGraphData) => {
      await act(async () => root.render(createElement(Cortex, { data, realGraph, jobs: [] })));
    };
    try {
      await render(tinyData(false));
      const { domElement, dispose, forceContextLoss, setSize } = spy.renderers[0];
      expect(host.querySelector("canvas")).toBe(domElement);
      const initial = spy.controls[0].camera.position.clone();
      await act(async () => host.querySelector<HTMLElement>('[data-icon="plus"]')!.closest("button")!.click());
      const zoomed = spy.controls[0].camera.position.clone();
      expect(zoomed.equals(initial)).toBe(false);
      await render(tinyData());
      expect(spy.controls).toHaveLength(2);
      expect(spy.controls[1].camera.position.equals(zoomed)).toBe(true);
      await act(async () => intersect(false));
      await render(tinyData(false));
      const latest = tinyData();
      latest.nodes[0].title = "Version finale";
      await render(latest);
      expect(spy.controls).toHaveLength(2);
      await act(async () => intersect(true));
      expect(spy.controls).toHaveLength(3);
      expect(spy.controls[2].camera.position.equals(zoomed)).toBe(true);
      expect(host.querySelector(".cx-primary")?.textContent).toContain("Version finale");
      expect(host.querySelector("canvas")).toBe(domElement);
      expect(spy.renderers).toHaveLength(1);
      expect(setSize).toHaveBeenCalledOnce();
      expect(dispose).not.toHaveBeenCalled();
      expect(forceContextLoss).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
    expect(spy.renderers[0].dispose).toHaveBeenCalledOnce();
    expect(spy.renderers[0].forceContextLoss).toHaveBeenCalledOnce();
  });

  it("ne redimensionne et ne dessine que si nécessaire, y compris au retour en mode sobre", () => {
    const host = document.createElement("div");
    let width = 800;
    Object.defineProperty(host, "clientWidth", { get: () => width });
    Object.defineProperty(host, "clientHeight", { value: 600 });
    const engine = createCortex(host, tinyRealGraph(false), buildDust(7, 0.2), makeOverlay(), {
      reducedMotion: false, onFocus: vi.fn(), onToggleInspector: vi.fn(), rightInset: () => 0,
    });
    try {
      const renderer = spy.renderers[0];
      renderer.render.mockClear();
      renderer.setSize.mockClear();
      renderer.setPixelRatio.mockClear();
      resize(800, 600);
      expect(renderer.render).not.toHaveBeenCalled();
      width = 900;
      resize(900, 600);
      expect(renderer.setSize).toHaveBeenCalledExactlyOnceWith(900, 600, false);
      expect(renderer.setPixelRatio).not.toHaveBeenCalled();
      expect(renderer.render).toHaveBeenCalledOnce();
      intersect(false);
      const before = rafCalls;
      width = 960;
      resize(960, 600);
      engine.setPowerSave(true);
      engine.kick();
      expect(renderer.setSize).toHaveBeenCalledOnce();
      expect(renderer.render).toHaveBeenCalledOnce();
      expect(rafCalls).toBe(before);
      intersect(true);
      expect(renderer.setSize).toHaveBeenLastCalledWith(960, 600, false);
      expect(renderer.render).toHaveBeenCalledTimes(2);
      expect(rafCalls).toBe(before);
      engine.setActive(false);
      engine.setPowerSave(false);
      expect(renderer.render).toHaveBeenCalledTimes(2);
      engine.setActive(true);
      expect(rafCalls).toBe(before + 1);
      expect(spy.renderers).toHaveLength(1);
    } finally { engine.dispose(); }
  });

  it("laisse défiler l’accueil, réserve le pincement au graphe et borne le zoom sans animation", () => {
    const host = document.createElement("div");
    Object.defineProperty(host, "clientWidth", { value: 800 });
    Object.defineProperty(host, "clientHeight", { value: 600 });
    const engine = createCortex(host, tinyRealGraph(true), buildDust(7, 0.2), makeOverlay(), {
      reducedMotion: true, onFocus: vi.fn(), onToggleInspector: vi.fn(), rightInset: () => 0,
    });
    try {
      const canvas = spy.renderers[0].domElement;
      const orbit = vi.fn((event: Event) => event.preventDefault());
      canvas.addEventListener("wheel", orbit);
      /** Simule l'écouteur de zoom non passif de Three. */
      const wheel = (opts: WheelEventInit) => canvas.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...opts }));
      expect(wheel({})).toBe(true);
      expect(orbit).not.toHaveBeenCalled();
      expect(wheel({ ctrlKey: true })).toBe(false);
      expect(wheel({ metaKey: true })).toBe(false);
      const initial = engine.getView();
      /** Distance entre le point visé et la caméra. */
      const distance = () => new Vector3(...engine.getView().position).distanceTo(new Vector3(...engine.getView().target));
      for (let i = 0; i < 10; i++) engine.zoom(1);
      expect(distance()).toBeCloseTo(1.65);
      for (let i = 0; i < 10; i++) engine.zoom(-1);
      expect(distance()).toBeCloseTo(7.8);
      engine.resetView();
      expect(engine.getView()).toEqual(initial);
      engine.setReducedMotion(false);
      engine.zoom(1);
      engine.setPowerSave(true);
      expect(distance()).toBeLessThan(4);
      engine.resetView();
      expect(engine.getView()).toEqual(initial);
    } finally { engine.dispose(); }
  });

  it("met en pause la boucle RAF sur document.hidden et setPowerSave, puis libère toutes les ressources WebGL au démontage", () => {
    const host = document.createElement("div");
    Object.defineProperty(host, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(host, "clientHeight", { value: 600, configurable: true });
    document.body.append(host);

    const docRemove = vi.spyOn(document, "removeEventListener");
    const winRemove = vi.spyOn(window, "removeEventListener");

    // Graphe avec 0 arête pour vérifier aussi la libération de pearlGeo/pearlMat hors scène.
    const graph = tinyRealGraph(false);
    const engine = createCortex(host, graph, buildDust(7, 0.2), makeOverlay(), {
      reducedMotion: false,
      active: true,
      onFocus: vi.fn(),
      onToggleInspector: vi.fn(),
      rightInset: () => 0,
    });

    const rafAtStart = rafCalls;
    expect(rafAtStart).toBeGreaterThanOrEqual(1);

    // 1. Masquage de la fenêtre -> annulation immédiate de la RAF, et kick() reste sans effet.
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(cancelledRafs.length).toBeGreaterThanOrEqual(1);
    const rafWhenHidden = rafCalls;
    engine.kick();
    expect(rafCalls).toBe(rafWhenHidden);

    // 2. Reprise puis activation du mode sobriété -> baisse DPR à 1 et n'ouvre aucune RAF.
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rafCalls).toBeGreaterThan(rafWhenHidden);

    const renderer = spy.renderers[0];
    engine.setPowerSave(true);
    expect(renderer.setPixelRatio).toHaveBeenLastCalledWith(1);
    const rafAfterPowerSave = rafCalls;
    engine.kick();
    expect(rafCalls).toBe(rafAfterPowerSave);

    // 3. Démontage complet -> géométries (4 buffers + 4 occludeurs), matériaux (9), textures, contrôles, renderer & DOM nettoyés.
    engine.dispose();
    expect(spy.geometriesDisposed.size).toBe(8);
    expect(spy.materialsDisposed.size).toBe(9);
    expect(spy.texturesDisposed.size).toBe(8);
    expect(spy.controls[0].removeEventListener).toHaveBeenCalledTimes(3);
    expect(spy.controls[0].dispose).toHaveBeenCalledTimes(1);
    expect(renderer.renderLists.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.dispose).toHaveBeenCalledTimes(1);
    expect(renderer.forceContextLoss).toHaveBeenCalledTimes(1);
    expect(host.querySelector("canvas")).toBeNull();
    expect(docRemove).toHaveBeenCalledWith("visibilitychange", expect.any(Function));
    expect(winRemove).toHaveBeenCalledWith("pagehide", expect.any(Function));
    expect(winRemove).toHaveBeenCalledWith("pageshow", expect.any(Function));
    expect(winRemove).toHaveBeenCalledWith("blur", expect.any(Function));

    docRemove.mockRestore();
    winRemove.mockRestore();
    host.remove();
  });
});
