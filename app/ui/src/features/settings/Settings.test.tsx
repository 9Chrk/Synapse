// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown> }));
vi.mock("../../store", () => ({ useSy: () => state.store, useSyMaybe: () => state.store }));

import { Settings } from "./Settings";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function setTextareaValue(el: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function findSaveButton(host: HTMLElement): HTMLButtonElement {
  const btn = Array.from(host.querySelectorAll("button")).find((b) =>
    /valider et enregistrer/i.test(b.textContent ?? ""),
  );
  if (!btn) throw new Error("Save button not found");
  return btn;
}

describe("Settings profile TOML loading & save guard (SY-101)", () => {
  it("désactive le bouton avant résolution de getProfile puis l'active avec du TOML non vide", async () => {
    let resolveProfile!: (val: string) => void;
    const pending = new Promise<string>((res) => {
      resolveProfile = res;
    });
    const saveProfile = vi.fn(async () => {});
    const toast = vi.fn();
    const refresh = vi.fn();

    state.store = {
      toast,
      refresh,
      startTour: vi.fn(),
      b: {
        getProfile: vi.fn(() => pending),
        saveProfile,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const saveBtn = findSaveButton(host);
      expect(saveBtn.disabled).toBe(true);

      await act(async () => {
        resolveProfile('version = 2\ndefault_vault = "perso"\n');
        await pending;
      });

      expect(saveBtn.disabled).toBe(false);
      const ta = host.querySelector('textarea[aria-label="Profil TOML"]') as HTMLTextAreaElement;
      expect(ta.value).toContain("version = 2");

      // Clearing TOML to whitespace disables saving again
      await act(async () => {
        setTextareaValue(ta, "   \n  ");
      });
      expect(saveBtn.disabled).toBe(true);

      // Restoring valid TOML re-enables and allows saveProfile
      await act(async () => {
        setTextareaValue(ta, "version = 2\n");
      });
      expect(saveBtn.disabled).toBe(false);

      await act(async () => {
        saveBtn.click();
      });
      expect(saveProfile).toHaveBeenCalledWith("version = 2\n", 'version = 2\ndefault_vault = "perso"\n');
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("garde le bouton désactivé et affiche une erreur quand getProfile échoue", async () => {
    const toast = vi.fn();
    const saveProfile = vi.fn(async () => {});
    state.store = {
      toast,
      refresh: vi.fn(),
      startTour: vi.fn(),
      b: {
        getProfile: vi.fn(async () => {
          throw new Error("permission denied on profile.toml");
        }),
        saveProfile,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });

      const saveBtn = findSaveButton(host);
      expect(saveBtn.disabled).toBe(true);

      const alert = host.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain("permission denied on profile.toml");
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("permission denied on profile.toml"), "error");

      // Even if user types into textarea while loadError is active, save remains disabled
      const ta = host.querySelector('textarea[aria-label="Profil TOML"]') as HTMLTextAreaElement;
      await act(async () => {
        setTextareaValue(ta, "version = 2");
      });
      expect(saveBtn.disabled).toBe(true);
      expect(saveProfile).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("bascule l'interrupteur Capture Web (URL HTTPS) via setAllowUrlFetch (T-012)", async () => {
    const setAllowUrlFetch = vi.fn(async (enabled: boolean) => enabled);
    const toast = vi.fn();
    const refresh = vi.fn();
    state.store = {
      toast,
      refresh,
      startTour: vi.fn(),
      b: {
        getProfile: vi.fn(async () => "version = 2\n"),
        saveProfile: vi.fn(async () => {}),
        profileJson: vi.fn(async () => ({ app: { allow_url_fetch: false } })),
        setAllowUrlFetch,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });
      const sw = host.querySelector('button[aria-label="Capture Web (URL HTTPS)"]') as HTMLButtonElement;
      expect(sw).toBeTruthy();
      expect(sw.getAttribute("aria-checked")).toBe("false");

      await act(async () => {
        sw.click();
      });
      expect(setAllowUrlFetch).toHaveBeenCalledWith(true);
      expect(sw.getAttribute("aria-checked")).toBe("true");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("gère Exporter / Importer un profil et bascule auto_sync_remote", async () => {
    const toast = vi.fn();
    const refresh = vi.fn();
    const exportProfile = vi.fn(async () => "/tmp/export.toml");
    const importProfile = vi.fn(async () => "/tmp/import.toml");
    const saveProfileJson = vi.fn(async () => {});
    const getProfile = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("version = 2\n")
      .mockResolvedValue("version = 2\n[app]\nauto_sync_remote = true\n");

    state.store = {
      toast,
      refresh,
      startTour: vi.fn(),
      b: {
        getProfile,
        saveProfile: vi.fn(async () => {}),
        profileJson: vi.fn(async () => ({
          version: 2,
          vaults: [],
          watchers: [],
          providers: [],
          llm: { policy: "off", routing: {}, local_fallback: true },
          routing: { rules: [] },
          redact: { extra_patterns: [], entropy: true },
          app: {
            ascii_background: true,
            updates: false,
            language: "fr",
            default_pipeline: "default",
            preview_prompts: true,
            thermal_mode: "balanced",
            auto_sync_remote: false,
            launch_at_login: false,
          },
        })),
        saveProfileJson,
        exportProfile,
        importProfile,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });
      await act(async () => {
        await Promise.resolve();
      });

      const syncSwitch = host.querySelector('button[role="switch"][aria-label*="Synchronisation Git distante"]') as HTMLButtonElement;
      expect(syncSwitch.getAttribute("aria-checked")).toBe("false");
      await act(async () => {
        syncSwitch.click();
      });
      expect(saveProfileJson).toHaveBeenCalledWith(
        expect.objectContaining({ app: expect.objectContaining({ auto_sync_remote: true }) }),
        expect.objectContaining({ app: expect.objectContaining({ auto_sync_remote: false }) }),
      );

      const expBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
        /Exporter mon profil/i.test(btn.textContent ?? ""),
      ) as HTMLButtonElement;
      const impBtn = Array.from(host.querySelectorAll("button")).find((btn) =>
        /Importer un profil/i.test(btn.textContent ?? ""),
      ) as HTMLButtonElement;

      await act(async () => {
        expBtn.click();
      });
      expect(exportProfile).toHaveBeenCalledTimes(1);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("/tmp/export.toml"), "ok");

      await act(async () => {
        impBtn.click();
      });
      expect(importProfile).toHaveBeenCalledTimes(1);
      expect(toast).toHaveBeenCalledWith(expect.stringContaining("/tmp/import.toml"), "ok");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("synchronise et bascule l'interrupteur « Lancer au démarrage (minimisé dans la barre de menus) »", async () => {
    const toast = vi.fn();
    const refresh = vi.fn();
    const setLaunchAtLogin = vi.fn(async (enabled: boolean) => enabled);
    state.store = {
      toast,
      refresh,
      startTour: vi.fn(),
      b: {
        getProfile: vi.fn(async () => "version = 2\n"),
        saveProfile: vi.fn(async () => {}),
        profileJson: vi.fn(async () => ({
          version: 2,
          vaults: [],
          watchers: [],
          providers: [],
          llm: { policy: "off", routing: {}, local_fallback: true },
          routing: { rules: [] },
          redact: { extra_patterns: [], entropy: true },
          app: {
            ascii_background: true,
            updates: false,
            language: "fr",
            default_pipeline: "default",
            preview_prompts: true,
            thermal_mode: "balanced",
            auto_sync_remote: false,
            launch_at_login: true,
          },
        })),
        setLaunchAtLogin,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />);
      });
      await act(async () => {
        await Promise.resolve();
      });

      const sw = host.querySelector('button[role="switch"][aria-label*="Lancer au démarrage"]') as HTMLButtonElement;
      expect(sw).toBeTruthy();
      expect(sw.getAttribute("aria-checked")).toBe("true");

      await act(async () => {
        sw.click();
      });
      expect(setLaunchAtLogin).toHaveBeenCalledWith(false);
      expect(sw.getAttribute("aria-checked")).toBe("false");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});

describe("Modifications concurrentes du profil", () => {
  it("préserve le brouillon et empêche qu’il annule le réglage plus récent", async () => {
    let source = "version = 2\n";
    const saveProfile = vi.fn();
    const setAllowUrlFetch = vi.fn(async () => {
      source += "[app]\nallow_url_fetch = true\n";
      return true;
    });
    state.store = { toast: vi.fn(), refresh: vi.fn(), startTour: vi.fn(), b: {
      getProfile: async () => source, saveProfile, setAllowUrlFetch,
      profileJson: async () => ({ app: { allow_url_fetch: false } }),
    } };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      const draft = host.querySelector<HTMLTextAreaElement>("textarea.code")!;
      const custom = 'version = 2\ndefault_vault = "essai"\n';
      act(() => setTextareaValue(draft, custom));
      await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Capture Web (URL HTTPS)"]')!.click());
      expect(setAllowUrlFetch).toHaveBeenCalledTimes(1);
      expect(draft.value).toBe(custom);
      expect(host.textContent).toContain("Ton brouillon est préservé");
      expect(findSaveButton(host).disabled).toBe(true);
      expect(saveProfile).not.toHaveBeenCalled();
      const discard = [...host.querySelectorAll("button")].find((item) => item.textContent?.includes("Abandonner le brouillon"))!;
      await act(async () => discard.click());
      expect(draft.value).toBe(source);
      expect(findSaveButton(host).disabled).toBe(false);
    } finally { act(() => root.unmount()); }
  });

  it("relit le profil au moment de la validation sans écraser un changement extérieur", async () => {
    let source = "version = 2\n";
    const saveProfile = vi.fn();
    state.store = { toast: vi.fn(), refresh: vi.fn(), startTour: vi.fn(), b: { getProfile: async () => source, saveProfile } };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Settings go={vi.fn()} ascii={false} setAscii={vi.fn()} />));
      const draft = host.querySelector<HTMLTextAreaElement>("textarea.code")!;
      act(() => setTextareaValue(draft, "version = 2\n# brouillon"));
      source += "# autre édition";
      await act(async () => findSaveButton(host).click());
      expect(saveProfile).not.toHaveBeenCalled();
      expect(draft.value).toContain("# brouillon");
      expect(findSaveButton(host).disabled).toBe(true);
    } finally { act(() => root.unmount()); }
  });
});
