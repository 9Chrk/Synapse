import { useEffect, useRef, useState } from "react";
import { version } from "../../../package.json";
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
  const [on, setOn] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const { t } = useT();
  useEffect(() => {
    if (!b?.setAutoUpdates || typeof b.profileJson !== "function") return;
    let active = true;
    setLoading(true);
    setOn(null);
    b.profileJson()
      .then((p) => { if (active) setOn(Boolean(p.app?.updates)); })
      .catch(() => { if (active) setOn(null); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [b, attempt]);
  /** Inverse `app.updates` et confirme par un toast. */
  const toggle = () => {
    if (!b?.setAutoUpdates || on === null || lock.current) return;
    lock.current = true;
    setSaving(true);
    b.setAutoUpdates(!on)
      .then((saved) => {
        setOn(saved);
        onSaved?.();
        toast(t(saved ? "updates.autoOn" : "updates.autoOff"), "ok");
      })
      .catch((e) => toast(String(e), "error"))
      .finally(() => { lock.current = false; setSaving(false); });
  };
  return { on, toggle, loading, saving, retry: () => setAttempt((n) => n + 1) };
}

/** Réglages › Mises à jour : opt-in, vérification manuelle, installation signée. */
export function UpdatesPanel({ b, toast, onSaved }: Props) {
  const { t } = useT();
  const up = useUpdater(b, (path) => toast(t("updates.installerOpened", { path }), "ok"));
  const auto = useAutoUpdates(b, toast, onSaved);
  if (!up.supported || !b?.setAutoUpdates) return null;
  const info = up.info;

  return (
    <Panel title={t("updates.title")} help="mises-a-jour" actions={<span className="hint mono">v{version}</span>}>
      <p className="hint">
        {t("updates.intro")}
      </p>
      <div className="setting">
        <div>
          <b>{t("updates.auto")}</b>
          <p className="hint">{t("updates.autoHint")}</p>
        </div>
        {auto.on === null && !auto.loading ? (
          <div className="row">
            <span className="hint" role="alert">{t("updates.readFailed")}</span>
            <button type="button" className="btn btn-sm" onClick={auto.retry}>{t("updates.retry")}</button>
          </div>
        ) : (
          <button type="button" className="switch" role="switch" aria-checked={auto.on ?? false}
            aria-busy={auto.loading || auto.saving} disabled={auto.loading || auto.saving}
            aria-label={t("updates.autoLabel")} onClick={auto.toggle} />
        )}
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
