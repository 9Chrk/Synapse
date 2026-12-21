import { useCallback, useEffect, useRef, useState } from "react";
import type { Backend, CortexGraphData, Status } from "../../ipc/api";
import type { ScreenProps } from "../../nav";

type Result = {
  source: Backend;
  signature: string;
  data: CortexGraphData | null;
  stale: boolean;
};

const noCounts: CortexGraphData["vaults"] = [];
const refreshDelay = 1200;

/** Charge le premier graphe dès que les coffres sont connus, puis regroupe les écritures rapprochées. */
export function useCortexGraph(
  backend: Backend | null,
  vaults: Status["vaults"] | undefined,
  applied: number,
  onVaultCounts: ScreenProps["onVaultCounts"],
) {
  const signature = vaults === undefined ? null : JSON.stringify(vaults);
  const [result, setResult] = useState<Result | null>(null);
  const [retrying, setRetrying] = useState(false);
  const request = useRef<((key: string, immediate: boolean) => void) | null>(null);

  useEffect(() => {
    if (!backend) return;
    let stopped = false;
    let inFlight = false;
    let lastKey: string | undefined;
    let timer: number | undefined;
    let pending: string | undefined;

    /** Ne publie jamais la réponse d'un moteur déconnecté. */
    const load = async () => {
      timer = undefined;
      if (pending === undefined || stopped || inFlight) return;
      const key = pending;
      lastKey = key;
      pending = undefined;
      inFlight = true;
      try {
        const data = await backend.cortexGraph(260);
        if (!stopped) {
          setResult((old) => {
            if (old?.source === backend && old.signature === key && JSON.stringify(old.data) === JSON.stringify(data)) {
              return old.stale ? { ...old, stale: false } : old;
            }
            return { source: backend, signature: key, data, stale: false };
          });
        }
      } catch {
        if (!stopped) {
          setResult((old) => ({
            source: backend,
            signature: key,
            data: old?.source === backend && old.signature === key ? old.data : null,
            stale: true,
          }));
        }
      } finally {
        inFlight = false;
        if (!stopped) {
          setRetrying(false);
          if (pending !== undefined) timer = window.setTimeout(load, pending === key ? refreshDelay : 0);
        }
      }
    };

    // Les rafales partagent une échéance. Un changement de coffre ou une reprise manuelle est prioritaire.
    request.current = (key, immediate) => {
      pending = key;
      if (inFlight) return;
      if (immediate || lastKey !== key) {
        window.clearTimeout(timer);
        void load();
      } else if (timer === undefined) timer = window.setTimeout(load, refreshDelay);
    };
    return () => {
      stopped = true;
      request.current = null;
      window.clearTimeout(timer);
    };
  }, [backend]);

  useEffect(() => {
    if (signature !== null) request.current?.(signature, false);
  }, [backend, signature, applied]);

  const retry = useCallback(() => {
    if (signature === null || !request.current || retrying) return;
    setRetrying(true);
    request.current(signature, true);
  }, [signature, retrying]);

  // Masque aussi les anciens compteurs de la barre latérale dès que le profil change.
  const current = result?.source === backend && result.signature === signature ? result : null;
  const data = current?.data ?? null;
  useEffect(() => {
    onVaultCounts?.(data?.vaults ?? noCounts);
  }, [data, onVaultCounts]);
  return { data, stale: !!current?.stale, retry, retrying };
}
