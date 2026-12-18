// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Job } from "../../ipc/api";
import { Ingestion } from "./Ingestion";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const job: Job = { id: "file-1", kind: "ingest", source: { name: "meeting.md", path: null, origin: { kind: "drop" }, sha256: "test" }, state: "running", stage: "distill", attempts: 1, priority: 0, est_tokens: 1200, vault: "Work", pipeline: "default", last_error: null, created_at: "", updated_at: "", acked_at: null };

/** Monte le panneau isolément pour vérifier ses données et sa navigation. */
async function render(jobs: Job[], check: (host: HTMLDivElement, go: ReturnType<typeof vi.fn>) => void) {
  const host = document.createElement("div");
  const root = createRoot(host);
  const go = vi.fn();
  try { await act(async () => root.render(<Ingestion jobs={jobs} go={go} />)); check(host, go); }
  finally { act(() => root.unmount()); }
}

describe("Ingestion réelle", () => {
  it("montre l'étape persistée sans inventer de pourcentage ni coût", async () => {
    await render([job], (host, go) => {
      expect(host.querySelector('[aria-current="step"]')?.textContent).toContain("Distiller");
      expect(host.textContent).toContain("meeting.md");
      expect(host.textContent).not.toMatch(/%|€/);
      host.querySelector<HTMLButtonElement>("button")!.click();
      expect(go).toHaveBeenCalledWith("queue", { jobId: "file-1" });
    });
  });
  it("ne marque aucune étape terminée quand le fichier attend en file", async () => {
    await render([{ ...job, state: "queued" }], (host) => {
      expect(host.querySelector(".done, [aria-current] ")).toBeNull();
      expect(host.textContent).toContain("En file");
    });
  });
  it("propose le dépôt au repos sans document d'exemple", async () => {
    await render([], (host, go) => {
      expect(host.textContent).toContain("Rien en cours");
      expect(host.querySelector(".hm-pipeline")).toBeNull();
      host.querySelector<HTMLButtonElement>("button")!.click();
      expect(go).toHaveBeenCalledWith("drop");
    });
  });
});
