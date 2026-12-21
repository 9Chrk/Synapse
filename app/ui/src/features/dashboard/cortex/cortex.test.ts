import { describe, expect, it } from "vitest";
import type { CortexGraphData, Job, ThermalStatus } from "../../../ipc/api";
import { MOCK_CORTEX } from "../../../ipc/mock-cortex";
import { buildDust, corticalFold, evaluateHemisphere, mulberry32, projectDirection } from "./anatomy";
import {
  applyGraphLod,
  buildGraph,
  buildGraphFromReal,
  cortexActivity,
  cortexFromVaults,
  edgeStates,
  ghostHubs,
  hopsFrom,
  jobNode,
  labelNeighbors,
  labelFits,
  labelLimit,
  MAX_CORTEX_NODES,
  nodeForJob,
  placeLabels,
  snapshot,
  sparkPaths,
  sparks,
} from "./graph";
import { shouldPauseCortex } from "./power";
import { translate } from "../../../i18n";

describe("lisibilité des étiquettes", () => {
  it("réserve la sélection et réduit le nombre de voisins quand le panneau de détail s'ouvre", () => {
    const bounds = { x: 12, y: 12, w: 600, h: 220 };
    const title = { x: 40, y: 30, w: 240, h: 30 };
    expect(labelFits({ x: 40, y: 66, w: 160, h: 20 }, bounds, [title])).toBe(true);
    expect(labelFits({ x: 44, y: 49, w: 160, h: 20 }, bounds, [title])).toBe(false);
    expect(labelFits({ x: 450, y: 40, w: 170, h: 20 }, bounds, [])).toBe(false);
    expect(labelLimit(1080, 360)).toBe(4);
    expect(labelLimit(622, 320)).toBe(2);
    expect(labelLimit(622 - 364, 320)).toBe(0);
  });
});

