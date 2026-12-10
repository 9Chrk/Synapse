import { useEffect, useState } from "react";
import type { Backend } from "../../ipc/api";
import { Panel } from "../../components/ui";
import { useUpdater } from "./useUpdater";

interface Props {
  b: Backend | null;
  toast: (msg: string, kind?: "info" | "warn" | "error" | "ok") => void;
}

/** Interrupteur `app.updates` relu depuis le profil et enregistré côté Rust. */
function useAutoUpdates(b: Backend | null, toast: Props["toast"]) {
  const [on, setOn] = useState(false);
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
        toast(saved ? "Vérification automatique activée (au plus toutes les 12 h)." : "Vérification automatique coupée.", "ok");
      })
      .catch((e) => toast(String(e), "error"));
  };
  return [on, toggle] as const;
}

/** Réglages › Mises à jour : opt-in, vérification manuelle, installation signée. */
export function UpdatesPanel({ b, toast }: Props) {
  const up = useUpdater(b, (path) => toast(`Installeur vérifié et ouvert (${path}) : Synapse va se fermer.`, "ok"));
  const [auto, toggleAuto] = useAutoUpdates(b, toast);
  if (!up.supported || !b?.setAutoUpdates) return null;
  const info = up.info;

  return (
    <Panel title="Mises à jour" help="mises-a-jour">
      <p className="hint">
        Synapse interroge uniquement les releases GitHub du projet, en HTTPS. L'installeur n'est ouvert qu'après vérification de sa signature. Chaque requête apparaît dans Audit.
      </p>
      <div className="setting">
        <div>
          <b>Vérifier automatiquement</b>
          <p className="hint">Au plus toutes les 12 h, jamais bloquant hors ligne.</p>
        </div>
        <button type="button" className="switch" role="switch" aria-checked={auto} aria-label="Vérifier automatiquement les mises à jour" onClick={toggleAuto} />
      </div>
      <div className="row">
        <button type="button" className="btn btn-sm" disabled={up.busy !== null} onClick={up.check}>
          {up.busy === "check" ? "Vérification…" : "Vérifier maintenant"}
        </button>
      </div>
      {info && <p className="hint" role="status">{info.detail}</p>}
      {info?.available && info.notes && <pre className="hint">{info.notes}</pre>}
      {info?.can_install && (
        <button type="button" className="btn btn-sm btn-primary" disabled={up.busy !== null} onClick={up.install}>
          {up.busy === "install" ? "Téléchargement et vérification…" : "Mettre à jour et relancer"}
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
