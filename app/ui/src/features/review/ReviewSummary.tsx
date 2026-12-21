import { useEffect, useRef, useState } from "react";
import type { Job, OpPreview, WritePlan } from "../../ipc/api";
import type { ScreenProps } from "../../nav";
import { useSy } from "../../store";
import { useT } from "../../i18n";
import { ReviewAgreement, runReviewCommand } from "./ReviewAgreement";
import { ReviewDiffBlock } from "./DiffRows";
import { timeAgo } from "../drop/model";
import { decidePlan, errorText } from "./decision";
import "./review.css";

type Snapshot = { key: string; id: string; preview: OpPreview[]; plan: WritePlan; revision: string };

/** Résumé autonome des vrais plans en attente, avec décision sur une révision relue. */
export function ReviewSummary({ go, active = true }: { go: ScreenProps["go"]; active?: boolean }) {
  const { b, jobs, lastSyncedAt, refresh, toast } = useSy();
  const { t, lang } = useT();
  const [pending, setPending] = useState<Job[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const lock = useRef(false);
  useEffect(() => {
    if (!active || !b?.listJobsByStates) return;
    let cancelled = false;
    b.listJobsByStates(["needs_review"], 3, 0).then((list) => {
      if (!cancelled) { setPending(list); setListError(null); }
    }).catch((err: unknown) => { if (!cancelled) setListError(String(err)); });
    return () => { cancelled = true; };
  }, [active, b, lastSyncedAt, reload]);
  const list = pending ?? jobs.filter((job) => job.state === "needs_review").slice(0, 3);
  const current = list.find((job) => job.id === selected) ?? list[0];
  const key = current ? `${current.id}:${current.updated_at}` : "";
  useEffect(() => {
    setSnapshot(null);
    setError(null);
    if (!active || !b || !current) return;
    let cancelled = false;
    b.reviewSnapshot(current.id).then(([preview, plan, , revision]) => {
      if (cancelled) return;
      if (plan.job_id !== current.id) throw new Error(t("review.planNotFound"));
      setSnapshot({ key, id: current.id, preview, plan, revision });
    }).catch((err: unknown) => { if (!cancelled) setError(String(err)); });
    return () => { cancelled = true; };
  }, [active, b, key, reload, t]);

  /** Relit la révision avant toute décision, et oblige à relire le diff s’il a changé. */
  async function decide(action: "approve" | "reject") {
    if (!active || !b || !snapshot || lock.current || snapshot.key !== key) return;
    lock.current = true;
    setBusy(true);
    setError(null);
    try {
      const ran = await runReviewCommand(snapshot.id, async () => {
        const [preview, plan, , revision] = await b.reviewSnapshot(snapshot.id);
        if (plan.job_id !== snapshot.id) throw new Error(t("review.planNotFound"));
        if (revision !== snapshot.revision) {
          setSnapshot({ key, id: snapshot.id, preview, plan, revision });
          setError(t("review.changed"));
          return;
        }
        await decidePlan(b, { id: snapshot.id, action, revision }, t);
        setSnapshot(null);
        setPending((items) => (items ?? list).filter((job) => job.id !== snapshot.id));
        if (action === "approve") toast(current ? t("shell.applied", { name: current.source.name }) : t("review.applied"), "ok", undefined, snapshot.id);
        else toast(t("review.rejected"), "ok");
        setReload((value) => value + 1);
        void refresh();
      });
      if (!ran) setError(t("review.busy"));
    } catch (err) {
      setError(errorText(err));
      void refresh();
    }
    finally { lock.current = false; setBusy(false); }
  }
  if (!active || (!current && !listError)) return null;
  const visible = snapshot?.key === key ? snapshot : null;
  const failure = listError || error || current?.last_error;
  return <section className="review-summary" data-tour="review-summary" aria-label={t("home.reviewTitle")}>
    <header>
      <h2 className="hm-section-title">{t("home.reviewTitle")}</h2>
      <button className="btn btn-ghost btn-sm" onClick={() => go("review")}>{t("review.seeAll")}</button>
    </header>
    {failure && <div className="callout warn" role="alert">{failure}
      <button className="btn btn-sm" onClick={() => setReload((value) => value + 1)}>{t("common.retry")}</button>
    </div>}
    {current && <div className="review-summary-grid">
      <div className="review-summary-detail">
        <div className="review-summary-list">{list.map((job) =>
          <button key={job.id} disabled={busy} aria-pressed={job.id === current.id} onClick={() => setSelected(job.id)}>
            <span title={job.source.name} data-i18n-data>{job.source.name}</span>
            <span title={job.vault ?? undefined} data-i18n-data>{job.vault ?? "—"}</span>
            <time dateTime={job.updated_at}>{timeAgo(job.updated_at, Date.now(), lang)}</time>
          </button>)}
        </div>
        <div className="review-summary-preview" key={key} tabIndex={0} role="group" aria-label={t("review.preview")}>
          {!visible && !error && <p className="hint" role="status">{t("review.loadingPlan")}</p>}
          {visible?.preview.length === 0 && <p className="hint">{t("review.emptyPlan")}</p>}
          {visible?.preview.map((preview, index) => <div key={index}>
            <div className="op-head" title={preview.path} data-i18n-data>{preview.path}</div>
            <ReviewDiffBlock path={preview.path} before={preview.before ?? ""} after={preview.after} />
          </div>)}
        </div>
      </div>
      {visible && <ReviewAgreement name={current.source.name} vault={visible.plan.vault} previews={visible.preview}
        busy={busy} disabled={!!listError || !visible.preview.length} approve={() => { void decide("approve"); }} reject={() => { void decide("reject"); }} />}
    </div>}
  </section>;
}
