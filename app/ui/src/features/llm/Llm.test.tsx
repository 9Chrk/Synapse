// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { ProfileJson, ProviderStatus } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Llm } from "./Llm";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const baseProfile: ProfileJson = {
  version: 2,
  vaults: [],
  watchers: [],
  providers: [
    { id: "anthropic", kind: "api", flavor: "anthropic", model_fast: "claude", timeout_s: 120 },
    { id: "openai", kind: "api", flavor: "openai", model_fast: "gpt", timeout_s: 120 },
  ],
  llm: { policy: "local_first", routing: {}, local_fallback: true },
  routing: { rules: [] },
  redact: { extra_patterns: [], entropy: true },
  app: { ascii_background: false, updates: false, language: "fr", default_pipeline: "default", preview_prompts: false, thermal_mode: "balanced" },
};

describe("Llm (SY-37 & SY-48)", () => {
  it("distingue key_error de clé absente, permet de confirmer key_needs_confirm et de choisir conservation/suppression de la clé", async () => {
    const confirmSecretBinding = vi.fn(async () => {});
    const removeProvider = vi.fn(async () => {});
    const toast = vi.fn();
    const refresh = vi.fn(async () => {});

    const providers: ProviderStatus[] = [
      {
        id: "anthropic",
        kind: "api",
        model: "claude",
        paused: false,
        enabled: true,
        priority: 10,
        has_key: false,
        key_error: "keychain locked (-25308)",
        key_needs_confirm: true,
        tokens_today: 0,
        cost_today: 0,
        tokens_month: 0,
        cost_month: 0,
        calls_today: 0,
      },
      {
        id: "openai",
        kind: "api",
        model: "gpt",
        paused: false,
        enabled: true,
        priority: 20,
        has_key: false,
        key_error: null,
        key_needs_confirm: false,
        tokens_today: 0,
        cost_today: 0,
        tokens_month: 0,
        cost_month: 0,
        calls_today: 0,
      },
    ];

    state.store = {
      status: { providers },
      toast,
      refresh,
      b: {
        recentUsage: async () => [],
        profileJson: async () => baseProfile,
        confirmSecretBinding,
        removeProvider,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Llm />);
      });

      const cards = host.querySelectorAll("article.llm-card");
      expect(cards.length).toBe(2);

      // Carte 1 (anthropic) : trousseau indisponible (PAS "clé manquante") + bannière confirmation.
      expect(cards[0].textContent).toContain("trousseau indisponible");
      expect(cards[0].textContent).toContain("keychain locked (-25308)");
      expect(cards[0].textContent).not.toContain("clé manquante");

      // Carte 2 (openai) : clé manquante distincte.
      expect(cards[1].textContent).toContain("clé manquante");
      expect(cards[1].textContent).not.toContain("trousseau indisponible");

      // Confirmer la clé sur anthropic (SY-48).
      const confirmBtn = Array.from(cards[0].querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Confirmer la clé"),
      ) as HTMLButtonElement;
      expect(confirmBtn).toBeTruthy();
      await act(async () => {
        confirmBtn.click();
      });
      expect(confirmSecretBinding).toHaveBeenCalledWith("anthropic");

      // Suppression avec choix explicite garder vs supprimer la clé.
      const deleteBtn = Array.from(cards[0].querySelectorAll("button")).find((b) => b.textContent === "Supprimer") as HTMLButtonElement;
      await act(async () => {
        deleteBtn.click();
      });
      const keepKeyBtn = Array.from(cards[0].querySelectorAll("button")).find((b) =>
        b.textContent?.includes("garder la clé"),
      ) as HTMLButtonElement;
      const dropKeyBtn = Array.from(cards[0].querySelectorAll("button")).find((b) =>
        b.textContent?.includes("supprimer la clé"),
      ) as HTMLButtonElement;
      expect(keepKeyBtn).toBeTruthy();
      expect(dropKeyBtn).toBeTruthy();

      await act(async () => {
        dropKeyBtn.click();
      });
      expect(removeProvider).toHaveBeenCalledWith("anthropic", true);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("propose l'ajout en 1 clic des modèles locaux et agents CLI détectés automatiquement", async () => {
    const saveProfileJson = vi.fn(async () => {});
    const toast = vi.fn();
    const refresh = vi.fn(async () => {});

    state.store = {
      status: { providers: [] },
      toast,
      refresh,
      b: {
        recentUsage: async () => [],
        profileJson: async () => ({ ...baseProfile, providers: [] }),
        detectLlms: async () => ({
          ollama: { reachable: true, base_url: "http://127.0.0.1:11434", models: ["qwen3:8b"], error: null },
          agents: [{ name: "claude", adapter: "claude-code", path: "/usr/local/bin/claude" }],
        }),
        saveProfileJson,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => {
        root.render(<Llm />);
      });

      expect(host.textContent).toContain("Détectés sur ta machine");
      expect(host.textContent).toContain("Ollama (local)");
      expect(host.textContent).toContain("qwen3:8b");
      expect(host.textContent).toContain("Claude Code");

      const quickAddBtns = Array.from(host.querySelectorAll("button")).filter((b) => b.textContent?.trim() === "+ Ajouter");
      expect(quickAddBtns).toHaveLength(2);

      await act(async () => {
        quickAddBtns[0].click();
      });

      expect(saveProfileJson).toHaveBeenCalledTimes(1);
      const saved = (saveProfileJson.mock.calls[0] as unknown as [ProfileJson])[0];
      expect(saved.providers[0]).toMatchObject({ kind: "local", flavor: "ollama", model_fast: "qwen3:8b" });
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("affiche l'observabilité coûts (SVG, prévision, ventilations), alerte 80 %, export usage et surcharge pricing.toml", async () => {
    const usageBreakdown = vi.fn(async (days = 30) => ({
      window_days: days,
      month: "2026-12",
      day_of_month: 10,
      days_in_month: 30,
      month_tokens: 12_000,
      month_cost_usd: 4.5,
      projected_month_cost_usd: 13.5,
      projected_month_tokens: 36_000,
      by_day: Array.from({ length: days }, (_, i) => ({
        day: new Date(Date.UTC(2026, 11, 1) + i * 86_400_000).toISOString().slice(0, 10),
        input_tokens: 300,
        output_tokens: 100,
        cached_tokens: 0,
        tokens: 400,
        cost_usd: i === days - 1 ? 1.2 : 0.1,
        calls: 2,
      })),
      by_provider: [{ key: "anthropic", input_tokens: 9000, output_tokens: 3000, cached_tokens: 0, tokens: 12_000, cost_usd: 4.5, calls: 10 }],
      by_pipeline: [{ key: "capture", input_tokens: 6000, output_tokens: 2000, cached_tokens: 0, tokens: 8_000, cost_usd: 3.1, calls: 6 }],
    }));
    const exportUsage = vi.fn(async (fmt: "csv" | "json") => `/tmp/usage.${fmt}`);
    const pricingToml = vi.fn(async () => ({ content: "[models.\"m\"]\ninput_per_mtok = 1.0\n", path: "/cfg/presets/pricing.toml", is_override: false }));
    const savePricingToml = vi.fn(async () => "/cfg/presets/pricing.toml");
    const toast = vi.fn();
    const refresh = vi.fn(async () => {});

    state.store = {
      status: {
        providers: [
          {
            id: "anthropic",
            kind: "api",
            model: "claude",
            paused: false,
            enabled: true,
            priority: 10,
            has_key: true,
            key_error: null,
            key_needs_confirm: false,
            tokens_today: 500,
            cost_today: 0.4,
            tokens_month: 12_000,
            cost_month: 4.2,
            calls_today: 2,
          },
        ],
      },
      toast,
      refresh,
      b: {
        recentUsage: async () => [],
        profileJson: async () => ({
          ...baseProfile,
          llm: { ...baseProfile.llm, monthly_budget: 5.0 },
        }),
        usageBreakdown,
        exportUsage,
        pricingToml,
        savePricingToml,
      },
    };

    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Llm />);
      });

      const txt = host.textContent ?? "";
      expect(txt).toContain("Observabilité & coûts");
      expect(txt).toContain("13,50 $"); // prévision fin de mois
      expect(txt).toContain("Budget cloud mensuel : 84 %");
      expect(txt).toContain("capture");
      expect(host.querySelectorAll("svg.llm-chart rect").length).toBe(30);

      const tab14 = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "14 j") as HTMLButtonElement;
      await act(async () => {
        tab14.click();
      });
      expect(usageBreakdown).toHaveBeenCalledWith(14);
      expect(host.querySelectorAll("svg.llm-chart rect").length).toBe(14);

      const csvBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Exporter CSV") as HTMLButtonElement;
      await act(async () => {
        csvBtn.click();
      });
      expect(exportUsage).toHaveBeenCalledWith("csv", 5000);

      const editPricingBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Modifier pricing.toml") as HTMLButtonElement;
      await act(async () => {
        editPricingBtn.click();
      });
      const saveBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Enregistrer pricing.toml") as HTMLButtonElement;
      await act(async () => {
        saveBtn.click();
      });
      expect(savePricingToml).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
