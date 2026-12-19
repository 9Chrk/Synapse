// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import type { EditedReview, Job, OpPreview, WritePlan } from "../../ipc/api";

const state = vi.hoisted(() => ({ store: {} }));
vi.mock("../../store", () => ({ useSy: () => state.store }));

import { Review } from "./Review";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const job = (id: string): Job => ({
  id, kind: "ingest", state: "needs_review", stage: "review",
  source: { origin: { kind: "cli" }, name: `${id}.txt`, path: null, sha256: id },
  attempts: 0, priority: 0, est_tokens: 0, vault: "coffre", pipeline: "default",
  last_error: null, created_at: "", updated_at: "", acked_at: null,
});

const plan = (id: string): WritePlan => ({
  job_id: id, vault: "coffre", ops: [], confidence: 0.5, rationale: id, provider_usage: [], base: [],
});

function waitForPreview() {
  let resolve!: (preview: OpPreview[]) => void;
  const pending = new Promise<OpPreview[]>((done) => { resolve = done; });
  return {
    pending,
    show: (id: string) => resolve([{ op: "create_note", path: `${id}.md`, before: null, after: id }]),
  };
}

describe("revue d’un plan", () => {
  it("ignore un aperçu tardif et désactive l’approbation tant que la fiche sélectionnée charge", async () => {
    const first = waitForPreview();
    const second = waitForPreview();
    const approve = vi.fn(async (id: string) => ({ ...job(id), state: "applied" }));
    state.store = {
      jobs: [job("alpha"), job("beta")],
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        profileJson: async () => ({ vaults: [] }),
        reviewSnapshot: async (id: string) => {
          const preview = await (id === "alpha" ? first.pending : second.pending);
          return [preview, plan(id), null, `revision-${id}`];
        },
        approve,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));
    const accept = () => Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "Appliquer →");

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });
      await act(async () => { press("j"); });
      expect(accept()?.disabled).toBe(true);
      await act(async () => { press("a"); });
      expect(approve).not.toHaveBeenCalled();

      await act(async () => { second.show("beta"); });
      await act(async () => { first.show("alpha"); });
      expect(host.textContent).toContain("beta.md");
      expect(host.textContent).not.toContain("alpha.md");
      expect(accept()?.disabled).toBe(false);
      await act(async () => { press("a"); });
      expect(approve).toHaveBeenCalledExactlyOnceWith("beta", undefined, "revision-beta");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("SY-16 : lot haute confiance continue après un conflit, distingue erreur snapshot et faible confiance, et rafraîchit dans finally", async () => {
    const toast = vi.fn();
    const refresh = vi.fn();
    const approve = vi.fn(async (id: string) => {
      if (id === "j2") throw { code: "conflict", message: "le plan du job j2 a changé, rouvrir son aperçu", retryable: true };
      return { ...job(id), state: "applied" };
    });
    const pending = [job("j1"), job("j2"), job("j3"), job("j4"), job("j5")];
    state.store = {
      jobs: [],
      lastSyncedAt: 1,
      toast,
      refresh,
      b: {
        profileJson: async () => ({ vaults: [] }),
        listJobsByStates: vi.fn(async () => pending),
        reviewTarget: vi.fn(async (id: string) => {
          if (id === "j4") throw new Error("plan corrompu");
          return { job_id: id, vault: "coffre", confidence: id === "j5" ? 0.5 : 0.92, paths: [id + ".md"], revision: "rev-" + id };
        }),
        reviewSnapshot: vi.fn(async (id: string) => {
          if (id === "j4") throw new Error("plan corrompu");
          const conf = id === "j5" ? 0.5 : 0.92;
          return [[{ op: "create_note", path: `${id}.md`, before: null, after: id }], { ...plan(id), confidence: conf }, null, `rev-${id}`];
        }),
        approve,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });
      const batchBtn = Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent?.includes("Appliquer ≥ 85 %"));
      expect(batchBtn).toBeTruthy();

      await act(async () => { batchBtn!.click(); });
      const summary = document.querySelector<HTMLElement>(".confirm-dialog")!;
      expect(approve).not.toHaveBeenCalled();
      expect(summary.textContent).toContain("3 sur 5");
      expect(summary.textContent).toContain("Sous le seuil");
      expect(summary.textContent).toContain("Indisponible");
      expect(document.activeElement).toBe(summary.querySelector("button"));
      await act(async () => summary.querySelector<HTMLButtonElement>(".btn-primary")!.click());

      // j1, j2 (conflict) et j3 ont tous été tentés malgré l'échec de j2.
      expect(approve).toHaveBeenCalledTimes(3);
      expect(approve).toHaveBeenNthCalledWith(1, "j1", undefined, "rev-j1");
      expect(approve).toHaveBeenNthCalledWith(2, "j2", undefined, "rev-j2");
      expect(approve).toHaveBeenNthCalledWith(3, "j3", undefined, "rev-j3");
      expect(refresh).toHaveBeenCalled();

      const [summaryMsg, summaryLevel] = toast.mock.calls.at(-1)!;
      expect(summaryLevel).toBe("warn");
      expect(summaryMsg).toContain("2 plans approuvés");
      expect(summaryMsg).toContain("1 sous le seuil (< 85 %)");
      expect(summaryMsg).toContain("1 conflit de révision");
      expect(summaryMsg).toContain("1 erreur");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("SY-60 & SY-10 : Envoyer en Inbox + raccourci 'i' passent preview.revision, proposent un rechargement sur conflit, et l'undo signale les conflits", async () => {
    const firstLoad = waitForPreview();
    const toast = vi.fn();
    const refresh = vi.fn();
    let inboxCall = 0;
    const sendToInbox = vi.fn(async (id: string, rev?: string) => {
      inboxCall++;
      if (inboxCall === 1) throw { code: "conflict", message: `le plan du job ${id} a changé (${rev})`, retryable: true };
      return { ...job(id), state: "applied" };
    });
    const undoJob = vi.fn(async () => ({
      reverted: 1,
      reverted_paths: ["ok.md"],
      conflicts: ["edited.md"],
      errors: [],
    }));
    let snapCount = 0;
    const reviewSnapshot = vi.fn(async (id: string) => {
      snapCount++;
      if (snapCount === 1) {
        const pv = await firstLoad.pending;
        return [pv, plan(id), null, "rev-1"];
      }
      return [[{ op: "create_note", path: `${id}.md`, before: null, after: "v2" }], plan(id), null, "rev-2"];
    });
    state.store = {
      jobs: [job("alpha")],
      lastSyncedAt: 1,
      toast,
      refresh,
      b: {
        profileJson: async () => ({ vaults: [] }),
        listJobsByStates: vi.fn(async () => [job("alpha")]),
        reviewSnapshot,
        sendToInbox,
        undoJob,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));
    const inboxBtn = () => Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent === "Envoyer en Inbox");

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });

      // Pendant le chargement : bouton désactivé et raccourci 'i' bloqué.
      expect(inboxBtn()?.disabled).toBe(true);
      await act(async () => { press("i"); });
      expect(sendToInbox).not.toHaveBeenCalled();

      // Après chargement : 'i' envoie la révision et déclenche un conflit + bouton Recharger.
      await act(async () => { firstLoad.show("alpha"); });
      expect(inboxBtn()?.disabled).toBe(false);
      await act(async () => { press("i"); });
      expect(sendToInbox).toHaveBeenCalledWith("alpha", "rev-1");
      expect(host.textContent).toContain("Conflit de révision");

      const reloadBtn = Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent === "Recharger le plan");
      expect(reloadBtn).toBeTruthy();
      await act(async () => { reloadBtn!.click(); });
      expect(reviewSnapshot).toHaveBeenCalledTimes(2);

      // Deuxième tentative réussit avec rev-2, puis l'action Annuler du toast signale le conflit UndoReport.
      await act(async () => { inboxBtn()!.click(); });
      expect(sendToInbox).toHaveBeenLastCalledWith("alpha", "rev-2");

      const okToastCall = toast.mock.calls.find(([msg, lvl]) => msg === "Envoyé en Inbox" && lvl === "ok");
      expect(okToastCall?.[2]?.label).toBe("Annuler");
      await act(async () => { okToastCall![2].run(); });

      expect(undoJob).toHaveBeenCalledWith("alpha");
      const [undoMsg, undoLvl] = toast.mock.calls.at(-1)!;
      expect(undoLvl).toBe("warn");
      expect(undoMsg).toContain("1 écriture(s) annulée(s)");
      expect(undoMsg).toContain("edited.md");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("atteint la cinquième page sans jamais prévisualiser le premier autre fichier", async () => {
    const rows = Array.from({ length: 283 }, (_, i) => job("r-" + i));
    const listJobsByStates = vi.fn(async (_: string[], n: number, offset: number) => rows.slice(offset, offset + n));
    const reviewSnapshot = vi.fn(async (id: string) => [[], plan(id), null, "revision"]);
    const jobLocation = vi.fn(async () => ["needs_review", 214]);
    state.store = {
      jobs: [], toast: vi.fn(), refresh: vi.fn(),
      b: { listJobsByStates, reviewSnapshot, jobLocation, profileJson: async () => ({ vaults: [] }) },
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} focusJobId="r-214" />));
      expect(listJobsByStates).toHaveBeenLastCalledWith(["needs_review"], 51, 200);
      expect(reviewSnapshot).toHaveBeenCalledExactlyOnceWith("r-214");
      expect(host.querySelectorAll(".review-item-row")).toHaveLength(50);
      expect(host.querySelector(".review-item-label[aria-pressed=true]")?.textContent).toBe("r-214.txt");
    } finally { act(() => root.unmount()); }
  });

  it("ne donne aucune action de revue à un raccourci visant un fichier déjà traité", async () => {
    const reviewSnapshot = vi.fn();
    const approve = vi.fn();
    state.store = {
      jobs: [job("autre")], toast: vi.fn(), refresh: vi.fn(),
      b: {
        listJobsByStates: vi.fn(async () => [job("autre")]), reviewSnapshot, approve,
        jobLocation: vi.fn(async () => ["applied", null]), profileJson: async () => ({ vaults: [] }),
      },
    };
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} focusJobId="deja-traite" />));
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
      expect(host.textContent).toContain("changé d’état");
      expect(reviewSnapshot).not.toHaveBeenCalled();
      expect(approve).not.toHaveBeenCalled();
      expect(host.querySelector(".review-agreement")).toBeNull();
    } finally { act(() => root.unmount()); }
  });

  it("SY-72 : affiche un ancien job needs_review via listJobsByStates même si store.jobs est saturé par 300 jobs applied", async () => {
    const applied300 = Array.from({ length: 300 }, (_, i) => ({ ...job(`done-${i}`), state: "applied" as const }));
    const oldReview = job("old-review-301");
    const listJobsByStates = vi.fn(async () => [oldReview]);
    state.store = {
      jobs: applied300,
      lastSyncedAt: 1,
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        profileJson: async () => ({ vaults: [] }),
        listJobsByStates,
        reviewSnapshot: vi.fn(async (id: string) => [[{ op: "create_note", path: `${id}.md`, before: null, after: "ok" }], plan(id), null, "rev"]),
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });
      expect(listJobsByStates).toHaveBeenCalledWith(["needs_review"], 51, 0);
      expect(host.textContent).toContain("old-review-301.txt");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("T-016 : filtre par coffre/origine, sélectionne un lot et exécute batchReview", async () => {
    const j1: Job = { ...job("j1"), vault: "etude", source: { origin: { kind: "drop" }, name: "j1.txt", path: null, sha256: "j1" } };
    const j2: Job = { ...job("j2"), vault: "perso", source: { origin: { kind: "cli" }, name: "j2.txt", path: null, sha256: "j2" } };
    const j3: Job = { ...job("j3"), vault: "perso", source: { origin: { kind: "hook" }, name: "j3.txt", path: null, sha256: "j3" } };
    const toast = vi.fn();
    const refresh = vi.fn();
    const batchReview = vi.fn(async (ids: string[], action: string) => {
      if (action === "approve") return { succeeded: [ids[0]], conflicts: [ids[1]], errors: [{ job_id: "x", reason: "oops" }] };
      return { succeeded: ids, conflicts: [], errors: [] };
    });
    state.store = {
      jobs: [],
      lastSyncedAt: 1,
      toast,
      refresh,
      b: {
        profileJson: async () => ({ vaults: [] }),
        listJobsByStates: vi.fn(async () => [j1, j2, j3]),
        reviewTarget: async (id: string) => ({ job_id: id, vault: "perso", confidence: 0.7, paths: [id + ".md"], revision: "rev-" + id }),
        reviewSnapshot: vi.fn(async (id: string) => [[{ op: "create_note", path: `${id}.md`, before: null, after: id }], plan(id), null, `rev-${id}`]),
        batchReview,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const setSelect = (el: HTMLSelectElement, val: string) => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!.call(el, val);
      el.dispatchEvent(new Event("change", { bubbles: true }));
    };

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });

      const vaultSel = host.querySelector('select[aria-label="Filtrer par coffre"]') as HTMLSelectElement;
      const originSel = host.querySelector('select[aria-label="Filtrer par origine"]') as HTMLSelectElement;
      expect(vaultSel).toBeTruthy();
      expect(originSel).toBeTruthy();

      // Filtre coffre "perso" -> affiche j2 et j3 uniquement.
      await act(async () => { setSelect(vaultSel, "perso"); });
      expect(host.textContent).not.toContain("j1.txt");
      expect(host.textContent).toContain("j2.txt");
      expect(host.textContent).toContain("j3.txt");

      // "Tout sélectionner" puis "Approuver la sélection".
      const selectAllBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Tout sélectionner")!;
      await act(async () => { selectAllBtn.click(); });
      expect(host.textContent).toContain("2 plans sélectionnés");

      const batchApproveBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Approuver la sélection")!;
      await act(async () => { batchApproveBtn.click(); });
      expect(batchReview).not.toHaveBeenCalled();
      expect(document.querySelector(".confirm-dialog")?.textContent).not.toContain("j1.txt");
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      expect(document.querySelector(".confirm-dialog")).toBeNull();
      expect(batchReview).not.toHaveBeenCalled();
      await act(async () => batchApproveBtn.click());
      const confirm = document.querySelector<HTMLButtonElement>(".confirm-dialog .btn-primary")!;
      await act(async () => { confirm.click(); confirm.click(); });
      expect(batchReview).toHaveBeenCalledExactlyOnceWith(["j2", "j3"], "approve", { j2: "rev-j2", j3: "rev-j3" });
      const [msg, lvl] = toast.mock.calls.at(-1)!;
      expect(lvl).toBe("warn");
      expect(msg).toContain("1 plan approuvé");
      expect(msg).toContain("1 conflit");
      expect(msg).toContain("1 erreur");

      // Combinaison sans résultat -> propose Réinitialiser les filtres.
      await act(async () => {
        setSelect(vaultSel, "etude");
        setSelect(originSel, "hook");
      });
      const resetBtn = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Réinitialiser les filtres");
      expect(resetBtn).toBeTruthy();
      await act(async () => { resetBtn!.click(); });
      expect(host.textContent).toContain("j1.txt");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });

  it("T-016 : édition inline met à jour le diff temps réel et bloque l'approbation en cas d'erreur previewEdited", async () => {
    vi.useFakeTimers();
    const approve = vi.fn(async (_id: string, _plan?: WritePlan, _rev?: string) => ({ ...job("alpha"), state: "applied" }));
    const previewEdited = vi.fn(async (_id: string, p: WritePlan, _revision: string): Promise<EditedReview> => {
      const op = p.ops[0];
      if (op.op !== "create_note") throw new Error("création attendue");
      const title = op.frontmatter.find(([k]) => k === "title")?.[1] ?? "";
      if (!title.trim()) throw new Error("le titre de la note ne peut pas être vide");
      const tags = op.frontmatter.find(([k]) => k === "tags")?.[1] ?? "[]";
      return {
        preview: [{ op: "create_note", path: op.path, before: null, after: `---\ntitle: ${title}\ntags: ${tags}\n---\n${op.body}` }],
        base: [[op.path, null]],
      };
    });
    const basePlan: WritePlan = {
      job_id: "alpha",
      vault: "coffre",
      ops: [{ op: "create_note", path: "01-Cours/Initial.md", frontmatter: [["title", "Initial"], ["tags", "[maths]"]], body: "Corps initial" }],
      confidence: 0.7,
      rationale: "cours",
      provider_usage: [],
      base: [],
    };
    state.store = {
      jobs: [job("alpha")],
      lastSyncedAt: 1,
      toast: vi.fn(),
      refresh: vi.fn(),
      b: {
        profileJson: async () => ({
          vaults: [{ id: "coffre", inbox_dir: "00-Inbox", folders: { "01-Cours": {}, "02-Projets": {} } }],
        }),
        listJobsByStates: vi.fn(async () => [job("alpha")]),
        reviewSnapshot: vi.fn(async () => [[{ op: "create_note", path: "01-Cours/Initial.md", before: null, after: "---\ntitle: Initial\n---\nCorps initial" }], basePlan, null, "rev-alpha"]),
        previewEdited,
        approve,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const setCtrl = (el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, val: string) => {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, val);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      if (el instanceof HTMLSelectElement) el.dispatchEvent(new Event("change", { bubbles: true }));
    };

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });

      const editTab = Array.from(host.querySelectorAll('button[role="tab"]')).find((b) => b.textContent?.includes("Éditer")) as HTMLButtonElement;
      await act(async () => { editTab.click(); });

      const titleInput = Array.from(host.querySelectorAll(".op-editor input"))[0] as HTMLInputElement;
      const tagsInput = Array.from(host.querySelectorAll(".op-editor input"))[1] as HTMLInputElement;
      const folderSelect = host.querySelector(".op-editor select") as HTMLSelectElement;
      const bodyArea = host.querySelector(".op-editor textarea") as HTMLTextAreaElement;

      // Titre vide -> previewEdited rejette et bloque Accepter (modifié) + raccourci 'a'.
      await act(async () => { setCtrl(titleInput, "   "); });
      await act(async () => { await vi.advanceTimersByTimeAsync(180); });
      expect(host.textContent).toContain("Validation du plan édité : le titre de la note ne peut pas être vide");
      const btnInvalid = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Accepter (modifié)") as HTMLButtonElement;
      expect(btnInvalid.disabled).toBe(true);
      await act(async () => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" })); });
      expect(approve).not.toHaveBeenCalled();

      // Édition valide -> diff temps réel + approbation avec le WritePlan modifié.
      await act(async () => {
        setCtrl(titleInput, "Nouvelle Note");
        setCtrl(folderSelect, "02-Projets");
        setCtrl(tagsInput, "algo, rust");
        setCtrl(bodyArea, "Ligne modifiée");
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(180); });
      expect(previewEdited).toHaveBeenLastCalledWith("alpha", expect.any(Object), "rev-alpha");
      expect(host.querySelector(".review-live-diff")?.textContent).toContain("Ligne modifiée");
      expect(host.querySelector(".op-head")?.textContent).toContain("02-Projets/Nouvelle Note.md");

      const btnValid = Array.from(host.querySelectorAll("button")).find((b) => b.textContent === "Accepter (modifié)") as HTMLButtonElement;
      expect(btnValid.disabled).toBe(false);
      await act(async () => { btnValid.click(); });
      expect(approve).toHaveBeenCalledTimes(1);
      const sentPlan = approve.mock.calls[0][1]!;
      expect(sentPlan.base).toEqual([["02-Projets/Nouvelle Note.md", null]]);
      expect(sentPlan.ops[0]).toMatchObject({
        op: "create_note",
        path: "02-Projets/Nouvelle Note.md",
        body: "Ligne modifiée",
      });
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.useRealTimers();
    }
  });

  it("conserve le brouillon en cas de conflit et exige son abandon explicite avant un refus ou un envoi en Inbox", async () => {
    vi.useFakeTimers();
    const pending = job("alpha");
    const proposal: WritePlan = { ...plan("alpha"), ops: [
      { op: "create_note", path: "Notes/Initial.md", frontmatter: [["title", "Initial"]], body: "Version initiale" },
    ] };
    const preview = [{ op: "create_note", path: "Notes/Initial.md", before: null, after: "Version initiale" }];
    const reviewSnapshot = vi.fn(async () => [preview, proposal, null, "rev-alpha"]);
    const previewEdited = vi.fn(async () => ({ preview, base: [["Notes/Initial.md", null]] }));
    const approve = vi.fn(async () => {
      pending.updated_at = "2026-12-19";
      pending.last_error = "La destination a changé";
      return { ...pending };
    });
    const reject = vi.fn();
    const sendToInbox = vi.fn();
    state.store = {
      jobs: [pending], lastSyncedAt: 1, toast: vi.fn(), refresh: vi.fn(),
      b: { profileJson: async () => ({ vaults: [] }), listJobsByStates: async () => [{ ...pending }, job("beta")],
        reviewSnapshot, previewEdited, approve, reject, sendToInbox },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const button = (text: string) => Array.from(host.querySelectorAll("button")).find((btn) => btn.textContent === text)!;
    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });
      await act(async () => { button("Éditer").click(); });
      const body = host.querySelector(".op-editor textarea") as HTMLTextAreaElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(body, "Ma correction");
        body.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(180); });
      await act(async () => { button("Accepter (modifié)").click(); });
      expect(approve).toHaveBeenCalledOnce();
      expect(host.querySelector<HTMLTextAreaElement>(".op-editor textarea")?.value).toBe("Ma correction");
      expect(button("Accepter (modifié)").disabled).toBe(true);
      expect(button("Envoyer en Inbox").disabled).toBe(true);
      await act(async () => {
        for (const key of ["i", "r", "a", "j"]) window.dispatchEvent(new KeyboardEvent("keydown", { key }));
      });
      expect(reject).not.toHaveBeenCalled();
      expect(sendToInbox).not.toHaveBeenCalled();
      expect(approve).toHaveBeenCalledOnce();
      await act(async () => { button("Recharger le plan").click(); });
      await act(async () => { await vi.advanceTimersByTimeAsync(180); });
      expect(previewEdited).toHaveBeenCalledTimes(2);
      expect(button("Accepter (modifié)").disabled).toBe(false);
      expect(host.querySelector<HTMLTextAreaElement>(".op-editor textarea")?.value).toBe("Ma correction");
      await act(async () => { button("Abandonner les modifications").click(); });
      expect(reviewSnapshot).toHaveBeenCalledTimes(2);
      expect(button("Envoyer en Inbox").disabled).toBe(false);
    } finally {
      act(() => root.unmount());
      host.remove();
      vi.useRealTimers();
    }
  });

  it("T-016 : raccourcis clavier j/k/e/a/u/r et isolation quand un champ texte a le focus", async () => {
    const approve = vi.fn(async () => ({ ...job("alpha"), state: "applied" }));
    const reject = vi.fn(async () => {});
    const undoJob = vi.fn(async () => ({ reverted: 1, reverted_paths: ["alpha.md"], conflicts: [], errors: [] }));
    const toast = vi.fn();
    const makeCreatePlan = (id: string): WritePlan => ({
      job_id: id,
      vault: "coffre",
      ops: [{ op: "create_note", path: `01-Cours/${id}.md`, frontmatter: [["title", id]], body: id }],
      confidence: 0.7,
      rationale: id,
      provider_usage: [],
      base: [],
    });
    state.store = {
      jobs: [],
      lastSyncedAt: 1,
      toast,
      refresh: vi.fn(),
      b: {
        profileJson: async () => ({ vaults: [{ id: "coffre", inbox_dir: "00-Inbox", folders: { "01-Cours": {} } }] }),
        listJobsByStates: vi.fn(async () => [job("alpha"), job("beta")]),
        reviewSnapshot: vi.fn(async (id: string) => [[{ op: "create_note", path: `01-Cours/${id}.md`, before: null, after: id }], makeCreatePlan(id), null, `rev-${id}`]),
        approve,
        reject,
        undoJob,
      },
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const press = (key: string) => window.dispatchEvent(new KeyboardEvent("keydown", { key }));

    try {
      await act(async () => { root.render(<Review go={vi.fn()} ascii={false} setAscii={vi.fn()} />); });
      expect(host.textContent).toContain("01-Cours/alpha.md");

      // 'j' puis 'k', puis 'e' pour ouvrir l'onglet Éditer.
      await act(async () => { press("j"); });
      expect(host.textContent).toContain("01-Cours/beta.md");
      await act(async () => { press("k"); });
      expect(host.textContent).toContain("01-Cours/alpha.md");
      await act(async () => { press("e"); });

      // Quand un input a le focus, les raccourcis clavier sont ignorés.
      const input = host.querySelector(".op-editor input") as HTMLInputElement;
      expect(input).toBeTruthy();
      await act(async () => {
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "r", bubbles: true }));
        input.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
      });
      expect(reject).not.toHaveBeenCalled();
      expect(approve).not.toHaveBeenCalled();

      // Hors champ texte : 'a' approuve alpha, puis 'u' l'annule, puis 'r' rejette.
      await act(async () => { press("a"); });
      expect(approve).toHaveBeenCalledWith("alpha", undefined, "rev-alpha");
      await act(async () => { press("u"); });
      expect(undoJob).toHaveBeenCalledWith("alpha");
      await act(async () => { press("r"); });
      expect(reject).toHaveBeenCalledWith("alpha", "rev-alpha");
    } finally {
      act(() => root.unmount());
      host.remove();
    }
  });
});
