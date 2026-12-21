import { navigateTabs } from "../../../components/tabs";
import { Icon } from "../../../components/Icon";
import { CortexMap } from "./CortexMap";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import type { CortexGraphData, Job } from "../../../ipc/api";
import { buildDust, type DustCloud } from "./anatomy";
import { buildGraph, buildGraphFromReal, cortexActivity, nodeForJob, snapshot, sparkPaths, sparks, type CortexData } from "./graph";
import { createCortex, type CortexEngine, type CortexMode, type CortexView, type Overlay } from "./engine";
import { createCortexSurface, type CortexSurface } from "./surface";
import "./cortex.css";
import { useT } from "../../../i18n";

// Le nuage (~15 000 points) ne dépend de rien : calculé une fois par session.
let dustCache: DustCloud | null = null;
const dust = () => (dustCache ??= buildDust());
// Dernier point de vue caméra : conservé même si le composant était démonté.
let savedView: CortexView | undefined;

const MODES: CortexMode[] = ["cortex", "graphe", "isolation"];

const INSPECTOR_W = 348;

/** Ce que l'hôte peut demander au cortex (le fil d'activité de l'Accueil s'en sert). */
export interface CortexHandle {
  /** Onde douce depuis la note d'un job (survol d'une ligne d'activité). */
  pulseJob(job: Job): void;
}

