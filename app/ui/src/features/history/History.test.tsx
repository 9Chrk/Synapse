// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { HistoryDiff, HistoryEntry, UndoReport } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { History } from "./History";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const multiVaultEntry: HistoryEntry = {
  job_id: "job-mv",
  source_name: "notes-communes.md",
  state: "applied",
  updated_at: "2026-12-01T10:00:00Z",
  vault_id: "etude",
  vault_name: "ULBVault",
  last_error: null,
  files: [
    { vault: "etude", vault_name: "ULBVault", path: "01-Cours/Note.md", kind: "created", reverted: false },
    { vault: "perso", vault_name: "PersonalVault", path: "01-Cours/Note.md", kind: "modified", reverted: false },
  ],
};

describe("History (SY-17 & SY-10)", () => {
  it("ouvre le bon traitement sur une page plus ancienne, y compris un fichier ignoré", async () => {
    const rows = Array.from({ length: 72 }, (_, i) => ({
      ...multiVaultEntry, job_id: "h-" + i, source_name: "note-" + i + ".md", state: "skipped", files: [],
    }));
    const history = vi.fn(async (n: number, offset: number) => rows.slice(offset, offset + n));
    const jobLocation = vi.fn(async () => ["skipped", 64]);
    state.store = { jobs: [], b: { history, jobLocation }, toast: vi.fn(), refresh: vi.fn() };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<History go={vi.fn()} ascii={false} setAscii={vi.fn()} focusJobId="h-64" />));
      expect(jobLocation).toHaveBeenCalledWith("h-64", ["applied", "failed", "cancelled", "skipped"]);
      expect(history).toHaveBeenLastCalledWith(50, 50);
      expect(host.querySelector(".hist-row[aria-expanded=true]")?.textContent).toContain("note-64.md");
    } finally { act(() => root.unmount()); }
  });

  it("distingue deux fichiers au même chemin relatif dans deux coffres, passe f.vault à historyDiff/openInObsidian et différencie supprimé vs modifié", async () => {
    const historyDiff = vi.fn(async (_job: string, path: string, vault?: string): Promise<HistoryDiff> => {
      if (vault === "etude") {
        return { vault: "etude", path, kind: "created", before: "avant", after: null, changed_since: true };
      }
      return { vault: "perso", path, kind: "modified", before: "v1", after: "v2-edite", changed_since: true };
    });
    const openInObsidian = vi.fn(async () => {});
    const undoJob = vi.fn(async (): Promise<UndoReport> => ({
      reverted: 1,
      reverted_paths: ["01-Cours/Note.md"],
      conflicts: ["perso:01-Cours/Note.md"],
      errors: [],
    }));
    const toast = vi.fn();

    state.store = {
      jobs: [],
      toast,
      refresh: vi.fn(),
      b: {
        history: vi.fn(async () => [multiVaultEntry]),
        historyDiff,
        openInObsidian,
        undoJob,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<History go={vi.fn()} ascii={false} setAscii={vi.fn()} focusJobId="job-mv" clearFocusJob={vi.fn()} />);
      });

      // Deux badges de coffres distincts pour le même chemin relatif.
      const fileItems = host.querySelectorAll(".hist-body ul.list > li");
      expect(fileItems.length).toBe(2);
      expect(fileItems[0].textContent).toContain("ULBVault");
      expect(fileItems[1].textContent).toContain("PersonalVault");

      // Clic sur le fichier dans etude -> diff supprimé (`after === null`).
      const etudeDiffBtn = fileItems[0].querySelector("button") as HTMLButtonElement;
      await act(async () => {
        etudeDiffBtn.click();
      });
      expect(historyDiff).toHaveBeenCalledWith("job-mv", "01-Cours/Note.md", "etude");
      expect(host.textContent).toContain("Le fichier a été supprimé du coffre depuis l'écriture.");

      // Clic sur le fichier dans perso -> diff modifié (`after !== null && changed_since`).
      const persoDiffBtn = fileItems[1].querySelector("button") as HTMLButtonElement;
      await act(async () => {
        persoDiffBtn.click();
      });
      expect(historyDiff).toHaveBeenLastCalledWith("job-mv", "01-Cours/Note.md", "perso");
      expect(host.textContent).toContain("Le fichier a été modifié depuis l'écriture.");

      // Clic sur "Ouvrir dans Obsidian" sur le second fichier -> transmet vault="perso".
      const openBtns = Array.from(fileItems[1].querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Ouvrir dans Obsidian"),
      ) as HTMLButtonElement;
      await act(async () => {
        openBtns.click();
      });
      expect(openInObsidian).toHaveBeenCalledWith("job-mv", "01-Cours/Note.md", "perso");

      // SY-10 : Défaire ces écritures affiche un toast warn mentionnant annulés ET conflits.
      const undoBtn = Array.from(host.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Défaire ces écritures"),
      ) as HTMLButtonElement;
      await act(async () => {
        undoBtn.click();
        undoBtn.click();
      });
      expect(undoJob).toHaveBeenCalledTimes(1);
      expect(undoJob).toHaveBeenCalledWith("job-mv");
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("perso:01-Cours/Note.md"), "warn");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("garde strictement moins de 100 nœuds DOM et pagine proprement sur 250 entrées", async () => {
    const allEntries: HistoryEntry[] = Array.from({ length: 250 }, (_, i) => ({
      job_id: `job-${i}`,
      source_name: `note-${i}.md`,
      state: "applied",
      updated_at: "2026-12-01T10:00:00Z",
      vault_id: "etude",
      vault_name: "ULBVault",
      last_error: null,
      files: [{ vault: "etude", vault_name: "ULBVault", path: `01-Cours/N-${i}.md`, kind: "created", reverted: false }],
    }));
    const history = vi.fn(async (limit = 50, offset = 0) => allEntries.slice(offset, offset + limit));
    state.store = {
      jobs: [],
      toast: vi.fn(),
      refresh: vi.fn(),
      b: { history, historyDiff: vi.fn(), openInObsidian: vi.fn(), undoJob: vi.fn() },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<History go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const rows0 = host.querySelectorAll("ul.hist > li");
      expect(rows0.length).toBe(50);
      expect(rows0.length).toBeLessThan(100);
      expect(host.textContent).toContain("note-0.md");
      expect(host.textContent).not.toContain("note-50.md");

      const nextBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("nav[aria-label='Pagination de l\\'historique'] button"))
        .find((b) => b.textContent === "Suivant")!;
      await act(async () => {
        nextBtn.click();
      });

      expect(history).toHaveBeenLastCalledWith(50, 50);
      const rows1 = host.querySelectorAll("ul.hist > li");
      expect(rows1.length).toBe(50);
      expect(rows1.length).toBeLessThan(100);
      expect(host.textContent).toContain("note-50.md");
      expect(host.textContent).not.toContain("note-0.md");

      const prevBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("nav[aria-label='Pagination de l\\'historique'] button"))
        .find((b) => b.textContent === "Précédent")!;
      await act(async () => {
        prevBtn.click();
      });

      expect(history).toHaveBeenLastCalledWith(50, 0);
      expect(host.querySelectorAll("ul.hist > li").length).toBe(50);
      expect(host.textContent).toContain("note-0.md");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
  it("efface le diff précédent pendant le chargement d’un autre coffre", async () => {
    let resolveSecond!: (diff: HistoryDiff) => void;
    const second = new Promise<HistoryDiff>((resolve) => { resolveSecond = resolve; });
    state.store = { jobs: [], toast: vi.fn(), refresh: vi.fn(), b: {
      history: async () => [multiVaultEntry],
      historyDiff: async (_job: string, path: string, vault: string) => vault === "etude"
        ? { vault, path, kind: "created", before: null, after: "premier contenu", changed_since: false }
        : second,
    } };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<History go={vi.fn()} ascii={false} setAscii={vi.fn()} focusJobId="job-mv" />));
      const files = host.querySelectorAll<HTMLButtonElement>(".hist-file-btn");
      await act(async () => files[0].click());
      expect(host.querySelector(".diff")?.textContent).toContain("premier contenu");
      await act(async () => files[1].click());
      expect(host.querySelector(".diff")).toBeNull();
      await act(async () => resolveSecond({ vault: "perso", path: "01-Cours/Note.md", kind: "modified", before: null, after: "second contenu", changed_since: false }));
      expect(host.querySelector(".diff")?.textContent).toContain("second contenu");
    } finally { act(() => root.unmount()); }
  });

});
