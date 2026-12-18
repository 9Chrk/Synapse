import { navigateTabs } from "../../components/tabs";
import { useEffect, useMemo, useState } from "react";
import { STATE_LABEL, fmtTokens, type Job, type JobState } from "../../ipc/api";
import { useSy } from "../../store";
import { isPurged, purgeMessage } from "./purge";
import { Empty, LoadingBlock, Panel, StageBar, StateTag } from "../../components/ui";
import { Pager } from "../../components/Pager";
import { Icon } from "../../components/Icon";
import type { ScreenProps } from "../../nav";
import type { Key } from "../../i18n";
import { useT } from "../../i18n";
import "./queue.css";

/** États « en cours » : ce qui demande encore du travail. À revoir → À réviser ; terminé → Historique. */
export const ACTIVE: JobState[] = ["queued", "running", "paused", "waiting_budget", "failed"];

const PAGE = 50;
const STAGE_LABEL: Record<Job["stage"], Key> = {
  detect: "queue.stageDetect",
  convert: "queue.stageConvert",
  archive: "queue.stageArchive",
  redact: "queue.stageRedact",
  classify: "queue.stageClassify",
  route: "queue.stageRoute",
  distill: "queue.stageDistill",
  plan: "queue.stagePlan",
  review: "queue.stageReview",
  apply: "queue.stageApply",
  garden: "queue.stageGarden",
};

