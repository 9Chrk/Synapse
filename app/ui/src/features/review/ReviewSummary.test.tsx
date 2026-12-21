// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Job, WritePlan } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));
import { Review } from "./Review";
import { ReviewSummary } from "./ReviewSummary";
import { runReviewCommand, runReviewCommands } from "./ReviewAgreement";
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const job: Job = {
  id: "sample", kind: "ingest", state: "needs_review", stage: "review",
  source: { origin: { kind: "cli" }, name: "sample.txt", path: null, sha256: "sample" },
  attempts: 0, priority: 0, est_tokens: 0, vault: "demo", pipeline: "default",
  last_error: null, created_at: "", updated_at: "", acked_at: null,
};
const plan: WritePlan = { job_id: job.id, vault: "demo", ops: [], confidence: 0.9, rationale: "demo", provider_usage: [], base: [] };

/** Monte un résumé isolé et rend les contrôles de décision. */
async function mount() {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ReviewSummary go={vi.fn()} />));
  return { host, dispose: () => { act(() => root.unmount()); host.remove(); },
    apply: () => Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Appliquer →")! };
}

describe("résumé de revue", () => {
  it("ne rend rien sans plan en attente", async () => {
    state.store = { jobs: [], refresh: vi.fn(), toast: vi.fn(), b: null };
    const view = await mount();
    expect(view.host.innerHTML).toBe("");
    view.dispose();
  });

  it("impose une nouvelle lecture quand le snapshot change avant la décision", async () => {
    let revision = "first";
    const approve = vi.fn(async () => ({ ...job, state: "applied" }));
    state.store = { jobs: [job], refresh: vi.fn(), toast: vi.fn(), b: {
      reviewSnapshot: vi.fn(async () => [[{ op: "create_note", path: "sample.md", before: null, after: revision }], plan, null, revision]),
      approve, reject: vi.fn(),
    } };
    const view = await mount();
    try {
      expect(view.host.textContent).toContain("first");
      revision = "second";
      await act(async () => view.apply().click());
      expect(approve).not.toHaveBeenCalled();
      expect(view.host.textContent).toContain("Le plan a changé");
      expect(view.host.textContent).toContain("second");
      await act(async () => view.apply().click());
      expect(approve).toHaveBeenCalledExactlyOnceWith(job.id, undefined, "second");
    } finally { view.dispose(); }
  });

  it("bloque le raccourci de revue pendant une décision de l’accueil", async () => {
    let finish!: () => void;
    const approve = vi.fn(() => new Promise<Job>((resolve) => { finish = () => resolve({ ...job, state: "applied" }); }));
    state.store = { jobs: [job], refresh: vi.fn(), toast: vi.fn(), b: {
      profileJson: async () => ({ vaults: [] }),
      reviewSnapshot: async () => [[{ op: "create_note", path: "sample.md", before: null, after: "demo" }], plan, null, "revision"],
      approve, reject: vi.fn(),
    } };
    const view = await mount();
    const otherHost = document.createElement("div");
    const otherRoot = createRoot(otherHost);
    try {
      await act(async () => otherRoot.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      await act(async () => { view.apply().click(); });
      expect(approve).toHaveBeenCalledTimes(1);
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
      expect(approve).toHaveBeenCalledTimes(1);
      await act(async () => { finish(); });
      await act(async () => otherRoot.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} active={false} />));
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "r" })); });
      expect((state.store as { b: { reject: ReturnType<typeof vi.fn> } }).b.reject).not.toHaveBeenCalled();
    } finally { act(() => otherRoot.unmount()); view.dispose(); }
  });

  it("réserve un job simultanément entre résumé, revue et lot", async () => {
    let finish!: () => void;
    const command = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const first = runReviewCommand("locked", command);
    const duplicate = vi.fn(async () => {});
    expect(await runReviewCommand("locked", duplicate)).toBe(false);
    expect(await runReviewCommands(["other", "locked"], duplicate)).toBe(false);
    expect(duplicate).not.toHaveBeenCalled();
    finish();
    expect(await first).toBe(true);
    expect(await runReviewCommand("locked", duplicate)).toBe(true);
  });
});
