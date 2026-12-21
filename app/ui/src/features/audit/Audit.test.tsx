// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Audit } from "./Audit";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function renderAudit(updates: boolean) {
  state.store = {
    status: { allowed_hosts: [] },
    b: {
      audit: vi.fn(async () => []),
      profileJson: vi.fn(async () => ({ app: { updates } })),
    },
  };
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => {
    root.render(<Audit go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
  });
  return {
    host,
    cleanup: () => {
      act(() => root.unmount());
      host.remove();
    },
  };
}

describe("Audit (SY-64)", () => {
  it("décrit la vérification signée lorsque app.updates vaut true (T-003)", async () => {
    const { host, cleanup } = await renderAudit(true);
    try {
      const text = host.textContent ?? "";
      expect(text).toContain("Vérification des mises à jour activée");
      expect(text).toContain("GitHub Releases");
      expect(text).toContain("minisign");
      expect(text).not.toContain("Mises à jour automatiques activées");
      expect(text).not.toContain("seule exception réseau");
    } finally {
      cleanup();
    }
  });

  it("indique que les mises à jour sont manuelles lorsque app.updates vaut false", async () => {
    const { host, cleanup } = await renderAudit(false);
    try {
      const text = host.textContent ?? "";
      expect(text).toContain("Mises à jour manuelles uniquement (GitHub Releases)");
      expect(text).toContain("aucune vérification ni téléchargement réseau automatique");
      expect(text).not.toContain("Mises à jour automatiques activées");
      expect(text).not.toContain("seule exception réseau");
    } finally {
      cleanup();
    }
  });

  it("signale une lecture impossible et permet de recharger le journal", async () => {
    const audit = vi.fn().mockRejectedValueOnce(new Error("audit unavailable")).mockResolvedValue([]);
    state.store = { status: { allowed_hosts: [] }, b: { audit, profileJson: vi.fn(async () => ({ app: { updates: false } })) } };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Audit go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("audit unavailable");
      await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
      expect(audit).toHaveBeenCalledTimes(2);
      expect(host.querySelector('[role="alert"]')).toBeNull();
    } finally { act(() => root.unmount()); }
  });

  it("garde strictement moins de 100 lignes DOM et pagine sur 250 sorties réseau", async () => {
    const records = Array.from({ length: 250 }, (_, i) => ({
      at: `2026-12-01T10:00:${String(i).padStart(3, "0")}Z`,
      provider: "anthropic",
      host: `api-${i}.example`,
      bytes_out: 100,
      bytes_in: 50,
      tokens: 10,
      payload_sha256: `sha-${i}-abcdef012345`,
      allowed: true,
      reason: "ok",
    }));
    const audit = vi.fn(async (limit = 50, offset = 0) => records.slice(offset, offset + limit));
    state.store = {
      status: { allowed_hosts: [] },
      b: {
        audit,
        profileJson: vi.fn(async () => ({ app: { updates: false } })),
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Audit go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });
      expect(host.querySelectorAll("tbody tr").length).toBe(50);
      expect(host.querySelectorAll("tbody tr").length).toBeLessThan(100);
      expect(host.textContent).toContain("api-0.example");
      expect(host.textContent).not.toContain("api-50.example");

      const nextBtn = Array.from(host.querySelectorAll<HTMLButtonElement>("nav[aria-label='Pagination de l\\'audit réseau'] button"))
        .find((b) => b.textContent === "Suivant")!;
      await act(async () => {
        nextBtn.click();
      });
      expect(audit).toHaveBeenLastCalledWith(50, 50);
      expect(host.querySelectorAll("tbody tr").length).toBe(50);
      expect(host.textContent).toContain("api-50.example");
      expect(host.textContent).not.toContain("api-0.example");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("déclenche exportAudit en CSV et JSON et affiche un toast de confirmation", async () => {
    const exportAudit = vi.fn(async (fmt: "csv" | "json") => `/tmp/synapse-audit.${fmt}`);
    const toast = vi.fn();
    state.store = {
      status: { allowed_hosts: [] },
      toast,
      b: {
        audit: vi.fn(async () => []),
        profileJson: vi.fn(async () => ({ app: { updates: false } })),
        exportAudit,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Audit go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });
      const csvBtn = Array.from(host.querySelectorAll("button")).find((x) => x.textContent === "Exporter CSV") as HTMLButtonElement;
      const jsonBtn = Array.from(host.querySelectorAll("button")).find((x) => x.textContent === "Exporter JSON") as HTMLButtonElement;
      expect(csvBtn).toBeTruthy();
      expect(jsonBtn).toBeTruthy();

      await act(async () => {
        csvBtn.click();
      });
      await act(async () => {
        jsonBtn.click();
      });

      expect(exportAudit).toHaveBeenNthCalledWith(1, "csv", 5000);
      expect(exportAudit).toHaveBeenNthCalledWith(2, "json", 5000);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("/tmp/synapse-audit.csv"), "ok");
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("/tmp/synapse-audit.json"), "ok");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
