import { describe, expect, it } from "vitest";
import type { Question } from "../../ipc/api";
import { MOCK_QUESTIONNAIRE } from "../../ipc/mock-questionnaire";
import { answerIssue, localizedQuestions, nextQuestion } from "./flow";

const q = (id: string, extra: Partial<Question> = {}): Question => ({ id, question: id, kind: "single", options: [{ id: "a", label: "a" }, { id: "b", label: "b" }], next: {}, ...extra });

describe("branchements du QCM", () => {
  const qs = [q("mode", { next: { b: "api" } }), q("local", { only_if: "mode=a" }), q("api", { only_if: "mode=b" }), q("fin", { kind: "text", options: [] })];

  it("suit l'ordre et saute les only_if non satisfaits", () => {
    expect(nextQuestion(qs, null, {})?.id).toBe("mode");
    expect(nextQuestion(qs, "mode", { mode: ["a"] })?.id).toBe("local");
    expect(nextQuestion(qs, "local", { mode: ["a"] })?.id).toBe("fin");
  });

  it("applique next", () => {
    expect(nextQuestion(qs, "mode", { mode: ["b"] })?.id).toBe("api");
    expect(nextQuestion(qs, "api", { mode: ["b"] })?.id).toBe("fin");
    expect(nextQuestion(qs, "fin", {})).toBeNull();
  });
});

describe("questions de première installation", () => {
  it("propose l’anglais sur toutes les questions standard, et conserve les questions personnelles", () => {
    const all = localizedQuestions(MOCK_QUESTIONNAIRE, "en");
    expect(all.length).toBeGreaterThan(10);
    for (const q of all) {
      expect(q.question).toBe(q.question_en);
      if (q.help) expect(q.help).toBe(q.help_en);
      for (const option of q.options) expect(option.label).toBe(option.label_en);
    }
    const custom = q("my-question");
    expect(localizedQuestions([custom], "en")).toEqual([custom]);
    expect(localizedQuestions(MOCK_QUESTIONNAIRE, "fr")).toBe(MOCK_QUESTIONNAIRE);
  });

  it("bloque les modèles manquants, les URL et les plafonds incorrects avant la dernière étape", () => {
    const model = q("api_model", { kind: "text" });
    for (const value of ["", "A-RENSEIGNER", "a b", "https://localhost/model", "-option", "sk-invalid-example"]) {
      expect(answerIssue(model, value)).toBe("onb.invalidModel");
    }
    expect(answerIssue(model, "vendor/model:version")).toBeNull();
    expect(answerIssue(q("api_provider"), [])).toBe("onb.chooseOne");
    const budget = q("budget", { kind: "number" });
    for (const value of ["inf", "-10", "0x12", "NaN", "1.1.1"]) expect(answerIssue(budget, value)).toBe("onb.invalidNumber");
    for (const value of ["0", "12,5", "1.5"]) expect(answerIssue(budget, value)).toBeNull();
  });
});
