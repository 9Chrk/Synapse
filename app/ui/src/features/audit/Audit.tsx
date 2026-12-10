import { useEffect, useState } from "react";
import type { EgressRecord } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, Panel } from "../../components/ui";
import { Pager } from "../../components/Pager";
import type { ScreenProps } from "../../nav";

const PAGE = 50;

/** Audit & Sécurité : chaque sortie réseau (jamais le contenu), hôtes autorisés, trousseau, exceptions. */
export function Audit({ go }: ScreenProps) {
  const { b, status, toast } = useSy();
  const [rows, setRows] = useState<EgressRecord[]>([]);
  const [updates, setUpdates] = useState(false);
  const [filter, setFilter] = useState<"all" | "ok" | "denied">("all");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState<string | null>(null);
  const hasFilter = filter !== "all";
  useEffect(() => {
    const req = hasFilter ? b?.audit(500, 0) : b?.audit(PAGE, page * PAGE);
    req?.then(setRows);
    b?.profileJson().then((p) => setUpdates(p.app.updates));
  }, [b, status, hasFilter, page]);
  const filtered = rows.filter((r) => (filter === "all" ? true : filter === "ok" ? r.allowed : !r.allowed));
  const serverPaged = !hasFilter && rows.length <= PAGE;
  const shown = serverPaged ? filtered : filtered.slice(page * PAGE, (page + 1) * PAGE);
  const hasNext = serverPaged ? rows.length >= PAGE : (page + 1) * PAGE < filtered.length;
  const doExport = async (fmt: "csv" | "json") => {
    if (!b || typeof b.exportAudit !== "function" || exporting) return;
    setExporting(fmt);
    try {
      const saved = await b.exportAudit(fmt, 5000);
      if (saved) toast?.(`Journal exporté → ${saved}`, "ok");
    } catch (err) {
      toast?.(String(err), "error");
    } finally {
      setExporting(null);
    }
  };
  return (
    <div className="stack stagger">
      <Panel title="Garanties">
        <ul className="checks">
          <li>✓ Aucune télémétrie, aucune police ni script distant (CSP : connexions IPC uniquement).</li>
          <li>✓ Seul le module réseau peut ouvrir une connexion, et seulement vers les hôtes ci-dessous (HTTPS, sans redirection).</li>
          <li>✓ Clés API dans le trousseau de l'OS, jamais relisibles par l'interface.</li>
          <li>✓ Secrets masqués avant tout envoi ; dossiers « secret » réservés aux modèles locaux.</li>
          <li>
            {updates
              ? "✓ Vérification des mises à jour activée : au plus toutes les 12 h, vers les GitHub Releases uniquement ; l'installeur n'est ouvert qu'après vérification de sa signature (minisign). Chaque requête apparaît ci-dessous (updater)."
              : "✓ Mises à jour manuelles uniquement (GitHub Releases) — aucune vérification ni téléchargement réseau automatique (activable dans Réglages)."}
          </li>
          <li>⚠ Un agent CLI gère lui-même son réseau : l'app ne peut pas le filtrer.</li>
        </ul>
      </Panel>
      <Panel title="Hôtes autorisés">
        {status?.allowed_hosts.length ? (
          <ul className="host-list">
            {status.allowed_hosts.map(([p, h]) => (
              <li key={p + h}>
                <span className="tag">{p}</span>
                <code>{h}</code>
              </li>
            ))}
          </ul>
        ) : (
          <Empty kind="hosts" go={go} />
        )}
      </Panel>
      <Panel
        title={`Journal des sorties réseau (${filtered.length})`}
        actions={
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <div className="chips" role="tablist" aria-label="Filtrer les sorties réseau">
              {(
                [
                  ["all", "Toutes"],
                  ["ok", "Autorisées"],
                  ["denied", "Refusées"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  aria-selected={filter === id}
                  className={`chip ${filter === id ? "on" : ""}`}
                  onClick={() => {
                    setFilter(id);
                    setPage(0);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <button type="button" className="btn btn-sm" disabled={exporting !== null} onClick={() => void doExport("csv")}>
              Exporter CSV
            </button>
            <button type="button" className="btn btn-sm" disabled={exporting !== null} onClick={() => void doExport("json")}>
              Exporter JSON
            </button>
          </div>
        }
      >
        {filtered.length === 0 ? (
          rows.length === 0 ? <Empty kind="audit" go={go} /> : <Empty>Aucune sortie réseau dans cet état.</Empty>
        ) : (
          <>
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>Heure</th>
                    <th />
                    <th>Fournisseur</th>
                    <th>Hôte</th>
                    <th>↑ octets</th>
                    <th>↓ octets</th>
                    <th>Empreinte du contenu</th>
                    <th>Motif</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={`${r.at}-${r.payload_sha256}-${i}`} className={r.allowed ? "" : "row-danger"}>
                      <td>{r.at}</td>
                      <td>
                        <span className={`tag ${r.allowed ? "tag-ok" : "tag-danger"}`}>{r.allowed ? "OK" : "REFUS"}</span>
                      </td>
                      <td>{r.provider}</td>
                      <td>{r.host}</td>
                      <td>{r.bytes_out}</td>
                      <td>{r.bytes_in}</td>
                      <td>
                        <code title={r.payload_sha256}>{r.payload_sha256.slice(0, 12)}…</code>
                      </td>
                      <td>{r.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager
              page={page}
              pageSize={PAGE}
              count={shown.length}
              total={!serverPaged ? filtered.length : undefined}
              hasNext={hasNext}
              onPage={setPage}
              label="Pagination de l'audit réseau"
            />
          </>
        )}
      </Panel>
    </div>
  );
}
