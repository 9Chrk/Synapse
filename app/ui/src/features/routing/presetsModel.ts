// Libellés purs du panneau « Règles préfaites » (testés).
import type { PresetDiff, PresetInfo, PresetRuleBrief } from "../../ipc/api";
import { frT, type Key, type TFn } from "../../i18n";

/** « n » suivi du libellé singulier ou pluriel (clés de dictionnaire). */
const plural = (t: TFn, n: number, one: Key, many: Key) => t(n > 1 ? many : one, { n });

/** « 5 dossiers · 3 règles ». */
export function countLabel(p: Pick<PresetInfo, "folders" | "rules">, t: TFn = frT): string {
  return `${plural(t, p.folders, "routing.nFolder", "routing.nFolders")} · ${plural(t, p.rules, "routing.nRule", "routing.nRules")}`;
}

const ACTION_LABEL: Record<string, Key> = {
  create: "routing.presetCreate",
  enrich: "routing.presetEnrich",
  split: "routing.presetSplit",
  merge: "routing.presetMerge",
  tag_link: "routing.presetTagLink",
  journal: "routing.presetJournal",
  tasks: "routing.presetTasks",
};

/** « (cours|chapitre) → 01-Cours · découpe en fiches ». */
export function ruleLine(r: PresetRuleBrief, t: TFn = frT): string {
  const to = r.folder ? ` → ${r.folder}` : "";
  const label = r.write_action ? ACTION_LABEL[r.write_action] : undefined;
  const act = r.write_action ? ` · ${label ? t(label) : r.write_action}` : "";
  return `${r.pattern}${to}${act}`;
}

/** Rien à ajouter : tout est déjà en place. */
export const isEmptyDiff = (d: PresetDiff): boolean => d.added_folders.length === 0 && d.added_rules.length === 0;

/** Phrase de l'aperçu (avant ajout). */
export function previewHeadline(d: PresetDiff, t: TFn = frT): string {
  if (isEmptyDiff(d)) return t("routing.previewNothing");
  const parts = [d.added_folders.length ? plural(t, d.added_folders.length, "routing.nFolder", "routing.nFolders") : "", d.added_rules.length ? plural(t, d.added_rules.length, "routing.nRule", "routing.nRules") : ""].filter(Boolean);
  return t("routing.previewWill", { what: parts.join(t("routing.and")) });
}

/** Phrase après ajout. */
export function resultHeadline(d: PresetDiff, t: TFn = frT): string {
  if (isEmptyDiff(d)) return t("routing.resultNothing");
  const parts = [d.added_folders.length ? plural(t, d.added_folders.length, "routing.nFolderAdded", "routing.nFoldersAdded") : "", d.added_rules.length ? plural(t, d.added_rules.length, "routing.nRuleAdded", "routing.nRulesAdded") : ""].filter(Boolean);
  return parts.join(" · ");
}

/** Ce qui est gardé tel quel (dossiers et règles déjà là). */
export function keptLabel(d: PresetDiff, t: TFn = frT): string {
  const parts = [d.kept_folders.length ? plural(t, d.kept_folders.length, "routing.nFolderKept", "routing.nFoldersKept") : "", d.skipped_rules ? plural(t, d.skipped_rules, "routing.nRuleKept", "routing.nRulesKept") : ""].filter(Boolean);
  return parts.join(" · ");
}

/** L'ajout écrit dans le profil enregistré : on refuse s'il reste des changements non enregistrés. */
export const canAdd = (info: PresetInfo, dirty: boolean): boolean => !info.applied && !dirty;
