import { useEffect, useState } from "react";
import { Help } from "../../components/Help";
import type { Backend, CliInstallStatus } from "../../ipc/api";
import { Panel } from "../../components/ui";

interface Props {
  b: Backend | null;
  toast: (msg: string, kind?: "info" | "warn" | "error" | "ok") => void;
}

/** Libellé court de l'état de la CLI (pastille). */
export function cliLabel(st: CliInstallStatus): string {
  if (!st.bundled_path) return st.installed ? "Installée (hors app)" : "Non embarquée (dev)";
  if (!st.installed) return "Non installée";
  if (!st.up_to_date) return "Mise à jour disponible";
  return st.in_path ? "Installée et dans le PATH" : "Installée, hors PATH";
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
  const [st, setSt] = useCliStatus(b);
  const [busy, setBusy] = useState(false);

  if (!b?.cliStatus || !b.installCli || !st) return null;
  /** Installe (ou met à jour) la CLI puis affiche le nouvel état. */
  const install = () => {
    setBusy(true);
    b.installCli!()
      .then((s) => {
        setSt(s);
        toast(s.in_path ? "CLI sy installée : lance « sy --help » dans un terminal." : "CLI sy installée : ajoute son dossier au PATH (ligne ci-dessous).", "ok");
      })
      .catch((e) => toast(String(e), "error"))
      .finally(() => setBusy(false));
  };
  const canInstall = !!st.bundled_path && !st.up_to_date && !st.detail.includes("autre sy");

  return (
    <Panel title="CLI sy" help="cli-sy" tour="cli-sy">
      <p className="hint">
        La commande <code>sy</code> (terminal, scripts, agents) est livrée avec l'app. L'installer pose un lien vers elle dans <code>{st.target_path}</code> : il suit les mises à jour de Synapse. Un agent peut aussi s'y brancher avec <code>sy mcp</code> <Help term="mcp" />.
      </p>
      <div className="row">
        <span className={`badge${st.up_to_date && st.in_path ? " ok" : ""}`} role="status">
          {cliLabel(st)}
        </span>
        {canInstall && (
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={install}>
            {st.installed ? "Mettre à jour la CLI sy" : "Installer la CLI sy"}
          </button>
        )}
      </div>
      <p className="hint">{st.detail}</p>
      {st.path_hint && st.installed && (
        <p className="hint">
          Ajoute son dossier au PATH : <code>{st.path_hint}</code>
        </p>
      )}
    </Panel>
  );
}
