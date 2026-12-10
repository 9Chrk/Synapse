// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Backend, CliInstallStatus } from "../../ipc/api";
import { CliInstallCard, cliLabel } from "./CliInstallCard";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Monte le composant dans un conteneur jsdom et renvoie ce conteneur avec sa fonction de démontage. */
async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: () => (act(() => root.unmount()), host.remove()) };
}

const base: CliInstallStatus = {
  installed: false,
  up_to_date: false,
  in_path: false,
  target_path: "/home/u/.local/bin/sy",
  bundled_path: "/Applications/Synapse.app/Contents/MacOS/sy",
  path_hint: 'export PATH="$HOME/.local/bin:$PATH"',
  detail: "CLI non installée",
};

describe("CliInstallCard (T-002)", () => {
  it("installe la CLI en un clic puis montre la ligne PATH", async () => {
    const installed = { ...base, installed: true, up_to_date: true, detail: "CLI installée, liée à l'app" };
    const b = { cliStatus: vi.fn(async () => base), installCli: vi.fn(async () => installed) } as unknown as Backend;
    const toast = vi.fn();
    const { host, done } = await mount(<CliInstallCard b={b} toast={toast} />);
    try {
      expect(host.textContent).toContain("Non installée");
      const btn = [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === "Installer la CLI sy")!;
      await act(async () => btn.click());
      expect(b.installCli).toHaveBeenCalled();
      expect(host.textContent).toContain("Installée, hors PATH");
      expect(host.textContent).toContain("export PATH=");
      expect(toast.mock.calls[0][1]).toBe("ok");
    } finally {
      done();
    }
  });

  it("n'affiche rien sur un backend sans CLI (simulé)", async () => {
    const { host, done } = await mount(<CliInstallCard b={{} as Backend} toast={vi.fn()} />);
    try {
      expect(host.textContent).toBe("");
    } finally {
      done();
    }
  });

  it("ne propose pas de remplacer un sy installé ailleurs", async () => {
    const foreign = { ...base, installed: true, detail: "un autre sy est déjà installé à cet emplacement (laissé tel quel)" };
    const b = { cliStatus: vi.fn(async () => foreign), installCli: vi.fn() } as unknown as Backend;
    const { host, done } = await mount(<CliInstallCard b={b} toast={vi.fn()} />);
    try {
      expect(host.querySelector("button.btn-primary")).toBeNull();
      expect(host.textContent).toContain("laissé tel quel");
    } finally {
      done();
    }
  });

  it("libellés selon l'état", () => {
    expect(cliLabel({ ...base, bundled_path: null })).toBe("Non embarquée (dev)");
    expect(cliLabel({ ...base, installed: true })).toBe("Mise à jour disponible");
    expect(cliLabel({ ...base, installed: true, up_to_date: true, in_path: true })).toBe("Installée et dans le PATH");
  });
});
