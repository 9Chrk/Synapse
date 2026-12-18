import { useCallback, useRef, useState } from "react";
import type { Backend, UpdateInfo } from "../../ipc/api";

/** Événement Tauri émis par la vérification automatique (`app/src-tauri/src/updates.rs`). */
export const UPDATE_AVAILABLE_EVENT = "synapse://update-available";

export interface Updater {
  /** Le backend expose les mises à jour (faux en mode simulé). */
  supported: boolean;
  info: UpdateInfo | null;
  busy: "check" | "install" | null;
  error: string | null;
  /** Vérifie maintenant (action explicite de l'utilisateur). */
  check(): void;
  /** Télécharge, vérifie et ouvre l'installeur ; l'app se ferme ensuite. */
  install(): void;
  /** Renseigne un état reçu par événement. */
  receive(info: UpdateInfo): void;
}

/** État et actions des mises à jour, partagés par le bandeau et le panneau Réglages. */
export function useUpdater(b: Backend | null, onInstalled?: (path: string) => void): Updater {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState<"check" | "install" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const supported = !!b?.checkForUpdate && !!b.installUpdate;

  const check = useCallback(() => {
    if (!b?.checkForUpdate || inFlight.current) return;
    inFlight.current = true;
    setInfo(null);
    setBusy("check");
    setError(null);
    b.checkForUpdate(true)
      .then(setInfo)
      .catch((e) => setError(String(e)))
      .finally(() => { inFlight.current = false; setBusy(null); });
  }, [b]);

  const install = useCallback(() => {
    if (!b?.installUpdate || inFlight.current || !info?.can_install) return;
    inFlight.current = true;
    setBusy("install");
    setError(null);
    b.installUpdate()
      .then((path) => onInstalled?.(path))
      .catch((e) => setError(String(e)))
      .finally(() => { inFlight.current = false; setBusy(null); });
  }, [b, onInstalled, info]);

  return { supported, info, busy, error, check, install, receive: setInfo };
}
