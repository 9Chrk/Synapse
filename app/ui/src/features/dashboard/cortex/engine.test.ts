// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CortexGraphData } from "../../../ipc/api";
import { buildDust } from "./anatomy";
import { buildGraphFromReal } from "./graph";

const spy = vi.hoisted(() => ({
  renderers: [] as {
    domElement: HTMLCanvasElement;
    render: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
    forceContextLoss: ReturnType<typeof vi.fn>;
    renderLists: { dispose: ReturnType<typeof vi.fn> };
    setPixelRatio: ReturnType<typeof vi.fn>;
  }[],
  controls: [] as {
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
    target = {
      x: 0,
      y: 0,
      z: 0,
      copy: vi.fn(),
      fromArray: vi.fn(),
      set: vi.fn(),
      distanceTo: () => 0,
    };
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
    constructor() {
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

function tinyRealGraph(withEdges = true) {
  const data: CortexGraphData = {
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
  return buildGraphFromReal(data, []);
}

describe("Cortex WebGL engine (pause & dispose)", () => {
  let origRo: typeof globalThis.ResizeObserver;
  let origIo: typeof globalThis.IntersectionObserver;
  let origRaf: typeof globalThis.requestAnimationFrame;
  let origCancelRaf: typeof globalThis.cancelAnimationFrame;
  let rafCalls: number;
  let cancelledRafs: number[];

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
      observe = vi.fn();
      disconnect = vi.fn();
      unobserve = vi.fn();
    };
    globalThis.IntersectionObserver = class {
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
