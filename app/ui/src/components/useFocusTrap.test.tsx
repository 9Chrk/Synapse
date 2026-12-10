// @vitest-environment jsdom
import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useFocusTrap } from "./useFocusTrap";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Dialogue minimal piloté par un bouton déclencheur. */
function Harness({ onEscape }: { onEscape: () => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = () => {
    onEscape();
    setOpen(false);
  };
  useFocusTrap(ref, { active: open, onEscape: close });
  return (
    <>
      <button id="opener" onClick={() => setOpen(true)}>Ouvrir</button>
      {open && (
        <div ref={ref} role="dialog" aria-modal="true" tabIndex={-1}>
          <button id="first">Premier</button>
          <button id="disabled" disabled>Inactif</button>
          <button id="last">Dernier</button>
        </div>
      )}
    </>
  );
}

/** Envoie une touche au document (phase de capture, comme le hook). */
const press = (key: string, shiftKey = false) => document.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));

describe("useFocusTrap (T-019)", () => {
  it("focalise le premier élément, boucle Tab / Maj+Tab, ferme sur Échap et rend le focus", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const onEscape = vi.fn();
    await act(async () => root.render(<Harness onEscape={onEscape} />));
    const opener = host.querySelector<HTMLButtonElement>("#opener")!;
    opener.focus();
    await act(async () => opener.click());
    expect(document.activeElement?.id).toBe("first");

    host.querySelector<HTMLButtonElement>("#last")!.focus();
    act(() => press("Tab"));
    expect(document.activeElement?.id).toBe("first");
    act(() => press("Tab", true));
    expect(document.activeElement?.id).toBe("last");

    await act(async () => press("Escape"));
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(opener);
    act(() => root.unmount());
    host.remove();
  });
});
