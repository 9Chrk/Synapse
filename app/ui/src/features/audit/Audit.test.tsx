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
  it("indique que les mises à jour sont manuelles même lorsque app.updates vaut true", async () => {
    const { host, cleanup } = await renderAudit(true);
    try {
      const text = host.textContent ?? "";
      expect(text).toContain("Mises à jour manuelles uniquement (GitHub Releases)");
      expect(text).toContain("app.updates");
      expect(text).toContain("aucune vérification ni téléchargement réseau automatique");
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
