import { useEffect, useState } from "react";
import type { EgressRecord } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, Panel } from "../../components/ui";
import { Pager } from "../../components/Pager";
import type { ScreenProps } from "../../nav";
import { useT } from "../../i18n";

const PAGE = 50;

/** Audit & Sécurité : chaque sortie réseau (jamais le contenu), hôtes autorisés, trousseau, exceptions. */
export function Audit({ go }: ScreenProps) {
  const { t } = useT();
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
      if (saved) toast?.(t("audit.exported", { saved }), "ok");
    } catch (err) {
      toast?.(String(err), "error");
    } finally {
      setExporting(null);
    }
  };
  return (
    <div className="stack stagger">
      <Panel title={t("audit.guarantees")}>
        <ul className="checks">
          <li>{t("audit.gNoTelemetry")}</li>
          <li>{t("audit.gNetwork")}</li>
          <li>{t("audit.gKeys")}</li>
          <li>{t("audit.gSecrets")}</li>
          <li>
            {updates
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
      <Panel
        title={t("audit.log", { v0: filtered.length })}
        actions={
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <div className="chips" role="tablist" aria-label={t("audit.filterLabel")}>
              {(
                [
                  ["all", t("audit.all")],
                  ["ok", t("audit.allowed")],
                  ["denied", t("audit.denied")],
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
            <div style={{ overflowX: "auto" }}>
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("audit.time")}</th>
                    <th />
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
              label={t("audit.pagination")}
            />
          </>
        )}
      </Panel>
    </div>
  );
}
