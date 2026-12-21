// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { navigateTabs } from "./tabs";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("change d'onglet au clavier, saute les choix indisponibles et respecte les raccourcis", () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const choose = vi.fn();
  try {
    act(() => root.render(<div role="tablist" onKeyDown={navigateTabs}>
      {[0, 1, 2, 3].map((id) => <button key={id} role="tab" disabled={id === 1} onClick={() => choose(id)}>{id}</button>)}
    </div>));
    const tabs = host.querySelectorAll("button");
    const press = (key: string, ctrlKey = false) => document.activeElement?.dispatchEvent(
      new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }),
    );
    tabs[0].focus();
    press("ArrowRight");
    expect(document.activeElement).toBe(tabs[2]);
    press("Home");
    press("ArrowLeft");
    press("ArrowRight");
    press("End");
    expect(document.activeElement).toBe(tabs[3]);
    press("ArrowRight", true);
    press("Tab");
    expect(choose.mock.calls).toEqual([[2], [0], [3], [0], [3]]);
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