describe("anatomie", () => {
  it("mulberry32 est déterministe et dans [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    for (let i = 0; i < 50; i++) {
      const v = a();
      expect(v).toBe(b());
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it("les plis restent dans [0, 1]", () => {
    for (let i = 0; i < 200; i++) {
      const f = corticalFold(Math.sin(i) * 2, Math.cos(i * 1.3), i / 50);
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThanOrEqual(1);
    }
  });
  it("garde la scissure entre les hémisphères", () => {
    for (let i = 0; i < 100; i++) {
      const u = (i / 100) * 2 - 1;
      expect(evaluateHemisphere(1, u, 0.3, 0.2).x).toBeGreaterThan(0.04);
      expect(evaluateHemisphere(-1, u, 0.3, 0.2).x).toBeLessThan(-0.04);
    }
  });
  it("place le cervelet derrière et sous le cerveau", () => {
    const p = projectDirection([0.3, -0.5, -1], 0, "cerebellum");
    expect(p.z).toBeLessThan(-0.5);
    expect(p.y).toBeLessThan(-0.4);
  });
  it("génère un nuage déterministe dans une boîte raisonnable", () => {
    const a = buildDust(7, 0.05);
    const b = buildDust(7, 0.05);
    expect(a.count).toBeGreaterThan(500);
    expect(Array.from(a.positions)).toEqual(Array.from(b.positions));
    for (let i = 0; i < a.positions.length; i++) expect(Math.abs(a.positions[i])).toBeLessThan(2);
    expect(new Set(a.kinds)).toEqual(new Set([0, 1, 2]));
  });
});

describe("graphe des notes (données d'exemple)", () => {
  const g = buildGraph(MOCK_CORTEX);
  it("crée 260 nœuds et des arêtes sans doublon", () => {
    expect(g.nodes.length).toBe(260);
    const keys = g.edges.map((e) => `${e.a}:${e.b}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(g.edges.length).toBeLessThanOrEqual(520 + MOCK_CORTEX.bridges.length);
    g.edges.forEach((e) => expect(e.a).toBeLessThan(e.b));
  });
  it("suit les 3 coffres de l'exemple (perso, dev, étude)", () => {
    expect(MOCK_CORTEX.domains.map((d) => d.id)).toEqual(["perso", "dev", "etude"]);
  });
  it("relie chaque satellite à son pôle, met au point le pôle demandé", () => {
    for (const n of g.nodes) if (!n.isHub) expect(n.neighbors.has(n.parentHubIndex!)).toBe(true);
    expect(g.nodes[g.focus].id).toBe("daily");
  });
  it("calcule les sauts et l'état des arêtes", () => {
    const hops = hopsFrom(g, g.focus);
    expect(hops[g.focus]).toBe(0);
    for (const n of g.nodes[g.focus].neighbors) expect(hops[n]).toBe(1);
    const st = edgeStates(g, hops);
    g.edges.forEach((e, i) => {
      if (e.a === g.focus || e.b === g.focus) expect(st[i]).toBe(2);
    });
  });
  it("choisit les voisins à étiqueter et des pôles fantômes distincts", () => {
    const nb = labelNeighbors(g, g.focus);
    expect(nb.length).toBeLessThanOrEqual(6);
    expect(g.nodes[nb[0]].isHub).toBe(true);
    const gh = ghostHubs(g, g.focus, nb);
    gh.forEach((i) => {
      expect(g.nodes[i].isHub).toBe(true);
      expect(nb).not.toContain(i);
    });
  });
});

describe("étiquettes", () => {
  it("libère le centre des scènes larges sans saut en traversant l’axe", () => {
    const bounds = { minX: 12, maxX: 1068, minY: 12, maxY: 510 };
    const primary = { x: 700, y: 80, w: 260, h: 30 };
    /** Renvoie l'abscisse du milieu d'une étiquette sans collision. */
    const center = (nx: number) => placeLabels([{ nx, ny: 320, w: 180, h: 22 }], 681, 112, primary, bounds)[0].x + 90;
    expect(center(360)).toBeLessThan(230);
    expect(center(720)).toBeGreaterThan(850);
    expect(Math.abs(center(541) - center(539))).toBeLessThan(8);
  });

  it("ne se chevauchent pas et restent dans le cadre", () => {
    const labels = Array.from({ length: 6 }, (_, i) => ({ nx: 400 + Math.cos(i) * 20, ny: 300 + Math.sin(i) * 20, w: 90, h: 24 }));
    const bounds = { minX: 16, maxX: 900, minY: 16, maxY: 600 };
    const boxes = placeLabels(labels, 400, 300, { x: 440, y: 250, w: 180, h: 30 }, bounds);
    for (const b of boxes) {
      expect(b.x).toBeGreaterThanOrEqual(16);
      expect(b.x + b.w).toBeLessThanOrEqual(900);
      expect(b.y).toBeGreaterThanOrEqual(16);
    }
    let overlaps = 0;
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) overlaps++;
      }
    expect(overlaps).toBe(0);
  });
  it("trace la courbe d'activité", () => {
    const { line, area } = sparkPaths([0, 1], 100, 20);
    expect(line).toBe("M 0.0 15.0 L 100.0 5.0");
    expect(area.endsWith("L 100 20 L 0 20 Z")).toBe(true);
    expect(sparkPaths([0.5]).line).toBe("");
  });
});

describe("données réelles", () => {
  const job = (id: string, vault: string, pipeline: string, state: Job["state"]) =>
    ({ id, vault, pipeline, state, stage: "apply", source: { name: `${id}.md` }, updated_at: new Date(0).toISOString() }) as unknown as Job;
  it("fait un domaine par coffre, un pôle par pipeline, un satellite par fichier", () => {
    const d = cortexFromVaults(
      [["main", "~/Main", true], ["ulb", "~/ULB", true]],
      [job("a", "main", "cours", "applied"), job("b", "main", "cours", "running"), job("c", "ulb", "notes", "applied")],
      60_000,
    );
    expect(d.demo).toBe(false);
    expect(d.domains.map((x) => x.name)).toEqual(["main", "ulb"]);
    expect(d.domains[0].hubs.map((h) => h.short)).toEqual(["cours"]);
    expect(d.domains[0].hubs[0].edits).toBe("+1 appliqués");
    expect(d.domains[0].satellites).toEqual(["cours/a.md", "cours/b.md"]);
    const g = buildGraph(d);
    expect(g.nodes.length).toBe(2 + 3);
    expect(g.nodes[g.focus].label).toBe("main/cours");
    const j = job("c", "ulb", "notes", "applied");
    expect(g.nodes[nodeForJob(g, j)!].label).toBe("notes/c.md");
    expect(nodeForJob(g, job("zz", "main", "autre", "running"))).toBeLessThan(g.nodes.length);
  });
  it("donne un pôle « Inbox » à un coffre vide", () => {
    const d = cortexFromVaults([["main", "~/Main", true]], []);
    expect(d.domains[0].hubs[0].short).toBe("Inbox");
  });
});

describe("activité", () => {
  it("attribue un nœud stable à chaque job", () => {
    expect(jobNode("abc", 50)).toBe(jobNode("abc", 50));
    expect(jobNode("abc", 50)).toBeLessThan(50);
  });
  it("détecte étape franchie, application et échec, pas l'existant", () => {
    const prev = snapshot([
      { id: "a", state: "running", stage: "convert" },
      { id: "b", state: "running", stage: "plan" },
      { id: "c", state: "running", stage: "distill" },
      { id: "d", state: "applied", stage: "garden" },
    ]);
    expect(
      sparks(prev, [
        { id: "a", state: "running", stage: "redact" },
        { id: "b", state: "applied", stage: "garden" },
        { id: "c", state: "failed", stage: "distill" },
        { id: "d", state: "applied", stage: "garden" },
        { id: "e", state: "queued", stage: "detect" },
        { id: "f", state: "applied", stage: "garden" },
      ]),
    ).toEqual([
      { id: "a", kind: "advance" },
      { id: "b", kind: "applied" },
      { id: "c", kind: "failed" },
      { id: "e", kind: "advance" },
    ]);
  });
});

describe("graphe réel des coffres (Option A)", () => {
  it("répartit les dossiers d'un seul coffre sur les deux hémisphères et conserve les vrais wikilinks", () => {
    const nowMs = Date.now();
    const data: CortexGraphData = {
      vaults: [{ id: "main", name: "Main", path: "~/Main", note_count: 3 }],
      nodes: [
        {
          id: "main::01-Cours/Algebre",
          vault: "main",
          path: "01-Cours/Algebre",
          title: "Algèbre linéaire",
          folder: "01-Cours",
          tags: ["math", "cours"],
          excerpt: "Espaces vectoriels et applications linéaires.",
          in_links: 1,
          out_links: 1,
          words: 420,
          updated_at: new Date(nowMs - 3_600_000).toISOString(),
          is_hub: false,
        },
        {
          id: "main::02-Projets/Cortex",
          vault: "main",
          path: "02-Projets/Cortex",
          title: "Architecture Cortex",
          folder: "02-Projets",
          tags: ["architecture"],
          excerpt: "Graphe 3D basé sur les vrais liens.",
          in_links: 1,
          out_links: 1,
          words: 310,
          updated_at: new Date(nowMs - 86_400_000 * 2).toISOString(),
          is_hub: true,
        },
        {
          id: "main::01-Cours/Matrices",
          vault: "main",
          path: "01-Cours/Matrices",
          title: "Matrices",
          folder: "01-Cours",
          tags: ["math"],
          excerpt: "Diagonalisation et valeurs propres.",
          in_links: 0,
          out_links: 1,
          words: 180,
          updated_at: new Date(nowMs - 86_400_000 * 5).toISOString(),
          is_hub: false,
        },
      ],
      edges: [
        { from: "main::01-Cours/Algebre", to: "main::02-Projets/Cortex", kind: "wikilink" },
        { from: "main::01-Cours/Matrices", to: "main::01-Cours/Algebre", kind: "wikilink" },
      ],
      total_notes: 3,
      truncated: false,
      ambiguous_links: 0,
      unresolved_links: 0,
    };
    const g = buildGraphFromReal(data, []);
    const english = buildGraphFromReal(data, [], { now: nowMs, t: (key, vars) => translate("en", key, vars) });
    const first = english.nodes.find((n) => n.notePath === "01-Cours/Algebre");
    const source = (name: string, vault: string | null = "main") => ({ id: "ingest", vault, pipeline: "cours", source: { name } } as Job);
    expect(nodeForJob(g, source("Algebre.pdf"))).toBe(first?.index);
    expect(nodeForJob(g, source("gebre.pdf"))).toBeNull();
    expect(nodeForJob(g, source("Algebre.pdf", "autre"))).toBeNull();
    expect(nodeForJob(g, source("Algebre.pdf", null))).toBeNull();
    const duplicate = { ...first!, index: g.nodes.length, notePath: "02-Projets/Algebre" };
    expect(nodeForJob({ ...g, nodes: [...g.nodes, duplicate] }, source("Algebre.pdf"))).toBeNull();
    expect(first?.edits).toBe("420 words");
    expect(first?.sync).toBe("1 h ago");
    expect(first?.label).toBe("Algèbre linéaire");
    expect(english.nodes.map((n) => n.id)).toEqual(g.nodes.map((n) => n.id));
    // 3 notes réelles (zéro nœud synthétique), dont 2 promues en pôles de dossier
    expect(g.nodes.length).toBe(3);
    const hubs = g.nodes.filter((n) => n.isHub);
    expect(hubs.length).toBe(2);
    // Avec un seul coffre, les deux pôles occupent les deux hémisphères pour garder le cerveau fourni.
    expect(new Set(hubs.map((h) => Math.sign(h.pos.x)))).toEqual(new Set([-1, 1]));
    const algebre = g.nodes.find((n) => n.notePath === "01-Cours/Algebre");
    const cortex = g.nodes.find((n) => n.notePath === "02-Projets/Cortex");
    const matrices = g.nodes.find((n) => n.notePath === "01-Cours/Matrices");
    expect(algebre?.vaultId).toBe("main");
    expect(algebre?.real).toBe(true);
    expect(algebre?.inCount).toBe(1);
    expect(algebre?.outCount).toBe(1);
    expect(algebre?.words).toBe(420);
    const yesterday = new Date(nowMs - 86_400_000).toISOString();
    const activity = cortexActivity(data, algebre!, [
      { vault: "main", updated_at: yesterday },
      { vault: "other", updated_at: new Date(nowMs - 86_400_000 * 3).toISOString() },
    ], nowMs);
    expect(activity[12]).toBeGreaterThan(0.06);
    expect(activity[10]).toBe(0.06);
    expect(algebre!.spark[12]).toBe(0.06);
    // L'inspecteur réunit le lien entrant depuis Matrices et le lien sortant vers Cortex.
    expect(algebre!.neighbors.has(cortex!.index)).toBe(true);
    expect(algebre!.links).toEqual(new Set([matrices!.index, cortex!.index]));
    expect(cortex!.links).toEqual(new Set([algebre!.index]));
    expect(matrices!.links).toEqual(new Set([algebre!.index]));
    // Les liens répétés, réflexifs ou sans cible visible ne créent aucun voisin supplémentaire.
    const [outgoing, incoming] = data.edges;
    const repeated = buildGraphFromReal({ ...data, edges: [
      outgoing, incoming, outgoing,
      { ...outgoing, to: outgoing.from },
      { ...incoming, to: "main::Absente" },
    ] }, []);
    expect(repeated.nodes.map((n) => n.links)).toEqual(g.nodes.map((n) => n.links));
    const withoutLinks = buildGraphFromReal({ ...data, edges: [] }, []);
    expect(withoutLinks.edges.length).toBeGreaterThan(0);
    expect(withoutLinks.nodes.every((n) => n.links?.size === 0)).toBe(true);
  });
});

describe("LOD automatique et sobriété énergétique", () => {
  const makeBigGraph = (total: number, folders = 12): CortexGraphData => {
    const nodes: CortexGraphData["nodes"] = [];
    const edges: CortexGraphData["edges"] = [];
    const nowIso = new Date().toISOString();
    for (let i = 0; i < total; i++) {
      const f = `${String(i % folders).padStart(2, "0")}-Dossier`;
      const isHub = i < folders;
      nodes.push({
        id: `main::${f}/N-${i}`,
        vault: "main",
        path: `${f}/N-${i}`,
        title: `Note ${i}`,
        folder: f,
        tags: [`tag-${i % 4}`, isHub ? "moc" : "note"],
        excerpt: `Résumé ${i}`,
        in_links: isHub ? 20 : i % 7,
        out_links: isHub ? 10 : i % 5,
        words: 120 + (i % 50),
        updated_at: nowIso,
        is_hub: isHub,
      });
      if (i > 0) {
        edges.push({ from: `main::${f}/N-${i}`, to: `main::00-Dossier/N-0`, kind: "wikilink" });
      }
    }
    return {
      vaults: [{ id: "main", name: "Main", path: "~/Main", note_count: total }],
      nodes,
      edges,
      total_notes: total,
      truncated: false,
      ambiguous_links: 0,
      unresolved_links: 0,
    };
  };

  it("plafonne et agrège par dossier au-delà de MAX_CORTEX_NODES (1 500)", () => {
    const big = makeBigGraph(2500, 12);
    const lod = applyGraphLod(big, MAX_CORTEX_NODES);
    expect(lod.lodApplied).toBe(true);
    expect(lod.data.nodes.length).toBeLessThanOrEqual(MAX_CORTEX_NODES);
    expect(lod.clusterCounts.size).toBe(12);

    const g = buildGraphFromReal(big, [], { maxNodes: MAX_CORTEX_NODES });
    expect(g.lodApplied).toBe(true);
    expect(g.originalNodeCount).toBe(2500);
    expect(g.nodes.length).toBeLessThanOrEqual(MAX_CORTEX_NODES);

    const clusterNodes = g.nodes.filter((n) => n.isCluster);
    expect(clusterNodes.length).toBe(12);
    const represented = g.nodes.reduce((acc, n) => acc + (n.isCluster ? (n.clusterCount ?? 0) : 1), 0);
    expect(represented).toBe(2500);

    // Tous les pôles initiaux sont conservés et aucune arête ne pointe hors limites.
    for (let f = 0; f < 12; f++) {
      expect(g.hubById.has(`main::${String(f).padStart(2, "0")}-Dossier/N-${f}`)).toBe(true);
    }
    for (const e of g.edges) {
      expect(e.a).toBeGreaterThanOrEqual(0);
      expect(e.b).toBeLessThan(g.nodes.length);
    }
  });

  it("met en pause le rendu sur mode quiet, régime restreint ou batterie faible (≤ 20 %)", () => {
    const base = (over: Partial<ThermalStatus>): ThermalStatus => ({
      mode: "auto",
      regime: "full",
      throttle: { max_concurrent_jobs: 2, local_llm_paused: false, local: { num_thread: null, num_ctx: null }, cooldown_ms: 0 },
      sample: { thermal: "nominal", cpu_load: 15, power: "ac", battery_percent: 85, logical_cores: 8 },
      cpu_load_smoothed: 15,
      reason: "nominal",
      fan_speed_readable: false,
      ...over,
    });

    expect(shouldPauseCortex(null)).toEqual({ paused: false, reason: null });
    expect(shouldPauseCortex(base({})).paused).toBe(false);
    expect(shouldPauseCortex(base({ mode: "quiet" })).paused).toBe(true);
    expect(shouldPauseCortex(base({ regime: "paused" })).paused).toBe(true);
    expect(shouldPauseCortex(base({ regime: "minimal" })).paused).toBe(true);
    expect(
      shouldPauseCortex(base({ sample: { thermal: "nominal", cpu_load: 10, power: "battery", battery_percent: 20, logical_cores: 8 } })).paused,
    ).toBe(true);
    // Batterie à 20 % mais branché sur secteur : pas de pause forcée
    expect(
      shouldPauseCortex(base({ sample: { thermal: "nominal", cpu_load: 10, power: "ac", battery_percent: 15, logical_cores: 8 } })).paused,
    ).toBe(false);
    // Batterie suffisante : actif
    expect(
      shouldPauseCortex(base({ sample: { thermal: "nominal", cpu_load: 10, power: "battery", battery_percent: 55, logical_cores: 8 } })).paused,
    ).toBe(false);
  });
});

