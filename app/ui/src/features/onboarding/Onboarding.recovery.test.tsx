// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store }));
import { Onboarding } from "./Onboarding";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Reprise du premier démarrage", () => {
  it.each(["rejected", "empty"])("permet de relancer un questionnaire indisponible (%s)", async (failure) => {
    const questionnaire = vi.fn();
    if (failure === "rejected") questionnaire.mockRejectedValueOnce(new Error("unavailable"));
    else questionnaire.mockResolvedValueOnce([]);
    questionnaire.mockResolvedValueOnce([
      { id: "vault_path", question: "Ton coffre ?", kind: "path", help: null, options: [], next: {}, default: null, only_if: null },
    ]);
    const pickFolder = vi.fn(async () => "/tmp/example-vault");
    const finishOnboarding = vi.fn().mockRejectedValueOnce(new Error("Dossier inaccessible")).mockResolvedValue(null);
    state.store = { b: { questionnaire, pickFolder, finishOnboarding }, toast: vi.fn(), refresh: vi.fn() };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(<Onboarding />); });
      expect(host.querySelector('[role="alert"]')).toBeTruthy();
      const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Réessayer"));
      expect(retry).toBeTruthy();
      await act(async () => { retry!.click(); });
      expect(questionnaire).toHaveBeenCalledTimes(2);
      expect(host.querySelector("h1")?.textContent).toMatch(/Ton coffre\s\?/);
      const picker = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Choisir un dossier"));
      expect(picker).toBeTruthy();
      const pathField = host.querySelector<HTMLInputElement>('input[aria-labelledby="q-vault_path"]')!;
      expect(pathField.getAttribute("aria-describedby")?.split(" ")).toContain("onb-path-hint");
      expect(host.querySelector("#onb-path-hint")?.textContent).toContain("~");
      expect(pathField.closest(".onb-field")?.contains(picker!)).toBe(true);
      await act(async () => { picker!.click(); });
      expect(pickFolder).toHaveBeenCalledTimes(1);
      expect(host.querySelector<HTMLInputElement>(".onb-input")?.value).toBe("/tmp/example-vault");
      const submit = host.querySelector("form")!;
      await act(async () => {
        submit.requestSubmit();
        submit.requestSubmit();
      });
      expect(finishOnboarding).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("Dossier inaccessible");
      expect(host.querySelector<HTMLInputElement>(".onb-input")?.value).toBe("/tmp/example-vault");
      await act(async () => { submit.requestSubmit(); });
      expect(finishOnboarding).toHaveBeenCalledTimes(2);
      expect(host.querySelector(".onb-done")).toBeTruthy();
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
    }
  });
});
