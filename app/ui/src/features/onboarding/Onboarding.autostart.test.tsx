// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Question } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Onboarding } from "./Onboarding";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LAST_STEP_ONLY: Question[] = [
  {
    id: "custom_needs",
    question: "Un besoin particulier ?",
    kind: "text",
    help: null,
    options: [],
    next: {},
    default: null,
    only_if: null,
  },
];

describe("Onboarding autostart option (T-004)", () => {
  it("affiche l'option sur la dernière étape et appelle setLaunchAtLogin(true) si cochée", async () => {
    const finishOnboarding = vi.fn(async () => null);
    const setLaunchAtLogin = vi.fn(async () => true);
    state.store = {
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        questionnaire: vi.fn(async () => LAST_STEP_ONLY),
        finishOnboarding,
        setLaunchAtLogin,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Onboarding />);
      });
      await act(async () => {
        await Promise.resolve();
      });

      const cb = host.querySelector('input[type="checkbox"][aria-label*="Lancer au démarrage"]') as HTMLInputElement;
      expect(cb).toBeTruthy();
      expect(cb.checked).toBe(false);

      await act(async () => {
        cb.click();
      });
      expect(cb.checked).toBe(true);

      const finishBtn = Array.from(host.querySelectorAll("button")).find((btn) => /Terminer/i.test(btn.textContent ?? ""));
      expect(finishBtn).toBeTruthy();
      await act(async () => {
        finishBtn!.click();
      });

      expect(finishOnboarding).toHaveBeenCalledTimes(1);
      expect(setLaunchAtLogin).toHaveBeenCalledWith(true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
