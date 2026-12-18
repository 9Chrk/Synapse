import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { SearchHit, SearchMode } from "../../ipc/api";
import type { ScreenProps } from "../../nav";
import { useSy } from "../../store";
import { EngravingBackground, type Tint } from "./EngravingBackground";
import { Icon } from "../../components/Icon";
import { Pager } from "../../components/Pager";
import { Decode } from "../../components/Decode";
import { NoteDrawer, type NoteTarget } from "../../components/NoteDrawer";
import { filterHits, highlight, parseSnippet, pushRecent, queryTerms, relevance, splitPath, stepIndex, vaultCounts, vaultOptions, type Segment } from "./logic";
import "./search.css";
import { useT, type Key } from "../../i18n";

const HITS_PER_PAGE = 15;

interface Turn {
  id: number;
  query: string;
  scopeKey: string;
  hits: SearchHit[] | null; // null = en cours
  aborted?: boolean;
  error?: string;
  ms?: number;
  mode?: SearchMode; // absent si le backend ne le rapporte pas
}

/** Teintes de la gravure (choisies dans Réglages › Apparence, mémorisées sous `sy.search.tint`). */
export const TINTS: [Tint, Key][] = [
  ["theme", "search.tintTheme"],
  ["nuit", "search.tintNight"],
  ["sepia", "search.tintSepia"],
  ["amethyste", "search.tintAmethyst"],
  ["ocre", "search.tintOchre"],
];

function load<T>(k: string, d: T): T {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
}

function save(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* stockage indisponible : sans conséquence */
  }
}

/** Texte segmenté : les termes trouvés sont des <mark>, tout reste du texte. */
function Marked({ segs }: { segs: Segment[] }) {
  return (
    <>
      {segs.map((s, i) => (s.hit ? <mark key={i}>{s.text}</mark> : <span key={i}>{s.text}</span>))}
    </>
  );
}

