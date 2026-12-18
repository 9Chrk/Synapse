import type { Job } from "../../ipc/api";
import type { ScreenProps } from "../../nav";
import { useT } from "../../i18n";
import { STAGE_LABEL } from "../../components/ui";
import { STAGES } from "./activity";

const STEPS = [
  { key: "home.detect", stages: ["detect"] },
  { key: "home.convert", stages: ["convert", "archive"] },
  { key: "home.redact", stages: ["redact", "classify", "route"] },
  { key: "home.distill", stages: ["distill"] },
  { key: "home.plan", stages: ["plan"] },
  { key: "home.reviewStep", stages: ["review", "apply", "garden"] },
] as const;

/** Affiche l'étape persistée du premier traitement actif, sans extrapoler de pourcentage. */
export function Ingestion({ jobs, go, paused }: { jobs: Job[]; go: ScreenProps["go"]; paused?: boolean }) {
  const { t } = useT();
  const job = jobs.find((item) => item.state === "running") ?? jobs.find((item) => item.state === "queued");
  if (!job) return <div className="hm-ingestion-empty"><p>{t("home.idleLead")}</p><button className="hm-link" onClick={() => go("drop")}>{t("home.idleDrop")}</button></div>;
  const stageIndex = STAGES.indexOf(job.stage);
  return (
    <article className="hm-pipeline">
      <header className="hm-pipeline-head">
        <button className="hm-link" title={job.source.name} data-i18n-data onClick={() => go("queue", { jobId: job.id })}>{job.source.name}</button>
        <span className="hm-destination" data-i18n-data>· {job.vault}</span>
        <span className="hm-pipeline-state">{t(paused ? "home.pauseDetail" : job.state === "queued" ? "home.queued" : "home.inProgress")}</span>
      </header>
      <ol className="hm-steps">
        {STEPS.map((step, index) => {
          const current = job.state === "running" && (step.stages as readonly Job["stage"][]).includes(job.stage);
          const done = job.state === "running" && STAGES.indexOf(step.stages[step.stages.length - 1]) < stageIndex;
          return <li key={step.key} className={current ? "current" : done ? "done" : ""} aria-current={current ? "step" : undefined}>
            <span className="hm-step-number">{String(index + 1).padStart(2, "0")}{done && <span aria-label={t("home.completed")}> ✓</span>}</span>
            <span>{t(current && job.stage !== step.stages[0] ? STAGE_LABEL[job.stage] : step.key)}</span>
            <span className="hm-step-track" aria-hidden="true" />
          </li>;
        })}
      </ol>
    </article>
  );
}
