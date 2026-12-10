import { useEffect, useState } from "react";
import { useSy, type FeedItem } from "../store";
import { Icon, type IconName } from "./Icon";
import { useNotifications } from "../features/notifications/NotificationsProvider";
import { MAX_TOASTS } from "../features/notifications/burst";
import { frT, useT, type TFn } from "../i18n";

const ICON: Record<FeedItem["level"], IconName> = { ok: "ok", error: "error", warn: "warn", info: "info" };
/** Heure courte « 14:05 » dans la locale de l'interface. */
const hhmm = (at: number, locale = "fr-FR") => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

/** Durée d'un tour du ticker (s) : lent et lisible, ~14 s par entrée, jamais moins de 90 s. */
export const tickerDuration = (n: number) => Math.max(90, n * 14);

/** Libellé du segment fixe de la barre d'état : « 208 échecs · voir » (null si 0). */
export const failSegment = (n: number, t: TFn = frT): string | null => (n > 0 ? t(n > 1 ? "shell.failSegMany" : "shell.failSegOne", { n }) : null);

/**
 * Barre d'état : un segment fixe « N échecs · voir » (ouvre le tiroir), puis le journal
 * (info / ok uniquement) qui défile. Monochrome et atténué : aucune erreur brute ici.
 */
export function Ticker() {
  const { t, locale } = useT();
  const { feed, status } = useSy();
  const { failures, openCenter } = useNotifications();
  const items = feed.filter((f) => f.level === "info" || f.level === "ok").slice(0, 14);
  const idle = items.length === 0;
  const seg = failSegment(failures, t);
  return (
    <footer className={`ticker${idle ? " is-idle" : ""}`} aria-label={t("shell.liveLog")}>
      {seg && (
        <button className="ticker-fail" onClick={() => openCenter(undefined, "error")}>
          <span aria-hidden="true">⨯</span> {seg}
        </button>
      )}
      <div className="ticker-roll">
        <div className="ticker-track" style={{ ["--ticker-dur" as string]: `${tickerDuration(items.length)}s` }}>
          {idle ? (
            <span>
              <b>·</b>
              {status ? t("shell.idle", { v: status.vaults.length, m: status.providers.length }) : t("shell.connecting")}
            </span>
          ) : (
            items.map((f) => (
              <span key={f.at + f.text}>
                <b>·</b>
                {hhmm(f.at, locale)} {f.text}
              </span>
            ))
          )}
        </div>
      </div>
    </footer>
  );
}

/** Notifications éphémères : uniquement retours courts d'actions réussies (les erreurs et blocages vivent dans le tiroir Notifications). */
export function Toasts() {
  const { t } = useT();
  const { feed } = useSy();
  const { flash, dismissFlash, holdToasts } = useNotifications();
  const [, setTick] = useState(0);
  const now = Date.now();
  const live = feed.filter((f) => f.level === "ok" && now - f.at < (f.action ? 7000 : 4000));
  useEffect(() => {
    if (live.length === 0) return;
    const nextExpiry = Math.min(...live.map((f) => f.at + (f.action ? 7000 : 4000) - Date.now()));
    const id = window.setTimeout(() => setTick((n) => n + 1), Math.max(50, nextExpiry + 20));
    return () => window.clearTimeout(id);
  }, [live.length, feed]);
  const showFlash = flash && flash.level !== "error";
  const room = Math.max(0, MAX_TOASTS - (showFlash ? 1 : 0));
  return (
    <div
      className="toasts"
      role="status"
      aria-live="polite"
      onMouseEnter={() => holdToasts(true)}
      onMouseLeave={() => holdToasts(false)}
      onFocus={() => holdToasts(true)}
      onBlur={() => holdToasts(false)}
    >
      {showFlash && (
        <div className={`toast toast-${flash.level}`}>
          <Icon name="ok" size={16} className="glyph" />
          <span className="toast-body">{flash.text}</span>
          {flash.undo && (
            <button className="toast-act" onClick={flash.undo}>
              {t("common.cancel")}
            </button>
          )}
          <button className="toast-close" aria-label={t("common.close")} onClick={dismissFlash}>
            ×
          </button>
        </div>
      )}
      {live.slice(0, room).map((f) => (
        <div key={f.at + f.text} className={`toast toast-${f.level}`}>
          <Icon name={ICON[f.level]} size={16} className="glyph" />
          <span className="toast-body">{f.text}</span>
          {f.action && (
            <button className="toast-act" onClick={f.action.run}>
              {f.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
