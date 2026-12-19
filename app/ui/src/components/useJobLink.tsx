import { useCallback, useEffect, useRef, useState } from "react";
import type { Backend, JobState } from "../ipc/api";
import type { ScreenProps } from "../nav";
import { useT } from "../i18n";
import { LoadingBlock } from "./ui";

/** Écran qui présente l'état courant d'un traitement. */
export function jobDestination(state: JobState) {
  if (state === "needs_review") return "review";
  if (["applied", "skipped", "cancelled", "failed"].includes(state)) return "history";
  return "queue";
}

type Link = Pick<ScreenProps, "go" | "focusJobId" | "clearFocusJob"> & {
  b: Backend | null;
  states: JobState[];
  page: number;
  pageSize: number;
  setPage: (page: number) => void;
  ready: boolean;
  found: boolean;
  failed: boolean;
  reload: () => void;
  select: (id: string) => void;
};

type Problem = { id: string; kind: "missing" | "failed" | "moved"; state?: JobState };

/** Suit l'identifiant demandé et bloque toute décision sur un autre fichier tant que la cible manque. */
export function useJobLink({
  b, go, focusJobId: id, clearFocusJob, page, pageSize, states, ready, found, failed, reload, setPage, select,
}: Link) {
  const { t } = useT();
  const [problem, setProblem] = useState<Problem | null>(null);
  const [attempt, setAttempt] = useState(0);
  const target = useRef<HTMLElement | null>(null);
  const jumps = useRef(0);

  /** Le même repère sert aux lignes de tableau et aux boutons de la revue. */
  const anchor = useCallback((element: HTMLElement | null) => { target.current = element; }, []);
  useEffect(() => {
    jumps.current = 0;
    setProblem(null);
  }, [id, attempt]);

  useEffect(() => {
    if (!id || !b || !ready || failed) return;
    if (found) {
      select(id);
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView?.({ block: "nearest" });
      clearFocusJob?.();
      return;
    }
    let cancelled = false;
    if (!b.jobLocation) {
      setProblem({ id, kind: "missing" });
      return;
    }
    b.jobLocation(id, states).then((result) => {
      if (cancelled) return;
      if (!result) return setProblem({ id, kind: "missing" });
      const [state, rank] = result;
      if (rank == null) return setProblem({ id, kind: "moved", state });
      const next = Math.floor(rank / pageSize);
      // Des entrées peuvent bouger pendant une lecture. Ne jamais reboucler entre deux pages.
      if (next === page || jumps.current >= 2) return setProblem({ id, kind: "failed" });
      jumps.current += 1;
      setPage(next);
    }).catch(() => { if (!cancelled) setProblem({ id, kind: "failed" }); });
    return () => { cancelled = true; };
  }, [id, b, states, ready, failed, found, page, pageSize, setPage, select, clearFocusJob, attempt]);

  if (!id || (found && ready && !failed)) return { anchor, notice: null };
  const error = failed ? { id, kind: "failed" as const, state: undefined } : problem?.id === id ? problem : null;
  if (!error) return { anchor, notice: <LoadingBlock label={t("common.locating")} rows={3} /> };
  const state = error.state;
  const message = error.kind === "moved" ? "common.jobMoved" : error.kind === "missing" ? "common.jobMissing" : "common.jobLookupFailed";
  return { anchor, notice: (
    <div className="callout warn" role="alert">
      <p>{t(message)}</p>
      <div className="row">
        {state && <button className="btn btn-sm" onClick={() => go(jobDestination(state), { jobId: id })}>{t("common.openJob")}</button>}
        {error.kind === "failed" && (
          <button className="btn btn-sm" onClick={() => { setAttempt((n) => n + 1); reload(); }}>{t("common.retry")}</button>
        )}
        <button className="btn btn-sm btn-ghost" onClick={clearFocusJob}>{t("common.showList")}</button>
      </div>
    </div>
  ) };
}
