// Aides PURES de l'écran d'onboarding (glyphes, progression, résumé du profil). Testées dans view.test.ts.
import type { Answer, Question } from "../../ipc/api";
import { nextQuestion } from "./flow";
import { frT, type Key, type TFn } from "../../i18n";

/** Minuscules sans accents, pour comparer des mots-clés. */
export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase();
}

// Ordre = priorité. Testé d'abord sur l'id exact, puis sur les mots-clés de l'id + libellé.
const BY_ID: Record<string, string> = {
  none: "∅",
  all: "✱",
  keep: "↺",
  para: "▦",
  zettel: "⁂",
  johnny: "#",
  public: "░",
  private: "▒",
  secret: "▓",
  review: "✓",
  auto: "↻",
  full: "»",
  fr: "fr",
  en: "en",
  pdf: "▧",
  office: "▤",
  web: "⌗",
};

const BY_KEYWORD: [RegExp, string][] = [
  [/etudi|cours|etude|ecole|univ/, "∑"],
  [/\bdev\b|code|techni|program/, "</>"],
  [/recherche|chercheur|science/, "◎"],
  [/perso|admin|maison/, "◇"],
  [/\bpro\b|travail|boulot|entreprise/, "▣"],
  [/lecture|livre|lire/, "≡"],
  [/journal|ecrit|note/, "✎"],
  [/recette|cuisine/, "◌"],
  [/local|ollama|hors ligne/, "⌂"],
  [/agent|cli|claude|codex|gemini/, ">_"],
  [/\bapi\b|cloud|anthropic|openai|mistral|openrouter/, "⇅"],
];

/** Petite illustration mono d'une option, choisie par mots-clés (repli : ◆). */
export function optionGlyph(id: string, label = ""): string {
  const fid = fold(id);
  if (BY_ID[fid]) return BY_ID[fid];
  const hay = `${fid} ${fold(label)}`;
  for (const [re, g] of BY_KEYWORD) if (re.test(hay)) return g;
  return "◆";
}

const SHORT: Record<string, Key> = {
  vault_path: "onb.shortVaultPath",
  usage: "onb.shortUsage",
  structure: "onb.shortStructure",
  llm_mode: "onb.shortLlmMode",
  api_provider: "onb.shortApiProvider",
  api_model: "onb.shortApiModel",
  agent_choice: "onb.shortAgentChoice",
  local_model: "onb.shortLocalModel",
  sensitivity: "onb.shortSensitivity",
  automation: "onb.shortAutomation",
  file_types: "onb.shortFileTypes",
  watch_dir: "onb.shortWatchDir",
  language: "onb.shortLanguage",
  budget: "onb.shortBudget",
  custom_needs: "onb.shortCustomNeeds",
};

/** Libellé court d'une question pour l'aperçu du profil. */
export function shortLabel(q: Pick<Question, "id" | "question">, t: TFn = frT): string {
  if (SHORT[q.id]) return t(SHORT[q.id]);
  const text = q.question.replace(/\s*\?\s*$/, "").trim();
  return text.length > 22 ? `${text.slice(0, 21).trimEnd()}…` : text;
}

/** Libellé d'option raccourci : coupe avant « ( » ou « — ». */
export function shortOption(label: string): string {
  return label.split(/\s+\(|\s+—\s+|\s+:\s+/)[0].trim();
}

/** Question découpée pour l'affichage : titre court + indications informatives (sous-titre). */
export interface QuestionText {
  title: string;
  notes: string[];
}

/**
 * Sépare le titre des indications : les parenthèses du libellé (« (laisser vide pour aucun) »,
 * « (USD, 0 = pas de limite) »…) et le champ `help` deviennent des notes affichées en
 * sous-titre, jamais à la taille du titre. Le questionnaire reste une donnée inchangée.
 */
export function splitQuestion(q: Pick<Question, "question" | "help">): QuestionText {
  const notes: string[] = [];
  const title = q.question
    .replace(/\s*\(([^()]*)\)/g, (_, inner: string) => {
      const n = inner.trim();
      if (n) notes.push(n);
      return "";
    })
    .replace(/\s+/g, " ")
    .replace(/\s+([?!:…])/g, "\u00a0$1")
    .trim();
  const help = q.help?.trim();
  if (help) notes.push(help);
  const cap = (n: string) => n.charAt(0).toLocaleUpperCase("fr") + n.slice(1);
  return { title: title || q.question.trim(), notes: notes.map((n) => cap(n.replace(/[.\s]+$/, ""))) };
}

/** Valeur initiale d'un brouillon pour une question (réponse précédente, sinon défaut). */
export function initialDraft(q: Question, prev?: Answer): Answer {
  if (prev !== undefined) return prev;
  if (q.kind === "single" || q.kind === "multi") return q.default ? [q.default] : [];
  return q.default ?? "";
}

export function isEmpty(a: Answer | undefined): boolean {
  if (a === undefined) return true;
  return Array.isArray(a) ? a.length === 0 : !a.trim();
}

/** Bascule d'une option (single : remplace ; multi : ajoute/retire). */
export function toggleOption(q: Question, draft: Answer, id: string): string[] {
  const sel = Array.isArray(draft) ? draft : [];
  if (q.kind !== "multi") return [id];
  return sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id];
}

