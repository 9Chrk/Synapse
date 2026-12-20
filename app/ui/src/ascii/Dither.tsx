import { useEffect, useRef } from "react";
import { useAppearance } from "../design/appearance";

const RAMP = "  ..··:∙•";
const FRAME_MS = 100;
const MAX_DPR = 2;

/** Trame de la maquette 1.4, plus dense aux bords. Une rangée = un appel à fillText. */
export function ditherRow(width: number, y: number, height: number, phase: number, density: number) {
  let row = "";
  for (let x = 0; x < width; x++) {
    const radius = Math.min(1, Math.hypot((x / width - 0.5) * 2, (y / height - 0.5) * 2));
    const wave = (Math.sin(x * 0.21 + phase) + Math.sin(y * 0.33 - phase * 0.7)
      + Math.sin((x + y) * 0.11 + phase * 0.4) + 3) / 6;
    const value = wave * (0.35 + 0.65 * radius) * density;
    row += RAMP[Math.min(RAMP.length - 1, Math.floor(value * RAMP.length))];
  }
  return row;
}

/** Dessine la trame à la résolution de l’écran, sans mise à jour React par image. */
function paint(canvas: HTMLCanvasElement, phase: number, density: number) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width || !height) return;
  const ratio = Math.min(MAX_DPR, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
  if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const style = getComputedStyle(canvas);
  const line = parseFloat(style.fontSize);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  ctx.clearRect(0, 0, width, height);
  ctx.font = style.fontSize + " " + style.fontFamily;
  ctx.fillStyle = style.color;
  const cols = Math.ceil(width / (ctx.measureText("0").width || line));
  const rows = Math.ceil(height / line);
  for (let y = 0; y < rows; y++) {
    ctx.fillText(ditherRow(cols, y, rows, phase, density), 0, (y + 1) * line);
  }
}

/** Suspend la boucle hors écran, en arrière-plan et dès que le système demande une image fixe. */
function observe(canvas: HTMLCanvasElement, active: boolean, density: number, freezeIdle: boolean) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  let visible = false;
  let timer: number | undefined;
  let phase = 0;
  const draw = () => {
    window.clearTimeout(timer);
    if (!visible || document.hidden) return;
    paint(canvas, phase, density);
    if (reduced.matches || (freezeIdle && !active)) return;
    phase += active ? 0.1 : 0.05;
    timer = window.setTimeout(draw, FRAME_MS);
  };
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    draw();
  });
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  observer.observe(canvas);
  reduced.addEventListener("change", draw);
  document.addEventListener("visibilitychange", draw);
  return () => {
    visible = false;
    window.clearTimeout(timer);
    resize.disconnect();
    observer.disconnect();
    reduced.removeEventListener("change", draw);
    document.removeEventListener("visibilitychange", draw);
  };
}

/** Champ décoratif réservé aux moments clés du parcours, muet pour les lecteurs d’écran. */
export function Dither({ active = false, freezeIdle = false }: { active?: boolean; freezeIdle?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { theme, dither, enabled } = useAppearance();
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined" || typeof ResizeObserver === "undefined") return;
    return observe(ref.current, active, dither / 80, freezeIdle);
  }, [enabled, active, theme, dither, freezeIdle]);
  if (!enabled || !dither) return null;
  return <canvas className={active ? "dither is-active" : "dither"} ref={ref} aria-hidden="true" />;
}
