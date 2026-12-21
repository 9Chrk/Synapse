import { useCallback, useRef, useState } from "react";
import type { Backend, UpdateInfo } from "../../ipc/api";
import { useT } from "../../i18n";

/** Événement Tauri émis par la vérification automatique (`app/src-tauri/src/updates.rs`). */
export const UPDATE_AVAILABLE_EVENT = "synapse://update-available";

export interface Updater {
  /** Le backend expose les mises à jour (faux en mode simulé). */
  supported: boolean;
  info: UpdateInfo | null;
  busy: "check" | "install" | null;
  error: string | null;
  savedPath: string | null;
  /** Vérifie maintenant (action explicite de l'utilisateur). */
  check(): void;
  /** Télécharge et vérifie la version annoncée, puis laisse la plateforme décider de la suite. */
  install(): void;
  /** Renseigne un état reçu par événement. */
  receive(info: UpdateInfo): void;
}

/** État et actions des mises à jour, partagés par le bandeau et le panneau Réglages. */
export function useUpdater(b: Backend | null, toast: (message: string, kind: "ok") => void): Updater {
  const { t } = useT();
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [savedPath, setSavedPath] = useState<string | null>(null);
  const [busy, setBusy] = useState<"check" | "install" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const supported = !!b?.checkForUpdate && !!b.installUpdate;

  /** Un événement de fond ne remplace jamais l’offre déjà en cours de téléchargement. */
  const receive = useCallback((offer: UpdateInfo) => {
    if (inFlight.current) return;
    setInfo(offer);
    setError(null);
    setSavedPath(null);
  }, []);

  const check = useCallback(() => {
    if (!b?.checkForUpdate || inFlight.current) return;
    inFlight.current = true;
    setInfo(null);
    setSavedPath(null);
    setBusy("check");
    setError(null);
    b.checkForUpdate(true)
      .then(setInfo)
      .catch((e) => setError(String(e)))
      .finally(() => { inFlight.current = false; setBusy(null); });
  }, [b]);

  const install = useCallback(() => {
    if (!b?.installUpdate || inFlight.current || savedPath || !info?.can_install || !info.available || !info.latest_version) return;
    inFlight.current = true;
    setBusy("install");
    setError(null);
    b.installUpdate(info.latest_version)
      .then((path) => {
        setSavedPath(path);
        toast(t(info.download_only ? "updates.downloaded" : "updates.installerOpened", { path }), "ok");
      })
      .catch((e) => setError(String(e)))
      .finally(() => { inFlight.current = false; setBusy(null); });
  }, [b, info, savedPath, t, toast]);

  return { supported, info, savedPath, busy, error, check, install, receive };
}
