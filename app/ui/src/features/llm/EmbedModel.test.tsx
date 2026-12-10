// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Backend, LlmDetection } from "../../ipc/api";
import { EmbedModel } from "./EmbedModel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Monte le composant dans un conteneur jsdom et renvoie ce conteneur avec sa fonction de démontage. */
async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: () => (act(() => root.unmount()), host.remove()) };
}

describe("EmbedModel (T-009)", () => {
  it("enregistre un modèle détecté en un clic, puis repasse en plein texte", async () => {
    const setEmbedModel = vi.fn(async (m: string | null) => m);
    const toast = vi.fn();
    const onSaved = vi.fn();
    const det = { ollama: { models: ["llama3.2", "nomic-embed-text"] } } as unknown as LlmDetection;
    const b = { setEmbedModel } as unknown as Backend;
    const { host, done } = await mount(<EmbedModel b={b} current={undefined} det={det} toast={toast} onSaved={onSaved} />);
    try {
      const chips = [...host.querySelectorAll<HTMLButtonElement>(".chip")].map((c) => c.textContent);
      expect(chips).toEqual(["nomic-embed-text"]);
      await act(async () => host.querySelector<HTMLButtonElement>(".chip")!.click());
      expect(setEmbedModel).toHaveBeenCalledWith("nomic-embed-text");
      expect(onSaved).toHaveBeenCalled();
      expect(toast.mock.calls[0][0]).toContain("réindexation");
    } finally {
      done();
    }

    const again = await mount(<EmbedModel b={b} current="nomic-embed-text" det={det} toast={toast} onSaved={onSaved} />);
    try {
      const off = [...again.host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Plein texte seul")!;
      await act(async () => off.click());
      expect(setEmbedModel).toHaveBeenLastCalledWith(null);
    } finally {
      again.done();
    }
  });

  it("ne s'affiche pas si le backend ne sait pas régler le modèle (simulation)", async () => {
    const { host, done } = await mount(<EmbedModel b={{} as Backend} det={null} toast={vi.fn()} onSaved={vi.fn()} />);
    expect(host.textContent).toBe("");
    done();
  });
});
