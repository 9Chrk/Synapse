import { lazy, Suspense, useCallback, useMemo, useRef, useState } from "react";
import { STATE_LABEL, fmtTokens } from "../../ipc/api";
import { useSy } from "../../store";
import { useNotifications } from "../notifications/NotificationsProvider";
import { headline, summarize } from "../notifications/group";
import { Icon } from "../../components/Icon";
import { Count } from "../../components/Count";
import { Decode } from "../../components/Decode";
import { NoteDrawer, type NoteTarget } from "../../components/NoteDrawer";
import { STAGE_LABEL } from "../../components/ui";
import type { ScreenProps } from "../../nav";
import { cortexFromVaults } from "./cortex/graph";
import { shouldPauseCortex } from "./cortex/power";
import type { CortexHandle } from "./cortex/Cortex";
import { activityOrder, isInProgress, toneOf } from "./activity";
import { Dither } from "../../ascii/Dither";
import { ReviewSummary } from "../review/ReviewSummary";
import { Ingestion } from "./Ingestion";
import { useCortexGraph } from "./useCortexGraph";
import "./dashboard.css";
import { useT } from "../../i18n";

// Le moteur 3D est chargé seulement lorsqu'il y a des notes à afficher.
const Cortex = lazy(() => import("./cortex/Cortex").then((m) => ({ default: m.Cortex })));

/** Heure courte « 14:05 » dans la locale de l'interface. */
const hhmm = (at: number, locale = "fr-FR") => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

