// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { ProfileJson, VaultBackup } from "../../ipc/api";
import { backupFeedback } from "./model";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Vaults } from "./Vaults";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const baseProfile: ProfileJson = {
  version: 2,
  default_vault: "perso",
  vaults: [
    {
      id: "perso",
      path: "~/Obsidian/PersonalVault",
      archive_dir: "99-Archives",
      inbox_dir: "00-Inbox",
      sensitivity: "private",
      policy: "review",
      auto_threshold: 0.8,
      git_snapshot: true,
      git_backup: true,
      gardened: true,
      folders: { "00-Inbox": {} },
    },
  ],
  watchers: [],
  providers: [],
  llm: { policy: "local_only", routing: {}, local_fallback: true },
  routing: { rules: [] },
  redact: { extra_patterns: [], entropy: true },
  app: { ascii_background: false, updates: false, language: "fr", default_pipeline: "default", preview_prompts: false, thermal_mode: "balanced" },
};

describe("Vaults backup feedback (SY-13)", () => {
  it("attribue les tonalités ok / info / warn / error selon VaultBackup", () => {
    const committed = backupFeedback([
      { vault: "perso", files: 3, committed: true, pulled: 0, conflict: false, skipped_no_repo: false, pushed: true, error: null },
    ]);
    expect(committed.level).toBe("ok");
    expect(committed.text).toContain("3 fichier(s) sauvegardé(s)");

    const clean = backupFeedback([
      { vault: "perso", files: 0, committed: false, pulled: 0, conflict: false, skipped_no_repo: false, pushed: null, error: null },
    ]);
    expect(clean.level).toBe("info");
    expect(clean.text).toContain("déjà à jour");

    const noRepo = backupFeedback([
      { vault: "perso", files: 0, committed: false, pulled: 0, conflict: false, skipped_no_repo: true, pushed: null, error: null },
    ]);
    expect(noRepo.level).toBe("warn");
    expect(noRepo.text).toContain("aucun dépôt Git");

    const gitErr = backupFeedback([
      { vault: "perso", files: 0, committed: false, pulled: 0, conflict: false, skipped_no_repo: false, pushed: null, error: "index.lock exists" },
    ]);
    expect(gitErr.level).toBe("error");
    expect(gitErr.text).toContain("index.lock exists");
  });

  it("affiche le toast correspondant pour chaque résultat retourné par backupVaults()", async () => {
    const cases: { report: VaultBackup; expectedLevel: string; expectedText: string }[] = [
      {
        report: { vault: "perso", files: 2, committed: true, pulled: 0, conflict: false, skipped_no_repo: false, pushed: null, error: null },
        expectedLevel: "ok",
        expectedText: "2 fichier(s) sauvegardé(s)",
      },
      {
        report: { vault: "perso", files: 0, committed: false, pulled: 0, conflict: false, skipped_no_repo: false, pushed: null, error: null },
        expectedLevel: "info",
        expectedText: "déjà à jour",
      },
      {
        report: { vault: "perso", files: 0, committed: false, pulled: 0, conflict: false, skipped_no_repo: true, pushed: null, error: null },
        expectedLevel: "warn",
        expectedText: "aucun dépôt Git",
      },
      {
        report: { vault: "perso", files: 0, committed: false, pulled: 0, conflict: false, skipped_no_repo: false, pushed: null, error: "permission denied" },
        expectedLevel: "error",
        expectedText: "permission denied",
      },
    ];

    for (const c of cases) {
      const toast = vi.fn();
      state.store = {
        toast,
        refresh: vi.fn(),
        b: {
          profileJson: async () => baseProfile,
          vaultsHealth: async () => [
            { id: "perso", exists: true, obsidian: true, refs: { is_default: true, watchers: [], rules: [], agent_memory: false, preferences: false } },
          ],
          backupVaults: vi.fn(async () => [c.report]),
        },
      };
      const host = document.createElement("div");
      document.body.append(host);
      const root = createRoot(host);

      try {
        await act(async () => {
          root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
        });
        const backupBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
          /sauvegarder|instantané|backup/i.test(btn.textContent ?? ""),
        );
        expect(backupBtn).toBeTruthy();

        await act(async () => {
          backupBtn!.click();
        });

        expect(toast).toHaveBeenCalledWith(expect.stringContaining(c.expectedText), c.expectedLevel);
      } finally {
        act(() => root.unmount());
        host.remove();
      }
    }
  });
});

