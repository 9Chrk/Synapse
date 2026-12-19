import { useMemo } from "react";
import type { OpPreview } from "../../ipc/api";
import { useT } from "../../i18n";
import { diffLines } from "./diff";

// Verrou partagé entre l’accueil, la revue et les raccourcis : une seule commande par job.
const running = new Set<string>();

/** Exécute une décision au plus une fois simultanément pour ce job. */
export async function runReviewCommand(id: string, command: () => Promise<unknown>): Promise<boolean> {
  return runReviewCommands([id], command);
}

/** Réserve tout un lot avant sa première commande, y compris face aux autres écrans. */
export async function runReviewCommands(ids: string[], command: () => Promise<unknown>): Promise<boolean> {
  if (ids.some((id) => running.has(id))) return false;
  ids.forEach((id) => running.add(id));
  try { await command(); return true; }
  finally { ids.forEach((id) => running.delete(id)); }
}

/** Carte d’accord commune, fondée uniquement sur le diff effectivement présenté. */
export function ReviewAgreement({ name, vault, previews, disabled, canApprove = true, busy, edited, approve, reject, inbox }: {
  name: string; vault?: string; previews: OpPreview[]; disabled: boolean; canApprove?: boolean; busy: boolean; edited?: boolean;
  approve: () => void; reject: () => void; inbox?: () => void;
}) {
  const { t } = useT();
  const counts = useMemo(() => {
    const total = { add: 0, del: 0 };
    for (const p of previews) {
      for (const line of diffLines(p.before ?? "", p.after)) {
        if (line.kind !== "same") total[line.kind]++;
      }
    }
    return total;
  }, [previews]);
  const paths = [...new Set(previews.map((p) => p.path))];
  const title = paths[0]?.split("/").pop()?.replace(/\.md$/i, "") || name;
  const destinations = [...new Set(paths.map((path) => [vault, ...path.split("/").slice(0, -1)].filter(Boolean).join("/")))];
  const where = destinations.join(", ") || vault || "—";
  const question = paths.length > 1 ? t("review.filesQuestion", { n: paths.length }) : t("review.writeQuestion", { name: title });
  return <section className="review-agreement" aria-label={t("review.decision")} data-tour="review-agreement" aria-busy={busy}>
    <span className="review-agreement-status">{t("review.awaitingAgreement")}</span>
    <h3 title={question} data-i18n-data>{question}</h3>
    <dl>
      <dt>{t("review.where")}</dt><dd title={where} data-i18n-data>{where}</dd>
      <dt>{t("review.additions")}</dt><dd>{counts.add}</dd>
      <dt>{t("review.deletions")}</dt><dd>{counts.del}</dd>
      <dt>{t("review.undoLabel")}</dt><dd>{t("review.undoAvailable")}</dd>
    </dl>
    <div className="review-agreement-actions">
      <button className="btn btn-primary" disabled={disabled || busy || !canApprove} onClick={approve}>{edited ? t("review.acceptEdited") : t("review.apply")}</button>
      <button className="btn" disabled={disabled || busy || edited} onClick={reject}>{t("review.refuse")}</button>
      {inbox && <button className="btn btn-sm" disabled={disabled || busy || edited} onClick={inbox} title={t("review.inboxTitle")}>{t("review.sendInbox")}</button>}
    </div>
  </section>;
}