/** Place le réseau des notes au premier plan, suivi du traitement réel et de la revue. */
export function Dashboard({ go, active = true, visitKey, onVaultCounts }: ScreenProps) {
  const { t, locale } = useT();
  const { b, jobs, feed, globalPaused, status, thermal, toast, refresh } = useSy();
  const { failures, failureGroups, openCenter } = useNotifications();
  const [inspecting, setInspecting] = useState(false);
  const [previewNote, setPreviewNote] = useState<NoteTarget | null>(null);
  const onInspector = useCallback((open: boolean) => setInspecting(open), []);
  const cx = useRef<CortexHandle | null>(null);

  const today = new Date().toDateString();
  const activeRunning = status ? (status.counts.running ?? 0) : jobs.filter((j) => j.state === "running").length;
  const activeQueued = status ? (status.counts.queued ?? 0) : jobs.filter((j) => j.state === "queued").length;
  const running = activeRunning + activeQueued;
  const title = t(globalPaused ? "home.pausedTitle" : running ? "home.title" : "home.readyTitle");
  const review = status ? (status.counts.needs_review ?? 0) : jobs.filter((j) => j.state === "needs_review").length;
  const applied = jobs.filter((j) => j.state === "applied" && new Date(j.updated_at).toDateString() === today).length;
  const appliedTotal = status ? (status.counts.applied ?? applied) : applied;
  const failed = failures; // compteur serveur (`failed_open`) affiné par le centre de notifications
  const recent = activityOrder(jobs.filter((j) => isInProgress(j.state)).slice(0, 8));
  const scopedPauses = (status?.paused ?? []).filter((p) => p.scope !== "global");
  const workerError = status?.worker_error ?? null;
  const watcherErrors = Object.entries(status?.watcher_errors ?? {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
  );
  const auditErrors = status?.audit_errors ?? 0;
  const toolMissing = status?.tool_missing ?? 0;
  const thermalInfo = thermal ?? (status as (typeof status & { thermal?: typeof thermal }) | null)?.thermal ?? null;
  const thermalRegime = thermalInfo?.regime;
  const thermalThrottled = thermalRegime === "paused" || thermalRegime === "minimal" || thermalRegime === "reduced";

  const graph = useCortexGraph(b, status?.vaults, appliedTotal, onVaultCounts);
  const realGraph = graph.data;
  const hasNodes = !!realGraph?.nodes.length;
  // Les jobs ne sont jamais utilisés pour inventer des nœuds ou des compteurs.
  const cortex = useMemo(() => cortexFromVaults([], []), []);
  const vaultCount = realGraph?.vaults.length ?? status?.vaults.length ?? 0;
  const noteCount = realGraph?.total_notes;

  const onOpenNote = useCallback(
    (vault: string, path: string) => {
      b?.openNote(vault, path).catch((e) => toast(String(e), "error"));
    },
    [b, toast],
  );
  const onPreviewNote = useCallback((vault: string, path: string, title: string) => {
    setPreviewNote({ vault, path, title });
  }, []);
  const onReviewJob = useCallback((jobId: string) => go("review", { jobId }), [go]);
  const onQueueJob = useCallback((jobId: string) => go("queue", { jobId }), [go]);

  const state = workerError
    ? t("home.stateError")
    : globalPaused
      ? t("home.statePaused")
      : thermalRegime === "paused"
        ? t("home.stateThermalPause")
        : scopedPauses.length
          ? t(scopedPauses.length === 1 ? "home.stateScopedOne" : "home.stateScoped", { n: scopedPauses.length })
          : running
            ? t(running === 1 ? "home.stateRunningOne" : "home.stateRunning", { n: running })
            : thermalThrottled
              ? t(thermalRegime === "minimal" ? "home.stateIdleMinimal" : "home.stateIdleReduced")
              : t("home.stateIdle");

  const resumeScope = (scope: (typeof scopedPauses)[number]) =>
    b
      ?.setPause(scope, false)
      .then(() => refresh())
      .catch((e) => toast(String(e), "error"));

  const cortexPower = shouldPauseCortex(thermalInfo, t);

  return (
    <div className={`hm${inspecting && hasNodes ? " inspecting" : ""}`}>

      <header className="hm-intro">
        <div>
          <p className="hm-date">{new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1 className="hm-title">{active ? <Decode text={title} trigger={visitKey} /> : title}</h1>
        </div>
        <button className="btn btn-primary" onClick={() => go("drop")}><Icon name="drop" />{t("home.dropFiles")}</button>
      </header>

      <section className="hm-cortex-section" aria-labelledby="hm-cortex-title">
        <div className="hm-cortex-heading" data-tour="home-cortex">
          <h2 id="hm-cortex-title" className="hm-section-title">{t("home.cortex")}</h2>
          {noteCount !== undefined && (
            <p data-cortex-count>
              {t(noteCount === 1 ? "home.noteOne" : "home.notes", { n: noteCount.toLocaleString(locale) })}
              {" · "}
              {t(vaultCount === 1 ? "home.vaultOne" : "home.vaults", { n: vaultCount.toLocaleString(locale) })}
            </p>
          )}
          {graph.stale && realGraph && (
            <div className="hm-cortex-warning">
              <p role="status">{t("home.graphStale")}</p>
              <button className="btn btn-sm" disabled={graph.retrying} onClick={graph.retry}>{t("common.retry")}</button>
            </div>
          )}
        </div>
        {hasNodes ? (
          <div className="hm-cortex-field">
            <Suspense fallback={<div className="cx-wait" aria-busy="true" aria-label={t("common.loading")} />}>
              <Cortex
                data={cortex}
                realGraph={realGraph}
                jobs={jobs}
                active={active}
                powerSave={cortexPower.paused}
                powerReason={cortexPower.reason}
                onInspector={onInspector}
                onOpenNote={onOpenNote}
                onPreviewNote={onPreviewNote}
                onReviewJob={onReviewJob}
                onQueueJob={onQueueJob}
                reserveRight={0}
                reserveLeft={0}
                handle={cx}
              />
            </Suspense>
          </div>
        ) : !realGraph && !graph.stale ? (
          <div className="hm-cortex-field cx-wait" aria-busy="true" aria-label={t("common.loading")} />
        ) : (
          <div className="hm-cortex-empty">
            {!realGraph ? (
              <>
                <p role="status">{t("home.graphDown")}</p>
                <button className="btn btn-sm" disabled={graph.retrying} onClick={graph.retry}>{t("common.retry")}</button>
              </>
            ) : (
              <>
                <p>{t(vaultCount ? "home.graphNoNotes" : "home.cortexEmpty")}</p>
                <button className="btn btn-sm" onClick={() => go(vaultCount ? "drop" : "vaults")}>
                  {t(vaultCount ? "home.dropFiles" : "home.manageVaults")}
                </button>
              </>
            )}
          </div>
        )}
      </section>

      <section className="hm-ingestion-section" aria-labelledby="hm-ingestion-title">
        <h2 id="hm-ingestion-title" className="hm-section-title">{t(activeRunning ? "home.ingestion" : "home.ingestionIdle")}</h2>
        <div className="hm-ingestion-field">
          <Dither active={active && running > 0 && !globalPaused && !cortexPower.paused} freezeIdle />
          <Ingestion jobs={jobs} go={go} paused={globalPaused} />
        </div>
      </section>
      <ReviewSummary go={go} active={active} />

      <nav className="hm-stats" aria-label={t("home.today")} data-ascii-mask>
        <button className={`hm-stat${review ? " hot" : ""}`} onClick={() => go("review")}>
          <span className="hm-l">{t("home.toReview")}</span>
          <span className="hm-v"><Count value={review} /></span>
          <span className="hm-d">{review ? t("home.approvalWaiting") : t("home.nothingPending")}</span>
        </button>
        <button className="hm-stat" onClick={() => go("queue")}>
          <span className="hm-l">{t("home.inProgress")}</span>
          <span className="hm-v"><Count value={running} /></span>
          <span className="hm-d">
            {status
              ? t("home.activeLine", { activeRunning, activeQueued, v2: fmtTokens(status.pending_tokens) })
              : "…"}
          </span>
        </button>
        <div className="hm-stat-wrap">
          <button className="hm-stat" onClick={() => go("history")}>
            <span className="hm-l">{t("home.appliedToday")}</span>
            <span className="hm-v"><Count value={applied} /></span>
          </button>
          <span className={`hm-stat-sub${failed ? " down" : ""}`}>
            {failed ? (
              <button type="button" className="hm-statbtn" onClick={() => openCenter(undefined, "error")}>
                {failed} {t("home.failed")}
              </button>
            ) : t("home.noFailure")}
          </span>
        </div>
      </nav>

      <div className="hm-cta" data-ascii-mask>
        <span className={`hm-state${running && !workerError ? " live" : ""}${globalPaused || scopedPauses.length || workerError || thermalThrottled ? " paused" : ""}`}>
          <i aria-hidden="true" />
          {state}
        </span>
        {scopedPauses.length > 0 && (
          <div className="hm-pauses">
            {scopedPauses.map((p) => {
              const label = p.scope === "source" ? t("home.sourceNamed", { id: p.id }) : t("home.modelNamed", { id: p.id });
              return (
                <button key={`${p.scope}:${p.id}`} className="hm-pause-pill" onClick={() => resumeScope(p)}>
                  {label} {t("home.pausedSep")} <u>{t("home.resume")}</u>
                </button>
              );
            })}
          </div>
        )}

      </div>

      <aside className="hm-feed" aria-label={t("home.activityFeed")} data-ascii-mask>
        <header className="hm-feed-head">
          <h3>{t("home.activity")}</h3>
          <span className={`hm-live${running && !workerError ? " on" : ""}`}>
            <i aria-hidden="true" />
            {workerError ? t("home.engineError") : running ? t("home.runningCount", { running }) : t("home.idle")}
          </span>
        </header>
        {workerError && (
          <div className="callout warn" role="alert" >
            <p>
              <b>{t("home.engineError")}</b> {workerError}
            </p>
            <div className="row" >
              <button type="button" className="btn btn-sm" tabIndex={0} onClick={() => void refresh()}>
                {t("common.refresh")}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" tabIndex={0} onClick={() => go("queue")}>
                {t("home.seeQueue")}
              </button>
            </div>
          </div>
        )}
        {watcherErrors.length > 0 && (
          <div className="callout warn" role="alert" >
            <p>
              <b>{t("home.watchErrors", { n: watcherErrors.length })}</b>
            </p>
            <ul >
              {watcherErrors.map(([watcherId, message]) => (
                <li key={watcherId}>
                  <code>{watcherId}</code> : {message}
                </li>
              ))}
            </ul>
            <button type="button" className="btn btn-sm btn-ghost" tabIndex={0} onClick={() => go("watch")}>
              {t("home.manageSources")}
            </button>
          </div>
        )}
        {auditErrors > 0 && (
          <div className="callout warn" role="alert" >
            <p>
              <b>{t("home.auditLog")}</b> {t(auditErrors > 1 ? "home.auditErrorsMany" : "home.auditErrorsOne", { n: auditErrors })}
            </p>
            <button type="button" className="btn btn-sm btn-ghost" tabIndex={0} onClick={() => go("audit")}>
              {t("home.openSecurity")}
            </button>
          </div>
        )}
        {toolMissing > 0 && (
          <div className="callout warn" role="status" >
            <p>
              <b>{t("home.toolMissing")}</b> {t(toolMissing > 1 ? "home.toolSkippedMany" : "home.toolSkippedOne", { n: toolMissing })}
            </p>
            <button type="button" className="btn btn-sm btn-ghost" tabIndex={0} onClick={() => go("history")}>
              {t("home.seeSkipped")}
            </button>
          </div>
        )}
        {thermalThrottled && (
          <div className="callout warn" role="status" >
            <p>
              <b>
                {thermalRegime === "paused"
                  ? t("home.thermalPaused")
                  : thermalRegime === "minimal"
                    ? t("home.thermalMinimal")
                    : t("home.thermalReduced")}
              </b>
              {thermalInfo?.reason ? ` — ${thermalInfo.reason}` : ""}
            </p>
            <button type="button" className="btn btn-sm btn-ghost" tabIndex={0} onClick={() => go("machine")}>
              {t("home.machineSettings")}
            </button>
          </div>
        )}
        {failed > 0 && (
          <button className="hm-fail" onClick={() => openCenter(undefined, "error")} tabIndex={0}>
            <span className="hm-fail-head"><span aria-hidden="true">⨯</span> {headline(failed, t)}</span>
            <span className="hm-fail-go">{t("home.see")}</span>
            <span className="hm-fail-sum">{summarize(failureGroups, 3, t)}</span>
          </button>
        )}
        {recent.length === 0 ? (
          <p className="hm-empty">
            {t("home.idleLead")}{" "}
            <button className="hm-link" onClick={() => go("drop")}>
              {t("home.idleDrop")}
            </button>{" "}
            {t("home.idleOr")}{" "}
            <button className="hm-link" onClick={() => go("watch")}>
              {t("home.idleWatch")}
            </button>
            .
          </p>
        ) : (
          // Un traitement en cours n'a pas nécessairement de note. Le clic suit toujours son identifiant.
          <ol className="hm-trail">
            {recent.map((j) => {
              const tone = toneOf(j.state);
              const isRev = j.state === "needs_review";
              return (
                <li key={j.id} className={`hm-node t-${tone}`}>
                  <button
                    className="hm-node-btn"
                    tabIndex={0}
                    onMouseEnter={() => cx.current?.pulseJob(j)}
                    onFocus={() => cx.current?.pulseJob(j)}
                    onClick={() => go(isRev ? "review" : "queue", { jobId: j.id })}
                    title={isRev ? t("home.openReview") : t("home.openQueueJob")}
                  >
                    <span className="hm-dot" aria-hidden="true" />
                    <span className="hm-node-main">
                      <span className="hm-node-line">
                        <span className="hm-node-name" title={j.source.path ?? j.source.name}>
                          {j.source.name}
                        </span>
                        {isRev && (
                          <span className="hm-go">
                            {t("home.review")} <Icon name="chevron" size={11} className="ico-next" />
                          </span>
                        )}
                      </span>
                      <span className="hm-node-meta">
                        <b>{t(STATE_LABEL[j.state])}</b>
                        {j.vault ? ` · ${j.vault}` : ""}
                        {tone === "live" ? ` · ${STAGE_LABEL[j.stage] ? t(STAGE_LABEL[j.stage]) : j.stage}` : ""}
                      </span>
                      {j.last_error && <span className="hm-note">{j.last_error}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
        <header className="hm-feed-head">
          <h3>{t("home.journal")}</h3>
        </header>
        <ol className="hm-log">
          {feed.filter((f) => f.level !== "error").slice(0, 8).map((f) => (
            <li key={f.at + f.text} className={`lv-${f.level}`}>
              <time>{hhmm(f.at, locale)}</time>
              <span>{f.text}</span>
            </li>
          ))}
          {feed.length === 0 && <li className="hm-note">{t("home.journalEmpty")}</li>}
        </ol>
      </aside>
      <NoteDrawer note={active ? previewNote : null} onClose={() => setPreviewNote(null)} onNavigate={setPreviewNote} />
    </div>
  );
}
