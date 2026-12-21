import type { Backend, EditedReview, Job, OpPreview, ProfileJson, ReviewAction, ReviewTarget, WritePlan } from "./api";

type Vault = ProfileJson["vaults"][number];

/** Ne lit aucun document réel. Le scénario de démo fournit les chemins attendus par action. */
export async function demoTarget(b: Backend, job: Job | undefined, action: ReviewAction, profile: ProfileJson): Promise<ReviewTarget> {
  if (!job || job.state !== "needs_review") throw new Error("Hors revue");
  const plan = await b.planOf(job.id);
  if (!plan) throw new Error("Plan absent");
  const inbox = profile.vaults.find((v) => v.id === plan.vault)?.inbox_dir ?? "00-Inbox";
  const paths = action === "reject" ? [] : action === "send_to_inbox" ? [inbox + "/"]
    : [...new Set((await b.preview(job.id)).map((item) => item.path))];
  return { job_id: job.id, revision: JSON.stringify(plan), vault: plan.vault, confidence: plan.confidence, paths };
}

/** Associe au diff simulé la base qui accompagne la décision dans le contrat natif. */
export function demoEdit(original: WritePlan | null, plan: WritePlan, revision: string, profile: ProfileJson): EditedReview {
  if (!original || original.job_id !== plan.job_id || original.vault !== plan.vault || JSON.stringify(original) !== revision) {
    throw new Error("Conflit de révision");
  }
  if (!plan.ops.length) throw new Error("Le plan édité ne contient aucune opération.");
  const vault = profile.vaults.find((v) => v.id === plan.vault);
  const preview = previewDemoOps(plan, vault);
  const paths = new Set(preview.map((item) => item.path));
  const previous = new Map(original.base);
  return { preview, base: [...paths].map((path) => [path, previous.get(path) ?? null]) };
}

/** Reproduit les validations et le rendu des opérations de la démo en mémoire. */
function previewDemoOps(plan: WritePlan, vault?: Vault): OpPreview[] {
  const allowed = new Set([...Object.keys(vault?.folders ?? {}), vault?.inbox_dir ?? "00-Inbox"]);
  return plan.ops.map((op) => {
    if ("path" in op) {
      const norm = op.path.trim().replace(/\\/g, "/");
      if (!norm || norm.startsWith("/") || norm.split("/").some((s) => !s || s === "." || s === "..")) {
        throw new Error(`Chemin interdit hors du coffre : ${op.path}`);
      }
      const top = norm.split("/")[0];
      if (vault && allowed.size > 0 && !allowed.has(top)) {
        throw new Error(`Dossier non autorisé pour ce coffre : ${top}`);
      }
      const stem = norm.split("/").pop()?.replace(/\.md$/i, "").trim() ?? "";
      if (!stem) throw new Error("Le nom de la note ne peut pas être vide.");
    }
    if (op.op === "create_note") {
      const titleEntry = op.frontmatter.find(([k]) => k === "title");
      if (titleEntry && !titleEntry[1].trim()) {
        throw new Error("Le titre de la note ne peut pas être vide.");
      }
      const fm = op.frontmatter.map(([k, v]) => `${k}: ${v}`).join("\n");
      return { op: "create_note", path: op.path, before: null, after: `---\n${fm}\n---\n\n${op.body}` };
    }
    if (op.op === "append_section") {
      return { op: "append_section", path: op.path, before: null, after: `## ${op.heading}\n\n${op.body}` };
    }
    if (op.op === "append_bullet") {
      return { op: "append_bullet", path: op.path, before: null, after: `## ${op.section}\n- ${op.bullet}` };
    }
    if (op.op === "add_link") {
      return { op: "add_link", path: op.from, before: null, after: `[[${op.to}|${op.label}]]` };
    }
    if (op.op === "replace_marked_block") {
      return { op: "replace_marked_block", path: op.path, before: null, after: `${op.start_marker}\n${op.body}\n${op.end_marker}` };
    }
    if (op.op === "prune_bullets") {
      return { op: "prune_bullets", path: op.path, before: op.bullets.map((x) => `- ${x}`).join("\n"), after: "" };
    }
    if (op.op === "archive_section") {
      return { op: "archive_section", path: op.path, before: `## ${op.heading}`, after: `→ ${op.archive_path}` };
    }
    return { op: `move_to_inbox (${op.reason})`, path: `${vault?.inbox_dir ?? "00-Inbox"}/${op.path.split("/").pop() ?? "note.md"}`, before: null, after: "" };
  });
}
