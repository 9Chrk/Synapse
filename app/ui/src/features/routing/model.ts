// Libellés purs de l'Aiguillage (testés).
import type { LlmRouteJson, RouteDecision } from "../../ipc/api";
import { frT, type TFn } from "../../i18n";

export function describeDecision(d: RouteDecision, t: TFn = frT): { title: string; detail: string; tone: "" | "warn" | "muted" } {
  switch (d.decision) {
    case "route":
      return { title: `${d.vault} / ${d.folder}`, detail: t("routing.ruleNamed", { rule: d.rule }) + (d.note_type ? t("routing.typeSuffix", { type: d.note_type }) : ""), tone: "" };
    case "inbox":
      return { title: `${d.vault} / Inbox`, detail: d.reason, tone: "warn" };
    case "skip":
      return { title: t("routing.skipped"), detail: d.reason, tone: "muted" };
    case "archive_only":
      return { title: t("routing.archivedOnly"), detail: d.vault, tone: "muted" };
    case "needs_llm":
      return { title: d.vault, detail: t("routing.noRuleLlm"), tone: "" };
  }
}

const list = (v: string | string[] | undefined) => (v === undefined ? null : Array.isArray(v) ? v.join(" | ") : v);

/** « cours · fr · code » ; « tout » si aucune condition. */
export function describeWhen(w: LlmRouteJson["when"], t: TFn = frT): string {
  const parts = [list(w.kind), list(w.lang), list(w.sensitivity), list(w.length), w.has_code === undefined ? null : w.has_code ? "code" : t("routing.withoutCode"), w.has_math === undefined ? null : w.has_math ? "maths" : t("routing.withoutMath")].filter(Boolean);
  return parts.length ? parts.join(" · ") : t("routing.everything");
}
