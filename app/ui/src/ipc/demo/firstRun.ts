import type { Answer, ProfileJson, ProviderCfg } from "../api";

/** Reproduit les choix visibles après le premier démarrage, exclusivement dans le profil de démonstration. */
export function firstRun(profile: ProfileJson, answers: Record<string, Answer>): ProfileJson {
  const pick = (id: string) => {
    const value = answers[id];
    return (Array.isArray(value) ? value[0] : value)?.trim();
  };
  const path = pick("vault_path") || "~/Obsidian/Main";
  const mode = pick("llm_mode") || "local";
  const automation = pick("automation");
  const sensitivity = pick("sensitivity");
  const watch = pick("watch_dir");
  const providers: ProviderCfg[] = [];
  if (mode === "local") providers.push({ id: "ollama", kind: "local", flavor: "ollama", base_url: "http://127.0.0.1:11434", model_fast: pick("local_model"), timeout_s: 180 });
  if (mode === "api") {
    const id = pick("api_provider");
    const model = pick("api_model");
    if (!id || !model) throw new Error("Choisis un fournisseur et son modèle.");
    providers.push({ id, kind: "api", flavor: id === "openrouter" ? "openai" : id, model_fast: model, timeout_s: 120, budget: { mode: "hard", monthly_cost: 5 } });
  }
  if (mode === "agent") {
    const command = pick("agent_choice");
    if (!command) throw new Error("Choisis un agent.");
    providers.push({ id: command + "-cli", kind: "agent", command, adapter: command, timeout_s: 180 });
  }
  const id = providers[0]?.id;
  return {
    ...profile,
    default_vault: "main",
    app: { ...profile.app, language: pick("language") ?? profile.app.language },
    vaults: [{
      id: "main", path, archive_dir: "99-Archives", inbox_dir: "00-Inbox",
      sensitivity: sensitivity === "secret" || sensitivity === "public" ? sensitivity : "private",
      policy: automation === "auto" || automation === "full" ? "auto" : "review",
      auto_threshold: automation === "full" ? 0 : 0.8,
      git_snapshot: false, gardened: true, folders: { "00-Inbox": {} },
    }],
    providers,
    llm: {
      ...profile.llm,
      policy: mode === "none" ? "off" : mode === "local" ? "local_only" : "cloud_first",
      routing: id ? { classify: id, distill: id, recap: id } : {},
      monthly_budget: Number(pick("budget")?.replace(",", ".") ?? "5"),
    },
    watchers: watch ? [{ id: "inbox", path: watch, vault: "main", pipeline: "ingest-default", include: ["*"], exclude: [".*", "*.tmp"], paused: false }] : [],
  };
}