/** En cours : jobs actifs, estimation tokens, réessayer / annuler / prioriser. Une fonction, un seul écran. */
export function Queue({ go }: ScreenProps) {
  const { t } = useT();
  const { b, jobs, status, lastSyncedAt, toast, refresh } = useSy();
  const [f, setF] = useState<JobState | "all">("all");
  const [page, setPage] = useState(0);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [scopedJobs, setScopedJobs] = useState<Job[] | null>(null);
  const [reloadTick, setReloadTick] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const scope = useMemo<JobState[]>(() => (f === "all" ? ACTIVE : [f]), [f]);
  const hasByStates = typeof b?.listJobsByStates === "function";

  useEffect(() => {
    setPage(0);
  }, [f]);

  useEffect(() => {
    if (!b || !hasByStates) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    b.listJobsByStates(scope, PAGE, page * PAGE)
      .then((rows) => {
        if (!cancelled) { setScopedJobs(rows); setLoading(false); }
      })
      .catch((e) => {
        if (!cancelled) { setLoadError(String(e)); setLoading(false); }
      });
    return () => {
      cancelled = true;
    };
  }, [b, hasByStates, scope, page, lastSyncedAt, reloadTick, toast]);

  useEffect(() => {
    if (!b || !hasByStates || typeof b.onEvent !== "function") return;
    let un: (() => void) | undefined;
    let cancelled = false;
    b.onEvent((e) => {
      if (e.type === "job_updated") {
        setReloadTick((n) => n + 1);
      }
    })
      .then((detach) => {
        if (cancelled) detach();
        else un = detach;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      un?.();
    };
  }, [b, hasByStates]);

  const fallbackList = useMemo(
    () => jobs.filter((j) => scope.includes(j.state)),
    [jobs, scope],
  );
  const list = hasByStates && scopedJobs !== null ? scopedJobs : fallbackList;
  const usingServerPage = hasByStates && scopedJobs !== null && scopedJobs.length <= PAGE;
  const shown = usingServerPage ? list : list.slice(page * PAGE, (page + 1) * PAGE);
  const totalActive = status ? ACTIVE.reduce((acc, s) => acc + (status.counts[s] ?? 0), 0) : jobs.filter((j) => ACTIVE.includes(j.state)).length;
  const totalForScope = status ? scope.reduce((acc, s) => acc + (status.counts[s] ?? 0), 0) : list.length;
  const toReview = status ? (status.counts.needs_review ?? 0) : jobs.filter((j) => j.state === "needs_review").length;

  useEffect(() => {
    if (!confirmId) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmId(null);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [confirmId]);

  const act = async (p: Promise<unknown>, msg: string) => {
    try {
      await p;
      toast(msg, "ok");
      setReloadTick((n) => n + 1);
      void refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };
  const doPurge = async (id: string) => {
    setConfirmId(null);
    try {
      const r = await b!.purge(id);
      toast(purgeMessage(r, t), r.errors.length > 0 ? "warn" : "ok");
      setReloadTick((n) => n + 1);
      void refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };
  const failedCount = status?.counts.failed ?? 0;
  const doRetryFailed = async () => {
    try {
      const n = await b!.retryFailed();
      toast(t("queue.nRetried", { n }), "ok");
      setReloadTick((n) => n + 1);
      void refresh();
    } catch (e) {
      toast(String(e), "error");
    }
  };
  const hasNext = usingServerPage
    ? totalForScope > 0
      ? (page + 1) * PAGE < totalForScope
      : list.length >= PAGE
    : (page + 1) * PAGE < list.length;
  return (
    <div className="queue-screen" data-tour="queue"><Panel
      plain
      title={t("queue.running")}
      actions={
        <>
          <div className="chips" role="tablist" onKeyDown={navigateTabs} aria-label={t("queue.filterState")}>
            {(["all", ...ACTIVE] as const).map((x) => {
              const n = x === "all" ? totalActive : (status?.counts[x] ?? 0);
              return (
                <button key={x} role="tab" tabIndex={f === x ? 0 : -1} aria-selected={f === x} className={`chip ${f === x ? "on" : ""}`} onClick={() => setF(x)}>
                  {x === "all" ? t("common.all") : t(STATE_LABEL[x])}
                  {n > 0 && <span className="chip-n">{n}</span>}
                </button>
              );
            })}
          </div>
          <div className="row">
            {failedCount > 0 && (
              <button className="btn btn-sm" onClick={doRetryFailed}>
                {t("queue.retryFailed", { n: failedCount })}
              </button>
            )}
            <span className="muted">{t("queue.pendingTokens", { n: fmtTokens(status?.pending_tokens ?? 0) })}</span>
            {toReview > 0 && (
              <button className="btn btn-sm btn-ghost" onClick={() => go("review")}>
                {t("queue.toReview", { n: toReview })}
                <Icon name="chevron" size={12} className="ico-next" />
              </button>
            )}
            <button className="btn btn-sm btn-ghost" onClick={() => go("history")}>
              {t("queue.finished")}
              <Icon name="chevron" size={12} className="ico-next" />
            </button>
          </div>
        </>
      }
    >
      {loadError && <div className="callout warn" role="alert"><p>{loadError}</p><button className="btn btn-sm" onClick={() => setReloadTick((tick) => tick + 1)}>{t("common.retry")}</button></div>}
      {loading && scopedJobs === null && <LoadingBlock label={t("queue.loading")} rows={3} />}
      {!loading && !loadError && list.length === 0 && (f === "all" ? <Empty kind="queue" go={go} /> : <Empty>{t("queue.noJob")}</Empty>)}
      {list.length > 0 && (
        <>
          <div className="queue-table-scroll">
            <table className="table queue-table">
              <thead>
                <tr>
                  <th>{t("queue.file")}</th>
                  <th>{t("queue.state")}</th>
                  <th>{t("queue.stage")}</th>
                  <th>{t("queue.tokens")}</th>
                  <th>{t("queue.prio")}</th>
                  <th>{t("queue.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((j) => (
                  <tr key={j.id} className="queue-task">
                    <td className="queue-source" title={j.source.path ?? ""}>
                      <span data-i18n-data>{j.source.name}</span>
                      {j.vault && <span className="queue-vault" data-i18n-data>{j.vault}</span>}
                      {j.last_error && <div className="job-err">{j.last_error}</div>}
                    </td>
                    <td>
                      <StateTag job={j} />
                    </td>
                    <td className="queue-stage">
                      <div className="row">
                        <StageBar job={j} />
                        <span className="muted" >{t(STAGE_LABEL[j.stage])}</span>
                      </div>
                    </td>
                    <td className="queue-number" data-label={t("queue.tokens")}>{fmtTokens(j.est_tokens)}</td>
                    <td className="queue-number" data-label={t("queue.prio")}>{j.priority}</td>
                    <td className="queue-task-actions">
                      {["failed", "cancelled", "waiting_budget", "paused"].includes(j.state) && (
                        <button className="btn btn-sm" onClick={() => act(b!.retry(j.id), t("queue.retried"))}>
                          {t("common.retry")}
                        </button>
                      )}
                      {["queued", "paused", "waiting_budget"].includes(j.state) && (
                        <button className="btn btn-sm" onClick={() => act(b!.setPriority(j.id, j.priority + 10), t("queue.prioritized"))} title={t("queue.jumpQueue")} aria-label={t("queue.prioritize")}>
                          <Icon name="send" size={16} />{t("queue.prioritize")}
                        </button>
                      )}
                      {["queued", "running", "paused", "waiting_budget"].includes(j.state) && (
                        <button
                          className="btn btn-sm"
                          onClick={() => act(b!.cancel(j.id), t("queue.cancelled"))}
                          title={t("queue.cancelHint")}
                        >
                          {t("common.cancel")}
                        </button>
                      )}
                      {j.state === "failed" && !isPurged(j) &&
                        (confirmId === j.id ? (
                          <span className="row" role="alertdialog" aria-label={t("queue.confirmDelete")} >
                            <span className="muted">
                              {t("queue.deleteHint")}
                            </span>
                            <button className="btn btn-sm btn-danger" onClick={() => doPurge(j.id)}>
                              {t("history.confirmPurge")}
                            </button>
                            <button className="btn btn-sm" onClick={() => setConfirmId(null)}>
                              {t("queue.keep")}
                            </button>
                          </span>
                        ) : (
                          <button
                            className="btn btn-sm btn-danger"
                            onClick={() => setConfirmId(j.id)}
                            title={t("queue.purgeHint")}
                          >
                            {t("queue.purgeArchive")}
                          </button>
                        ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Pager
            page={page}
            pageSize={PAGE}
            count={shown.length}
            total={usingServerPage && totalForScope > 0 ? totalForScope : !usingServerPage ? list.length : undefined}
            hasNext={hasNext}
            onPage={setPage}
            label={t("queue.pagination")}
          />
        </>
      )}
    </Panel></div>
  );
}
