// Helpers purs de l'écran Machine (aucun React, aucune IO) : testés par model.test.ts.
import type { PowerSource } from "../../ipc/generated/PowerSource";
import type { Regime } from "../../ipc/generated/Regime";
import type { ThermalLevel } from "../../ipc/generated/ThermalLevel";
import type { ThermalMode } from "../../ipc/generated/ThermalMode";
import { frT, type Key, type TFn } from "../../i18n";

export type Tone = "ok" | "warn" | "danger" | "accent" | "muted";

/** Nombre d'échantillons gardés pour l'historique (≈ 3 min à 3 s). */
export const HISTORY_CAP = 60;
export const POLL_MS = 3000;

export function clampPct(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return Math.min(100, Math.max(0, v));
}

/** Ajoute un échantillon à droite et garde au plus `cap` éléments (immuable). */
export function pushCapped<T>(list: readonly T[], item: T, cap = HISTORY_CAP): T[] {
  if (cap <= 0) return [];
  const next = list.length >= cap ? list.slice(list.length - cap + 1) : list.slice();
  next.push(item);
  return next;
}

/* ---------- Jauge semi-circulaire ---------- */

export interface Gauge {
  cx: number;
  cy: number;
  r: number;
}

/** Point sur le demi-cercle : pct 0 = gauche, 100 = droite, en passant par le haut. */
export function polar(g: Gauge, pct: number, radius = g.r): { x: number; y: number } {
  const a = Math.PI * (1 - (clampPct(pct) ?? 0) / 100);
  return { x: g.cx + radius * Math.cos(a), y: g.cy - radius * Math.sin(a) };
}

/** Chemin SVG de l'arc complet (gauche → droite par le haut). */
export function arcPath(g: Gauge): string {
  const s = polar(g, 0);
  const e = polar(g, 100);
  return `M ${round(s.x)} ${round(s.y)} A ${g.r} ${g.r} 0 0 1 ${round(e.x)} ${round(e.y)}`;
}

export function arcLength(g: Gauge): number {
  return Math.PI * g.r;
}

/** `stroke-dasharray` / `stroke-dashoffset` pour remplir `pct` % de l'arc. */
export function arcDash(g: Gauge, pct: number | null): { dasharray: string; dashoffset: number } {
  const len = arcLength(g);
  const p = clampPct(pct) ?? 0;
  return { dasharray: `${round(len)} ${round(len)}`, dashoffset: round(len * (1 - p / 100)) };
}

/** Graduations : `count` intervalles → count + 1 traits ; un trait sur `majorEvery` est majeur. */
export function gaugeTicks(g: Gauge, count = 20, majorEvery = 5, inner = 8, innerMajor = 14) {
  return Array.from({ length: count + 1 }, (_, i) => {
    const pct = (i / count) * 100;
    const major = i % majorEvery === 0;
    const a = polar(g, pct, g.r + 6);
    const b = polar(g, pct, g.r + 6 + (major ? innerMajor : inner));
    return { pct, major, x1: round(a.x), y1: round(a.y), x2: round(b.x), y2: round(b.y) };
  });
}

export function loadTone(pct: number | null): Tone {
  if (pct == null) return "muted";
  if (pct >= 85) return "danger";
  if (pct >= 60) return "warn";
  return "accent";
}

/* ---------- Libellés ---------- */

export const LEVEL: Record<ThermalLevel, { label: Key; tone: Tone; note: Key }> = {
  nominal: { label: "machine.levelNominal", tone: "ok", note: "machine.levelNominalNote" },
  fair: { label: "machine.levelFair", tone: "ok", note: "machine.levelFairNote" },
  serious: { label: "machine.levelSerious", tone: "warn", note: "machine.levelSeriousNote" },
  critical: { label: "machine.levelCritical", tone: "danger", note: "machine.levelCriticalNote" },
  unknown: { label: "machine.levelUnknown", tone: "muted", note: "machine.levelUnknownNote" },
};

export const REGIME: Record<Regime, { label: Key; tone: Tone; note: Key }> = {
  full: { label: "machine.regimeFull", tone: "ok", note: "machine.regimeFullNote" },
  reduced: { label: "machine.regimeReduced", tone: "accent", note: "machine.regimeReducedNote" },
  minimal: { label: "machine.regimeMinimal", tone: "warn", note: "machine.regimeMinimalNote" },
  paused: { label: "machine.regimePaused", tone: "danger", note: "machine.regimePausedNote" },
};

export const MODES: { id: ThermalMode; label: Key; explain: Key }[] = [
  { id: "performance", label: "machine.modePerformance", explain: "machine.modePerformanceExplain" },
  { id: "balanced", label: "machine.modeBalanced", explain: "machine.modeBalancedExplain" },
  { id: "quiet", label: "machine.modeQuiet", explain: "machine.modeQuietExplain" },
  { id: "auto", label: "machine.modeAuto", explain: "machine.modeAutoExplain" },
];

/** Nom traduit d'un profil de régulation. */
export function modeLabel(m: ThermalMode, t: TFn = frT): string {
  const k = MODES.find((x) => x.id === m)?.label;
  return k ? t(k) : m;
}

/** Source d'alimentation lisible, avec le niveau de batterie s'il est connu. */
export function powerLabel(p: PowerSource, battery: number | null, t: TFn = frT): string {
  if (p === "ac" || p === "battery") {
    const name = t(p === "ac" ? "machine.powerAc" : "machine.powerBattery");
    return battery == null ? name : `${name} · ${Math.round(battery)} %`;
  }
  return t("machine.powerUnknown");
}

export function powerTone(p: PowerSource, battery: number | null): Tone {
  if (p !== "battery") return p === "ac" ? "ok" : "muted";
  if (battery != null && battery <= 20) return "danger";
  return "warn";
}

export function formatCooldown(ms: number, t: TFn = frT): string {
  if (ms <= 0) return t("machine.noCooldown");
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`;
}

/** Hauteur 0–1 d'une barre d'historique (null = trou, hauteur minimale). */
export function barHeight(pct: number | null): number {
  const p = clampPct(pct);
  return p == null ? 0 : round(p / 100, 3);
}

function round(n: number, d = 2): number {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}
