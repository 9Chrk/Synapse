import { navigateTabs } from "../../components/tabs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ScreenProps } from "../../nav";
import { Help } from "../../components/Help";
import type { BatchReviewReport, Job, OpPreview, ProfileJson, ReviewAction, WritePlan } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, LoadingBlock, Panel, Pre } from "../../components/ui";
import { MarkdownView } from "../../components/MarkdownView";
import { undoFeedback } from "../history/model";
import { ReviewDiffBlock } from "./DiffRows";
import { ReviewAgreement, runReviewCommand, runReviewCommands } from "./ReviewAgreement";
import "./review.css";
import { useT, type TFn } from "../../i18n";

type WriteOp = WritePlan["ops"][number];

interface OpEdit {
  title?: string;
  folder?: string;
  tags?: string;
  body?: string;
}

type ViewTab = "diff" | "preview" | "edit";

type ReviewLoad =
  | { key: string; preview: OpPreview[]; plan: WritePlan; prompt: string | null; revision: string }
  | { key: string; error: string };

function errorText(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof (err as { message: unknown }).message === "string") {
    return (err as { message: string }).message;
  }
  return String(err);
}

function isRevisionConflict(err: unknown): boolean {
  if (err && typeof err === "object" && "code" in err) {
    const code = String((err as { code: unknown }).code).toLowerCase();
    if (code === "conflict" || code === "revision_conflict") return true;
  }
  return /conflit|conflict|révision|revision|a changé|rouvrir|obsolète|stale/i.test(errorText(err));
}

