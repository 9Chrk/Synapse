import { useCallback, useEffect, useMemo, useState } from "react";
import type { Backend, Job, JobState } from "../../ipc/api";
import { useSy } from "../../store";

export const REVIEW_STATES: JobState[] = ["needs_review"];
export const REVIEW_PAGE = 50;
type Page = { backend: Backend; page: number; rows: Job[]; error: boolean };

/** Lit une ligne de plus pour savoir si la page suivante existe, sans tronquer la file à un plafond fixe. */
export function usePendingJobs(focusJobId?: string | null) {
  const { b, jobs, lastSyncedAt } = useSy();
  const [page, setPage] = useState(0);
  const [response, setResponse] = useState<Page | null>(null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const paged = typeof b?.listJobsByStates === "function";

  useEffect(() => {
    if (!b || !paged) return;
    let cancelled = false;
    b.listJobsByStates(REVIEW_STATES, REVIEW_PAGE + 1, page * REVIEW_PAGE)
      .then((rows) => {
        if (cancelled) return;
        if (!rows.length && page > 0 && !focusJobId) {
          setPage((n) => n - 1);
          return;
        }
        setResponse({ backend: b, page, rows, error: false });
      })
      .catch(() => { if (!cancelled) setResponse({ backend: b, page, rows: [], error: true }); });
    return () => { cancelled = true; };
  }, [b, paged, lastSyncedAt, page, tick, focusJobId]);

  useEffect(() => {
    if (!b || !paged || !b.onEvent) return;
    let un: (() => void) | undefined;
    let cancelled = false;
    b.onEvent((event) => {
      if (!cancelled && event.type === "job_updated") reload();
    }).then((detach) => {
      if (cancelled) detach();
      else un = detach;
    }).catch(() => {});
    return () => { cancelled = true; un?.(); };
  }, [b, paged, reload]);

  const loaded = response?.backend === b && response.page === page ? response : null;
  const rows = useMemo(() => {
    if (paged) return loaded?.rows ?? [];
    const offset = page * REVIEW_PAGE;
    return jobs.filter((j) => j.state === "needs_review").slice(offset, offset + REVIEW_PAGE + 1);
  }, [jobs, loaded, paged, page]);
  const pending = useMemo(() => rows.slice(0, REVIEW_PAGE), [rows]);
  return {
    pending, page, setPage, reload, hasNext: rows.length > REVIEW_PAGE,
    ready: !paged || !!loaded, failed: !!loaded?.error,
  };
}
