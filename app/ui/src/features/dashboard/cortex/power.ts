import { frT, type TFn } from "../../../i18n";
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
export function shouldPauseCortex(thermal: ThermalStatus | null | undefined, t: TFn = frT): CortexPowerState {
  if (!thermal) return { paused: false, reason: null };
  if (thermal.mode === "quiet") {
    return { paused: true, reason: t("cortex.quiet") };
  }
  const sample = thermal.sample;
  if (
    sample?.power === "battery" &&
    sample.battery_percent !== null &&
    sample.battery_percent <= CRITICAL_BATTERY_PERCENT
  ) {
    return { paused: true, reason: t("cortex.battery") };
  }
  if (thermal.regime === "paused" || thermal.regime === "minimal") {
    return { paused: true, reason: t("cortex.thermal") };
  }
  return { paused: false, reason: null };
}
