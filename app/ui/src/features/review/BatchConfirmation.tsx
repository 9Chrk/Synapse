import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { useT } from "../../i18n";
import type { Backend, Job, ReviewAction } from "../../ipc/api";

export type BatchIntent = {
  action: ReviewAction | "threshold";
  targets: Job[];
  viewed?: { id: string; revision: string };
};

export type CheckedPlan = {
  id: string;
  source: string;
  vault: string;
  paths: string[];
  revision: string;
  confidence: number;
  status: "ready" | "changed" | "below" | "error";
};

/** Relit chaque plan une fois et ne conserve ni les contenus des notes ni les prompts. */
async function inspect(b: Backend, intent: BatchIntent, job: Job): Promise<CheckedPlan> {
  const base = { id: job.id, source: job.source.name, vault: job.vault ?? "", paths: [], revision: "", confidence: 0 };
  try {
    const action = intent.action === "threshold" ? "approve" : intent.action;
    const plan = await b.reviewTarget(job.id, action);
    const { revision, paths } = plan;
    if (!revision || plan.job_id !== job.id || !Number.isFinite(plan.confidence) || plan.confidence < 0 || plan.confidence > 1
      || (action !== "reject" && !paths.length)) {
      return { ...base, status: "error" };
    }
    const changed = intent.viewed?.id === job.id && intent.viewed.revision !== revision;
    const below = intent.action === "threshold" && plan.confidence < 0.85;
    return {
      ...base, vault: plan.vault, confidence: plan.confidence, revision, paths,
      status: changed ? "changed" : below ? "below" : "ready",
    };
  } catch {
    return { ...base, status: "error" };
  }
}

/** Fige le périmètre et affiche les exclusions avant toute décision, y compris au clavier. */
export function BatchConfirmation({ b, intent, cancel, accept }: {
  b: Backend; intent: BatchIntent; cancel: () => void; accept: (plans: CheckedPlan[]) => void;
}) {
  const { t, locale } = useT();
  const [checked, setChecked] = useState<CheckedPlan[]>([]);
  useEffect(() => {
    let closed = false;
    /** Limite à une seule lecture simultanée, même pour les gros aperçus. */
    const read = async () => {
      const results: CheckedPlan[] = [];
      for (const job of intent.targets) {
        const item = await inspect(b, intent, job);
        if (closed) return;
        results.push(item);
        setChecked(results.slice());
      }
    };
    void read();
    return () => { closed = true; };
  }, [b, intent]);

  const loading = checked.length < intent.targets.length;
  const count = checked.filter((item) => item.status === "ready").length;
  const { action } = intent;
  const message = action === "threshold" ? "review.confirmThreshold"
    : action === "approve" ? "review.confirmApprove" : action === "send_to_inbox" ? "review.confirmInbox" : "review.confirmReject";
  const label = action === "reject" ? "review.confirmDrop" : action === "send_to_inbox" ? "review.confirmMove" : "review.confirmWrite";
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });

  return (
    <ConfirmDialog title={t("review.confirmTitle")} description={t(message)}
      confirm={t(label, { n: count })} disabled={loading || !count} danger={action === "reject"}
      cancel={cancel} accept={() => accept(checked)}>
      <p className="review-verification" role="status">
        {loading ? t("review.checking", { n: checked.length, total: intent.targets.length }) :
          count ? t("review.readyToProcess", { n: count, total: checked.length }) : t("review.noneEligible")}
      </p>
      <ul className="review-targets">
        {checked.map((item) => (
          <li key={item.id}>
            <div>
              <strong data-i18n-data>{item.source}</strong>
              {item.paths.length ? item.paths.map((path) => <span key={path} data-i18n-data>{item.vault}/{path}</span>) :
                item.vault && <span data-i18n-data>{item.vault}</span>}
            </div>
            <span className={item.status === "ready" ? "count" : "muted"}>
              {item.status === "ready" ? percent.format(Math.floor(item.confidence * 1000) / 1000) :
                item.status === "below" ? t("review.belowThreshold") :
                item.status === "changed" ? t("review.changedPlan") : t("review.unavailablePlan")}
            </span>
          </li>
        ))}
      </ul>
    </ConfirmDialog>
  );
}
