// Logique pure de l'écran Coffres (testée sans DOM). Modèle affiché :
// « N coffres indépendants ; un coffre = une config ; chaque source mène à un coffre ;
//   le coffre ★ reçoit ce qui n'a pas de destination ».
import type { LlmPolicy, ProfileJson, VaultBackup, VaultCandidate, VaultCfg, VaultDetection, VaultRefs } from "../../ipc/api";
import { frT, type Key, type TFn } from "../../i18n";

export type Role = "default" | "agent_memory" | "preferences";

export const ROLE_LABEL: Record<Role, Key> = {
  default: "vaults.roleDefault",
  agent_memory: "vaults.roleAgent",
  preferences: "vaults.rolePrefs",
};

export const ROLE_HELP: Record<Role, Key> = {
  default: "vaults.roleDefaultHelp",
  agent_memory: "vaults.roleAgentHelp",
  preferences: "vaults.rolePrefsHelp",
};

export const SENS_LABEL = { public: "vaults.sensPublic", private: "vaults.sensPrivate", secret: "vaults.sensSecret" } as const;
export const SENS_HELP = {
  public: "vaults.sensPublicHelp",
  private: "vaults.sensPrivateHelp",
  secret: "vaults.sensSecretHelp",
} as const;

export const POLICY_LABEL = { review: "vaults.polReview", auto: "vaults.polAuto", never_llm: "vaults.polNever" } as const;

export const LLM_POLICY_LABEL: Record<LlmPolicy, Key> = {
  local_only: "vaults.llmLocalOnly",
  local_first: "vaults.llmLocalFirst",
  cloud_first: "vaults.llmCloudFirst",
  off: "vaults.llmOff",
};

export const TASKS = ["classify", "distill", "recap"] as const;
export const TASK_LABEL: Record<(typeof TASKS)[number], Key> = { classify: "vaults.taskClassify", distill: "vaults.taskDistill", recap: "vaults.taskRecap" };

/** Coffre par défaut effectif : `default_vault` s'il existe, sinon le premier (comme le moteur). */
export function defaultVaultId(p: ProfileJson): string | undefined {
  const d = p.default_vault ?? undefined;
  return d && p.vaults.some((v) => v.id === d) ? d : p.vaults[0]?.id;
}

/** Ce qui mène à un coffre (calculé sur le profil en cours d'édition). */
export function refsOf(p: ProfileJson, id: string): VaultRefs {
  return {
    is_default: defaultVaultId(p) === id,
    watchers: p.watchers.filter((w) => w.vault === id).map((w) => w.id),
    rules: p.routing.rules.filter((r) => r.vault === id).map((r) => r.pattern),
    agent_memory: p.capture?.vault === id,
    preferences: p.capture?.prefs_vault === id,
  };
}

export function rolesOf(refs: VaultRefs): Role[] {
  const out: Role[] = [];
  if (refs.is_default) out.push("default");
  if (refs.agent_memory) out.push("agent_memory");
  if (refs.preferences) out.push("preferences");
  return out;
}

/** Donne (ou retire) un rôle à un coffre. Un rôle n'appartient qu'à un seul coffre : il se déplace. */
export function setRole(p: ProfileJson, id: string, role: Role, on: boolean): ProfileJson {
  if (role === "default") {
    // Le rôle « par défaut » ne se retire pas : il passe à un autre coffre.
    return on ? { ...p, default_vault: id } : p;
  }
  const capture = { enabled: true, ...p.capture };
  const key = role === "agent_memory" ? "vault" : "prefs_vault";
  if (on) capture[key] = id;
  else if (capture[key] === id) capture[key] = null;
  return { ...p, capture };
}

/** Remplace un coffre par une version modifiée (immuable). */
export function patchVault(p: ProfileJson, id: string, patch: Partial<VaultCfg>): ProfileJson {
  return { ...p, vaults: p.vaults.map((v) => (v.id === id ? { ...v, ...patch } : v)) };
}

/** Une ligne de résumé, affichée sous le nom (sans répéter le mot « coffre »). */
export function summary(p: ProfileJson, v: VaultCfg, t: TFn = frT): string {
  const refs = refsOf(p, v.id);
  const nFolders = Object.keys(v.folders).length;
  const nW = refs.watchers.length;
  const parts = [
    t(SENS_LABEL[v.sensitivity]),
    v.policy === "auto" ? `auto ≥ ${v.auto_threshold}` : t(POLICY_LABEL[v.policy]),
    t(nFolders > 1 ? "vaults.nFolders" : "vaults.nFolder", { n: nFolders }),
    nW ? t(nW > 1 ? "vaults.nSources" : "vaults.nSource", { n: nW }) : t("vaults.noSource"),
  ];
  if (v.llm_policy) parts.push(t("vaults.aiPolicyShort", { policy: t(LLM_POLICY_LABEL[v.llm_policy]) }));
  return parts.join(" · ");
}

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** Message d'erreur d'un identifiant, ou null s'il est valable. */
export function idError(id: string, taken: string[], t: TFn = frT): string | null {
  if (!ID_RE.test(id)) return t("vaults.idChars");
  if (taken.includes(id)) return t("vaults.idTaken");
  return null;
}

