// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { ThermalStatus } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));
import { Machine } from "./Machine";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const status: ThermalStatus = { mode: "balanced", regime: "full", throttle: { max_concurrent_jobs: 2, local_llm_paused: false, local: { num_thread: null, num_ctx: null }, cooldown_ms: 0 }, sample: null, cpu_load_smoothed: 23, reason: "normal", fan_speed_readable: false };

describe("Machine", () => {
  it("conserve le profil actif et bloque les changements concurrents pendant un enregistrement", async () => {
    let complete: ((value: ThermalStatus) => void) | undefined;
    const setThermalMode = vi.fn(() => new Promise<ThermalStatus>((resolve) => { complete = resolve; }));
    state.store = { b: { thermalStatus: vi.fn(async () => status), setThermalMode }, toast: vi.fn() };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Machine go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      expect(host.querySelector<HTMLInputElement>('input[value="balanced"]')?.checked).toBe(true);
      await act(async () => host.querySelector<HTMLInputElement>('input[value="quiet"]')!.click());
      expect(setThermalMode).toHaveBeenCalledWith("quiet");
      expect(Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"]')).every((input) => input.disabled)).toBe(true);
      await act(async () => complete?.({ ...status, mode: "quiet" }));
      expect(host.querySelector<HTMLInputElement>('input[value="quiet"]')?.checked).toBe(true);
    } finally { act(() => root.unmount()); }
  });
  it("affiche une panne de sonde sans mesure inventée", async () => {
    state.store = { b: { thermalStatus: vi.fn(async () => { throw new Error("probe failed"); }) }, toast: vi.fn() };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Machine go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("probe failed");
      expect(host.querySelector(".mc-readout .v")?.textContent).toBe("—%");
    } finally { act(() => root.unmount()); }
  });
});
