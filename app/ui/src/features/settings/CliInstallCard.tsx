import { useEffect, useState } from "react";
import { Help } from "../../components/Help";
import type { Backend, CliInstallStatus } from "../../ipc/api";
import { Panel } from "../../components/ui";
import { translate, type TFn } from "../../i18n";
import { useT } from "../../i18n";

interface Props {
  b: Backend | null;
  toast: (msg: string, kind?: "info" | "warn" | "error" | "ok") => void;
}

/** Libellé court de l'état de la CLI (pastille). */
export function cliLabel(st: CliInstallStatus, t: TFn = (key, vars) => translate("fr", key, vars)): string {
  if (!st.bundled_path) return t(st.installed ? "settings.cliOutside" : "settings.cliNotBundled");
  if (!st.up_to_date && !st.can_install) return t("settings.cliBlocked");
  if (!st.installed) return t("settings.cliNotInstalled");
  if (!st.up_to_date) return t("settings.cliUpdate");
  return t(st.in_path ? "settings.cliInPath" : "settings.cliOutPath");
}

/** Charge l'état de la CLI au montage (rien sur un backend qui ne l'expose pas). */
function useCliStatus(b: Backend | null) {
  const [st, setSt] = useState<CliInstallStatus | null>(null);
  useEffect(() => {
    if (!b?.cliStatus) return;
    let cancelled = false;
    b.cliStatus()
      .then((s) => !cancelled && setSt(s))
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [b]);
  return [st, setSt] as const;
}

/** Carte « CLI `sy` » : état de `~/.local/bin/sy` et installation en un clic depuis l'app. */
export function CliInstallCard({ b, toast }: Props) {
  const { t } = useT();
  const [st, setSt] = useCliStatus(b);
  const [busy, setBusy] = useState(false);

  if (!b?.cliStatus || !b.installCli || !st) return null;
  /** Installe (ou met à jour) la CLI puis affiche le nouvel état. */
  const install = () => {
    setBusy(true);
    b.installCli!()
      .then((s) => {
        setSt(s);
        toast(s.in_path ? t("settings.cliInstalledOk") : t("settings.cliInstalledPath"), "ok");
      })
      .catch((e) => toast(String(e), "error"))
      .finally(() => setBusy(false));
  };
  const blocked = !!st.bundled_path && !st.up_to_date && !st.can_install;
  const windows = st.target_path.toLowerCase().endsWith(".exe");

  return (
    <Panel title="CLI sy" help="cli-sy" tour="cli-sy">
      <p className="hint">
        {t("settings.cliIntro1")} <code>sy</code> {t("settings.cliIntro2")} <code>sy mcp</code> <Help term="mcp" />.
      </p>
      <p className="hint"><code data-i18n-data>{st.target_path}</code></p>
      <div className="row">
        <span className={`badge${st.up_to_date && st.in_path ? " ok" : ""}`} role="status">
          {cliLabel(st, t)}
        </span>
        {st.can_install && !st.up_to_date && st.bundled_path && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={install}>
            {st.installed ? t("settings.cliUpdateBtn") : t("settings.cliInstallBtn")}
          </button>
        )}
      </div>
      {st.bundled_path && <p className="hint">
        {t(blocked ? "settings.cliForeign" : st.uses_copy ? "settings.cliCopy" : "settings.cliLink")}
      </p>}
      {st.path_hint && st.up_to_date && (
        <p className="hint">
          {t(windows ? "settings.cliWindowsPath" : "settings.cliAddPath")} <code data-i18n-data>{st.path_hint}</code>
        </p>
      )}
    </Panel>
  );
}
