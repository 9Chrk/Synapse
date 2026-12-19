import { navigateTabs } from "../../components/tabs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { STATE_LABEL, type HistoryDiff, type HistoryEntry, type JobState } from "../../ipc/api";
import { useSy } from "../../store";
import type { ScreenProps } from "../../nav";
import { Empty, LoadingBlock, Panel } from "../../components/ui";
import { useJobLink } from "../../components/useJobLink";
import { Pager } from "../../components/Pager";
import { Icon } from "../../components/Icon";
import { NoteDrawer, type NoteTarget } from "../../components/NoteDrawer";
import { isPurged, purgeMessage } from "../queue/purge";
import { DiffRows } from "../review/DiffRows";
import { canOpen, filesSummary, fmtDate, KIND_LABEL, undoFeedback } from "./model";
import { useT } from "../../i18n";
import "./history.css";

const PAGE = 50;
const HISTORY_STATES: JobState[] = ["applied", "failed", "cancelled", "skipped"];

const WINDOWS = [
  { h: 1, label: "1 h" },
  { h: 24, label: "24 h" },
  { h: 24 * 7, label: "7 d" },
];

/** Annuler par période (ex-Réglages) : deux clics, le second confirme. Les fichiers modifiés depuis sont signalés. */
function UndoWindow({ busy, undo }: { busy: boolean; undo: (hours: number) => void }) {
  const { t } = useT();
  const [armed, setArmed] = useState<number | null>(null);
  useEffect(() => {
    if (armed === null) return;
    const id = setTimeout(() => setArmed(null), 4000);
    return () => clearTimeout(id);
  }, [armed]);
  return (
    <div className="row undo-window" role="group" aria-label={t("history.undoRecent")}>
      <span className="hint">{t("history.undoLabel")}</span>
      {WINDOWS.map((w) => (
        <button
          key={w.h}
          disabled={busy}
          className={`btn btn-sm ${armed === w.h ? "btn-warn" : ""}`}
          onClick={() => {
            if (armed !== w.h) return setArmed(w.h);
            setArmed(null);
            undo(w.h);
          }}
        >
          {armed === w.h ? t("history.confirmWindow", { w: w.h === 168 ? t("history.week") : w.label }) : w.h === 168 ? t("history.week") : w.label}
        </button>
      ))}
    </div>
  );
}

