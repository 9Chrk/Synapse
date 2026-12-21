import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SearchHit } from "../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../store", () => ({ useSy: () => state.store }));
import { Palette } from "./Palette";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Reproduit la saisie dans le champ contrôlé par React. */
function typeQuery(field: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("Commandes sur l’historique", () => {
  it("exige un accord explicite et permet de revenir à la recherche", async () => {
    const undoHours = vi.fn(async () => ({ reverted: 1, conflicts: [], errors: [] }));
    const refresh = vi.fn();
    const onClose = vi.fn();
    const searchNotes = vi.fn(async () => []);
    state.store = { b: { undoHours, searchNotes }, refresh, toast: vi.fn() };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Palette onClose={onClose} go={vi.fn()} initialQuery="Annuler les écritures" />));
      const choose = () => host.querySelector<HTMLElement>('[role="option"]')!.click();
      act(choose);
      expect(undoHours).not.toHaveBeenCalled();
      expect(host.querySelector('[role="alertdialog"]')).toBeTruthy();
      expect(document.activeElement?.textContent).toBe("Retour");
      await act(async () => { await vi.advanceTimersByTimeAsync(220); });
      expect(searchNotes).not.toHaveBeenCalled();
      act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(document.activeElement?.getAttribute("role")).toBe("combobox");
      expect(undoHours).not.toHaveBeenCalled();
      act(choose);
      await act(async () => host.querySelector<HTMLButtonElement>(".btn-danger")!.click());
      expect(undoHours).toHaveBeenCalledExactlyOnceWith(1);
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally { act(() => root.unmount()); host.remove(); }
  });
});

describe("Recherche différée dans la palette", () => {
  it("conserve la commande choisie au clavier quand une note arrive devant elle", async () => {
    const note = { vault: "cours", path: "Notes.md", title: "Les notes du cours", snippet: "", score: 1 };
    const searchNotes = vi.fn(async () => [note]);
    const openNote = vi.fn(async () => {});
    state.store = { b: { searchNotes, openNote }, toast: vi.fn() };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Palette onClose={vi.fn()} go={vi.fn()} initialQuery="Annuler les écritures" />));
      const field = host.querySelector("input")!;
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })); });
      await act(async () => { await vi.advanceTimersByTimeAsync(199); });
      expect(searchNotes).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(searchNotes).toHaveBeenCalledExactlyOnceWith("Annuler les écritures", undefined, 6);
      expect(host.textContent).toContain(note.title);
      expect(host.querySelector('[aria-selected="true"]')?.textContent).toContain("Annuler les écritures");
      act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); });
      expect(host.querySelector('[role="alertdialog"]')).toBeTruthy();
      expect(openNote).not.toHaveBeenCalled();
    } finally { act(() => root.unmount()); host.remove(); }
  });

  it("ignore les réponses tardives et annule une recherche encore en attente au démontage", async () => {
    let finish!: (hits: SearchHit[]) => void;
    const first = new Promise<SearchHit[]>((resolve) => { finish = resolve; });
    const hit = { vault: "cours", path: "Suites.md", title: "Suites numériques", snippet: "", score: 1 };
    const searchNotes = vi.fn().mockReturnValueOnce(first).mockResolvedValueOnce([hit]);
    state.store = { b: { searchNotes }, toast: vi.fn() };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Palette onClose={vi.fn()} go={vi.fn()} initialQuery="matrices" />));
      const field = host.querySelector("input")!;
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      act(() => typeQuery(field, "  suites  "));
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(searchNotes).toHaveBeenLastCalledWith("suites", undefined, 6);
      await act(async () => { finish([{ ...hit, title: "Matrices carrées" }]); });
      expect(host.textContent).toContain("Suites numériques");
      expect(host.textContent).not.toContain("Matrices carrées");
      act(() => typeQuery(field, "limites"));
    } finally { act(() => root.unmount()); host.remove(); }
    await vi.advanceTimersByTimeAsync(250);
    expect(searchNotes).toHaveBeenCalledTimes(2);
  });
});
