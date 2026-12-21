import type { PurgeReport } from "../../ipc/generated/PurgeReport";
import { frT, type TFn } from "../../i18n";

/** Un job déjà purgé complètement n'est plus purgeable (état annulé + last_error « purgé » ou « purgé (…) »). */
export function isPurged(job: { state: string; last_error: string | null }): boolean {
  if (job.state !== "cancelled") return false;
  const err = job.last_error ?? "";
  return err === "purgé" || err.startsWith("purgé (");
}

/** Une purge en cours ou partielle reste visible et relançable. */
export function isPurgePartial(job: { state: string; last_error: string | null }): boolean {
  if (job.state !== "cancelled") return false;
  const err = job.last_error ?? "";
  return err.startsWith("purge en cours") || err.startsWith("purge partielle");
}

/** Message de toast résumant une purge. */
export function purgeMessage(r: PurgeReport, t: TFn = frT): string {
  let m = t(r.archive_removed ? "queue.purgedRemoved" : "queue.purgedKept", { n: r.reverted });
  if (r.archive_note) m += ` (${r.archive_note})`;
  if (r.kept.length) m += t("queue.purgeKeptFiles", { list: r.kept.join(", ") });
  return m;
}
