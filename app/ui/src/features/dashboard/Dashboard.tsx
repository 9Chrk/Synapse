import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { STATE_LABEL, fmtTokens, type CortexGraphData } from "../../ipc/api";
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
import "./dashboard.css";
import { useT } from "../../i18n";

// three.js (~600 Ko) n'est chargé qu'à l'ouverture de l'Accueil, pas au démarrage de l'app.
const Cortex = lazy(() => import("./cortex/Cortex").then((m) => ({ default: m.Cortex })));

/** Heure courte « 14:05 » dans la locale de l'interface. */
const hhmm = (at: number, locale = "fr-FR") => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });

/** Présente le traitement réel, la revue et le cortex dans des sections sans superposition. */
export function Dashboard({ go, active = true, visitKey, onVaultCounts }: ScreenProps) {
  const { t, locale } = useT();
  const { b, jobs, feed, globalPaused, status, thermal, toast, refresh } = useSy();
  const { failures, failureGroups, openCenter } = useNotifications();
  const [inspecting, setInspecting] = useState(false);
  const [graphResult, setGraphResult] = useState<{ vaults: string; data: CortexGraphData | null; stale: boolean } | null>(null);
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

  const vaults = status?.vaults;
  const vaultSig = JSON.stringify(vaults ?? []);
  const requestGraph = useRef<((vaults: string) => void) | null>(null);

  useEffect(() => {
    if (!b) return;
    let stopped = false;
    let inFlight = false;
    let first = true;
    let timer: number | undefined;
    let queuedVaults: string | undefined;

    const load = async () => {
      const requestedVaults = queuedVaults;
      timer = undefined;
      if (requestedVaults === undefined || stopped) return;
      queuedVaults = undefined;
      inFlight = true;
      try {
        const data = await b.cortexGraph(260);
        if (!stopped) {
          setGraphResult((old) => {
            if (old?.vaults === requestedVaults && JSON.stringify(old.data) === JSON.stringify(data)) {
              return old.stale ? { ...old, stale: false } : old;
            }
            return { vaults: requestedVaults, data, stale: false };
          });
        }
      } catch {
        if (!stopped) {
          setGraphResult((old) => ({
            vaults: requestedVaults,
            data: old?.vaults === requestedVaults ? old.data : null,
            stale: true,
          }));
        }
      } finally {
        inFlight = false;
        if (!stopped && queuedVaults !== undefined) timer = window.setTimeout(load, 1200);
      }
    };

    // Une seule lecture à la fois. Une rafale est fusionnée dans le prochain cycle,
    // sans repousser l'échéance à chaque job appliqué.
    requestGraph.current = (requestedVaults) => {
      queuedVaults = requestedVaults;
      if (inFlight || timer !== undefined) return;
      if (first) {
        first = false;
        void load();
      } else timer = window.setTimeout(load, 1200);
    };
    return () => {
      stopped = true;
      requestGraph.current = null;
      window.clearTimeout(timer);
    };
  }, [b]);

  useEffect(() => {
    requestGraph.current?.(vaultSig);
  }, [b, vaultSig, appliedTotal]);

  // Un changement de profil ne doit pas remettre à l'écran les notes d'un coffre retiré.
  const matchingGraph = graphResult?.vaults === vaultSig ? graphResult : null;
  const realGraph = matchingGraph?.data ?? null;
  useEffect(() => {
    if (realGraph) onVaultCounts?.(realGraph.vaults);
  }, [realGraph, onVaultCounts]);
  // En l'absence de graphe, aucun nœud ni compteur de notes n'est extrapolé des jobs.
  const cortex = useMemo(() => cortexFromVaults([], []), []);
  const vaultCount = realGraph?.vaults.length ?? vaults?.length ?? 0;
  const noteCount = realGraph?.total_notes ?? null;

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
  const onRetryJob = useCallback(
    (jobId: string) => {
      b?.retry(jobId)
        .then(() => {
          toast(t("home.retried"), "ok");
          refresh();
        })
        .catch((e) => toast(String(e), "error"));
    },
    [b, toast, refresh],
  );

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
    <div className={`hm${inspecting ? " inspecting" : ""}`}>

      <header className="hm-intro">
        <div>
          <p className="hm-date">{new Date().toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" })}</p>
          <h1 className="hm-title">{active ? <Decode text={title} trigger={visitKey} /> : title}</h1>
        </div>
        <button className="btn btn-primary" onClick={() => go("drop")}><Icon name="drop" />{t("home.dropFiles")}</button>
      </header>
      <section className="hm-ingestion-section" aria-labelledby="hm-ingestion-title">
        <h2 id="hm-ingestion-title" className="hm-section-title">{t(activeRunning ? "home.ingestion" : "home.ingestionIdle")}</h2>
        <div className="hm-ingestion-field">
          <Dither active={active && running > 0 && !globalPaused} />
          <Ingestion jobs={jobs} go={go} paused={globalPaused} />
        </div>
      </section>
      <ReviewSummary go={go} active={active} />
      <section className="hm-cortex-section" aria-labelledby="hm-cortex-title">
        <div className="hm-cortex-heading">
          <h2 id="hm-cortex-title" className="hm-section-title">{t("home.cortex")}</h2>
        <p>
          {t(vaultCount > 1 ? "home.notesVaultsMany" : "home.notesVaultsOne", { notes: noteCount ?? "…", vaults: vaultCount })}

        </p>
        {matchingGraph?.stale && (
          <p role="status">{realGraph ? t("home.graphStale") : t("home.graphDown")}</p>
        )}
      </div>
      <div className="hm-cortex-field">
      <Suspense fallback={<div className="cx-wait" aria-busy="true" />}>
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
          onRetryJob={onRetryJob}
          reserveRight={0}
          reserveLeft={0}
          handle={cx}
        />
      </Suspense>

      </div>
      </section>

      <nav className="hm-stats" aria-label={t("home.today")} data-ascii-mask data-tour="home-stats">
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
          // une ligne = un nœud du cortex : survol → onde sur sa note, clic → mise au point (ou revue si elle t'attend)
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
                    onClick={() => (isRev ? go("review", { jobId: j.id }) : cx.current?.focusJob(j))}
                    title={isRev ? t("home.openReview") : t("home.seeInCortex")}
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
