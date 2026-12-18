import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../store", () => ({ useSy: () => state.store }));
import { Palette } from "./Palette";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Commandes sur l’historique", () => {
  it("exige un accord explicite et permet de revenir à la recherche", async () => {
    const undoHours = vi.fn(async () => ({ reverted: 1, conflicts: [], errors: [] }));
    const refresh = vi.fn();
    const onClose = vi.fn();
    state.store = { b: { undoHours }, refresh, toast: vi.fn() };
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