describe("Vaults error handling (SY-108)", () => {
  it("garde la vue d'ajout ouverte si addVaults échoue", async () => {
    const toast = vi.fn();
    const addVaults = vi.fn(async () => {
      throw new Error("vault path invalid");
    });
    const detectVaults = vi.fn(async () => ({
      kind: "vault" as const,
      vault: {
        path: "~/Obsidian/Nouveau",
        name: "Nouveau",
        suggested_id: "nouveau",
        folders: ["00-Inbox"],
        already: null,
      },
    }));

    state.store = {
      toast,
      refresh: vi.fn(),
      b: {
        profileJson: async () => baseProfile,
        vaultsHealth: async () => [
          { id: "perso", exists: true, obsidian: true, refs: { is_default: true, watchers: [], rules: [], agent_memory: false, preferences: false } },
        ],
        detectVaults,
        addVaults,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const openAddBtn = host.querySelector(".vx-add-btn") as HTMLButtonElement;
      await act(async () => {
        openAddBtn.click();
      });
      expect(host.querySelector('[aria-label="Ajouter un coffre existant"]')).toBeTruthy();

      const form = host.querySelector("form.vx-add-form") as HTMLFormElement;
      await act(async () => {
        form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      });

      const confirmAddBtn = Array.from(host.querySelectorAll(".sy-detect button")).find((b) =>
        /ajouter 1/i.test(b.textContent ?? ""),
      ) as HTMLButtonElement;
      expect(confirmAddBtn).toBeTruthy();

      await act(async () => {
        confirmAddBtn.click();
      });

      expect(addVaults).toHaveBeenCalledTimes(1);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("vault path invalid"), "error");
      // Add view stays open instead of selecting the non-existent vault
      expect(host.querySelector('[aria-label="Ajouter un coffre existant"]')).toBeTruthy();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("affiche un toast d'erreur quand lint ou garden échoue", async () => {
    const toast = vi.fn();
    const lint = vi.fn(async () => {
      throw new Error("lint failed: unreadable note");
    });
    const garden = vi.fn(async () => {
      throw new Error("garden failed: disk readonly");
    });

    state.store = {
      toast,
      refresh: vi.fn(),
      b: {
        profileJson: async () => baseProfile,
        vaultsHealth: async () => [
          { id: "perso", exists: true, obsidian: true, refs: { is_default: true, watchers: [], rules: [], agent_memory: false, preferences: false } },
        ],
        lint,
        garden,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const lintBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        /rapport qualité/i.test(b.textContent ?? ""),
      ) as HTMLButtonElement;
      const gardenBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        /jardiner/i.test(b.textContent ?? ""),
      ) as HTMLButtonElement;

      await act(async () => {
        lintBtn.click();
      });
      expect(lint).toHaveBeenCalledWith("perso");
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("lint failed: unreadable note"), "error");

      await act(async () => {
        gardenBtn.click();
      });
      expect(garden).toHaveBeenCalledWith("perso");
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("garden failed: disk readonly"), "error");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("affiche immédiatement les coffres dès profileJson sans attendre vaultsHealth, et une animation tant que le profil charge", async () => {
    let resolveProfile!: (p: ProfileJson) => void;
    const pendingProfile = new Promise<ProfileJson>((r) => {
      resolveProfile = r;
    });
    const neverHealth = new Promise<never>(() => {});

    state.store = {
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        profileJson: () => pendingProfile,
        vaultsHealth: () => neverHealth,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      expect(host.querySelector(".loading-block")).not.toBeNull();

      await act(async () => {
        resolveProfile(baseProfile);
      });

      expect(host.querySelector(".loading-block")).toBeNull();
      expect(host.textContent).toContain("perso");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

describe("Vaults Git sync multi-machines (T-011)", () => {
  it("signale pulled et conflict dans backupFeedback()", () => {
    const pulled = backupFeedback([
      { vault: "perso", files: 0, committed: false, pulled: 2, conflict: false, skipped_no_repo: false, pushed: null, error: null },
    ]);
    expect(pulled.level).toBe("ok");
    expect(pulled.text).toContain("2 commit(s) tiré(s)");

    const conflict = backupFeedback([
      { vault: "perso", files: 0, committed: false, pulled: 0, conflict: true, skipped_no_repo: false, pushed: null, error: "rebase annulé" },
    ]);
    expect(conflict.level).toBe("error");
    expect(conflict.text).toContain("conflit Git");
  });

  it("bascule Commit local auto / Synchroniser avec origin et lance Synchroniser maintenant", async () => {
    const toast = vi.fn();
    const backupVaults = vi.fn(async () => [
      { vault: "perso", files: 1, committed: true, pulled: 1, conflict: false, skipped_no_repo: false, pushed: true, error: null },
    ]);
    const prof: ProfileJson = {
      ...baseProfile,
      vaults: [{ ...baseProfile.vaults[0], git_backup: true, git_push: false }],
    };

    state.store = {
      toast,
      refresh: vi.fn(),
      b: {
        profileJson: async () => prof,
        vaultsHealth: async () => [
          { id: "perso", exists: true, obsidian: true, refs: { is_default: true, watchers: [], rules: [], agent_memory: false, preferences: false } },
        ],
        backupVaults,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const syncRemoteSwitch = host.querySelector('button[role="switch"][aria-label="Synchroniser avec origin"]') as HTMLButtonElement;
      const syncNowBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
        /Synchroniser maintenant/i.test(btn.textContent ?? ""),
      ) as HTMLButtonElement;
      expect(syncRemoteSwitch).toBeTruthy();
      expect(syncNowBtn).toBeTruthy();
      expect(syncRemoteSwitch.getAttribute("aria-checked")).toBe("false");

      await act(async () => {
        syncRemoteSwitch.click();
      });
      expect(syncRemoteSwitch.getAttribute("aria-checked")).toBe("true");

      await act(async () => {
        syncNowBtn.click();
      });
      expect(backupVaults).toHaveBeenCalledWith("perso", true);
      expect(host.textContent).toContain("1 commit(s) tiré(s)");
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("1 commit(s) tiré(s)"), "ok");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});


describe("Vaults sélection et brouillon", () => {
  it("permet de réessayer après l'échec du premier chargement", async () => {
    const profileJson = vi.fn().mockRejectedValueOnce(new Error("profile unavailable")).mockResolvedValue(baseProfile);
    state.store = { b: { profileJson, vaultsHealth: vi.fn(async () => []) }, toast: vi.fn(), refresh: vi.fn() };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("profile unavailable");
      await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
      expect(host.querySelector('.vx-card[aria-label="perso"]')).toBeTruthy();
      expect(host.querySelector('[role="alert"]')).toBeNull();
    } finally { act(() => root.unmount()); }
  });

  it("ne remplace pas un brouillon par la réponse tardive du premier chargement", async () => {
    let complete: ((profile: ProfileJson) => void) | undefined;
    state.store = { profile: baseProfile, b: { profileJson: vi.fn(() => new Promise<ProfileJson>((resolve) => { complete = resolve; })), vaultsHealth: vi.fn(async () => []) }, toast: vi.fn(), refresh: vi.fn() };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} activeVault="perso" selectVault={vi.fn()} />));
      const secret = Array.from(host.querySelectorAll<HTMLButtonElement>('.vx-opt')).find((button) => button.querySelector('b')?.textContent === "secrète")!;
      await act(async () => secret.click());
      await act(async () => complete?.(baseProfile));
      expect(secret.getAttribute("aria-pressed")).toBe("true");
      expect(host.querySelector('.vx-savebar')).toBeTruthy();
    } finally { act(() => root.unmount()); }
  });

  it("garde les modifications du premier coffre après une sélection externe puis un échec d'enregistrement", async () => {
    const profile = { ...baseProfile, vaults: [...baseProfile.vaults, { ...baseProfile.vaults[0], id: "work" }] };
    const saveProfileJson = vi.fn().mockRejectedValueOnce(new Error("save unavailable")).mockResolvedValue(undefined);
    state.store = { profile, b: { profileJson: vi.fn(async () => profile), vaultsHealth: vi.fn(async () => []), saveProfileJson }, toast: vi.fn(), refresh: vi.fn() };
    const host = document.createElement("div");
    const root = createRoot(host);
    const selectVault = vi.fn();
    /** Simule la sélection partagée depuis la barre latérale. */
    const render = (activeVault: string) => root.render(<Vaults go={vi.fn()} ascii={false} setAscii={vi.fn()} activeVault={activeVault} selectVault={selectVault} />);
    try {
      await act(async () => render("perso"));
      const secret = Array.from(host.querySelectorAll<HTMLButtonElement>('.vx-opt')).find((button) => button.querySelector('b')?.textContent === "secrète")!;
      expect(secret).toBeTruthy();
      await act(async () => secret.click());
      expect(host.querySelector('.vx-savebar')).toBeTruthy();
      await act(async () => render("work"));
      expect(host.querySelector('.vx-card[aria-label="work"]')).toBeTruthy();
      await act(async () => host.querySelector<HTMLButtonElement>('.vx-savebar .btn-primary')!.click());
      expect(host.querySelector('.vx-savebar')).toBeTruthy();
      await act(async () => host.querySelector<HTMLButtonElement>('.vx-savebar .btn-primary')!.click());
      expect(saveProfileJson).toHaveBeenLastCalledWith(expect.objectContaining({ vaults: [expect.objectContaining({ id: "perso", sensitivity: "secret" }), expect.objectContaining({ id: "work", sensitivity: "private" })] }), profile);
      expect(host.querySelector('.vx-savebar')).toBeNull();
    } finally { act(() => root.unmount()); }
  });
});