function sanitizeSlug(title: string): string {
  return title.replace(/[\\/:*?"<>|#^[\]]/g, " ").replace(/\s+/g, " ").trim();
}

function fmValue(fm: [string, string][], key: string): string {
  return fm.find(([k]) => k === key)?.[1] ?? "";
}

/** Libellé traduit de l'origine d'un job (filtre « origine »). */
function originLabel(kind: Job["source"]["origin"]["kind"], t: TFn): string {
  switch (kind) {
    case "drop":
      return t("review.originDrop");
    case "watcher":
      return t("review.originWatcher");
    case "cli":
      return "CLI";
    case "hook":
      return "Hook";
  }
}

/** Revue des WritePlan : filtres, sélection par lots, diff temps réel, édition complète et triage clavier. */
export function Review({ go, focusJobId, clearFocusJob, active = true }: ScreenProps) {
  const { t } = useT();
  const { b, jobs, lastSyncedAt, toast, refresh } = useSy();
  const [profile, setProfile] = useState<ProfileJson | null>(null);
  const [fetchedPending, setFetchedPending] = useState<Job[] | null>(null);
  const [listReload, setListReload] = useState(0);
  const [vaultFilter, setVaultFilter] = useState("");
  const [originFilter, setOriginFilter] = useState("");
  const [sel, setSel] = useState<string | null>(focusJobId ?? null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [loaded, setLoaded] = useState<ReviewLoad | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [conflictError, setConflictError] = useState<{ jobId: string; message: string } | null>(null);
  const [lastAppliedJobId, setLastAppliedJobId] = useState<string | null>(null);
  const [showPrompt, setShowPrompt] = useState(false);
  const [tab, setTab] = useState<ViewTab>("diff");
  const [edits, setEdits] = useState<Record<number, OpEdit>>({});
  const [editedPreview, setEditedPreview] = useState<{ key: string; preview: OpPreview[] } | null>(null);
  const [validationError, setValidationError] = useState<{ key: string; message: string } | null>(null);
  const [validating, setValidating] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const decisionLock = useRef(false);

  const hasByStates = typeof b?.listJobsByStates === "function";

  useEffect(() => {
    if (!b || !hasByStates) return;
    let cancelled = false;
    b.listJobsByStates(["needs_review"], 200, 0)
      .then((list) => {
        if (!cancelled) setFetchedPending(list);
      })
      .catch((err) => {
        if (!cancelled) toast(errorText(err), "error");
      });
    return () => {
      cancelled = true;
    };
  }, [b, hasByStates, lastSyncedAt, listReload, toast]);

  useEffect(() => {
    if (!b || !hasByStates || typeof b.onEvent !== "function") return;
    let un: (() => void) | undefined;
    let cancelled = false;
    b.onEvent((e) => {
      if (e.type === "job_updated") {
        setListReload((n) => n + 1);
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

  const pending = useMemo(
    () => (hasByStates && fetchedPending !== null ? fetchedPending : jobs.filter((j) => j.state === "needs_review")),
    [hasByStates, fetchedPending, jobs],
  );

  const vaultOptions = useMemo(
    () => Array.from(new Set(pending.map((j) => j.vault).filter((v): v is string => Boolean(v)))).sort(),
    [pending],
  );

  const originOptions = useMemo(
    () => Array.from(new Set(pending.map((j) => j.source.origin.kind))).sort(),
    [pending],
  );

  const filteredPending = useMemo(
    () =>
      pending.filter(
        (j) => (!vaultFilter || j.vault === vaultFilter) && (!originFilter || j.source.origin.kind === originFilter),
      ),
    [pending, vaultFilter, originFilter],
  );

  const visibleSelectedIds = useMemo(
    () => filteredPending.filter((j) => selectedIds.has(j.id)).map((j) => j.id),
    [filteredPending, selectedIds],
  );

  useEffect(() => {
    if (!b) return;
    b.profileJson().then(setProfile).catch(() => {});
  }, [b]);

  useEffect(() => {
    if (focusJobId && pending.some((j) => j.id === focusJobId)) {
      setSel(focusJobId);
      setVaultFilter("");
      setOriginFilter("");
      clearFocusJob?.();
    }
  }, [focusJobId, pending, clearFocusJob]);

  const current = (sel && filteredPending.some((j) => j.id === sel) ? sel : null) ?? filteredPending[0]?.id ?? null;
  const currentJob = filteredPending.find((j) => j.id === current) ?? null;
  const reviewKey = JSON.stringify([current, currentJob?.updated_at, currentJob?.last_error, loadAttempt]);
  const selectedLoad = loaded?.key === reviewKey ? loaded : null;
  const loadError = selectedLoad && "error" in selectedLoad ? selectedLoad.error : null;
  const preview = selectedLoad && "preview" in selectedLoad ? selectedLoad : null;
  const pv = preview?.preview ?? [];
  const prompt = preview?.prompt ?? null;
  const plan = preview?.plan ?? null;

  const allowedFolders = useMemo(() => {
    if (!plan || !profile) return [];
    const v = profile.vaults.find((x) => x.id === plan.vault);
    if (!v) return [];
    const set = new Set<string>([v.inbox_dir, ...Object.keys(v.folders ?? {})]);
    return Array.from(set).filter(Boolean).sort();
  }, [plan, profile]);

  useEffect(() => {
    if (!b || !current) return;
    let cancelled = false;
    setLoaded(null);
    setConflictError(null);
    setShowPrompt(false);
    setEdits({});
    setEditedPreview(null);
    setValidationError(null);
    setValidating(false);
    setTab("diff");
    b.reviewSnapshot(current)
      .then(([preview, plan, prompt, revision]) => {
        if (cancelled) return;
        setLoaded(plan?.job_id === current
          ? { key: reviewKey, preview, plan, prompt, revision }
          : { key: reviewKey, error: t("review.planNotFound") });
      })
      .catch((error) => {
        if (!cancelled) setLoaded({ key: reviewKey, error: errorText(error) });
      });
    return () => { cancelled = true; };
  }, [b, current, reviewKey]);

  const hasEdits = Object.keys(edits).length > 0;
  const editKey = JSON.stringify([reviewKey, edits]);

  const currentEditedPlan = useMemo<WritePlan | undefined>(() => {
    if (!plan || !hasEdits) return undefined;
    const ops: WriteOp[] = plan.ops.map((o, idx) => {
      const ed = edits[idx];
      if (!ed) return o;
      if (o.op === "create_note") {
        const curDir = o.path.includes("/") ? o.path.split("/").slice(0, -1).join("/") : "";
        const curFile = o.path.split("/").pop() ?? "note.md";
        const dir = (ed.folder ?? curDir).replace(/\/+$/, "");
        const title = ed.title !== undefined ? ed.title.trim() : fmValue(o.frontmatter, "title");
        const nextFile = ed.title !== undefined ? (title ? `${sanitizeSlug(title) || "note"}.md` : ".md") : curFile;
        const path = dir ? `${dir}/${nextFile}` : nextFile;
        let fm = o.frontmatter.map(([k, v]) => {
          if (k === "title" && ed.title !== undefined) return [k, title] as [string, string];
          if (k === "tags" && ed.tags !== undefined) {
            const list = ed.tags
              .split(",")
              .map((t) => t.trim().replace(/^#/, ""))
              .filter(Boolean);
            return [k, `[${list.join(", ")}]`] as [string, string];
          }
          return [k, v] as [string, string];
        });
        if (ed.title !== undefined && !fm.some(([k]) => k === "title")) {
          fm = [["title", title], ...fm];
        }
        if (ed.tags !== undefined && !fm.some(([k]) => k === "tags")) {
          const list = ed.tags
            .split(",")
            .map((t) => t.trim().replace(/^#/, ""))
            .filter(Boolean);
          if (list.length) fm = [...fm, ["tags", `[${list.join(", ")}]`]];
        }
        return { ...o, path, frontmatter: fm, body: ed.body !== undefined ? ed.body : o.body };
      }
      if (o.op === "append_section" && ed.body !== undefined) {
        return { ...o, body: ed.body };
      }
      if (o.op === "append_bullet" && ed.body !== undefined) {
        return { ...o, bullet: ed.body };
      }
      return o;
    });
    return { ...plan, ops };
  }, [plan, edits, hasEdits]);

  const editedPlan = useCallback(() => currentEditedPlan, [currentEditedPlan]);

  useEffect(() => {
    if (!hasEdits || !current || !currentEditedPlan || typeof b?.previewEdited !== "function") {
      setValidating(false);
      setValidationError(null);
      setEditedPreview(null);
      return;
    }
    let cancelled = false;
    setValidating(true);
    const timer = window.setTimeout(() => {
      b.previewEdited(current, currentEditedPlan)
        .then((nextPv) => {
          if (cancelled) return;
          setEditedPreview({ key: editKey, preview: nextPv });
          setValidationError(null);
          setValidating(false);
        })
        .catch((err) => {
          if (cancelled) return;
          setEditedPreview(null);
          setValidationError({ key: editKey, message: errorText(err) });
          setValidating(false);
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [b, current, currentEditedPlan, editKey, hasEdits]);

  const hasRustPreview = hasEdits && editedPreview?.key === editKey;
  const effectivePv = hasRustPreview ? editedPreview.preview : pv;
  const activeValidationError = hasEdits && validationError?.key === editKey ? validationError.message : null;
  const isValidatingEdits = hasEdits && typeof b?.previewEdited === "function" && validating;
  const canApprove = Boolean(preview) && !isValidatingEdits && !activeValidationError;

  const runUndo = useCallback(
    async (undoJobId: string, clearLast: boolean) => {
      if (!b || typeof b.undoJob !== "function") return;
      try {
        const report = await b.undoJob(undoJobId);
        const fb = undoFeedback(report);
        toast(fb.text, fb.level === "ok" ? "info" : fb.level);
        if (clearLast && report.reverted > 0) {
          setLastAppliedJobId(null);
        }
        setListReload((n) => n + 1);
        void refresh();
      } catch (err) {
        toast(errorText(err), "error");
      }
    },
    [b, refresh, toast],
  );

  const act = useCallback(
    async (f: () => Promise<unknown>, msg: string, undoJobId?: string) => {
      if (!current || decisionLock.current || batchBusy) return;
      decisionLock.current = true;
      setDecisionBusy(true);
      try {
        if (!await runReviewCommand(current, f)) return;
        setConflictError(null);
        if (undoJobId) setLastAppliedJobId(undoJobId);
        toast(
          msg,
          "ok",
          undoJobId && b
            ? {
                label: t("common.cancel"),
                run: () => {
                  void runUndo(undoJobId, true);
                },
              }
            : undefined,
          undoJobId,
        );
        setSel(null);
        setListReload((n) => n + 1);
        void refresh();
      } catch (e) {
        const message = errorText(e);
        if (isRevisionConflict(e) && current) {
          setConflictError({ jobId: current, message });
          toast(message, "warn", {
            label: t("review.reloadPlan"),
            run: () => setLoadAttempt((n) => n + 1),
          });
        } else {
          toast(message, "error");
        }
      }
      finally { decisionLock.current = false; setDecisionBusy(false); }
    },
    [b, current, refresh, runUndo, toast, batchBusy, t],
  );

  const approveHighConfidence = async () => {
    if (!b || batchBusy || decisionLock.current) return;
    decisionLock.current = true;
    setBatchBusy(true);
    let applied = 0;
    let belowThreshold = 0;
    let conflicts = 0;
    let errors = 0;
    const batch = filteredPending.slice();
    try {
      for (const j of batch) {
        let snapshot: Awaited<ReturnType<typeof b.reviewSnapshot>>;
        try {
          snapshot = await b.reviewSnapshot(j.id);
        } catch {
          errors++;
          continue;
        }
        if (snapshot[1].confidence < 0.85) {
          belowThreshold++;
          continue;
        }
        try {
          const completed = await runReviewCommand(j.id, () => b.approve(j.id, undefined, snapshot[3]));
          if (!completed) continue;
          applied++;
          setLastAppliedJobId(j.id);
        } catch (err) {
          if (isRevisionConflict(err)) conflicts++;
          else errors++;
        }
      }

      const parts: string[] = [];
      if (applied > 0) parts.push(t("review.bulkApplied", { applied }));
      if (belowThreshold > 0) parts.push(t("review.bulkBelow", { belowThreshold }));
      if (conflicts > 0) parts.push(t("review.bulkConflicts", { conflicts }));
      if (errors > 0) parts.push(t("review.errorCount", { count: errors }));

      if (applied === 0 && conflicts === 0 && errors === 0) {
        toast(t("review.noHighConfidence"), "info");
      } else {
        const level = errors > 0 && applied === 0 ? "error" : conflicts > 0 || errors > 0 ? "warn" : "ok";
        toast(parts.join(" · "), level);
      }
      setSel(null);
    } finally {
      setListReload((n) => n + 1);
      void refresh();
      decisionLock.current = false;
      setBatchBusy(false);
    }
  };

  const runBatch = async (action: ReviewAction) => {
    if (!b || batchBusy || decisionLock.current || visibleSelectedIds.length === 0) return;
    decisionLock.current = true;
    setBatchBusy(true);
    const targets = visibleSelectedIds.slice();
    try {
      let report: BatchReviewReport;
      if (typeof b.batchReview === "function") {
        let result: BatchReviewReport = { succeeded: [], conflicts: [], errors: [] };
        await runReviewCommands(targets, async () => { result = await b.batchReview(targets, action); });
        report = result;
      } else {
        report = { succeeded: [], conflicts: [], errors: [] };
        for (const id of targets) {
          try {
            const completed = await runReviewCommand(id, async () => {
              const [, latest, , revision] = await b.reviewSnapshot(id);
              if (latest.job_id !== id) throw new Error(t("review.planNotFound"));
              if (action === "approve") await b.approve(id, undefined, revision);
              else if (action === "send_to_inbox") await b.sendToInbox(id, revision);
              else await b.reject(id);
            });
            if (completed) report.succeeded.push(id);
          } catch (err) {
            if (isRevisionConflict(err)) report.conflicts.push(id);
            else report.errors.push({ job_id: id, reason: errorText(err) });
          }
        }
      }

      const succeededSet = new Set(report.succeeded);
      if (succeededSet.size > 0) {
        setSelectedIds((prev) => {
          const next = new Set(prev);
          for (const id of succeededSet) next.delete(id);
          return next;
        });
        if (action === "approve" || action === "send_to_inbox") {
          setLastAppliedJobId(report.succeeded[report.succeeded.length - 1]);
        }
      }

      const actionWord = action === "approve" ? t("review.wordApproved") : action === "send_to_inbox" ? t("review.wordInboxed") : t("review.wordRejected");
      const parts: string[] = [];
      if (report.succeeded.length > 0) parts.push(t("review.resultCount", { count: report.succeeded.length, action: actionWord }));
      if (report.conflicts.length > 0) parts.push(t("review.bulkConflicts", { conflicts: report.conflicts.length }));
      if (report.errors.length > 0) parts.push(t("review.errorCount", { count: report.errors.length }));
      const level =
        report.succeeded.length === 0 && report.errors.length > 0
          ? "error"
          : report.conflicts.length > 0 || report.errors.length > 0
            ? "warn"
            : "ok";
      toast(parts.join(" · ") || t("review.noneProcessed"), parts.length ? level : "info");
      if (current && succeededSet.has(current)) setSel(null);
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setListReload((n) => n + 1);
      void refresh();
      decisionLock.current = false;
      setBatchBusy(false);
    }
  };

  const toggleSelection = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Raccourcis clavier de triage : J/K navigation, A accepter, I inbox, R rejeter, E éditer, U annuler.
  useEffect(() => {
    if (!active || !b || (!current && !lastAppliedJobId)) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || document.querySelector('[aria-modal="true"]')) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (e.repeat && !["j", "k"].includes(key)) return;
      if (key === "u" && lastAppliedJobId && typeof b.undoJob === "function") {
        e.preventDefault();
        void runUndo(lastAppliedJobId, true);
        return;
      }
      if (!current) return;
      const idx = filteredPending.findIndex((j) => j.id === current);
      if (key === "j" && idx >= 0 && idx < filteredPending.length - 1) {
        e.preventDefault();
        setSel(filteredPending[idx + 1].id);
      } else if (key === "k" && idx > 0) {
        e.preventDefault();
        setSel(filteredPending[idx - 1].id);
      } else if (key === "a" && preview && canApprove) {
        e.preventDefault();
        void act(() => b.approve(current, editedPlan(), preview.revision), t("review.applied"), current);
      } else if (key === "i" && preview) {
        e.preventDefault();
        void act(() => b.sendToInbox(current, preview.revision), t("review.inboxed"), current);
      } else if (key === "r") {
        e.preventDefault();
        void act(() => b.reject(current), t("review.rejected"));
      } else if (key === "e" && plan) {
        e.preventDefault();
        setTab((t) => (t === "edit" ? "preview" : "edit"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, current, b, filteredPending, act, editedPlan, plan, preview, canApprove, lastAppliedJobId, runUndo]);

  const setEdit = (idx: number, patch: Partial<OpEdit>) =>
    setEdits((prev) => ({ ...prev, [idx]: { ...prev[idx], ...patch } }));

  if (pending.length === 0)
    return (
      <Panel title={t("review.pending")} help="revue">
        <Empty kind="review" go={go} />
      </Panel>
    );

  const activeConflict = conflictError && conflictError.jobId === current ? conflictError.message : null;

  return (
    <div className="review">
      <Panel
        title={t("review.pendingCount", { v0: filteredPending.length, v1: filteredPending.length !== pending.length ? ` / ${pending.length}` : "" })}
        help="revue"
        actions={
          filteredPending.length > 1 && (
            <button
              className="btn btn-sm"
              disabled={batchBusy || decisionBusy}
              onClick={approveHighConfidence}
              title={t("review.autoApplyTitle")}
            >
              {batchBusy ? t("review.applying") : t("review.applyHighConfidence")}
            </button>
          )
        }
      >
        {(vaultOptions.length > 0 || originOptions.length > 0) && (
          <div className="review-filters">
            <select aria-label={t("review.filterVault")} value={vaultFilter} onChange={(e) => setVaultFilter(e.target.value)}>
              <option value="">{t("review.allVaults")}</option>
              {vaultOptions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <select aria-label={t("review.filterOrigin")} value={originFilter} onChange={(e) => setOriginFilter(e.target.value)}>
              <option value="">{t("review.allOrigins")}</option>
              {originOptions.map((o) => (
                <option key={o} value={o}>
                  {originLabel(o, t)}
                </option>
              ))}
            </select>
          </div>
        )}
        {filteredPending.length > 0 && (
          <div className="review-select-bar">
            <span>{visibleSelectedIds.length > 0 ? t("review.selectedCount", { v0: visibleSelectedIds.length }) : t("review.multiSelect")}</span>
            <div className="row">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSelectedIds(new Set(filteredPending.map((j) => j.id)))}
                disabled={visibleSelectedIds.length === filteredPending.length}
              >
                {t("review.selectAll")}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setSelectedIds(new Set())}
                disabled={visibleSelectedIds.length === 0}
              >
                {t("common.none")}
              </button>
            </div>
          </div>
        )}
        {filteredPending.length === 0 ? (
          <div className="callout" >
            <p>{t("review.noMatch")}</p>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setVaultFilter("");
                setOriginFilter("");
              }}
            >
              {t("review.resetFilters")}
            </button>
          </div>
        ) : (
          <ul className="list">
            {filteredPending.map((j) => (
              <li
                key={j.id}
                className={`review-item-row ${j.id === current ? "sel" : ""}`}
                onClick={() => setSel(j.id)}
              >
                <input
                  type="checkbox"
                  aria-label={t("review.selectItem", { name: j.source.name })}
                  checked={selectedIds.has(j.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => toggleSelection(j.id)}
                />
                <button type="button" className="review-item-label" aria-pressed={j.id === current} title={j.source.name} onClick={() => setSel(j.id)} data-i18n-data>{j.source.name}</button>
                {j.vault && <span className="review-item-meta">{j.vault}</span>}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel
        title={t("review.writePlan")}
        help="plan"
        actions={
          current && (
            <div className="segmented" role="tablist" onKeyDown={navigateTabs} aria-label={t("review.viewMode")}>
              {(
                [
                  ["preview", t("review.preview")],
                  ["diff", "Diff"],
                  ["edit", hasEdits ? t("review.editDirty") : t("review.edit")],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  role="tab"
                  tabIndex={tab === id ? 0 : -1} aria-selected={tab === id}
                  disabled={!plan}
                  className={tab === id ? "on" : ""}
                  onClick={() => setTab(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )
        }
      >
        {visibleSelectedIds.length > 0 && (
          <div className="review-bulk" role="region" aria-label={t("review.bulkRegion")}>
            <span>
              <b>{visibleSelectedIds.length}</b> {t("review.plansSelected")} <Help term="revue-lot" />
            </span>
            <div className="review-bulk-actions">
              <button type="button" className="btn btn-sm btn-primary" disabled={batchBusy || decisionBusy} onClick={() => void runBatch("approve")}>
                {t("review.approveSelection")}
              </button>
              <button type="button" className="btn btn-sm" disabled={batchBusy || decisionBusy} onClick={() => void runBatch("send_to_inbox")}>
                {t("review.selectionToInbox")}
              </button>
              <button type="button" className="btn btn-sm btn-danger" disabled={batchBusy || decisionBusy} onClick={() => void runBatch("reject")}>
                {t("review.rejectSelection")}
              </button>
              <button type="button" className="btn btn-sm" disabled={batchBusy || decisionBusy} onClick={() => setSelectedIds(new Set())}>
                {t("review.clear")}
              </button>
            </div>
          </div>
        )}
        {current && <ReviewAgreement vault={currentJob?.vault ?? undefined} name={currentJob?.source.name ?? current} previews={effectivePv}
          disabled={!preview} canApprove={canApprove} busy={decisionBusy || batchBusy} edited={hasEdits}
          approve={() => { if (preview && canApprove) void act(() => b!.approve(current, editedPlan(), preview.revision), t("review.applied"), current); }}
          reject={() => { void act(() => b!.reject(current), t("review.rejected")); }}
          inbox={() => { if (preview) void act(() => b!.sendToInbox(current, preview.revision), t("review.inboxed"), current); }} />}
        {current && !selectedLoad && <LoadingBlock label={t("review.loadingPlan")} rows={2} />}
        {loadError && (
          <div className="callout warn" role="alert">
            <p>{loadError}</p>
            <button type="button" className="btn btn-sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>{t("common.retry")}</button>
          </div>
        )}
        {activeConflict && (
          <div className="callout warn" role="alert">
            <p>{t("review.conflict")} {activeConflict}</p>
            <button type="button" className="btn btn-sm" onClick={() => setLoadAttempt((attempt) => attempt + 1)}>
              {t("review.reloadPlan")}
            </button>
          </div>
        )}
        {activeValidationError && (
          <div className="callout warn" role="alert">
            <p>{t("review.editValidation")} {activeValidationError}</p>
          </div>
        )}
        {currentJob?.last_error && (
          <p className="callout warn" role="alert">
            {currentJob.last_error}
          </p>
        )}
        {plan && (
          <p className="meta">
            {t("review.confidence")} <b>{Math.round(plan.confidence * 100)} %</b> — <span data-i18n-data>{plan.rationale}</span>
          </p>
        )}
        {effectivePv.map((p, i) => {
          const opLabel: Record<string, string> = {
            create_note: t("review.opCreate"),
            append_bullet: t("review.opBullet"),
            append_section: t("review.opSection"),
            add_link: t("review.opLink"),
            move_to_inbox: t("review.sendInbox"),
            replace_marked_block: t("review.opBlock"),
            prune_bullets: t("review.opMerge"),
            archive_section: t("review.opArchive"),
          };
          const op = plan?.ops[i];
          const ed = edits[i] ?? {};
          const previewContent = hasRustPreview
            ? p.after
            : op?.op === "create_note" && (ed.body !== undefined || ed.title !== undefined || ed.tags !== undefined)
              ? `---\ntitle: ${ed.title ?? fmValue(op.frontmatter, "title")}\ntags: [${(ed.tags ?? fmValue(op.frontmatter, "tags").replace(/^\[|\]$/g, ""))}]\n---\n${ed.body ?? op.body}`
              : op?.op === "append_section" && ed.body !== undefined
                ? `## ${op.heading}\n\n${ed.body}`
                : op?.op === "append_bullet" && ed.body !== undefined
                  ? `## ${op.section}\n- ${ed.body}`
                  : p.after;

          const displayPath = hasRustPreview
            ? p.path
            : op?.op === "create_note" && (ed.folder !== undefined || ed.title !== undefined)
              ? `${(ed.folder ?? (op.path.includes("/") ? op.path.split("/").slice(0, -1).join("/") : "")).replace(/\/+$/, "")}/${ed.title !== undefined ? `${sanitizeSlug(ed.title) || "note"}.md` : op.path.split("/").pop()}`
              : p.path;

          return (
            <div key={i} className="op">
              <div className="op-head">
                <span className="tag">{opLabel[p.op] ?? p.op}</span>{" "}
                <span className="path">{displayPath}</span>
              </div>

              {tab === "preview" && (
                <div className="op-preview">
                  <MarkdownView content={previewContent} />
                </div>
              )}

              {tab === "diff" && <ReviewDiffBlock path={displayPath} before={p.before ?? ""} after={previewContent} />}

              {tab === "edit" && op && (
                <div className="op-editor">
                  {op.op === "create_note" && (
                    <>
                      <div className="review-editor-fields">
                        <label >
                          <span className="muted">{t("review.title")}</span>
                          <input
                            value={ed.title ?? fmValue(op.frontmatter, "title")}
                            onChange={(e) => setEdit(i, { title: e.target.value })}
                          />
                        </label>
                        {allowedFolders.length > 0 && (
                          <label >
                            <span className="muted">{t("review.targetFolder")}</span>
                            <select
                              value={ed.folder ?? (op.path.includes("/") ? op.path.split("/").slice(0, -1).join("/") : "")}
                              onChange={(e) => setEdit(i, { folder: e.target.value })}
                            >
                              {allowedFolders.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                      </div>
                      <label>
                        <span className="muted">{t("review.tags")}</span>
                        <input
                          value={ed.tags ?? fmValue(op.frontmatter, "tags").replace(/^\[|\]$/g, "")}
                          onChange={(e) => setEdit(i, { tags: e.target.value })}
                          placeholder={t("review.tagsPlaceholder")}
                        />
                      </label>
                      <label>
                        <span className="muted">{t("review.markdown")}</span>
                        <textarea
                          rows={12}
                          value={ed.body ?? op.body}
                          onChange={(e) => setEdit(i, { body: e.target.value })}
                        />
                      </label>
                    </>
                  )}
                  {op.op === "append_section" && (
                    <label>
                      <span className="muted">{t("review.sectionContent", { heading: op.heading })}</span>
                      <textarea
                        rows={8}
                        value={ed.body ?? op.body}
                        onChange={(e) => setEdit(i, { body: e.target.value })}
                      />
                    </label>
                  )}
                  {op.op === "append_bullet" && (
                    <label>
                      <span className="muted">{t("review.bulletUnder", { section: op.section })}</span>
                      <input
                        value={ed.body ?? op.bullet}
                        onChange={(e) => setEdit(i, { body: e.target.value })}
                      />
                    </label>
                  )}
                  {op.op !== "create_note" && op.op !== "append_section" && op.op !== "append_bullet" && (
                    <p className="hint">{t("review.opDirect", { op: opLabel[p.op] ?? p.op })}</p>
                  )}
                  <div className="review-live-diff">
                    <p className="muted" >
                      {t("review.liveDiff")} {isValidatingEdits ? t("review.validating") : ""}
                    </p>
                    <ReviewDiffBlock path={displayPath} before={p.before ?? ""} after={previewContent} />
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {prompt && (
          <div className="prompt-box">
            <button className="btn btn-sm" onClick={() => setShowPrompt((s) => !s)}>
              {t(showPrompt ? "review.hidePrompt" : "review.showPrompt")}
            </button>
            {showPrompt && <Pre text={prompt} />}
          </div>
        )}
      </Panel>
    </div>
  );
}
