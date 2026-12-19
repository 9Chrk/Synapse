import type { TFn } from "../../i18n";
import type { Backend, ReviewAction, WritePlan } from "../../ipc/api";

type Decision = { id: string; revision: string; action: ReviewAction; plan?: WritePlan };

/** Lit les erreurs sérialisées de Tauri et celles de la démo sans perdre le motif. */
export function errorText(err: unknown): string {
  if (err && typeof err === "object" && "message" in err && typeof err.message === "string") return err.message;
  return String(err);
}

/** Distingue une proposition à relire d'une panne du moteur. */
export function isRevisionConflict(err: unknown): boolean {
  if (err && typeof err === "object" && "code" in err) {
    const code = String(err.code).toLowerCase();
    if (code === "conflict" || code === "revision_conflict") return true;
  }
  return /conflit|conflict|révision|revision|a changé|rouvrir|obsolète|stale/i.test(errorText(err));
}

/** Un appel résolu peut aussi rapporter une écriture refusée, différée ou renvoyée en revue. */
export async function decidePlan(b: Backend, { id, revision, action, plan }: Decision, t: TFn): Promise<void> {
  if (!revision) throw new Error(t("review.unavailablePlan"));
  if (action === "reject") return b.reject(id, revision);
  const result = action === "approve" ? await b.approve(id, plan, revision) : await b.sendToInbox(id, revision);
  if (!result || result.id !== id) throw new Error(t("review.notApplied"));
  if (result.state === "applied") return;
  const conflict = result.state === "needs_review";
  const message = result.last_error || t(conflict ? "review.changed" : "review.notApplied");
  throw Object.assign(new Error(message), { code: conflict ? "conflict" : "not_applied" });
}
