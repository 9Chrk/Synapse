// Présentation PURE du scan du dossier de coffre (verdict, schéma ASCII, liste). Testée dans vaultScan.test.ts.
import type { VaultScan } from "../../ipc/api";
import { frT, type TFn } from "../../i18n";

export type Tone = "ok" | "info" | "warn" | "error";
export interface Verdict {
  tone: Tone;
  title: string;
  detail: string;
}

/** Dernier segment d'un chemin (sépareurs `/` ou `\`). */
export function baseName(p: string): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

/** Chemin de `child` relatif à `root` (sinon son nom seul). */
function relTo(root: string, child: string): string {
  const r = root.replace(/[\\/]+$/, "");
  return child.startsWith(r) && child.length > r.length ? child.slice(r.length).replace(/^[\\/]+/, "") : baseName(child);
}

/** Verdict en langage simple. */
export function verdict(s: VaultScan, t: TFn = frT): Verdict {
  const first = s.vaults[0];
  switch (s.kind) {
    case "vault":
      return { tone: "ok", title: t("onb.vVault"), detail: t("onb.vVaultDetail", { notes: notes(first?.notes_estimate, t) }) };
    case "parent":
      return {
        tone: "info",
        title: t(s.vaults.length > 1 ? (s.truncated ? "onb.vParentManyMore" : "onb.vParentMany") : "onb.vParentOne", { n: s.vaults.length }),
        detail: t("onb.vParentDetail"),
      };
    case "empty":
      return { tone: "info", title: t("onb.vEmpty"), detail: t("onb.vEmptyDetail") };
    case "missing":
      return { tone: "info", title: t("onb.vMissing"), detail: t("onb.vMissingDetail") };
    case "inside_vault":
      return { tone: "warn", title: t("onb.vInside", { name: first?.name ?? "?" }), detail: t("onb.vInsideDetail") };
    default:
      return { tone: "error", title: t("onb.vInvalid"), detail: s.message ?? t("onb.vInvalidDetail") };
  }
}

/** « (12 notes à la racine) », ou rien si l'estimation manque. */
function notes(n: number | null | undefined, t: TFn): string {
  return n == null ? "" : t(n > 1 ? "onb.rootNotesMany" : "onb.rootNotesOne", { n });
}

/** Petit schéma d'arborescence (texte brut, une ligne par entrée). */
export function schemaLines(s: VaultScan, t: TFn = frT): string[] {
  if (s.kind === "invalid") return [];
  const root = `${baseName(s.path) || s.path}/`;
  switch (s.kind) {
    case "vault":
      return [root, t("onb.sVault")];
    case "empty":
      return [root, t("onb.sEmpty")];
    case "missing":
      return [t("onb.sMissingRoot", { root }), t("onb.sMissing")];
    case "inside_vault": {
      const v = s.vaults[0];
      return [t("onb.sInsideVault", { name: v?.name ?? "?" }), t("onb.sInsideChoice", { root })];
    }
    default: {
      const rels = s.vaults.map((v) => relTo(s.path, v.path).replace(/\\/g, "/"));
      const width = Math.max(0, ...rels.map((r) => r.length)) + 2;
      const rows = rels.map((r, i) => `${i === rels.length - 1 ? "└─" : "├─"} ${`${r}/`.padEnd(width)}.obsidian ✓ ${t("onb.vaultWord")}`);
      return [root, ...rows, ...(s.truncated ? ["└─ …"] : [])];
    }
  }
}

/** La liste de coffres reste affichée tant que la saisie est le dossier parent ou l'un de ses coffres. */
export function showVaultList(parent: { typed: string; scan: VaultScan } | null, value: string): boolean {
  if (!parent) return false;
  const v = value.trim();
  return v === parent.typed || parent.scan.vaults.some((f) => f.path === v);
}
