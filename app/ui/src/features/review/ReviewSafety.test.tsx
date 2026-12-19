// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Job, ReviewSnapshot, WritePlan } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));
import { Review } from "./Review";
import { ReviewSummary } from "./ReviewSummary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const stale = "La note a changé depuis l’aperçu.";

/** Reproduit deux documents homonymes dans le même coffre. */
function job(id: string): Job {
  return {
    id, kind: "ingest", state: "needs_review", stage: "review", vault: "cours", pipeline: "default",
    source: { origin: { kind: "cli" }, name: "memo.pdf", path: null, sha256: id },
    attempts: 0, priority: 0, est_tokens: 0, last_error: null, created_at: "", updated_at: "", acked_at: null,
  };
}

/** Fabrique les chemins visibles sans exposer de contenu dans le récapitulatif du lot. */
function snapshot(id: string): ReviewSnapshot {
  const plan: WritePlan = { job_id: id, vault: "cours", ops: [], confidence: 0.9, rationale: id, provider_usage: [], base: [] };
  const files = id === "a" ? ["Lundi.md", "Index.md"] : ["Mardi.md"];
  return [files.map((path) => ({ op: "create_note", path, before: null, after: "privé" })), plan, null, "rev-" + id];
}

/** Rend le même moteur de démonstration depuis l’accueil ou la revue. */
async function mount(summary = false, overrides: Record<string, unknown> = {}) {
  const jobs = [job("a"), job("b")];
  const conflict = async (id: string) => ({ ...job(id), last_error: stale });
  const b = {
    profileJson: async () => ({ vaults: [] }),
    reviewSnapshot: vi.fn(async (id: string) => snapshot(id)),
    reviewTarget: async (id: string) => ({
      job_id: id, revision: "rev-" + id, vault: "cours", paths: snapshot(id)[0].map((p) => p.path), confidence: 0.9,
    }),
    approve: vi.fn(conflict), sendToInbox: vi.fn(conflict), reject: vi.fn(), undoJob: vi.fn(), ...overrides,
  };
  const store = { jobs, refresh: vi.fn(), toast: vi.fn(), b };
  state.store = store;
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(summary ? <ReviewSummary go={vi.fn()} /> : <Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
  return store;
}

/** Clique un bouton réel, y compris si le dialogue est monté dans un portail. */
async function click(selector: string) {
  const button = document.querySelector<HTMLButtonElement>(selector);
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}

afterEach(() => { act(() => root.unmount()); host.remove(); });

describe("décisions de revue", () => {
  it.each([
    ["accueil", ".review-agreement .btn-primary"],
    ["revue", ".review-agreement .btn-primary"],
    ["inbox", ".review-agreement .btn-sm"],
  ])("conserve un plan renvoyé en revue sans succès ni annulation depuis %s", async (view, selector) => {
    const { toast, b, refresh } = await mount(view === "accueil");
    await click(selector);
    expect(toast.mock.calls.some(([, level]) => level === "ok")).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(stale);
    expect(host.querySelectorAll('[aria-pressed]')).toHaveLength(2);
    expect(refresh).toHaveBeenCalled();
    await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "u" })); });
    expect(b.undoJob).not.toHaveBeenCalled();
  });

  it("distingue les notes de destination et compte uniquement les écritures confirmées", async () => {
    const { b, toast } = await mount();
    await click(".review-select-bar button");
    await click(".review-bulk .btn-primary");
    const rows = document.querySelectorAll(".review-targets li");
    expect(rows[0].textContent).toContain("Lundi.md");
    expect(rows[0].textContent).toContain("Index.md");
    expect(rows[1].textContent).toContain("Mardi.md");
    expect(document.querySelector(".confirm-dialog")?.textContent).not.toContain("privé");
    expect(b.approve).not.toHaveBeenCalled();
    await click(".confirm-dialog .btn-primary");
    expect(b.approve).toHaveBeenCalledTimes(2);
    expect(toast.mock.calls.at(-1)).toEqual(["2 conflits de révision", "warn"]);
    expect(host.querySelectorAll("input:checked")).toHaveLength(2);
  });

  it("permet le refus sans ouvrir le coffre et exclut une révision devenue indisponible", async () => {
    const reviewTarget = vi.fn(async (id: string) => {
      if (id === "b") throw new Error("hors revue");
      return { job_id: id, revision: "rev-" + id, vault: "cours", paths: [], confidence: 0.6 };
    });
    const { b } = await mount(false, {
      reviewSnapshot: async () => { throw new Error("coffre démonté"); }, reviewTarget,
    });
    await click(".review-select-bar button");
    await click(".review-bulk .btn-danger");
    expect(reviewTarget).toHaveBeenCalledWith("a", "reject");
    expect(document.querySelector(".review-targets")?.textContent).toContain("Indisponible");
    await click(".confirm-dialog .btn-danger");
    expect(b.reject).toHaveBeenCalledExactlyOnceWith("a", "rev-a");
  });
});
