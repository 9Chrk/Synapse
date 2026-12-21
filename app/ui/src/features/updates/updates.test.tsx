// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { Backend, UpdateInfo } from "../../ipc/api";
import { UpdateBanner } from "./UpdateBanner";
import { UpdatesPanel } from "./UpdatesPanel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Monte le composant dans un conteneur jsdom et renvoie ce conteneur avec sa fonction de démontage. */
async function mount(node: React.ReactNode) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(node));
  return { host, done: () => (act(() => root.unmount()), host.remove()) };
}

/** Bouton par libellé exact. */
const button = (host: HTMLElement, label: string) => [...host.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent === label);

const available: UpdateInfo = {
  current_version: "0.1.0",
  latest_version: "0.2.0",
  available: true,
  can_install: true,
  download_only: false,
  notes: "Corrections\nDétails",
  published_at: null,
  detail: "Synapse 0.2.0 est disponible",
};

describe("Mises à jour (T-003)", () => {
  it("le bandeau annonce la fermeture et ouvre uniquement la version présentée", async () => {
    const installUpdate = vi.fn(async () => "/Users/u/Downloads/Synapse_0.2.0.dmg");
    const toast = vi.fn();
    const b = { checkForUpdate: vi.fn(), installUpdate } as unknown as Backend;
    const { host, done } = await mount(<UpdateBanner b={b} toast={toast} initial={available} />);
    try {
      expect(host.textContent).toContain("Synapse 0.2.0");
      expect(host.textContent).toContain("Corrections");
      expect(host.textContent).not.toContain("Détails");
      expect(host.textContent).toContain("Synapse se fermera");
      await act(async () => button(host, "Ouvrir l’installeur")!.click());
      expect(installUpdate).toHaveBeenCalledWith("0.2.0");
      expect(toast.mock.calls[0][0]).toContain("Synapse_0.2.0.dmg");
      await act(async () => button(host, "Plus tard")!.click());
      expect(host.textContent).toBe("");
    } finally {
      done();
    }
  });

  it("le bandeau explique pourquoi l'installation est impossible (clé non configurée)", async () => {
    const info = { ...available, can_install: false, detail: "installation désactivée : clé de signature non configurée" };
    const { host, done } = await mount(<UpdateBanner b={{} as Backend} toast={vi.fn()} initial={info} />);
    try {
      expect(button(host, "Ouvrir l’installeur")).toBeUndefined();
      expect(host.textContent).toContain("clé de signature");
    } finally {
      done();
    }
  });

  it("le panneau vérifie à la demande et bascule app.updates", async () => {
    const b = {
      profileJson: vi.fn(async () => ({ app: { updates: false } })),
      checkForUpdate: vi.fn(async () => ({ ...available, available: false, can_install: false, detail: "Synapse 0.1.0 est à jour" })),
      installUpdate: vi.fn(),
      setAutoUpdates: vi.fn(async (on: boolean) => on),
    } as unknown as Backend;
    const toast = vi.fn();
    const { host, done } = await mount(<UpdatesPanel b={b} toast={toast} />);
    try {
      await act(async () => button(host, "Vérifier maintenant")!.click());
      expect(b.checkForUpdate).toHaveBeenCalledWith(true);
      expect(host.textContent).toContain("est à jour");
      const sw = host.querySelector<HTMLButtonElement>('[role="switch"]')!;
      expect(sw.getAttribute("aria-checked")).toBe("false");
      await act(async () => sw.click());
      expect(b.setAutoUpdates).toHaveBeenCalledWith(true);
      expect(sw.getAttribute("aria-checked")).toBe("true");
    } finally {
      done();
    }
  });

  it("redemande un réglage illisible et ne propose plus un ancien installeur après un échec", async () => {
    const b = {
      profileJson: vi.fn().mockRejectedValueOnce(new Error("lecture")).mockResolvedValue({ app: { updates: true } }),
      checkForUpdate: vi.fn().mockResolvedValueOnce(available).mockRejectedValueOnce(new Error("hors ligne")),
      setAutoUpdates: vi.fn(),
      installUpdate: vi.fn(),
    } as unknown as Backend;
    const { host, done } = await mount(<UpdatesPanel b={b} toast={vi.fn()} />);
    try {
      expect(host.querySelector('[role="switch"]')).toBeNull();
      await act(async () => button(host, "Réessayer")!.click());
      expect(host.querySelector('[role="switch"]')?.getAttribute("aria-checked")).toBe("true");
      expect(b.setAutoUpdates).not.toHaveBeenCalled();
      await act(async () => {
        button(host, "Vérifier maintenant")!.click();
        button(host, "Vérifier maintenant")!.click();
      });
      expect(b.checkForUpdate).toHaveBeenCalledTimes(1);
      expect(button(host, "Ouvrir l’installeur")).toBeTruthy();
      await act(async () => button(host, "Vérifier maintenant")!.click());
      expect(host.textContent).toContain("hors ligne");
      expect(button(host, "Ouvrir l’installeur")).toBeUndefined();
    } finally { done(); }
  });

  it("Linux conserve le chemin de l’AppImage vérifiée et ne promet ni fermeture ni installation automatique", async () => {
    const info = { ...available, download_only: true };
    const path = "/home/test/Downloads/Synapse-0.2.0.AppImage";
    const installUpdate = vi.fn(async () => path);
    const b = { checkForUpdate: vi.fn(async () => info), installUpdate } as unknown as Backend;
    const toast = vi.fn();
    const { host, done } = await mount(<UpdateBanner b={b} toast={toast} initial={info} />);
    try {
      expect(host.textContent).toContain(".deb");
      expect(host.textContent).not.toContain("Synapse se fermera");
      await act(async () => { button(host, "Télécharger l’AppImage")!.click(); });
      expect(installUpdate).toHaveBeenCalledWith("0.2.0");
      expect(host.textContent).toContain(path);
      expect(host.textContent).not.toContain("Télécharger l’AppImage");
      expect(toast.mock.calls[0][0]).toContain("AppImage vérifiée");
      expect(toast.mock.calls[0][0]).not.toContain("fermer");
    } finally { done(); }
  });

  it("rien sur un backend simulé sans mises à jour", async () => {
    const { host, done } = await mount(<UpdatesPanel b={{} as Backend} toast={vi.fn()} />);
    try {
      expect(host.textContent).toBe("");
    } finally {
      done();
    }
  });
});
