// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { LangContext } from "../../i18n";
import { Howto } from "./Howto";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Guide au clavier", () => {
  it("sélectionne la dernière étape avec Fin, en anglais et sans lecture automatique", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const go = vi.fn();
    try {
      await act(async () => { root.render(<LangContext.Provider value="en"><Howto go={go} ascii={false} setAscii={vi.fn()} howtoStep={0} /></LangContext.Provider>); });
      const nodes = Array.from(host.querySelectorAll<HTMLButtonElement>(".howto-node"));
      nodes[0].focus();
      await act(async () => { nodes[0].dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true })); });
      expect(document.activeElement).toBe(nodes.at(-1));
      expect(nodes.at(-1)?.getAttribute("aria-current")).toBe("step");
      expect(host.querySelector("h3")?.textContent).toBe("Maintain and back up");
      expect(host.querySelector('button[aria-pressed="false"]')).toBeTruthy();
      await act(async () => { host.querySelector<HTMLButtonElement>(".howto-where button")!.click(); });
      expect(go).toHaveBeenCalledWith("vaults", expect.objectContaining({ fromHowto: expect.objectContaining({ stepIndex: nodes.length - 1 }) }));
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
    }
  });
});
