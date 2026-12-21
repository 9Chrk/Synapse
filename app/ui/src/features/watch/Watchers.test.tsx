// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { ProfileJson } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Watchers } from "./Watchers";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(el: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function makeProfile(): ProfileJson {
  return {
    version: 2,
    default_vault: "perso",
    vaults: [
      {
        id: "perso",
        path: "~/Obsidian/Perso",
        archive_dir: "99-Archives",
        inbox_dir: "00-Inbox",
        sensitivity: "private",
        policy: "review",
        auto_threshold: 0.8,
        git_snapshot: true,
        folders: { "00-Inbox": {} },
      },
    ],
    watchers: [
      { id: "w1", path: "~/Inbox1", vault: "perso", pipeline: "ingest-default", include: ["*"], exclude: [".*"], paused: false },
      { id: "w2", path: "~/Inbox2", vault: "perso", pipeline: "ingest-default", include: ["*.md"], exclude: [], paused: false },
    ],
    providers: [],
    llm: { policy: "local_only", routing: {}, local_fallback: true },
    routing: { rules: [] },
    redact: { extra_patterns: [], entropy: true },
    app: { ascii_background: false, updates: false, language: "fr", default_pipeline: "default", preview_prompts: false, thermal_mode: "balanced" },
  };
}

describe("Watchers IDs, glob drafts & error handling (SY-103)", () => {
  it("génère un identifiant unique après suppression du premier watcher et ajout", async () => {
    const saveProfileJson = vi.fn(async () => {});
    state.store = {
      toast: vi.fn(),
      refresh: vi.fn(),
      status: { paused: [] },
      b: {
        profileJson: async () => makeProfile(),
        saveProfileJson,
        setPause: vi.fn(async () => {}),
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Watchers go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const removeBtns = Array.from(host.querySelectorAll("button")).filter((b) => /retirer/i.test(b.textContent ?? ""));
      expect(removeBtns).toHaveLength(2);

      // Remove w1, leaving [w2]
      await act(async () => {
        removeBtns[0].click();
      });

      const addBtn = Array.from(host.querySelectorAll("button")).find((b) => /\+ ajouter/i.test(b.textContent ?? ""))!;
      await act(async () => {
        addBtn.click();
      });

      const legends = Array.from(host.querySelectorAll("fieldset legend")).map((l) => l.textContent?.trim());
      expect(legends).toHaveLength(2);
      expect(new Set(legends).size).toBe(2);
      expect(legends).toContain("w2");
      expect(legends).toContain("source");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("préserve le brouillon en cas de lecture tardive et conserve la base d’un enregistrement refusé", async () => {
    const profile = makeProfile();
    let finish!: (value: ProfileJson) => void;
    const read = new Promise<ProfileJson>((resolve) => { finish = resolve; });
    const saveProfileJson = vi.fn().mockRejectedValueOnce(new Error("conflit")).mockResolvedValue(undefined);
    state.store = { profile, toast: vi.fn(), refresh: vi.fn(), status: { paused: [] }, b: { profileJson: () => read, saveProfileJson } };
    const host = document.createElement("div");
    const root = createRoot(host);
    /** Déclenche le bouton d’enregistrement à partir du formulaire courant. */
    const save = () => Array.from(host.querySelectorAll("button")).find((button) => /^enregistrer$/i.test(button.textContent?.trim() ?? ""))!.click();
    try {
      await act(async () => root.render(<Watchers go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      const input = host.querySelector<HTMLInputElement>(".watch-source input")!;
      await act(async () => setInputValue(input, "documents"));
      await act(async () => finish({ ...profile, app: { ...profile.app, language: "en" } }));
      expect(input.value).toBe("documents");
      await act(async () => save());
      await act(async () => save());
      expect(saveProfileJson).toHaveBeenCalledTimes(2);
      expect(saveProfileJson.mock.calls[0][1]).toEqual(profile);
      expect(saveProfileJson.mock.calls[1]).toEqual(saveProfileJson.mock.calls[0]);
      await act(async () => save());
      expect(saveProfileJson.mock.calls[2][1]).toEqual(saveProfileJson.mock.calls[1][0]);
    } finally { act(() => root.unmount()); }
  });

  it("permet de taper '*.pdf, *.md' caractère par caractère sans perdre la virgule", async () => {
    const saveProfileJson = vi.fn(async () => {});
    state.store = {
      toast: vi.fn(),
      refresh: vi.fn(),
      status: { paused: [] },
      b: {
        profileJson: async () => makeProfile(),
        saveProfileJson,
        setPause: vi.fn(async () => {}),
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Watchers go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const includeLabel = Array.from(host.querySelectorAll("label")).find((l) => /inclure/i.test(l.textContent ?? ""))!;
      const input = includeLabel.querySelector("input") as HTMLInputElement;

      const target = "*.pdf, *.md";
      let typed = "";
      for (const ch of target) {
        typed += ch;
        await act(async () => {
          setInputValue(input, typed);
        });
        expect(input.value).toBe(typed);
      }

      const saveBtn = Array.from(host.querySelectorAll("button")).find((b) => /^enregistrer$/i.test(b.textContent?.trim() ?? ""))!;
      await act(async () => {
        saveBtn.click();
      });

      expect(saveProfileJson).toHaveBeenCalledTimes(1);
      const saved = (saveProfileJson.mock.calls as unknown as [ProfileJson][])[0][0];
      expect((saveProfileJson.mock.calls as unknown as [ProfileJson, ProfileJson][])[0][1]).toEqual(makeProfile());
      expect(saved.watchers[0].include).toEqual(["*.pdf", "*.md"]);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("affiche un toast d'erreur quand setPause échoue", async () => {
    const toast = vi.fn();
    const setPause = vi.fn(async () => {
      throw new Error("daemon unreachable");
    });
    state.store = {
      toast,
      refresh: vi.fn(),
      status: { paused: [] },
      b: {
        profileJson: async () => makeProfile(),
        saveProfileJson: vi.fn(async () => {}),
        setPause,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Watchers go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const pauseBtn = Array.from(host.querySelectorAll("button")).find((b) => /pause/i.test(b.textContent ?? ""))!;
      await act(async () => {
        pauseBtn.click();
      });

      expect(setPause).toHaveBeenCalledWith({ scope: "source", id: "w1" }, true);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("daemon unreachable"), "error");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("affiche un bandeau d'erreur au lieu d'un écran vide quand profileJson échoue", async () => {
    const toast = vi.fn();
    state.store = {
      toast,
      refresh: vi.fn(),
      status: { paused: [] },
      b: {
        profileJson: vi.fn().mockRejectedValueOnce(new Error("corrupt profile")).mockResolvedValueOnce(makeProfile()),
        saveProfileJson: vi.fn(async () => {}),
        setPause: vi.fn(async () => {}),
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Watchers go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const alert = host.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain("corrupt profile");
      const retry = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.includes("Réessayer"))!;
      await act(async () => { retry.click(); });
      expect(host.querySelector(".watch-source")).toBeTruthy();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("corrupt profile"), "error");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("permet de renommer une source existante (ex. inbox → mes-cours) sans perdre le focus ni casser la sauvegarde", async () => {
    const saveProfileJson = vi.fn(async () => {});
    const prof = {
      ...makeProfile(),
      watchers: [
        { id: "inbox", path: "~/Inbox", vault: "perso", pipeline: "default", include: ["*"], exclude: [], paused: false },
      ],
    };
    state.store = {
      toast: vi.fn(),
      refresh: vi.fn(),
      status: { paused: [] },
      b: {
        profileJson: async () => prof,
        saveProfileJson,
        setPause: vi.fn(async () => {}),
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Watchers go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const nameInput = host.querySelector<HTMLInputElement>('input[aria-label="Nom de la source"]')!;
      expect(nameInput.value).toBe("inbox");

      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(nameInput, "mes-cours");
        nameInput.dispatchEvent(new Event("input", { bubbles: true }));
      });

      expect(host.querySelector("fieldset legend")?.textContent?.trim()).toBe("mes-cours");
      const saveBtn = Array.from(host.querySelectorAll("button")).find((b) => /^enregistrer$/i.test(b.textContent?.trim() ?? ""))!;
      await act(async () => {
        saveBtn.click();
      });

      expect(saveProfileJson).toHaveBeenCalledTimes(1);
      const saved = (saveProfileJson.mock.calls[0] as unknown as [ProfileJson])[0];
      expect(saved.watchers[0].id).toBe("mes-cours");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
