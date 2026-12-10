import { translate, type Lang } from "../../i18n";
import type { Job } from "../../ipc/api";

/** Chemins saisis un par ligne : espaces et guillemets de copier-coller retirés, doublons ignorés. */
export function splitPaths(raw: string): string[] {
  const out: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const p = line.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/** Derniers jobs venus d'un dépôt (glisser-déposer ou texte collé), du plus récent au plus ancien. */
export function recentDrops(jobs: Job[], limit = 12): Job[] {
  return jobs
    .filter((j) => j.source.origin.kind === "drop")
    .slice()
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, limit);
}

/** Âge relatif court (« à l'instant », « il y a 5 min », « 3 h ago »…) dans la langue de l'interface. */
export function timeAgo(iso: string, now = Date.now(), lang: Lang = "fr"): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const m = Math.max(0, Math.floor((now - t) / 60_000));
  if (m < 1) return translate(lang, "time.now");
  if (m < 60) return translate(lang, "time.min", { n: m });
  if (m < 60 * 48) return translate(lang, "time.hours", { n: Math.floor(m / 60) });
  return translate(lang, "time.days", { n: Math.floor(m / 1440) });
}
