import { useEffect, useState } from "react";
import type { Backend, UpdateInfo } from "../../ipc/api";
import { isTauri } from "../../ipc/api";
import { useT } from "../../i18n";
import { UPDATE_AVAILABLE_EVENT, useUpdater } from "./useUpdater";

interface Props {
  b: Backend | null;
  toast: (msg: string, kind?: "info" | "warn" | "error" | "ok") => void;
  /** Injection pour les tests : état déjà reçu (sinon écoute de l'événement Tauri). */
  initial?: UpdateInfo | null;
}

/** Écoute l'événement de mise à jour disponible (Tauri uniquement). */
function useUpdateEvent(onInfo: (info: UpdateInfo) => void) {
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    let gone = false;
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen<UpdateInfo>(UPDATE_AVAILABLE_EVENT, (ev) => onInfo(ev.payload)).then((u) => (gone ? u() : (un = u))),
    );
    return () => {
      gone = true;
      un?.();
    };
  }, [onInfo]);
}

/** Bandeau discret « Synapse vX disponible — Mettre à jour et relancer » (fermable). */
export function UpdateBanner({ b, toast, initial = null }: Props) {
  const up = useUpdater(b, (path) => toast(`Installeur vérifié et ouvert (${path}) : Synapse va se fermer.`, "ok"));
  const [hidden, setHidden] = useState(false);
  const { t } = useT();
  const { receive } = up;
  useEffect(() => {
    if (initial) receive(initial);
  }, [initial, receive]);
  useUpdateEvent(receive);

  const info = up.info;
  if (hidden || !info?.available) return null;
  return (
    <div className="callout row" role="status" aria-live="polite">
      <span>
        <b>Synapse {info.latest_version}</b> {t("updates.available")}
        {info.notes && <span className="hint"> — {info.notes.split("\n")[0]}</span>}
      </span>
      {up.error && <span role="alert">{up.error}</span>}
      {info.can_install ? (
        <button type="button" className="btn btn-sm btn-primary" disabled={up.busy !== null} onClick={up.install}>
          {up.busy === "install" ? t("updates.installing") : up.error ? t("updates.retry") : t("updates.install")}
        </button>
      ) : (
        <span className="hint">{info.detail}</span>
      )}
      <button type="button" className="btn btn-sm" aria-label={t("updates.hideLabel")} onClick={() => setHidden(true)}>
        {t("updates.later")}
      </button>
    </div>
  );
}
