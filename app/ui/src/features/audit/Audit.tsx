import { useEffect, useState } from "react";
import type { EgressRecord } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, Panel } from "../../components/ui";
import { Pager } from "../../components/Pager";
import type { ScreenProps } from "../../nav";
import "./audit.css";
import { useT } from "../../i18n";

const PAGE = 50;

/** Audit & Sécurité : chaque sortie réseau (jamais le contenu), hôtes autorisés, trousseau, exceptions. */
export function Audit({ go }: ScreenProps) {
  const { t } = useT();
  const { b, status, toast } = useSy();
  const [rows, setRows] = useState<EgressRecord[]>([]);
  const [updates, setUpdates] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [filter, setFilter] = useState<"all" | "ok" | "denied">("all");
  const [page, setPage] = useState(0);
  const [exporting, setExporting] = useState<string | null>(null);
  const hasFilter = filter !== "all";
  useEffect(() => {
    if (!b) return;
    let alive = true;
    const req = hasFilter ? b.audit(500, 0) : b.audit(PAGE, page * PAGE);
    req.then((records) => { if (alive) { setRows(records); setError(null); } })
      .catch((err: unknown) => { if (alive) setError(String(err)); });
    b.profileJson().then((p) => { if (alive) setUpdates(p.app.updates); })
      .catch((err: unknown) => { if (alive) setError(String(err)); });
    return () => { alive = false; };
  }, [b, status, hasFilter, page, reload]);
  const filtered = rows.filter((r) => (filter === "all" ? true : filter === "ok" ? r.allowed : !r.allowed));
  const serverPaged = !hasFilter && rows.length <= PAGE;
  const shown = serverPaged ? filtered : filtered.slice(page * PAGE, (page + 1) * PAGE);
  const hasNext = serverPaged ? rows.length >= PAGE : (page + 1) * PAGE < filtered.length;
  const doExport = async (fmt: "csv" | "json") => {
    if (!b || typeof b.exportAudit !== "function" || exporting) return;
    setExporting(fmt);
    try {
      const saved = await b.exportAudit(fmt, 5000);
      if (saved) toast?.(t("audit.exported", { saved }), "ok");
    } catch (err) {
      toast?.(String(err), "error");
    } finally {
      setExporting(null);
    }
  };
  return (
    <div className="stack audit-screen">
      <p className="audit-intro">{t("audit.intro")}</p>
      {error && <div className="callout warn" role="alert"><p>{t("audit.loadFailed")} {error}</p><button className="btn btn-sm" onClick={() => setReload((value) => value + 1)}>{t("common.refresh")}</button></div>}
      <div className="audit-overview">
      <Panel title={t("audit.guarantees")}>
        <ul className="checks">
          <li>{t("audit.gNoTelemetry")}</li>
          <li>{t("audit.gNetwork")}</li>
          <li>{t("audit.gKeys")}</li>
          <li>{t("audit.gSecrets")}</li>
          <li>
            {updates === null ? t("audit.updatesLoading") : updates
              ? t("audit.gUpdatesOn")
              : t("audit.gUpdatesOff")}
          </li>
          <li>{t("audit.gAgent")}</li>
        </ul>
      </Panel>
      <Panel title={t("audit.hosts")}>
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
      </div>
      <Panel
        title={t("audit.log", { v0: filtered.length })}
        actions={
          <div className="row audit-tools">
            <div className="chips" role="group" aria-label={t("audit.filterLabel")}>
              {(
                [
                  ["all", t("audit.all")],
                  ["ok", t("audit.allowed")],
                  ["denied", t("audit.denied")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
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
              {t("audit.exportCsv")}
            </button>
            <button type="button" className="btn btn-sm" disabled={exporting !== null} onClick={() => void doExport("json")}>
              {t("audit.exportJson")}
            </button>
          </div>
        }
      >
        {filtered.length === 0 ? (
          rows.length === 0 ? <Empty kind="audit" go={go} /> : <Empty>{t("audit.noEntry")}</Empty>
        ) : (
          <>
            <div className="audit-table-wrap" tabIndex={0} role="region" aria-label={t("audit.logRegion")}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("audit.time")}</th>
                    <th>{t("audit.result")}</th>
                    <th>{t("routing.provider")}</th>
                    <th>{t("audit.host")}</th>
                    <th>{t("audit.up")}</th>
                    <th>{t("audit.down")}</th>
                    <th>{t("audit.hash")}</th>
                    <th>{t("audit.reason")}</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((r, i) => (
                    <tr key={`${r.at}-${r.payload_sha256}-${i}`} className={r.allowed ? "" : "row-danger"}>
                      <td>{r.at}</td>
                      <td>
                        <span className={`tag ${r.allowed ? "tag-ok" : "tag-danger"}`}>{t(r.allowed ? "audit.resultAllowed" : "audit.resultDenied")}</span>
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
              label={t("audit.pagination")}
            />
          </>
        )}
      </Panel>
    </div>
  );
}
