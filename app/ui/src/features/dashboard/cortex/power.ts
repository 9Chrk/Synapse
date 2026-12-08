import type { ThermalStatus } from "../../../ipc/api";

export const CRITICAL_BATTERY_PERCENT = 20;

export interface CortexPowerState {
  paused: boolean;
  reason: string | null;
}

/**
 * Détermine si le Cortex 3D doit interrompre sa boucle de rendu pour économiser
 * la batterie ou respecter le régime thermique remonté par `sy-system`.
 */
export function shouldPauseCortex(thermal: ThermalStatus | null | undefined): CortexPowerState {
  if (!thermal) return { paused: false, reason: null };
  if (thermal.mode === "quiet") {
    return { paused: true, reason: "Mode silencieux — rendu 3D en pause" };
  }
  const sample = thermal.sample;
  if (
    sample?.power === "battery" &&
    sample.battery_percent !== null &&
    sample.battery_percent <= CRITICAL_BATTERY_PERCENT
  ) {
    return { paused: true, reason: "Batterie faible — rendu 3D en pause" };
  }
  if (thermal.regime === "paused" || thermal.regime === "minimal") {
    return { paused: true, reason: "Pause thermique — rendu 3D en pause" };
  }
  return { paused: false, reason: null };
}