export function Search({ ascii, active = true, visitKey }: ScreenProps) {
  const { t } = useT();
  const { b, status, toast } = useSy();
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [recent, setRecent] = useState<string[]>(() => load("sy.search.recent", []));
  const [tint, setTint] = useState<Tint>(() => load<Tint>("sy.search.tint", "theme"));
  const [busy, setBusy] = useState(false);
  const [previewNote, setPreviewNote] = useState<NoteTarget | null>(null);
  const [root, setRoot] = useState<HTMLElement | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const thread = useRef<HTMLDivElement>(null);
  const seq = useRef(0);
  const lastSubmitted = useRef<{ text: string; scopeKey: string } | null>(null);
  const scopeKey = useMemo(() => [...sel].sort().join("\0"), [sel]);

  const profileVaults = useMemo(() => status?.vaults.map(([id]) => id) ?? [], [status]);
  const allHits = useMemo(() => turns.flatMap((t) => t.hits ?? []), [turns]);
  const vaults = useMemo(() => vaultOptions(profileVaults, allHits), [profileVaults, allHits]);

  useEffect(() => save("sy.search.recent", recent), [recent]);
  const empty = turns.length === 0;
  useEffect(() => {
    if (!active) return;
    setTint(load<Tint>("sy.search.tint", "theme"));
    input.current?.focus({ preventScroll: true });
  }, [active, empty]);
  // La recherche est classée par pertinence. Garder la première réponse visible, même avec 40 résultats.
  const latest = turns.at(-1);
  useLayoutEffect(() => {
    if (!active || !latest || !thread.current) return;
    const pane = thread.current.closest(".content");
    if (pane && turns.length === 1) pane.scrollTop = 0;
    else thread.current.lastElementChild?.scrollIntoView?.({ block: "start" });
  }, [active, latest, turns.length]);

  useEffect(() => {
    if (!active) return;
    const k = (e: globalThis.KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && t?.tagName !== "INPUT" && t?.tagName !== "TEXTAREA") {
        e.preventDefault();
        input.current?.focus();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [active]);

  const run = useCallback(
    async (query: string, opts?: { live?: boolean }) => {
      const text = query.trim();
      if (!b || !text) return;
      const id = ++seq.current;
      lastSubmitted.current = { text, scopeKey };
      setTurns((ts) => {
        const settled = ts.map((t) => (t.hits === null ? { ...t, hits: [], aborted: true } : t));
        const next: Turn = { id, query: text, scopeKey, hits: null };
        if (opts?.live && settled.length > 0) {
          return [...settled.slice(0, -1), next];
        }
        return [...settled.slice(-5), next];
      });
      if (!opts?.live) {
        setRecent((r) => pushRecent(r, text));
        setQ(text);
      }
      setBusy(true);
      const t0 = performance.now();
      const only = sel.size === 1 ? [...sel][0] : undefined;
      try {
        const { hits, mode } = b.searchNotesReport
          ? await b.searchNotesReport(text, only, 40)
          : { hits: await b.searchNotes(text, only, 40), mode: undefined };
        if (id !== seq.current) {
          setTurns((ts) => ts.map((t) => (t.id === id && t.hits === null ? { ...t, hits: [], aborted: true } : t)));
          return;
        }
        setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, hits, mode, aborted: false, ms: Math.round(performance.now() - t0) } : t)));
      } catch (e) {
        if (id !== seq.current) {
          setTurns((ts) => ts.map((t) => (t.id === id && t.hits === null ? { ...t, hits: [], aborted: true } : t)));
          return;
        }
        setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, hits: [], aborted: false, error: String(e) } : t)));
      } finally {
        if (id === seq.current) setBusy(false);
      }
    },
    [b, sel, scopeKey],
  );

  // La recherche ne s'exécute qu'à la validation explicite (Entrée ou clic sur envoyer).
  // Seul un changement de coffre sur une recherche déjà lancée la relance.
  useEffect(() => {
    const prev = lastSubmitted.current;
    if (!b || !prev || prev.scopeKey === scopeKey) return;
    void run(prev.text, { live: true });
  }, [b, scopeKey, run]);

  const open = useCallback(
    async (h: SearchHit) => {
      try {
        await b?.openNote(h.vault, h.path);
        toast(t("search.openedInObsidian", { name: splitPath(h.path).name }), "ok");
      } catch (e) {
        toast(`Impossible d'ouvrir : ${String(e)}`, "error");
      }
    },
    [b, toast],
  );

  const copyLink = useCallback(
    async (h: SearchHit) => {
      const cleanPath = h.path.replace(/\.md$/, "");
      const link = `[[${cleanPath}]]`;
      try {
        await navigator.clipboard.writeText(link);
        toast(t("search.linkCopied", { link }), "ok");
      } catch {
        toast("Presse-papiers indisponible", "warn");
      }
    },
    [toast],
  );

  const onPreviewHit = useCallback((h: SearchHit) => {
    setPreviewNote({ vault: h.vault, path: h.path, title: h.title });
  }, []);

  const onFilterVault = useCallback((v: string) => {
    setSel(new Set([v]));
  }, []);

  const reindex = async () => {
    if (!b) return;
    try {
      const n = await b.reindexNotes();
      toast(n ? t(n > 1 ? "search.indexedMany" : "search.indexedOne", { n }) : t("search.indexFresh"), "ok");
    } catch (e) {
      toast(t("search.reindexFailed", { v0: String(e) }), "error");
    }
  };

  const insertFacet = (snippet: string) => {
    setQ((cur) => {
      const base = cur.trim();
      const next = base ? `${base} ${snippet}` : snippet;
      requestAnimationFrame(() => {
        const el = input.current;
        if (el) {
          el.focus();
          el.setSelectionRange(next.length, next.length);
        }
      });
      return next;
    });
  };

  const lastHits = () => Array.from(thread.current?.querySelectorAll<HTMLButtonElement>(".turn:last-of-type .hit-open") ?? []);

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      void run(q);
    } else if (e.key === "Escape") {
      setQ("");
      lastSubmitted.current = null;
    } else if (e.key === "ArrowDown" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey &&
      e.currentTarget.selectionStart === q.length && e.currentTarget.selectionEnd === q.length) {
      const first = lastHits()[0];
      if (first) {
        e.preventDefault();
        first.focus();
      }
    } else if (e.key === "ArrowUp" && !q && recent[0]) {
      e.preventDefault();
      setQ(recent[0]);
    }
  };

  const onThreadKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (!t.classList.contains("hit-open")) return;
    const list = Array.from(t.closest(".turn")?.querySelectorAll<HTMLButtonElement>(".hit-open") ?? []);
    const cur = list.indexOf(t as HTMLButtonElement);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = stepIndex(cur, e.key === "ArrowDown" ? 1 : -1, list.length);
      if (next < 0) input.current?.focus();
      else {
        list[next].focus();
        list[next].closest(".hit")?.scrollIntoView?.({ block: "nearest", behavior: "auto" });
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      input.current?.focus();
    }
  };

  const typed = q.trim().toLowerCase();
  const suggestions = (typed ? recent.filter((r) => r.toLowerCase().includes(typed) && r.toLowerCase() !== typed) : recent).slice(0, 3);
  const only = sel.size === 1 ? [...sel][0] : "";

  const composer = (
    <form
      className="composer"
      onSubmit={(e) => {
        e.preventDefault();
        void run(q);
      }}
    >
      <label className="sr-only" htmlFor="search-q">
        {t("search.searchVaults")}
      </label>
      <textarea
        id="search-q"
        ref={input}
        rows={1}
        value={q}
        placeholder={t("search.placeholder")}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={onKey}
        spellCheck={false}
        autoComplete="off"
      />
      <div className="composer-bar">
        <label className="vault-select">
          <span className="sr-only">{t("common.vault")}</span>
          <select value={only} onChange={(e) => setSel(e.target.value ? new Set([e.target.value]) : new Set())}>
            <option value="">{t("search.allVaults")}</option>
            {vaults.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
          <Icon name="chevron" size={12} />
        </label>
        <div className="composer-actions">
          <button type="button" className="facet-btn" onClick={() => insertFacet("tag:")} title={t("search.filterTag")}>
            tag:
          </button>
          <button type="button" className="facet-btn" onClick={() => insertFacet("folder:")} title={t("search.filterFolder")}>
            folder:
          </button>
          {q && (
            <button
              type="button"
              className="btn btn-sm btn-ghost btn-icon"
              onClick={() => {
                setQ("");
                lastSubmitted.current = null;
                input.current?.focus();
              }}
              aria-label={t("search.clearQuery")}
              title={t("search.clearEsc")}
            >
              ✕
            </button>
          )}
          <button type="submit" className="send" disabled={!q.trim() || busy} aria-label={t("search.run")} title={t("search.run")}>
            {busy ? "◌" : <Icon name="send" size={15} />}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className={`search-screen${empty ? " is-empty" : ""}`} ref={setRoot}>
      {ascii && <EngravingBackground anchor={root} tint={tint} focus={empty ? "center" : "column"} active={active} />}

      <div className="search-tools">
        <button type="button" className="btn btn-sm btn-ghost" onClick={reindex} title={t("search.reindexTitle")}>
          <Icon name="refresh" size={14} />
          {t("search.reindex")}
        </button>
      </div>

      {empty ? (
        <div className="search-hero">
          {active ? (
            <h1 className="search-title">
              <Decode text={t("search.prompt")} trigger={visitKey} />
            </h1>
          ) : (
            <span className="search-title" aria-hidden="true">
              {t("search.prompt")}
            </span>
          )}
          {composer}
          {suggestions.length > 0 && (
            <div className="recent" aria-label={t("search.recentTitle")}>
              <span className="recent-l">{t("search.recent")}</span>
              {suggestions.map((s) => (
                <button key={s} type="button" className="recent-q" title={s} onClick={() => void run(s)}>
                  {s}
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <>
          {active && <h1 className="sr-only">{t("search.search")}</h1>}
          <div className="thread" aria-live="polite" ref={thread} onKeyDown={onThreadKey}>
            {turns.map((t) => (
              <TurnView
                key={t.id}
                turn={t}
                sel={sel}
                onOpen={open}
                onPreview={onPreviewHit}
                onCopy={copyLink}
                onFilter={onFilterVault}
              />
            ))}
          </div>
          <div className="dock">
            {composer}
            {suggestions.length > 0 && typed && (
              <div className="recent" aria-label={t("search.recentTitle")}>
                {suggestions.map((s) => (
                  <button key={s} type="button" className="recent-q" title={s} onClick={() => void run(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <NoteDrawer note={active ? previewNote : null} onClose={() => setPreviewNote(null)} onNavigate={setPreviewNote} />
    </div>
  );
}

const TurnView = memo(function TurnView({
  turn,
  sel,
  onOpen,
  onPreview,
  onCopy,
  onFilter,
}: {
  turn: Turn;
  sel: Set<string>;
  onOpen: (h: SearchHit) => void;
  onPreview: (h: SearchHit) => void;
  onCopy: (h: SearchHit) => void;
  onFilter: (v: string) => void;
}) {
  const { t } = useT();
  const terms = useMemo(() => queryTerms(turn.query), [turn.query]);
  const shown = turn.hits ? filterHits(turn.hits, sel) : [];
  const [page, setPage] = useState(0);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    setPage(0);
  }, [turn.id, sel]);
  const pageHits = shown.slice(page * HITS_PER_PAGE, (page + 1) * HITS_PER_PAGE);
  const best = turn.hits?.[0]?.score ?? 0;
  const counts = turn.hits ? vaultCounts(turn.hits) : [];
  return (
    <section className="turn" ref={section}>
      <div className="ask">
        <span>{turn.query}</span>
      </div>
      <div className="answer">
        {turn.hits === null ? (
          <div className="thinking">
            <span className="dots-run" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            {t("search.searching")}
          </div>
        ) : turn.aborted ? (
          <div className="answer-meta">{t("search.interrupted")}</div>
        ) : turn.error ? (
          <div className="answer-meta err">{t("search.failed")} {turn.error}</div>
        ) : (
          <>
            <div className="answer-meta">
              <b>{shown.length}</b> {shown.length > 1 ? "notes" : "note"}
              {shown.length !== turn.hits.length && <> {t("search.ofFiltered", { n: turn.hits.length })}</>}
              {counts.length > 1 && (
                <span className="by-vault">
                  {counts.map(([v, n]) => (
                    <button key={v} type="button" className="vcount" onClick={() => onFilter(v)} title={t("search.keepOnly", { v })}>
                      {v} <b>{n}</b>
                    </button>
                  ))}
                </span>
              )}
              {turn.mode && (
                <span className="mode" title={turn.mode === "hybrid" ? t("search.hybridTitle") : t("search.ftsTitle")}>
                  {t(turn.mode === "hybrid" ? "search.modeHybrid" : "search.modeFts")}
                </span>
              )}
              {turn.ms !== undefined && <span className="ms">{turn.ms} ms</span>}
            </div>
            {shown.length === 0 ? (
              <p className="no-hit">{t("search.noHit")}</p>
            ) : (
              <>
                <ol className="hits">
                  {pageHits.map((h) => {
                    const { folder, name } = splitPath(h.path);
                    return (
                      <li key={`${h.vault}/${h.path}`} className="hit">
                        <div className="hit-head">
                          <h3>
                            <button type="button" className="hit-open" onClick={() => onPreview(h)} title={t("search.readPreview")}>
                              <Marked segs={highlight(h.title || name, terms)} />
                            </button>
                          </h3>
                          <span className="rel" title={t("search.relevance", { score: h.score.toFixed(2) })} aria-hidden="true">
                            <i style={{ transform: `scaleX(${relevance(h.score, best)})` }} />
                          </span>
                        </div>
                        <div className="hit-meta">
                          <span className="vault-tag">{h.vault}</span>
                          <span className="path">
                            <Marked segs={highlight(folder ? `${folder}/${name}` : name, terms)} />
                          </span>
                        </div>
                        <p className="snippet">
                          <Marked segs={parseSnippet(h.snippet)} />
                        </p>
                        <div className="hit-actions">
                          <button type="button" className="btn btn-sm" onClick={() => onPreview(h)}>
                            <Icon name="search" size={14} />
                            {t("search.preview")}
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => onOpen(h)}>
                            <Icon name="open" size={14} />
                            {t("search.openObsidian")}
                          </button>
                          <button type="button" className="btn btn-sm" onClick={() => onCopy(h)}>
                            <Icon name="link" size={14} />
                            {t("search.copyLink")}
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
                <Pager
                  page={page}
                  pageSize={HITS_PER_PAGE}
                  count={pageHits.length}
                  total={shown.length}
                  onPage={(next) => {
                    setPage(next);
                    section.current?.scrollIntoView?.({ block: "start" });
                  }}
                  label={t("search.pagination")}
                />
              </>
            )}
          </>
        )}
      </div>
    </section>
  );
});
