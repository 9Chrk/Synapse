import { WebGLRenderer } from "three";

/** Un seul canevas par accueil. Les données changent plus souvent que la surface de rendu. */
export function createCortexSurface(host: HTMLElement) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.className = "cx-canvas";
  host.appendChild(renderer.domElement);
  let width = 0;
  let height = 0;
  let ratio = 0;

  /** Three redimensionne déjà le tampon lors d'un changement de densité. */
  function resize(w: number, h: number, dpr: number) {
    if (ratio !== dpr) {
      ratio = dpr;
      renderer.setPixelRatio(ratio);
    }
    if (width === w && height === h) return;
    width = w;
    height = h;
    renderer.setSize(width, height, false);
  }

  /** Libère le contexte uniquement à la fermeture ou au passage sur la carte 2D. */
  function dispose() {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }

  return { renderer, resize, dispose };
}

export type CortexSurface = ReturnType<typeof createCortexSurface>;