/** Candidats proposés à l'ajout (ceux déjà enregistrés sont signalés, pas recochés). */
export function candidatesOf(d: VaultDetection): VaultCandidate[] {
  if (d.kind === "vault") return [d.vault];
  if (d.kind === "parent") return d.vaults;
  return [];
}

/** Phrase de détection : « c'est un coffre » / « ce dossier contient 3 coffres : lesquels ? ». */
export function detectionTitle(d: VaultDetection, t: TFn = frT): string {
  if (d.kind === "vault") return d.vault.already ? t("vaults.detAlready", { id: d.vault.already }) : t("vaults.detVault");
  if (d.kind === "none") return d.reason;
  const n = d.vaults.length;
  return n === 1 ? t("vaults.detOne") : t("vaults.detMany", { n });
}

/** Types de notes : texte « title, date » ⇄ liste. */
export const parseFields = (s: string): string[] =>
  s
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

// ------------------------------------------------------------------ vue liste + détail

/** Glyphes partagés avec la configuration guidée (mêmes choix, même dessin). */
export const SENS_GLYPH = { public: "░", private: "▒", secret: "▓" } as const;
export const POLICY_GLYPH = { review: "✓", auto: "↻", never_llm: "∅" } as const;
export const POLICY_HELP = {
  review: "vaults.polReviewHelp",
  auto: "vaults.polAutoHelp",
  never_llm: "vaults.polNeverHelp",
} as const;

/** Dernier segment d'un chemin (« ~/Obsidian/MonCoffre » → « MonCoffre »). */
export function basename(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

/** Couleurs des dossiers dans l'ordre (null = dossier sans couleur), pour la mini-bande de la liste. */
export function swatches(v: VaultCfg, max = 12): (string | null)[] {
  return Object.values(v.folders)
    .slice(0, max)
    .map((f) => f.color ?? null);
}

export type HealthTone = "ok" | "warn" | "unknown";

/** État du dossier : trouvé et reconnu comme coffre, ou à vérifier. */
export function healthOf(h: { exists: boolean; obsidian: boolean } | undefined, t: TFn = frT): { tone: HealthTone; label: string } {
  if (!h) return { tone: "unknown", label: t("vaults.hChecking") };
  if (!h.exists) return { tone: "warn", label: t("vaults.hMissing") };
  if (!h.obsidian) return { tone: "warn", label: t("vaults.hNoObsidian") };
  return { tone: "ok", label: t("vaults.hFound") };
}

/** Coffre à afficher : la sélection mémorisée si elle existe encore, sinon le coffre par défaut. */
export function pickSelected(p: ProfileJson, wanted: string | null): string | null {
  if (wanted && p.vaults.some((v) => v.id === wanted)) return wanted;
  return defaultVaultId(p) ?? null;
}

/** Nombre d'entrées qui alimentent un coffre (sources suivies + règles + rôles). */
export function feedCount(p: ProfileJson, id: string): number {
  const r = refsOf(p, id);
  return r.watchers.length + r.rules.length + rolesOf(r).length;
}

/** Résumé et tonalité de toast pour `backupVaults()` (SY-13 / T-011). */
export function backupFeedback(reports: VaultBackup[], t: TFn = frT): { text: string; level: "ok" | "info" | "warn" | "error" } {
  if (reports.length === 0) {
    return { text: t("vaults.bNone"), level: "info" };
  }
  const parts = reports.map((r) => {
    if (r.conflict) return t("vaults.bConflict", { vault: r.vault }) + (r.error ? ` — ${r.error}` : "");
    if (r.error) return t("vaults.bFailed", { vault: r.vault, error: r.error });
    if (r.skipped_no_repo) return t("vaults.bNoRepo", { vault: r.vault });
    const pullNote = r.pulled > 0 ? t("vaults.bPulled", { n: r.pulled }) : "";
    const pushNote = r.pushed === true ? t("vaults.bPushed") : r.pushed === false ? t("vaults.bNoOrigin") : "";
    if (r.committed || r.pulled > 0 || r.pushed !== null) {
      const saved = t("vaults.bSaved", { n: r.files });
      const details = [r.committed ? saved : "", pullNote, pushNote].filter(Boolean);
      if (r.committed && !r.pulled && r.pushed !== null) {
        return `${r.vault} : ${saved} (${pushNote})`;
      }
      return `${r.vault} : ${details.join(" · ")}`;
    }
    return t("vaults.bUpToDate", { vault: r.vault });
  });
  const level: "ok" | "info" | "warn" | "error" = reports.some((r) => Boolean(r.error) || r.conflict)
    ? "error"
    : reports.some((r) => r.skipped_no_repo)
      ? "warn"
      : reports.some((r) => r.committed || r.pulled > 0 || r.pushed === true)
        ? "ok"
        : "info";
  return { text: parts.join(" · "), level };
}
