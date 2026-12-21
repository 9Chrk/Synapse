// Même logique de branchement que `sy_onboarding::Questionnaire::next_after` (testée des deux côtés).
import type { Answer, Question } from "../../ipc/api";

function applies(q: Question, a: Record<string, Answer>): boolean {
  if (!q.only_if) return true;
  const [qid, opt] = q.only_if.split("=").map((s) => s.trim());
  const v = a[qid];
  return Array.isArray(v) && v.includes(opt);
}

export function nextQuestion(qs: Question[], current: string | null, a: Record<string, Answer>): Question | null {
  let start = 0;
  if (current) {
    const q = qs.find((x) => x.id === current);
    if (!q) return null;
    const ans = a[current];
    if (Array.isArray(ans)) {
      const target = ans.map((o) => q.next[o]).find(Boolean);
      if (target) return qs.find((x) => x.id === target) ?? null;
    }
    start = qs.indexOf(q) + 1;
  }
  return qs.slice(start).find((q) => applies(q, a)) ?? null;
}

/** Traduit les questions embarquées tout en conservant les textes d'un preset personnel non traduit. */
export function localizedQuestions(questions: Question[], lang: "fr" | "en"): Question[] {
  return lang === "fr" ? questions : questions.map((question) => ({
    ...question,
    question: question.question_en || question.question,
    help: question.help_en || question.help,
    options: question.options.map((option) => ({ ...option, label: option.label_en || option.label })),
  }));
}

/** Empêche de passer une étape dont le moteur ne pourrait pas exploiter la réponse. */
export function answerIssue(question: Question | null, draft: Answer) {
  if (!question) return null;
  if (question.id === "api_provider" || question.id === "agent_choice") {
    return Array.isArray(draft) && draft.length === 1 ? null : "onb.chooseOne";
  }
  if (question.id === "api_model" || question.id === "local_model") {
    const value = typeof draft === "string" ? draft.trim() : "";
    if (!/^[\w./+@:#][\w./+@:#-]{0,255}$/.test(value) || /^(a-renseigner$|sk-)|:\/\//i.test(value)) return "onb.invalidModel";
  }
  if (question.kind === "number" && typeof draft === "string" && draft.trim()) {
    const value = draft.trim().replace(",", ".");
    if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value) || !Number.isFinite(Number(value)) || (question.id === "budget" && Number(value) < 0)) return "onb.invalidNumber";
  }
  return null;
}