/**
 * Nombre de questions restantes en partant de `cur` (incluse), en suivant le branchement
 * avec les réponses connues, sinon les défauts.
 */
export function remainingCount(qs: Question[], cur: Question | null, answers: Record<string, Answer>): number {
  const a = { ...answers };
  const seen = new Set<string>();
  let q = cur;
  let n = 0;
  while (q && !seen.has(q.id)) {
    seen.add(q.id);
    n++;
    if (a[q.id] === undefined && q.default && (q.kind === "single" || q.kind === "multi")) a[q.id] = [q.default];
    q = nextQuestion(qs, q.id, a);
  }
  return n;
}

/** Total estimé = déjà répondues + chemin restant (≥ 1). */
export function estimateTotal(qs: Question[], answered: number, cur: Question | null, answers: Record<string, Answer>): number {
  return Math.max(1, answered + remainingCount(qs, cur, answers));
}

/** Progression 0..1 (bornée). */
export function progressRatio(answered: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(1, Math.max(0, answered / total));
}

export interface SummaryLine {
  id: string;
  key: string;
  value: string;
}

/** Lignes lisibles du profil, dans l'ordre `order` ; les réponses vides sont omises. */
export function summaryLines(qs: Question[], answers: Record<string, Answer>, order: string[], t: TFn = frT): SummaryLine[] {
  const out: SummaryLine[] = [];
  const done = new Set<string>();
  for (const id of order) {
    if (done.has(id)) continue;
    done.add(id);
    const q = qs.find((x) => x.id === id);
    const a = answers[id];
    if (!q || isEmpty(a)) continue;
    let value: string;
    if (Array.isArray(a)) value = a.map((o) => shortOption(q.options.find((x) => x.id === o)?.label ?? o)).join(", ");
    else value = a.trim().replace(/\s+/g, " ");
    if (value.length > 48) value = `${value.slice(0, 47).trimEnd()}…`;
    out.push({ id, key: shortLabel(q, t), value });
  }
  return out;
}

// ------------------------------------------------------------------ où retrouver chaque réponse

/** Section de l'app où se retrouve (et se modifie) chaque réponse : le questionnaire sert aussi de visite. */
export const SECTION_OF: Record<string, string> = {
  vault_path: "vaults",
  usage: "vaults",
  structure: "vaults",
  sensitivity: "vaults",
  automation: "vaults",
  llm_mode: "models",
  api_provider: "models",
  api_model: "models",
  agent_choice: "models",
  local_model: "models",
  budget: "models",
  file_types: "watch",
  watch_dir: "watch",
  language: "settings",
  custom_needs: "settings",
};

/** Ordre d'affichage des groupes (celui du menu). */
export const SECTION_ORDER = ["vaults", "models", "watch", "settings"] as const;

/** Section d'une question (repli : Réglages). */
export const sectionOf = (id: string): string => SECTION_OF[id] ?? "settings";

export interface SummaryGroup {
  section: string;
  lines: SummaryLine[];
}

/** Lignes du profil rangées par section de l'app, toutes les sections présentes (même vides), dans l'ordre du menu. */
export function groupBySection(lines: SummaryLine[]): SummaryGroup[] {
  return SECTION_ORDER.map((section) => ({ section, lines: lines.filter((l) => sectionOf(l.id) === section) }));
}

export interface NextStep {
  /** Écran à ouvrir. */
  go: GuidePage;
  title: string;
  sub: string;
}

/** Premiers pas proposés à la fin, selon les réponses (clé API à ajouter, dossier à suivre…). */
export function nextSteps(answers: Record<string, Answer>, t: TFn = frT): NextStep[] {
  const pick = (id: string) => {
    const a = answers[id];
    return Array.isArray(a) ? a[0] : a?.trim() || undefined;
  };
  const steps: NextStep[] = [];
  if (pick("llm_mode") === "api") steps.push({ go: "models", title: t("onb.nsKey"), sub: t("onb.nsKeySub") });
  if (["local", "agent"].includes(pick("llm_mode") ?? "")) steps.push({ go: "models", title: t("onb.nsTest"), sub: t("onb.nsTestSub") });
  steps.push({ go: "drop", title: t("onb.nsDrop"), sub: t("onb.nsDropSub") });
  if (!pick("watch_dir")) steps.push({ go: "watch", title: t("onb.nsWatch"), sub: t("onb.nsWatchSub") });
  steps.push({ go: "vaults", title: t("onb.nsVault"), sub: t("onb.nsVaultSub") });
  return steps.slice(0, 3);
}

/** Libellé, icône et raccourci des écrans cités par le guide, comme dans le menu (cohérence vérifiée dans nav.test.ts). */
export const PAGE_UI = {
  drop: { label: "Déposer", icon: "drop", key: "1" },
  vaults: { label: "Coffres", icon: "vaults", key: "8" },
  models: { label: "Modèles", icon: "models", key: "7" },
  watch: { label: "Sources", icon: "watch", key: "5" },
  settings: { label: "Réglages", icon: "settings", key: "9" },
} as const;
export type GuidePage = keyof typeof PAGE_UI;
