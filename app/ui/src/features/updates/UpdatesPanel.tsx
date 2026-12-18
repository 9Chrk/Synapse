import { useEffect, useState } from "react";
import type { Backend } from "../../ipc/api";
import { Panel } from "../../components/ui";
import { useT } from "../../i18n";
import { useUpdater } from "./useUpdater";

interface Props {
  b: Backend | null;
  onSaved?: () => void;
  toast: (msg: string, kind?: "info" | "warn" | "error" | "ok") => void;
}

/** Interrupteur `app.updates` relu depuis le profil et enregistré côté Rust. */
function useAutoUpdates(b: Backend | null, toast: Props["toast"], onSaved?: () => void) {
  const [on, setOn] = useState(false);
  const { t } = useT();
  useEffect(() => {
    if (!b?.setAutoUpdates || typeof b.profileJson !== "function") return;
    b.profileJson()
      .then((p) => setOn(Boolean(p.app?.updates)))
      .catch(() => {});
  }, [b]);
  /** Inverse `app.updates` et confirme par un toast. */
  const toggle = () => {
    if (!b?.setAutoUpdates) return;
    b.setAutoUpdates(!on)
      .then((saved) => {
        setOn(saved);
        onSaved?.();
        toast(t(saved ? "updates.autoOn" : "updates.autoOff"), "ok");
      })
      .catch((e) => toast(String(e), "error"));
  };
  return [on, toggle] as const;
}

/** Réglages › Mises à jour : opt-in, vérification manuelle, installation signée. */
export function UpdatesPanel({ b, toast, onSaved }: Props) {
  const { t } = useT();
  const up = useUpdater(b, (path) => toast(t("updates.installerOpened", { path }), "ok"));
  const [auto, toggleAuto] = useAutoUpdates(b, toast, onSaved);
  if (!up.supported || !b?.setAutoUpdates) return null;
  const info = up.info;

  return (
    <Panel title={t("updates.title")} help="mises-a-jour">
      <p className="hint">
        {t("updates.intro")}
      </p>
      <div className="setting">
        <div>
          <b>{t("updates.auto")}</b>
          <p className="hint">{t("updates.autoHint")}</p>
        </div>
        <button type="button" className="switch" role="switch" aria-checked={auto} aria-label={t("updates.autoLabel")} onClick={toggleAuto} />
      </div>
      <div className="row">
        <button type="button" className="btn btn-sm" disabled={up.busy !== null} onClick={up.check}>
          {up.busy === "check" ? t("updates.checking") : t("updates.checkNow")}
        </button>
      </div>
      {info && <p className="hint" role="status">{info.detail}</p>}
      {info?.available && info.notes && <pre className="hint">{info.notes}</pre>}
      {info?.can_install && (
        <button type="button" className="btn btn-sm btn-primary" disabled={up.busy !== null} onClick={up.install}>
          {up.busy === "install" ? t("updates.installing") : t("updates.install")}
        </button>
      )}
      {up.error && (
        <p className="hint" role="alert">
          {up.error}
        </p>
      )}
    </Panel>
  );
}