/** Cerveau 3D des coffres (Option A : vraies notes, vrais wikilinks, inspecteur actionnable). */
export function Cortex({
  data,
  realGraph,
  jobs,
  active = true,
  powerSave = false,
  powerReason = null,
  onInspector,
  onSize,
  onOpenNote,
  onPreviewNote,
  onReviewJob,
  onQueueJob,
  reserveRight = 0,
  reserveLeft = 0,
  handle,
}: {
  data: CortexData;
  realGraph?: CortexGraphData | null;
  jobs: Job[];
  active?: boolean;
  powerSave?: boolean;
  powerReason?: string | null;
  handle?: MutableRefObject<CortexHandle | null>;
  onInspector?: (open: boolean) => void;
  onSize?: (notes: number) => void;
  onOpenNote?: (vault: string, path: string) => void;
  onPreviewNote?: (vault: string, path: string, title: string) => void;
  onReviewJob?: (jobId: string) => void;
  onQueueJob?: (jobId: string) => void;
  /** largeurs occupées par les panneaux de l'hôte : le cerveau se cadre entre les deux */
  reserveRight?: number;
  reserveLeft?: number;
}) {
  const { t, locale } = useT();
  const [failed, setFailed] = useState(false);
  const [inViewport, setInViewport] = useState(true);
  const visibleData = useRef(realGraph);
  const paint = failed || (active && inViewport);
  const source = paint ? realGraph : visibleData.current;
  // Les compteurs de la barre latérale restent à jour. La géométrie attend le retour à l'écran.
  useLayoutEffect(() => {
    if (paint) visibleData.current = realGraph;
  }, [paint, realGraph]);
  const graph = useMemo(
    () => (source && source.nodes.length > 0 ? buildGraphFromReal(source, [], { t }) : buildGraph(data, { t })),
    [source, data, t],
  );
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const r = {
    crosshair: useRef<SVGGElement>(null),
    chLeft: useRef<SVGLineElement>(null),
    chRight: useRef<SVGLineElement>(null),
    chTop: useRef<SVGLineElement>(null),
    chBottom: useRef<SVGLineElement>(null),
    reticle: useRef<SVGGElement>(null),
    connectors: useRef<SVGGElement>(null),
    ghostCircles: useRef<SVGGElement>(null),
    hoverRing: useRef<SVGGElement>(null),
    hoverCircle: useRef<SVGCircleElement>(null),
    primaryTag: useRef<HTMLButtonElement>(null),
    neighborLayer: useRef<HTMLDivElement>(null),
    ghostLayer: useRef<HTMLDivElement>(null),
    hoverTag: useRef<HTMLDivElement>(null),
  };
  const rings = useRef<SVGCircleElement[]>([]);
  const engine = useRef<CortexEngine | null>(null);
  const surface = useRef<CortexSurface | null>(null);
  const view = useRef<CortexView | undefined>(savedView);
  const activeRef = useRef(active);
  activeRef.current = active;
  const powerSaveRef = useRef(powerSave);
  powerSaveRef.current = powerSave;
  const [focusId, setFocusId] = useState<string | undefined>(undefined);
  const selectedNode = graph.nodes.find((node) => node.id === focusId) ?? graph.nodes[graph.focus];
  const selectedIndex = useRef(graph.focus);
  selectedIndex.current = selectedNode?.index ?? graph.focus;
  const selectFocus = useCallback((index: number) => setFocusId(graph.nodes[index]?.id), [graph]);
  const [inspector, setInspector] = useState(false);
  const inspectorRef = useRef(false);
  inspectorRef.current = inspector;
  const reserveRef = useRef(reserveRight);
  reserveRef.current = reserveRight;
  const leftRef = useRef(reserveLeft);
  leftRef.current = reserveLeft;
  // l'ouverture de l'inspecteur recadre le cerveau : relancer une image
  useEffect(() => engine.current?.kick(), [inspector]);
  // pause/reprise synchrone avant peinture : aucun saut de position au retour sur Accueil
  useLayoutEffect(() => {
    engine.current?.setActive(active);
  }, [active]);
  useEffect(() => {
    engine.current?.setPowerSave(Boolean(powerSave));
  }, [powerSave]);
  const [mode, setMode] = useState<CortexMode>("cortex");
  const crosshair = true;
  const [reducedMotion, setReducedMotion] = useState(() => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const [rotate, setRotate] = useState(true);
  const settings = useRef({ mode, crosshair, rotate });
  settings.current = { mode, crosshair, rotate };
  const prev = useRef<Map<string, string> | null>(null);

  useEffect(() => onInspector?.(inspector), [inspector, onInspector]);
  useEffect(() => onSize?.(graph.nodes.length), [graph, onSize]);

  // Le détail en 2D masque la carte. Ne laisse jamais le focus sur une note masquée.
  useLayoutEffect(() => {
    const root = scene.current;
    if (!active || !root) return;
    if (inspector) {
      if (root.contains(document.activeElement)) returnFocus.current = document.activeElement as HTMLElement;
      else if (!failed) return;
      root.querySelector<HTMLButtonElement>(".cx-close")?.focus({ preventScroll: true });
    } else if (returnFocus.current) {
      const previous = returnFocus.current;
      returnFocus.current = null;
      const target = previous.isConnected && getComputedStyle(previous).visibility !== "hidden" ? previous : root;
      target.focus({ preventScroll: true });
    }
  }, [inspector, active, failed]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    const ov: Overlay = {
      crosshair: r.crosshair.current!,
      chLeft: r.chLeft.current!,
      chRight: r.chRight.current!,
      chTop: r.chTop.current!,
      chBottom: r.chBottom.current!,
      reticle: r.reticle.current!,
      rings: rings.current,
      connectors: r.connectors.current!,
      ghostCircles: r.ghostCircles.current!,
      hoverRing: r.hoverRing.current!,
      hoverCircle: r.hoverCircle.current!,
      primaryTag: r.primaryTag.current!,
      neighborLayer: r.neighborLayer.current!,
      ghostLayer: r.ghostLayer.current!,
      hoverTag: r.hoverTag.current!,
    };
    let e: CortexEngine;
    try {
      surface.current ??= createCortexSurface(el);
      e = createCortex(el, graph, dust(), ov, {
        surface: surface.current,
        onVisibility: setInViewport,
        reducedMotion: reduced.matches,
        active: activeRef.current,
        powerSave: powerSaveRef.current,
        view: view.current,
        focus: selectedIndex.current,
        settings: settings.current,
        onFocus: selectFocus,
        onToggleInspector: () => setInspector((o) => !o),
        rightInset: () => (inspectorRef.current ? INSPECTOR_W + 16 : reserveRef.current),
        leftInset: () => leftRef.current,
      });
    } catch {
      setFailed(true);
      return;
    }
    engine.current = e;
    /** Bascule aussi en cas de perte du contexte en cours de navigation. */
    const onContextLost = () => setFailed(true);
    el.addEventListener("webglcontextlost", onContextLost, true);
    const onReduced = () => {
      e.setReducedMotion(reduced.matches);
      setReducedMotion(reduced.matches);
    };
    setReducedMotion(reduced.matches);
    reduced.addEventListener("change", onReduced);
    return () => {
      el.removeEventListener("webglcontextlost", onContextLost, true);
      reduced.removeEventListener("change", onReduced);
      const v = e.getView();
      view.current = v;
      savedView = v;
      e.dispose();
      engine.current = null;
    };
    // Les refs sont stables. La scène reste montée entre les visites, sauf en cas de perte WebGL.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [graph, failed]);

  // Le nettoyage de la scène précède celui de la surface. Une nouvelle note
  // renouvelle les géométries, sans réouvrir de contexte WebGL ni déplacer la caméra.
  useEffect(() => () => {
    surface.current?.dispose();
    surface.current = null;
  }, [failed]);

  // Un job qui avance allume sa note ; un job appliqué fait une onde plus visible.
  useEffect(() => {
    const e = engine.current;
    if (prev.current && e) {
      const byId = new Map(jobs.map((j) => [j.id, j]));
      for (const s of sparks(prev.current, jobs).slice(0, 6)) {
        const j = byId.get(s.id);
        const index = j && nodeForJob(graph, j);
        if (index != null) e.impulse(index, s.kind !== "applied");
      }
    }
    prev.current = snapshot(jobs);
  }, [jobs, graph]);

  const node = selectedNode ?? graph.nodes[0];
  const spark = useMemo(() => {
    if (!inspector || !node) return sparkPaths([]);
    return sparkPaths(realGraph ? cortexActivity(realGraph, node, jobs) : node.spark);
  }, [inspector, node, realGraph, jobs]);
  const neighbors = useMemo(
    () => (node ? Array.from(node.links ?? node.neighbors, (i) => graph.nodes[i]).sort((a, b) => Number(b.isHub) - Number(a.isHub)) : []),
    [graph, node],
  );
  const goTo = (i: number) => {
    engine.current?.focus(i, true);
    selectFocus(i);
  };

  useEffect(() => {
    if (!handle) return;
    handle.current = {
      pulseJob: (j) => {
        const i = nodeForJob(graph, j);
        if (i !== null) engine.current?.impulse(i, true);
      },
    };
    return () => {
      handle.current = null;
    };
  }, [handle, graph, selectFocus]);

  useEffect(() => {
    if (!inspector || !active) return;
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setInspector(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [inspector, active]);

  /** La préférence de rotation reste intacte lors d'une suspension par le système. */
  const toggleRotation = () => {
    if (reducedMotion || powerSave) return;
    engine.current?.setAutoRotate(!rotate);
    setRotate(!rotate);
  };
  const rotationLabel = t(rotate ? "cortex.pause" : "cortex.resume");

  /** Préserve les raccourcis de zoom de la fenêtre et les touches propres aux boutons. */
  const onKey = (ev: React.KeyboardEvent) => {
    if (ev.target !== ev.currentTarget || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const e = engine.current;
    const k = ev.key.toLowerCase();
    if (k === "i") setInspector((o) => !o);
    else if (k === "escape") setInspector(false);
    else if (failed && (k === "arrowright" || k === "arrowleft")) {
      goTo((selectedIndex.current + graph.nodes.length + (k === "arrowright" ? 1 : -1)) % graph.nodes.length);
    }
    else if (!e) return;
    else if (k === "r") e.resetView();
    else if (k === "+" || k === "=") e.zoom(1);
    else if (k === "-") e.zoom(-1);
    else if (k === " " && !reducedMotion && !powerSave) toggleRotation();
    else if (k === "arrowright" || k === "arrowleft") {
      // parcourt les voisins du nœud focal
      const list = neighbors.map((n) => n.index);
      if (list.length) goTo(list[k === "arrowright" ? 0 : list.length - 1]);
    } else return;
    ev.preventDefault();
  };

  if (!node) {
    return (
      <div className="cx cx-empty" role="img" aria-label={t("home.cortexDown")}>
        <span>{t("home.cortexEmpty")}</span>
      </div>
    );
  }

  return (
    <div
      ref={scene}
      className={`cx ${inspector ? "inspecting" : ""}`}
      role="group"
      tabIndex={0}
      onKeyDown={onKey}
      aria-label={t(failed ? "cortex.mapArea" : "cortex.area", { count: graph.nodes.length.toLocaleString(locale), title: node.label })}
    >
      {failed ? (
        <CortexMap node={node} count={graph.nodes.length} links={neighbors} onSelect={goTo}
          onInspect={() => setInspector(true)} onRetry={() => setFailed(false)} />
      ) : <>
      <div ref={host} className="cx-stage" />

      <svg className="cx-svg" aria-hidden="true">
        <defs>
          <filter id="cxGlow" x="-120%" y="-120%" width="340%" height="340%">
            <feGaussianBlur stdDeviation="2.6" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
        </defs>
        <g ref={r.crosshair} stroke="rgba(139, 124, 255, 0.24)" strokeWidth="0.75">
          <line ref={r.chLeft} />
          <line ref={r.chRight} />
          <line ref={r.chTop} />
          <line ref={r.chBottom} />
        </g>
        <g ref={r.ghostCircles} />
        <g ref={r.connectors} />
        <g ref={r.hoverRing} opacity="0">
          <circle ref={r.hoverCircle} r="9.5" fill="none" stroke="rgba(220, 226, 238, 0.55)" strokeWidth="0.9" />
        </g>
        <g ref={r.reticle}>
          {[
            { r: 30, fill: "none", stroke: "rgba(139, 124, 255, 0.30)", w: 0.85 },
            { r: 18, fill: "none", stroke: "rgba(165, 152, 255, 0.88)", w: 1.25 },
            { r: 8.2, fill: "rgba(6, 7, 10, 0.90)", stroke: "rgba(255, 255, 255, 0.14)", w: 0.75 },
          ].map((c, i) => (
            <circle key={i} ref={(el) => void (el && (rings.current[i] = el))} r={c.r} fill={c.fill} stroke={c.stroke} strokeWidth={c.w} />
          ))}
          <circle ref={(el) => void (el && (rings.current[3] = el))} r="4.5" fill="#ffffff" filter="url(#cxGlow)" />
        </g>
      </svg>

      <div className="cx-labels">
        <div ref={r.ghostLayer} />
        <div ref={r.neighborLayer} />
        <button ref={r.primaryTag} type="button" className="cx-primary" title={`${t("cortex.detail")} (I)`} aria-expanded={inspector} onClick={() => setInspector((o) => !o)}>
          <span>{node?.label}</span>
          <span className="cx-sep">/</span>
          <span className="cx-open">{t(inspector ? "common.close" : "common.open").toLocaleUpperCase(locale)}</span>
        </button>
      </div>
      <div ref={r.hoverTag} className="cx-hover" />
      </>}

      <aside className="cx-inspector cx-panel" data-ascii-mask aria-label={t("cortex.detail")} aria-hidden={!inspector} style={failed ? undefined : { width: INSPECTOR_W }}>
        {inspector && node && (() => {
          const matchesNode = (j: Job) => nodeForJob(graph, j) === node.index;
          const reviewJob = jobs.find((j) => j.state === "needs_review" && matchesNode(j));
          const failedJob = jobs.find((j) => j.state === "failed" && matchesNode(j));
          const canOpen = Boolean(node.vaultId && node.notePath && !node.isCluster);
          const hasActions =
            (canOpen && (onPreviewNote || onOpenNote)) ||
            Boolean(reviewJob && onReviewJob) ||
            Boolean(failedJob && onQueueJob);
          return (
            <>
              <header className="cx-insp-head">
                <div className="cx-min">
                  <div className="cx-domain">
                    <span className="cx-dot" />
                    {node.domainName}
                    {node.folder && node.folder !== "Racine" ? ` · ${node.folder}` : ""}
                  </div>
                  <h2>{node.label}</h2>
                </div>
                <button type="button" className="cx-close" aria-label={t("cortex.closeDetail")} tabIndex={inspector ? 0 : -1} onClick={() => setInspector(false)}>
                  ×
                </button>
              </header>
              {hasActions && (
                <div className="cx-actions">
                  {canOpen && onPreviewNote && (
                    <button
                      type="button"
                      className="cx-act primary"
                      tabIndex={inspector ? 0 : -1}
                      onClick={() => onPreviewNote(node.vaultId!, node.notePath!, node.label)}
                    >
                      {t("cortex.preview")}
                    </button>
                  )}
                  {canOpen && onOpenNote && (
                    <button
                      type="button"
                      className="cx-act"
                      tabIndex={inspector ? 0 : -1}
                      onClick={() => onOpenNote(node.vaultId!, node.notePath!)}
                    >
                      Obsidian
                    </button>
                  )}
                  {reviewJob && onReviewJob && (
                    <button
                      type="button"
                      className="cx-act primary"
                      tabIndex={inspector ? 0 : -1}
                      onClick={() => onReviewJob(reviewJob.id)}
                    >
                      {t("cortex.review")}
                    </button>
                  )}
                  {failedJob && onQueueJob && (
                    <button
                      type="button"
                      className="cx-act warn"
                      tabIndex={inspector ? 0 : -1}
                      onClick={() => onQueueJob(failedJob.id)}
                    >
                      {t("cortex.showFailure")}
                    </button>
                  )}
                </div>
              )}
              <div className="cx-scroll">
                <section>
                  <h3>{t("cortex.excerpt")}</h3>
                  <p className="cx-excerpt">{node.excerpt}</p>
                </section>
                <div className="cx-meta">
                  <div>
                    <span>{t("common.vault")}</span>
                    <b>{node.domainName}</b>
                  </div>
                  <div>
                    <span>{t("cortex.links")}</span>
                    <b>
                      {node.inCount} / {node.outCount}
                    </b>
                  </div>
                  <div>
                    <span>{t(node.isCluster ? "cortex.cluster" : node.real ? "cortex.volume" : "cortex.region")}</span>
                    <b className="cx-ui">
                      {node.isCluster && node.clusterCount
                        ? t("cortex.groupCount", { count: node.clusterCount.toLocaleString(locale) })
                        : node.real && typeof node.words === "number"
                          ? node.words === 1 ? t("cortex.word") : t("cortex.words", { count: node.words.toLocaleString(locale) })
                          : node.regionLabel}
                    </b>
                  </div>
                  <div>
                    <span>{t(node.real ? "cortex.changed" : "cortex.sync")}</span>
                    <b>{node.sync}</b>
                  </div>
                </div>
                {node.tags.length > 0 && (
                  <section>
                    <h3>Tags</h3>
                    <div className="cx-tags">
                      {node.tags.map((t) => (
                        <span key={t}>{t}</span>
                      ))}
                    </div>
                  </section>
                )}
                <section className="cx-rule">
                  <h3>
                    {t("cortex.activity")} <em>{node.edits}</em>
                  </h3>
                <svg className="cx-spark" viewBox="0 0 280 44" preserveAspectRatio="none" aria-hidden="true">
                  <defs>
                    <linearGradient id="cxSparkFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#a598ff" stopOpacity="0.24" />
                      <stop offset="100%" stopColor="#a598ff" stopOpacity="0" />
                    </linearGradient>
                  </defs>
                  <path d={spark.area} fill="url(#cxSparkFill)" />
                  <path d={spark.line} fill="none" stroke="#a598ff" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </section>
              <section className="cx-rule">
                <h3>
                  {t("cortex.neighbors")} <em>{neighbors.length}</em>
                </h3>
                {!neighbors.length && <p>{t("cortex.noLinks")}</p>}
                <ul className="cx-neighbors">
                  {neighbors.map((n) => (
                    <li key={n.index}>
                      <button type="button" tabIndex={inspector ? 0 : -1} onClick={() => goTo(n.index)}>
                        <span className={`cx-dot ${n.isHub ? "" : "sat"}`} />
                        <span className="cx-nb-label">{n.label}</span>
                        <span className="cx-nb-dom">{n.domainName.split(" ")[0]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
              </div>
            </>
          );
        })()}
      </aside>

      {!failed && <div className="cx-dock cx-panel" data-ascii-mask>
        <div className="cx-seg" role="tablist" onKeyDown={navigateTabs} aria-label={t("cortex.mode")}>
          {MODES.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              tabIndex={mode === id ? 0 : -1} aria-selected={mode === id}
              className={mode === id ? "active" : ""}
              onClick={() => {
                setMode(id);
                engine.current?.setMode(id);
              }}
            >
              {id === "cortex" ? "Cortex" : t(id === "graphe" ? "cortex.graph" : "cortex.isolated")}
            </button>
          ))}
        </div>
        <span className="cx-divider" aria-hidden="true" />
        <button type="button" className="cx-btn icon" aria-label={t("cortex.zoomOut")} title={t("cortex.zoomOut") + " · " + t("cortex.zoomHint")} onClick={() => engine.current?.zoom(-1)}>
          <Icon name="minus" />
        </button>
        <button type="button" className="cx-btn icon" aria-label={t("cortex.zoomIn")} title={t("cortex.zoomIn") + " · " + t("cortex.zoomHint")} onClick={() => engine.current?.zoom(1)}>
          <Icon name="plus" />
        </button>
        <button type="button" className="cx-btn icon" aria-label={t("cortex.reset")} title={t("cortex.reset")} onClick={() => engine.current?.resetView()}>
          <Icon name="fit" />
        </button>
        {!reducedMotion && !powerSave && (
          <button type="button" className="cx-btn icon" aria-label={rotationLabel} title={rotationLabel} onClick={toggleRotation}>
            <Icon name={rotate ? "pause" : "play"} />
          </button>
        )}
        {graph.lodApplied && graph.originalNodeCount && (
          <span className="cx-status-pill" title={t("cortex.detailAuto")}>
            LOD · {graph.nodes.length}/{graph.originalNodeCount}
          </span>
        )}
        {powerSave && (
          <span className="cx-status-pill" role="status">
            {powerReason ?? t("cortex.power")}
          </span>
        )}
      </div>}
    </div>
  );
}