/** Historique : ce que chaque job terminé a réellement écrit, avec diff, aperçu Markdown et ouverture dans Obsidian. */
export function History({ go, focusJobId, clearFocusJob }: ScreenProps) {
  const { t, locale } = useT();
  const { b, jobs, toast, refresh } = useSy();
  const [confirmPurge, setConfirmPurge] = useState<string | null>(null);
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<HistoryEntry[]>([]);
  const [stateFilter, setStateFilter] = useState<"all" | "applied" | "failed" | "skipped" | "cancelled">("all");
  const [vaultFilter, setVaultFilter] = useState<string>("");
  const [searchQ, setSearchQ] = useState("");
  const [page, setPage] = useState(0);
  const [loadedPage, setLoadedPage] = useState<number | null>(null);
  const [open, setOpen] = useState<string | null>(focusJobId ?? null);
  const [sel, setSel] = useState<{ job: string; path: string; vault: string } | null>(null);
  const [diff, setDiff] = useState<HistoryDiff | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const loadVersion = useRef(0);
  const [previewNote, setPreviewNote] = useState<NoteTarget | null>(null);

  useEffect(() => {
    if (focusJobId) {
      setStateFilter("all");
      setSearchQ("");
      setVaultFilter("");
    }
  }, [focusJobId]);

  const qNorm = searchQ.trim().toLowerCase();
  const hasClientFilter = stateFilter !== "all" || !!vaultFilter || !!qNorm;

  const load = useCallback(() => {
    if (!b) return;
    const version = ++loadVersion.current;
    setLoading(true);
    setLoadError(null);
    const req = hasClientFilter ? b.history(500, 0) : b.history(PAGE, page * PAGE);
    req.then((next) => {
      if (version === loadVersion.current) { setItems(next); setLoadedPage(page); setLoading(false); }
    }).catch((e: unknown) => {
      if (version === loadVersion.current) { setLoadError(String(e)); setLoading(false); }
    });
  }, [b, hasClientFilter, page, toast]);

  const terminalSig = useMemo(
    () =>
      jobs
        .filter((j) => j.state === "applied" || j.state === "failed" || j.state === "skipped" || j.state === "cancelled")
        .map((j) => `${j.id}:${j.state}:${j.updated_at}`)
        .join("|"),
    [jobs],
  );

  useEffect(load, [load, terminalSig]);

  useEffect(() => {
    if (!confirmPurge) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setConfirmPurge(null);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [confirmPurge]);

  useEffect(() => {
    if (!b || !sel) {
      setDiff(null);
      return;
    }
    let cancelled = false;
    setDiff(null);
    b.historyDiff(sel.job, sel.path, sel.vault)
      .then((d) => {
        if (!cancelled) setDiff(d);
      })
      .catch((e) => {
        if (!cancelled) toast(String(e), "error");
      });
    return () => {
      cancelled = true;
    };
  }, [b, sel, toast]);

  const openInObsidian = (job: string, path: string, vault: string) =>
    b?.openInObsidian(job, path, vault).catch((e) => toast(String(e), "error"));

  /** Évite qu’une annulation par période, une annulation simple et une purge se chevauchent. */
  const commit = async (action: () => Promise<void>) => {
    if (!b || pending.current) return;
    pending.current = true;
    setBusy(true);
    setConfirmPurge(null);
    try {
      await action();
      refresh();
      load();
    } catch (error) {
      toast(String(error), "error");
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  /** Accepte soit le numéro d’une opération, soit une période explicite en heures. */
  const undo = (target: string | number) => commit(async () => {
    const report = typeof target === "string" ? await b!.undoJob(target) : await b!.undoHours(target);
    const fb = undoFeedback(report, t);
    toast(fb.text, fb.level);
  });

  /** Supprime l’archive uniquement après confirmation dans la ligne dépliée. */
  const purge = (job: string) => commit(async () => {
    const report = await b!.purge(job);
    toast(purgeMessage(report, t), report.errors.length > 0 ? "warn" : "ok");
  });

  const vaults = Array.from(new Set(items.map((e) => e.vault_name ?? e.vault_id).filter((v): v is string => !!v)));
  const filtered = items.filter(
    (e) =>
      (stateFilter === "all" || e.state === stateFilter) &&
      (!vaultFilter || (e.vault_name ?? e.vault_id) === vaultFilter) &&
      (!qNorm ||
        e.source_name.toLowerCase().includes(qNorm) ||
        e.files.some((f) => f.path.toLowerCase().includes(qNorm))),
  );
  const serverPaged = !hasClientFilter && items.length <= PAGE;
  const visible = serverPaged ? filtered : filtered.slice(page * PAGE, (page + 1) * PAGE);
  const link = useJobLink({
    b, go, focusJobId, clearFocusJob, page, setPage, pageSize: PAGE, states: HISTORY_STATES,
    ready: loadedPage === page && !hasClientFilter && !loading,
    failed: !!loadError, found: visible.some((entry) => entry.job_id === focusJobId),
    select: setOpen, reload: load,
  });
  if (link.notice) return <div className="history-screen">{link.notice}</div>;
  const hasNext = serverPaged ? items.length >= PAGE : (page + 1) * PAGE < filtered.length;

  return (
    <div className="history-screen" data-tour="history">
      <Panel
        plain
        title={t("history.writes")}
        help="annulation"
        actions={
          <div className="toolbar-right">
            <UndoWindow busy={busy} undo={undo} />
            <button className="btn btn-sm btn-ghost" onClick={load}>
              <Icon name="refresh" size={14} />
              {t("common.refresh")}
            </button>
          </div>
        }
      >
        <div className="toolbar history-filters">
          <input
            type="search"
            className="input-sm"
            placeholder={t("history.filterFile")}
            aria-label={t("history.filterFileLabel")}
            value={searchQ}
            onChange={(e) => {
              setSearchQ(e.target.value);
              setPage(0);
            }}
          />
          <div className="chips" role="tablist" onKeyDown={navigateTabs} aria-label={t("history.filterState")}>
            {(
              [
                ["all", t("common.all")],
                ["applied", t("history.applied")],
                ["failed", t("history.failed")],
                ["skipped", t("history.skipped")],
                ["cancelled", t("history.undone")],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                tabIndex={stateFilter === id ? 0 : -1} aria-selected={stateFilter === id}
                className={`chip ${stateFilter === id ? "on" : ""}`}
                onClick={() => {
                  setStateFilter(id);
                  setPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {vaults.length > 1 && (
            <select
              aria-label={t("history.filterVault")}
              value={vaultFilter}
              onChange={(e) => {
                setVaultFilter(e.target.value);
                setPage(0);
              }}
            >
              <option value="">{t("search.allVaults")}</option>
              {vaults.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
          )}
        </div>
        {loadError && <div className="callout warn" role="alert"><p>{loadError}</p><button className="btn btn-sm" onClick={load}>{t("common.retry")}</button></div>}
        {loading && items.length === 0 ? <LoadingBlock label={t("history.loading")} rows={3} /> : visible.length === 0 ? (
          items.length === 0 ? (
            <Empty kind="history" go={go} />
          ) : (
            <Empty>{t("history.noMatch")}</Empty>
          )
        ) : (
          <>
            <ul className="hist">
              {visible.map((e) => {
                const distinctVaults = new Set(e.files.map((f) => f.vault).filter(Boolean));
                const multiVault = distinctVaults.size > 1;
                return (
                  <li key={e.job_id} className={open === e.job_id ? "open" : ""}>
                    <button className="hist-row" ref={focusJobId === e.job_id ? link.anchor : undefined} aria-expanded={open === e.job_id} onClick={() => setOpen(open === e.job_id ? null : e.job_id)}>
                      <Icon name="chevron" size={13} className="chev" />
                      <span data-i18n-data className="hist-name" title={e.source_name}>
                        {e.source_name}
                      </span>
                      <span className={`tag tag-${e.state}`}>{t(STATE_LABEL[e.state])}</span>
                      <span className="hist-vault">{e.vault_name ?? e.vault_id ?? "—"}</span>
                      <span className="hist-files">{filesSummary(e, t)}</span>
                      <time className="hist-date" dateTime={e.updated_at}>{fmtDate(e.updated_at, locale)}</time>
                    </button>
                    {open === e.job_id && (
                      <div className="hist-body">
                        <div className="row hist-actions">
                          {e.state === "applied" && e.files.some((f) => !f.reverted) && (
                            <button disabled={busy} className="btn btn-sm" onClick={() => undo(e.job_id)}>
                              {t("history.undoThese")}
                            </button>
                          )}
                          {!isPurged(e) &&
                            (confirmPurge === e.job_id ? (
                              <span className="row" role="alertdialog" aria-label={t("history.confirmPurge")}>
                                <span className="muted">{t("history.purgeHint")}</span>
                                <button disabled={busy} className="btn btn-sm btn-danger" onClick={() => purge(e.job_id)}>
                                  {t("history.confirm")}
                                </button>
                                <button className="btn btn-sm" onClick={() => setConfirmPurge(null)}>
                                  {t("common.cancel")}
                                </button>
                              </span>
                            ) : (
                              <button disabled={busy} className="btn btn-sm btn-ghost danger-text" onClick={() => setConfirmPurge(e.job_id)}>
                                {t("history.purge")}
                              </button>
                            ))}
                        </div>
                        {!isPurged(e) && e.files.length > 0 && <p className="hint">{t("history.archiveHint")}</p>}
                        {e.last_error && <p className="empty">{e.last_error}</p>}
                        <ul className="list">
                          {e.files.map((f) => {
                            const fileVault = f.vault || e.vault_id || "";
                            const showVaultBadge = multiVault || (!!f.vault && f.vault !== e.vault_id);
                            return (
                              <li key={`${f.vault}::${f.path}`} className="hist-file-row">
                                <button className="hist-file-btn" onClick={() => setSel({ job: e.job_id, path: f.path, vault: fileVault })}>
                                  <span className="tag">{t(KIND_LABEL[f.kind])}</span>
                                  {showVaultBadge && <span className="tag">{f.vault_name ?? f.vault}</span>}
                                  <span>{f.path}</span>
                                  {f.reverted && <span className="tag">{t("history.revertedTag")}</span>}
                                </button>
                                {canOpen(f) && fileVault && f.path.endsWith(".md") && (
                                  <button
                                    className="btn btn-sm"
                                    onClick={() => setPreviewNote({ vault: fileVault, path: f.path })}
                                  >
                                    {t("search.preview")}
                                  </button>
                                )}
                                <button className="btn btn-sm" disabled={!canOpen(f)} onClick={() => openInObsidian(e.job_id, f.path, fileVault)}>
                                  {t("search.openObsidian")}
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                        {sel && sel.job === e.job_id && diff && <HistoryDiffView path={sel.path} diff={diff} />}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            <Pager
              page={page}
              pageSize={PAGE}
              count={visible.length}
              total={!serverPaged ? filtered.length : undefined}
              hasNext={hasNext}
              onPage={setPage}
              label={t("history.pagination")}
            />
          </>
        )}
      </Panel>
      <NoteDrawer note={previewNote} onClose={() => setPreviewNote(null)} onNavigate={setPreviewNote} />
    </div>
  );
}

/** Compare l’écriture à l’état actuel sans confondre suppression et modification. */
function HistoryDiffView({ path, diff }: { path: string; diff: HistoryDiff }) {
  const { t } = useT();
  const isDeleted = diff.after === null;
  return (
    <div className="diff" role="region" aria-label={t("history.diffFor", { path })}>
      {isDeleted ? (
        <p className="empty" role="status">
          {t("history.deletedSince")}
        </p>
      ) : diff.changed_since ? (
        <p className="empty" role="status">
          {t("history.modifiedSince")}
        </p>
      ) : (
        <p className="hint" >
          {t("history.compare")}
        </p>
      )}
      <DiffRows before={diff.before ?? ""} after={diff.after ?? ""} />
    </div>
  );
}
