// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Job, JobState } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { ACTIVE, Queue } from "./Queue";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (id: string, jobState: JobState): Job => ({
  id,
  kind: "ingest",
  state: jobState,
  stage: "detect",
  source: { origin: { kind: "drop" }, name: `${id}.pdf`, path: `/tmp/${id}.pdf`, sha256: id },
  attempts: 0,
  priority: 0,
  est_tokens: 500,
  vault: "etude",
  pipeline: "default",
  last_error: null,
  created_at: "2026-11-01T00:00:00Z",
  updated_at: "2026-11-01T00:00:00Z",
  acked_at: null,
});

describe("Queue (SY-72)", () => {
  it("retrouve le fichier au-delà de la première page et ne relance qu'une fois un double clic", async () => {
    const rows = Array.from({ length: 85 }, (_, i) => job("f-" + i, "paused"));
    const listJobsByStates = vi.fn(async (_: JobState[], n: number, offset: number) => rows.slice(offset, offset + n));
    const retry = vi.fn(async () => {});
    const jobLocation = vi.fn(async () => ["paused", 68]);
    state.store = { jobs: [], b: { listJobsByStates, jobLocation, retry }, refresh: vi.fn(), toast: vi.fn() };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Queue go={vi.fn()} ascii={false} setAscii={vi.fn()} focusJobId="f-68" />));
      expect(jobLocation).toHaveBeenCalledWith("f-68", ACTIVE);
      expect(listJobsByStates).toHaveBeenLastCalledWith(ACTIVE, 50, 50);
      const target = host.querySelector("tr[aria-current=true]");
      expect(target?.textContent).toContain("f-68.pdf");
      expect(document.activeElement).toBe(target);
      const button = target!.querySelector<HTMLButtonElement>(".queue-task-actions button")!;
      await act(async () => { button.click(); button.click(); });
      expect(retry).toHaveBeenCalledExactlyOnceWith("f-68");
    } finally { act(() => root.unmount()); host.remove(); }
  });

  it("propose d'ouvrir la revue si le traitement s'est terminé pendant le trajet", async () => {
    const go = vi.fn();
    state.store = {
      jobs: [], toast: vi.fn(), refresh: vi.fn(),
      b: { listJobsByStates: vi.fn(async () => []), jobLocation: vi.fn(async () => ["needs_review", null]) },
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Queue go={go} ascii={false} setAscii={vi.fn()} focusJobId="f-19" />));
      expect(host.textContent).toContain("changé d’état");
      await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
      expect(go).toHaveBeenCalledWith("review", { jobId: "f-19" });
    } finally { act(() => root.unmount()); }
  });

  it("affiche un ancien job paused via listJobsByStates même si store.jobs ne contient que 300 jobs applied récents", async () => {
    const applied300 = Array.from({ length: 300 }, (_, i) => job(`done-${i}`, "applied"));
    const oldPaused = job("old-paused-301", "paused");
    const oldQueued = job("old-queued-302", "queued");
    const listJobsByStates = vi.fn(async (states: JobState[]) =>
      [oldPaused, oldQueued].filter((j) => states.includes(j.state)),
    );

    state.store = {
      jobs: applied300,
      status: {
        counts: { applied: 300, paused: 1, queued: 1, running: 0, waiting_budget: 0, failed: 0, needs_review: 0 },
        pending_jobs: 2,
        pending_tokens: 1000,
        paused: [],
        providers: [],
        vaults: [],
        allowed_hosts: [],
        profile_errors: [],
        failed_open: 0,
        failed_unseen: 0,
        notif_seen_at: null,
        worker_error: null,
        watcher_errors: {},
        audit_errors: 0,
        tool_missing: 0,
        usage_breakdown: { window_days: 30, month: "2026-12", day_of_month: 8, days_in_month: 31, month_tokens: 0, month_cost_usd: 0, projected_month_cost_usd: 0, projected_month_tokens: 0, by_day: [], by_provider: [], by_pipeline: [] },
      },
      lastSyncedAt: 1,
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        listJobsByStates,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Queue go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });
      expect(listJobsByStates).toHaveBeenCalledWith(ACTIVE, 50, 0);
      expect(host.textContent).toContain("old-paused-301.pdf");
      expect(host.textContent).toContain("old-queued-302.pdf");

      const pausedTab = Array.from(host.querySelectorAll("button[role='tab']")).find((btn) =>
        btn.textContent?.includes("en pause"),
      ) as HTMLButtonElement | undefined;
      expect(pausedTab).toBeTruthy();

      await act(async () => {
        pausedTab!.click();
      });

      expect(listJobsByStates).toHaveBeenLastCalledWith(["paused"], 50, 0);
      expect(host.textContent).toContain("old-paused-301.pdf");
      expect(host.textContent).not.toContain("old-queued-302.pdf");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("garde strictement moins de 100 lignes DOM et pagine à travers 250 jobs actifs", async () => {
    const queued250 = Array.from({ length: 250 }, (_, i) => job(`q-${i}`, "queued"));
    const listJobsByStates = vi.fn(async (_states: JobState[], limit = 50, offset = 0) =>
      queued250.slice(offset, offset + limit),
    );
    state.store = {
      jobs: [],
      status: {
        counts: { queued: 250, running: 0, paused: 0, waiting_budget: 0, failed: 0, needs_review: 0 },
        pending_jobs: 250,
        pending_tokens: 1000,
        paused: [],
        providers: [],
        vaults: [],
        allowed_hosts: [],
        profile_errors: [],
        failed_open: 0,
        failed_unseen: 0,
        notif_seen_at: null,
        worker_error: null,
        watcher_errors: {},
        audit_errors: 0,
        tool_missing: 0,
      },
      lastSyncedAt: 1,
      toast: vi.fn(),
      refresh: vi.fn(),
      b: { listJobsByStates },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Queue go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const tr0 = host.querySelectorAll("tbody tr");
      expect(tr0.length).toBe(50);
      expect(tr0.length).toBeLessThan(100);
      expect(host.textContent).toContain("q-0.pdf");
      expect(host.textContent).not.toContain("q-50.pdf");

      const nextBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("nav[aria-label='Pagination des jobs'] button"))
        .find((b) => b.textContent === "Suivant")!;
      await act(async () => {
        nextBtn.click();
      });

      expect(listJobsByStates).toHaveBeenLastCalledWith(ACTIVE, 50, 50);
      const tr1 = host.querySelectorAll("tbody tr");
      expect(tr1.length).toBe(50);
      expect(tr1.length).toBeLessThan(100);
      expect(host.textContent).toContain("q-50.pdf");
      expect(host.textContent).not.toContain("q-0.pdf");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
