// Cloche de la barre latérale : compteur, aria-label, annonce `polite` limitée à une par 5 s (§3.9).
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { useNotifications } from "./NotificationsProvider";
import { useT } from "../../i18n";

export const ANNOUNCE_MS = 5000;

/** Affiche la cloche latérale et annonce les compteurs sans répétition excessive. */
export function Bell() {
  const { open, unseen, centerOpen, openCenter, closeCenter } = useNotifications();
  const { t, lang } = useT();
  const label = t("notif.bellLabel", { open, unseen: t(unseen > 1 ? "notif.newMany" : "notif.newOne", { n: unseen }) });
  const [said, setSaid] = useState(label);
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ANNOUNCE_MS - Date.now());
    const id = window.setTimeout(() => {
      last.current = Date.now();
      setSaid(label);
    }, wait);
    return () => window.clearTimeout(id);
  }, [label]);
  // Changement de langue : la région annoncée suit aussitôt, sans attendre la fenêtre de 5 s.
  useEffect(() => {
    setSaid(label);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  return (
    <>
      <button
        className={`btn btn-ghost nbell${unseen ? " hot" : ""}`}
        aria-label={label}
        title={t("notif.bellTitle")}
        data-tour="notifications"
        aria-haspopup="dialog"
        aria-expanded={centerOpen}
        onClick={() => (centerOpen ? closeCenter() : openCenter())}
      >
        <Icon name="bell" size={18} />
        {open > 0 && <span className="nbell-n">{open}</span>}
      </button>
      <span className="sr-only" role="status" aria-live="polite">{said}</span>
    </>
  );
}
