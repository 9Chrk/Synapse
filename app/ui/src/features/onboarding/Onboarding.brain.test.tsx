// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { BrainImportPreview, Question } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Onboarding } from "./Onboarding";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const VAULT_ONLY_Q: Question[] = [
  {
    id: "vault_path",
    question: "Où se trouve ton coffre Obsidian ?",
    kind: "path",
    help: null,
    options: [],
    next: {},
    default: "~/Obsidian/Main",
    only_if: null,
  },
];

const BRAIN_PREVIEW: BrainImportPreview = {
  profile_path: "/home/user/.config/agent-brain/profile.conf",
  memory_mode: "agent+personal",
  hooks_synapse: true,
  vaults: [
    {
      id: "agent",
      role: "agent",
      name: "AgentVault",
      path: "/home/user/Coffres/AgentVault",
      review_policy: "auto",
      git_backup: true,
    },
    {
      id: "personal",
      role: "personal",
      name: "PersonalVault",
      path: "/home/user/Coffres/PersonalVault",
      review_policy: "review",
      git_backup: false,
    },
  ],
};

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("Onboarding pont agent-brain (T-005)", () => {
  it("affiche la carte quand agent-brain est détecté, pré-remplit et passe fromBrain=true", async () => {
    const finishOnboarding = vi.fn(async () => null);
    const toast = vi.fn();
    state.store = {
      toast,
      refresh: vi.fn(),
      b: {
        questionnaire: vi.fn(async () => VAULT_ONLY_Q),
        detectAgentBrain: vi.fn(async () => BRAIN_PREVIEW),
        scanVaultPath: vi.fn(async () => ({ path: "", kind: "empty", vaults: [], truncated: false, message: null })),
        finishOnboarding,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Onboarding />);
      });
      await flush();

      expect(host.textContent).toContain("Profil agent-brain détecté (AgentVault, PersonalVault)");
      const prefillBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
        /Pré-remplir automatiquement/i.test(btn.textContent ?? ""),
      );
      expect(prefillBtn).toBeDefined();

      await act(async () => {
        prefillBtn!.click();
      });

      const input = host.querySelector<HTMLInputElement>("input.onb-input")!;
      expect(input.value).toBe("/home/user/Coffres/AgentVault");
      expect(toast).toHaveBeenCalledWith("Coffres agent-brain pré-remplis", "ok");

      const finishBtn = Array.from(host.querySelectorAll("button")).find((btn) => /Terminer/i.test(btn.textContent ?? ""));
      expect(finishBtn).toBeDefined();
      await act(async () => {
        finishBtn!.click();
      });

      expect(finishOnboarding).toHaveBeenCalledTimes(1);
      expect(finishOnboarding).toHaveBeenCalledWith({ vault_path: "/home/user/Coffres/AgentVault" }, true);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });

  it("n'affiche pas la carte quand detectAgentBrain retourne null", async () => {
    state.store = {
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        questionnaire: vi.fn(async () => VAULT_ONLY_Q),
        detectAgentBrain: vi.fn(async () => null),
        scanVaultPath: vi.fn(async () => ({ path: "", kind: "empty", vaults: [], truncated: false, message: null })),
        finishOnboarding: vi.fn(async () => null),
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Onboarding />);
      });
      await flush();

      expect(host.textContent).not.toContain("agent-brain détecté");
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
