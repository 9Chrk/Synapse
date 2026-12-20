import { useT } from "../../i18n";
import type { Updater } from "./useUpdater";

/** Décrit l’effet du clic et garde le chemin du fichier accessible après son téléchargement. */
export function UpdateAction({ up }: { up: Updater }) {
  const { t } = useT();
  const { info } = up;
  if (!info?.available || !info.can_install || !info.latest_version) return null;
  if (up.savedPath) return <span className="hint" role="status">
    {t(info.download_only ? "updates.linuxReady" : "updates.opened")}{" "}
    <code data-i18n-data style={{ overflowWrap: "anywhere" }}>{up.savedPath}</code>
  </span>;
  return <>
    <span className="hint">{t(info.download_only ? "updates.linuxHint" : "updates.closeHint")}</span>
    <button type="button" className="btn btn-sm btn-primary" disabled={up.busy !== null} onClick={up.install}>
      {up.busy === "install" ? t("updates.installing") : t(info.download_only ? "updates.download" : "updates.install")}
    </button>
  </>;
}
