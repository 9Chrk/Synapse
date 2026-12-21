/** Contrôle la scène réelle de la démo, sans instrumentation dans l’application livrée. */
import { join } from "node:path";

/** Compte les images effectivement soumises par Three et les écritures de taille du tampon. */
async function sampleCortex() {
  const field = document.querySelector(".hm-cortex-field");
  const viewport = document.querySelector(".content");
  const canvas = field.querySelector(".cx-stage canvas");
  const gl = canvas?.getContext("webgl2");
  if (!gl) throw new Error("WebGL 2 requis pour mesurer le cortex");
  const issues = [];
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const rect = field.getBoundingClientRect();
  const ingestion = document.querySelector(".hm-ingestion-section").getBoundingClientRect();
  const review = document.querySelector(".review-summary").getBoundingClientRect();
  const coverage = Math.round(rect.height / innerHeight * 100);
  if (rect.top < 0 || rect.bottom > viewport.getBoundingClientRect().bottom + 1 || coverage < 55) issues.push("Cortex tronqué ou trop petit");
  if (ingestion.top < rect.bottom || review.top < ingestion.bottom) issues.push("Ordre des sections incorrect");
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const clear = gl.clear;
  let times = [];
  let bufferChanges = 0;
  const observer = new MutationObserver((entries) => { bufferChanges += entries.length; });
  observer.observe(canvas, { attributes: true, attributeFilter: ["height", "width"] });
  gl.clear = function (...args) {
    times.push(performance.now());
    return clear.apply(this, args);
  };
  /** Exclut la peinture initiale et le temps de notification des observateurs. */
  async function measure(ms, action) {
    if (!action) await delay(350);
    times = [];
    bufferChanges = 0;
    const start = performance.now();
    action?.();
    await delay(ms);
    const duration = performance.now() - start;
    const gaps = times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b);
    return {
      frames: times.length,
      ms: Math.round(duration),
      fps: Math.round(times.length * 10000 / duration) / 10,
      p95ms: Math.round(gaps[Math.floor(0.95 * gaps.length)] ?? 0),
      bufferChanges,
    };
  }
  try {
    const visible = await measure(reduced ? 850 : 2400);
    if (reduced ? visible.frames !== 0 : !visible.frames) issues.push("Rotation incompatible avec la préférence de mouvement");
    const zoom = field.querySelector('[data-icon="plus"]').closest("button");
    const reset = field.querySelector('[data-icon="fit"]').closest("button");
    const pause = field.querySelector('[data-icon="pause"]')?.closest("button");
    if (reduced === Boolean(pause)) issues.push("Commande de rotation incompatible avec la préférence de mouvement");
    pause?.click();
    const paused = await measure(550);
    if (paused.frames) issues.push("Rotation toujours active après la pause");
    reset.click();
    await delay(reduced ? 130 : 1150);
    const dot = field.querySelector(".cx-svg circle[filter]");
    const position = () => dot.getAttribute("cx") + "/" + dot.getAttribute("cy");
    const initial = position();
    const interacting = await measure(470, () => zoom.click());
    if (!interacting.frames || position() === initial) issues.push("Zoom inopérant");
    if (reduced && interacting.frames > 2) issues.push("Interpolation malgré le mouvement réduit");
    reset.click();
    await delay(reduced ? 130 : 1150);
    if (position() !== initial) issues.push("Recentrage incorrect");
    if (!reduced) field.querySelector('[data-icon="play"]').closest("button").click();
    const wheel = (ctrlKey) => canvas.dispatchEvent(new WheelEvent("wheel", { deltaY: 72, bubbles: true, cancelable: true, ctrlKey }));
    const scrollFree = wheel(false);
    const pinchZoom = !wheel(true);
    if (!scrollFree || !pinchZoom) issues.push("Défilement ou pincement capturé à tort");
    viewport.scrollTop = viewport.scrollHeight;
    const hidden = await measure(850);
    if (field.getBoundingClientRect().bottom > viewport.getBoundingClientRect().top || hidden.frames) issues.push("Scène hors écran encore active");
    viewport.scrollTop = 0;
    const resumed = await measure(850);
    if (canvas !== field.querySelector("canvas") || gl.isContextLost()) issues.push("Contexte WebGL perdu");
    if (reduced ? resumed.frames !== 0 : !resumed.frames) issues.push("Reprise incorrecte");
    return { coverage, height: rect.height, theme: document.documentElement.dataset.theme, reduced, scrollFree, pinchZoom, visible, paused, interacting, hidden, resumed, issues };
  } finally {
    observer.disconnect();
    gl.clear = clear;
    viewport.scrollTop = 0;
  }
}

/** La cadence est informative. Les invariants de visibilité et de mouvement sont bloquants. */
export async function runCortex({ batch, url, images, dir, report, macos }) {
  for (const [width, height, theme, reduced] of [[1440, 900, "dark", false], [720, 520, "light", true]]) {
    const file = "cortex-" + width + "-" + theme;
    const settings = { "sy.appearance": JSON.stringify({ theme }), "sy.screen": JSON.stringify("home"), "sy.tour.v1": "done" };
    const steps = [
      ["set", "viewport", String(width), String(height)],
      ["set", "media", theme, ...(reduced ? ["reduced-motion"] : [])],
      ["errors", "--clear"],
      ["eval", "Object.entries(" + JSON.stringify(settings) + ").forEach(([k, v]) => localStorage.setItem(k,v))"],
      ["open", url + "?scenario=showcase&check=" + file],
      ["wait", ".cx-stage canvas"], ["wait", ".review-summary .diff"],
      ["wait", "--fn", "document.fonts.status === 'loaded' && !document.querySelector('.splash')"],
    ];
    if (macos) steps.push(["eval", "document.documentElement.classList.add('platform-macos')"]);
    steps.push(["wait", "500"]);
    if (images) steps.push(["screenshot", join(dir, file + ".png")]);
    steps.push(["eval", "(" + sampleCortex.toString() + ")()"], ["errors"]);
    const results = await batch(steps);
    const metrics = results.at(-2).result;
    if (metrics.theme !== theme) metrics.issues.push("Thème non appliqué");
    if (metrics.reduced !== reduced) metrics.issues.push("Préférence de mouvement non appliquée");
    if (results.at(-1).errors?.length) metrics.issues.push("Erreur JavaScript");
    report.push({ file, ...metrics });
    console.log(file, JSON.stringify(metrics));
  }
}
