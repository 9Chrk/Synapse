// Helpers purs de l'écran Historique.
import type { FileChangeKind, HistoryEntry, UndoReport } from "../../ipc/api";
import { frT, type Key, type TFn } from "../../i18n";

export const KIND_LABEL: Record<FileChangeKind, Key> = {
  created: "history.kindCreated",
  modified: "history.kindModified",
  moved: "history.kindMoved",
};

/** Libellé court du nombre de fichiers : « 2 fichiers (1 annulé) ». */
export function filesSummary(e: Pick<HistoryEntry, "files">, t: TFn = frT): string {
  const n = e.files.length;
  if (n === 0) return t("history.noFile");
  const rev = e.files.filter((f) => f.reverted).length;
  const base = t(n > 1 ? "history.nFiles" : "history.nFile", { n });
  return rev > 0 ? t(rev > 1 ? "history.withRevertedMany" : "history.withRevertedOne", { base, n: rev }) : base;
}

/** Date locale lisible ; renvoie la chaîne brute si elle n'est pas analysable. */
export function fmtDate(iso: string, locale = "fr-FR"): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(locale, { dateStyle: "short", timeStyle: "short" });
}

/** Le bouton « Ouvrir dans Obsidian » n'a de sens que pour une note encore présente. */
export function canOpen(f: { reverted: boolean }): boolean {
  return !f.reverted;
}

/** Résumé exploitable d'un `UndoReport` (SY-10) : ne masque jamais conflits ni erreurs. */
export function undoFeedback(r: UndoReport, t: TFn = frT): { text: string; level: "ok" | "warn" | "error" } {
  const parts: string[] = [t("history.reverted", { n: r.reverted })];
  if (r.conflicts.length > 0) {
    parts.push(t("history.conflicts", { n: r.conflicts.length, list: r.conflicts.join(", ") }));
  }
  if (r.errors.length > 0) {
    parts.push(t("history.errors", { n: r.errors.length, list: r.errors.join(" ; ") }));
  }
  const level: "ok" | "warn" | "error" = r.errors.length > 0 ? "error" : r.conflicts.length > 0 ? "warn" : "ok";
  return { text: parts.join(" · "), level };
}
