import { navigateTabs } from "../../components/tabs";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ScreenProps } from "../../nav";
import { Pager } from "../../components/Pager";
import { useJobLink } from "../../components/useJobLink";
import { REVIEW_PAGE, REVIEW_STATES, usePendingJobs } from "./usePendingJobs";
import { Help } from "../../components/Help";
import type { BatchReviewReport, EditedReview, OpPreview, ProfileJson, ReviewAction, WritePlan, Job } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, LoadingBlock, Panel, Pre } from "../../components/ui";
import { MarkdownView } from "../../components/MarkdownView";
import { undoFeedback } from "../history/model";
import { ReviewDiffBlock } from "./DiffRows";
import { BatchConfirmation, type BatchIntent, type CheckedPlan } from "./BatchConfirmation";
import { ReviewAgreement, runReviewCommand, runReviewCommands } from "./ReviewAgreement";
import { decidePlan, errorText, isRevisionConflict } from "./decision";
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
  const { b, toast, refresh } = useSy();
  const [profile, setProfile] = useState<ProfileJson | null>(null);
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
  const [draft, setDraft] = useState<{ job: string; key: string; edits: Record<number, OpEdit> } | null>(null);
  const [editedPreview, setEditedPreview] = useState<(EditedReview & { key: string }) | null>(null);
  const [editAttempt, setEditAttempt] = useState(0);
  const [validationError, setValidationError] = useState<{ key: string; message: string } | null>(null);
  const [validating, setValidating] = useState(false);
  const [intent, setIntent] = useState<BatchIntent | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const decisionLock = useRef(false);

  const { page, setPage, hasNext, pending, reload, ready, failed } = usePendingJobs(focusJobId);
  useEffect(() => {
    setSelectedIds(new Set());
    setVaultFilter("");
    setOriginFilter("");
  }, [page, focusJobId]);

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

  const link = useJobLink({
    b, go, focusJobId, clearFocusJob, page, setPage, pageSize: REVIEW_PAGE, states: REVIEW_STATES,
    ready, failed, found: filteredPending.some((j) => j.id === focusJobId), reload, select: setSel,
  });
  // Un lien périmé ne doit jamais ouvrir ou valider le premier autre plan de la liste.
  const selected = focusJobId ?? sel;
  const current = link.notice || failed ? null :
    (selected && filteredPending.some((j) => j.id === selected) ? selected : null) ?? filteredPending[0]?.id ?? null;

  const currentJob = filteredPending.find((j) => j.id === current) ?? null;
  // Une notification de la file ne remplace jamais la révision sur laquelle on édite.
  const editing = draft?.job === current ? draft : null;
  const hasEdits = editing !== null;
  const edits = editing?.edits;
  const reviewKey = editing?.key ?? JSON.stringify([current, currentJob?.updated_at, currentJob?.last_error, loadAttempt]);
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

  const editKey = JSON.stringify([reviewKey, edits, editAttempt]);

  const currentEditedPlan = useMemo<WritePlan | undefined>(() => {
    if (!plan || !edits) return undefined;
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
  }, [plan, edits]);

  useEffect(() => {
    if (!hasEdits || !current || !preview || !currentEditedPlan || typeof b?.previewEdited !== "function") {
      setValidating(false);
      setValidationError(null);
      setEditedPreview(null);
      return;
    }
    let cancelled = false;
    setValidating(true);
    const timer = window.setTimeout(() => {
      b.previewEdited(current, currentEditedPlan, preview.revision)
        .then((next) => {
          if (cancelled) return;
          setEditedPreview({ key: editKey, ...next });
          setConflictError(null);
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
  }, [b, current, currentEditedPlan, editKey, hasEdits, preview]);

  const hasRustPreview = hasEdits && editedPreview?.key === editKey;
  const effectivePv = hasRustPreview ? editedPreview.preview : pv;
  const activeValidationError = hasEdits && validationError?.key === editKey ? validationError.message : null;
  const isValidatingEdits = hasEdits && typeof b?.previewEdited === "function" && validating;
  const canApprove = !!preview?.revision && (!hasEdits || (hasRustPreview && conflictError?.jobId !== current))
    && !isValidatingEdits && !activeValidationError;

  /** Une destination modifiée se relit sans effacer le titre et le texte du brouillon. */
  const reloadPlan = useCallback(() => {
    if (hasEdits) setEditAttempt((n) => n + 1);
    else setLoadAttempt((n) => n + 1);
  }, [hasEdits]);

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
        reload();
        void refresh();
      } catch (err) {
        toast(errorText(err), "error");
      }
    },
    [b, refresh, toast],
  );

  const act = useCallback(
    async (action: ReviewAction) => {
      if (!b || !current || !preview || decisionLock.current || batchBusy || (action === "approve" ? !canApprove : hasEdits)) return;
      const undoJobId = action === "reject" ? undefined : current;
      const msg = t(action === "approve" ? "review.applied" : action === "reject" ? "review.rejected" : "review.inboxed");
      const edited = currentEditedPlan && hasRustPreview ? { ...currentEditedPlan, base: editedPreview.base } : undefined;
      const decision = { id: current, action, revision: preview.revision, plan: edited };
      decisionLock.current = true;
      setDecisionBusy(true);
      try {
        if (!await runReviewCommand(current, () => decidePlan(b, decision, t))) {
          toast(t("review.busy"), "warn");
          return;
        }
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
        setDraft((d) => d?.job === current ? null : d);
        setSel(null);
      } catch (e) {
        const message = errorText(e);
        if (isRevisionConflict(e) && current) {
          setConflictError({ jobId: current, message });
          toast(message, "warn", {
            label: t("review.reloadPlan"),
            run: reloadPlan,
          });
        } else {
          toast(message, "error");
        }
      }
      finally {
        reload();
        void refresh();
        decisionLock.current = false;
        setDecisionBusy(false);
      }
    },
    [b, current, preview, currentEditedPlan, canApprove, hasEdits, hasRustPreview, editedPreview, reloadPlan, reload, refresh, runUndo, toast, batchBusy, t],
  );

  /** Sépare la vérification des plans de la décision, sans inclure les arrivées postérieures. */
  const requestBatch = (action: BatchIntent["action"]) => {
    if (!b || hasEdits || batchBusy || decisionLock.current) return;
    const targets = action === "threshold" ? filteredPending : filteredPending.filter((job) => selectedIds.has(job.id));
    if (targets.length) setIntent({
      action, targets, viewed: current && preview ? { id: current, revision: preview.revision } : undefined,
    });
  };

  /** Ne transmet que les révisions dont les noms et destinations figuraient dans le récapitulatif. */
  const runBatch = async (choice: BatchIntent["action"], plans: CheckedPlan[]) => {
    const eligible = plans.filter((item) => item.status === "ready");
    if (!b || batchBusy || decisionLock.current || !eligible.length) return;
    const action: ReviewAction = choice === "threshold" ? "approve" : choice;
    decisionLock.current = true;
    setBatchBusy(true);
    const targets = eligible.map((item) => item.id);
    const revisions = Object.fromEntries(eligible.map((item) => [item.id, item.revision]));
    try {
      let report: BatchReviewReport = { succeeded: [], conflicts: [], errors: [] };
      const ran = await runReviewCommands(targets, async () => {
        if (typeof b.batchReview === "function") {
          report = await b.batchReview(targets, action, revisions);
          return;
        }
        // Les moteurs minimaux utilisent les mêmes préconditions, plan par plan.
        for (const id of targets) {
          try {
            await decidePlan(b, { id, action, revision: revisions[id] }, t);
            report.succeeded.push(id);
          } catch (err) {
            if (isRevisionConflict(err)) report.conflicts.push(id);
            else report.errors.push({ job_id: id, reason: errorText(err) });
          }
        }
      });
      if (!ran) {
        toast(t("review.busy"), "warn");
        return;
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

      const count = report.succeeded.length;
      const below = plans.filter((item) => item.status === "below").length;
      const conflicts = report.conflicts.length + plans.filter((item) => item.status === "changed").length;
      const errors = report.errors.length + plans.filter((item) => item.status === "error").length;
      const parts: string[] = [];
      if (count) {
        const word = action === "approve" ? (count === 1 ? "review.approvedOne" : "review.approvedMany")
          : action === "send_to_inbox" ? (count === 1 ? "review.inboxOne" : "review.inboxMany")
          : (count === 1 ? "review.rejectedOne" : "review.rejectedMany");
        parts.push(t(word, { n: count }));
      }
      if (below) parts.push(t("review.bulkBelow", { belowThreshold: below }));
      if (conflicts) parts.push(t(conflicts === 1 ? "review.conflictOne" : "review.bulkConflicts", { n: conflicts }));
      if (errors) parts.push(t(errors === 1 ? "review.errorOne" : "review.errorCount", { n: errors }));
      const level = !count && errors ? "error" : conflicts || errors ? "warn" : "ok";

      toast(parts.join(" · ") || t("review.noneProcessed"), parts.length ? level : "info");
      if (current && succeededSet.has(current)) setSel(null);
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      reload();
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
    if (!active || !b || failed || link.notice || (!current && !lastAppliedJobId)) return;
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
      if (key === "j" && !hasEdits && idx >= 0 && idx < filteredPending.length - 1) {
        e.preventDefault();
        setSel(filteredPending[idx + 1].id);
      } else if (key === "k" && !hasEdits && idx > 0) {
        e.preventDefault();
        setSel(filteredPending[idx - 1].id);
      } else if (key === "a" && preview && canApprove) {
        e.preventDefault();
        void act("approve");
      } else if (key === "i" && preview) {
        e.preventDefault();
        void act("send_to_inbox");
      } else if (key === "r" && preview) {
        e.preventDefault();
        void act("reject");
      } else if (key === "e" && plan) {
        e.preventDefault();
        setTab((t) => (t === "edit" ? "preview" : "edit"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, current, b, failed, link.notice, filteredPending, act, plan, preview, canApprove, hasEdits, lastAppliedJobId, runUndo]);

  /** Épingle la sélection dès la première frappe, même si la file reçoit une nouvelle tête. */
  const setEdit = (idx: number, patch: Partial<OpEdit>) => {
    if (!current || decisionLock.current || batchBusy) return;
    setSel(current);
    setDraft((prev) => {
      const currentEdits = prev?.job === current ? prev.edits : {};
      return { job: current, key: reviewKey, edits: { ...currentEdits, [idx]: { ...currentEdits[idx], ...patch } } };
    });
  };

  if (link.notice || failed || !ready) return (
    <Panel title={t("review.pending")} help="revue">
      {link.notice ?? (failed ? (
        <div className="callout warn" role="alert">
          <p>{t("review.listFailed")}</p>
          <button type="button" className="btn btn-sm" onClick={reload}>{t("common.retry")}</button>
        </div>
      ) : <LoadingBlock label={t("common.loading")} rows={3} />)}
    </Panel>
  );

  if (pending.length === 0 && page === 0)
    return (
      <Panel title={t("review.pending")} help="revue">
        <Empty kind="review" go={go} />
      </Panel>
    );

  const activeConflict = conflictError && conflictError.jobId === current ? conflictError.message : null;

  return (
    <div className="review">
      {b && intent && <BatchConfirmation b={b} intent={intent} cancel={() => setIntent(null)}
        accept={(plans) => { setIntent(null); void runBatch(intent.action, plans); }} />}
      <Panel
        title={t("review.pendingCount", { v0: filteredPending.length, v1: filteredPending.length !== pending.length ? ` / ${pending.length}` : "" })}
        help="revue"
        actions={
          filteredPending.length > 1 && (
            <button
              className="btn btn-sm"
              disabled={batchBusy || decisionBusy || hasEdits}
              onClick={() => requestBatch("threshold")}
              title={t(hasEdits ? "review.finishEdits" : "review.autoApplyTitle")}
            >
              {batchBusy ? t("review.applying") : t("review.applyHighConfidence")}
            </button>
          )
        }
      >
        {hasEdits && <p className="hint">{t("review.finishEdits")}</p>}
        {(page > 0 || hasNext) && <p className="muted">{t("review.pageScope")}</p>}
        {(vaultOptions.length > 0 || originOptions.length > 0) && (
          <div className="review-filters">
            <select disabled={hasEdits} aria-label={t("review.filterVault")} value={vaultFilter} onChange={(e) => setVaultFilter(e.target.value)}>
              <option value="">{t("review.allVaults")}</option>
              {vaultOptions.map((v) => (
                <option key={v} value={v}>
                  {v}
                </option>
              ))}
            </select>
            <select disabled={hasEdits} aria-label={t("review.filterOrigin")} value={originFilter} onChange={(e) => setOriginFilter(e.target.value)}>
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
            <span aria-live="polite">
              {visibleSelectedIds.length > 0
                ? t(visibleSelectedIds.length === 1 ? "review.planSelected" : "review.plansSelected", { n: visibleSelectedIds.length })
                : t("review.multiSelect")}
            </span>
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
        {visibleSelectedIds.length > 0 && (
          <div className="review-bulk" role="group" aria-label={t("review.bulkRegion")}>
            <button type="button" className="btn btn-sm btn-primary" disabled={batchBusy || decisionBusy || hasEdits} onClick={() => requestBatch("approve")}>
              {t("review.approveSelection")}
            </button>
            <button type="button" className="btn btn-sm" disabled={batchBusy || decisionBusy || hasEdits} onClick={() => requestBatch("send_to_inbox")}>
              {t("review.selectionToInbox")}
            </button>
            <button type="button" className="btn btn-sm btn-danger" disabled={batchBusy || decisionBusy || hasEdits} onClick={() => requestBatch("reject")}>
              {t("review.rejectSelection")}
            </button>
            <Help term="revue-lot" />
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
                onClick={() => { if (!hasEdits) setSel(j.id); }}
              >
                <input
                  type="checkbox"
                  aria-label={t("review.selectItem", { name: j.source.name })}
                  checked={selectedIds.has(j.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={() => toggleSelection(j.id)}
                />
                <button type="button" className="review-item-label" disabled={hasEdits && j.id !== current} ref={focusJobId === j.id ? link.anchor : undefined} aria-pressed={j.id === current} title={j.source.name} data-i18n-data>{j.source.name}</button>
                {j.vault && <span className="review-item-meta">{j.vault}</span>}
              </li>
            ))}
          </ul>
        )}
        {!hasEdits && <Pager page={page} pageSize={REVIEW_PAGE} count={pending.length} hasNext={hasNext}
          label={t("review.pending")} onPage={setPage} />}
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
        {current && <ReviewAgreement vault={currentJob?.vault ?? undefined} name={currentJob?.source.name ?? current} previews={effectivePv}
          disabled={!preview} canApprove={canApprove} busy={decisionBusy || batchBusy} edited={hasEdits}
          approve={() => { if (preview && canApprove) void act("approve"); }}
          reject={() => { if (preview) void act("reject"); }}
          inbox={() => { if (preview) void act("send_to_inbox"); }} />}
        {hasEdits && <button type="button" className="btn btn-sm" disabled={decisionBusy || batchBusy}
          onClick={() => { setDraft(null); setLoadAttempt((n) => n + 1); }}>{t("review.discardEdits")}</button>}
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
            <button type="button" className="btn btn-sm" onClick={reloadPlan}>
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
          const ed = edits?.[i] ?? {};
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
