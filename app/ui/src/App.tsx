import { navigateTabs } from "./components/tabs";
import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { AsciiBackground } from "./ascii/AsciiBackground";
import { fxRipple, fxSweep } from "./ascii/bus";
import { useSy } from "./store";
import { type CortexGraphData, isTauri } from "./ipc/api";
import { PAGES, findPage, tabsOf, type HowtoReturn, type ScreenId } from "./nav";
import { Palette } from "./components/Palette";
import { Splash } from "./components/Splash";
import { Ticker, Toasts } from "./components/Live";
import { Logo } from "./brand/Logo";
import { useT } from "./i18n";
import { Decode } from "./components/Decode";
import { LoadingBlock } from "./components/ui";
import { Dashboard } from "./features/dashboard/Dashboard";
import { Search } from "./features/search/Search";
const Onboarding = lazy(() => import("./features/onboarding/Onboarding").then((m) => ({ default: m.Onboarding })));
import { Tour } from "./features/tour/Tour";
import { TOUR_STEPS } from "./features/tour/steps";
import * as tourEngine from "./features/tour/tourEngine";
import { NotificationsProvider, useNotifications } from "./features/notifications/NotificationsProvider";
import { NotificationCenter } from "./features/notifications/NotificationCenter";
import { Sidebar, useRail } from "./components/Sidebar";
import { AppearanceProvider, asciiEnabled } from "./design/appearance";
import { isSidebarToggle, readPref, usePref } from "./components/collapse";
import { RecoveryView } from "./components/RecoveryView";
import { dropReportFeedback } from "./features/drop/Drop";
import { UpdateBanner } from "./features/updates/UpdateBanner";

export type { ScreenId, ScreenProps } from "./nav";

export function App() {
  return (
    <NotificationsProvider>
      <Shell />
    </NotificationsProvider>
  );
}

class ScreenBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return <ScreenFailed />;
  }
}

/** Écran de repli quand un écran plante au rendu : message et rechargement de l'app. */
function ScreenFailed() {
  const { t } = useT();
  return (
    <div className="page" role="alert">
      <p>{t("shell.screenFailed")}</p>
      <button type="button" className="btn" onClick={() => window.location.reload()}>
        {t("shell.reloadApp")}
      </button>
    </div>
  );
}

function Shell() {
  const notif = useNotifications();
  const { status, scene, b, profile, globalPaused, refresh, tourRequest, toast, setHover, startupError, retryStartup, ready, recovery } = useSy();
  const [screen, setScreen] = useState<ScreenId>(() => {
    const s = readPref("sy.screen", "home");
    return PAGES.some((p) => p.id === s) ? s : "home";
  });
  const [mountedHome, setMountedHome] = useState(() => screen === "home");
  const [mountedSearch, setMountedSearch] = useState(() => screen === "search");
  const [visitKeys, setVisitKeys] = useState({ home: 0, search: 0 });
  const contentRef = useRef<HTMLElement>(null);
  const [focusJobId, setFocusJobId] = useState<string | null>(null);
  const [howtoReturn, setHowtoReturn] = useState<HowtoReturn | null>(null);
  const [howtoStep, setHowtoStep] = useState<number | null>(null);
  const [globalDrag, setGlobalDrag] = useState(false);
  const [palette, setPalette] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const L = useT();
  const t = L.t;
  const [localAscii, setAscii] = usePref<boolean | null>("sy.ascii", null);
  const ascii = asciiEnabled(localAscii, profile?.app?.ascii_background);
  const [notes, setNotes] = useState<CortexGraphData["vaults"]>([]);
  const [vault, setVault] = usePref<string | null>("sy.vaults.sel", null);
  const [adding, setAdding] = useState(false);
  const [pausing, setPausing] = useState(false);
  const pendingPause = useRef(false);
  const togglePause = useCallback(async () => {
    if (!b || pendingPause.current) return;
    pendingPause.current = true;
    setPausing(true);
    try {
      await b.setPause({ scope: "global" }, !globalPaused);
      await refresh();
    } catch (error) {
      toast(String(error), "error");
    } finally {
      pendingPause.current = false;
      setPausing(false);
    }
  }, [b, globalPaused, refresh, toast]);
  const [tour, setTour] = useState<tourEngine.TourState>(tourEngine.idle);
  const hadFirstRun = useRef(false);
  useEffect(() => {
    if (tourRequest > 0) setTour(tourEngine.start());
  }, [tourRequest]);
  const totalTour = TOUR_STEPS.length;
  const endTour = useCallback((to: "done" | "skipped") => {
    tourEngine.saveTourStatus(to);
    setTour(tourEngine.idle());
  }, []);
  const tourNext = useCallback(() => (tour.index >= totalTour - 1 ? endTour("done") : setTour((t) => tourEngine.next(t, totalTour))), [tour.index, totalTour, endTour]);
  const tourPrev = useCallback(() => setTour((t) => tourEngine.prev(t)), []);
  const tourSkip = useCallback(() => endTour("skipped"), [endTour]);
  const { collapsed, toggleSide } = useRail();
  const screenRef = useRef(screen);
  screenRef.current = screen;
  const clearFocusJob = useCallback(() => setFocusJobId(null), []);
  const go = useCallback(
    (s: ScreenId, opts?: { jobId?: string; fromHowto?: HowtoReturn }) => {
      if (s !== screenRef.current) {
        fxSweep();
        if (s === "home" || s === "search") {
          setVisitKeys((k) => ({ ...k, [s]: k[s] + 1 }));
        }
      }
      if (opts?.fromHowto) {
        setHowtoReturn(opts.fromHowto);
        setHowtoStep(opts.fromHowto.stepIndex);
      } else if (s === "howto") {
        setHowtoReturn(null);
      }
      if (s !== "vaults") setAdding(false);
      setScreen(s);
      if (s === "home") setMountedHome(true);
      if (s === "search") setMountedSearch(true);
      setFocusJobId(opts?.jobId ?? null);
    },
    [],
  );

  // Navigation déclenchée par le Tray ou le raccourci global de capture rapide.
  useEffect(() => {
    if (!isTauri()) return;
    let un: (() => void) | undefined;
    let gone = false;
    import("@tauri-apps/api/event").then(({ listen }) =>
      listen<string>("sy-navigate", (ev) => {
        if (PAGES.some((p) => p.id === ev.payload)) go(ev.payload);
      }).then((u) => (gone ? u() : (un = u))),
    );
    return () => {
      gone = true;
      un?.();
    };
  }, [go]);

  const dropEnabled = ready && !recovery && Boolean(status?.vaults.length);
  // Glisser-déposer global Tauri : actif sur tous les écrans (hors `Drop` qui gère son ciblage coffre).
  useEffect(() => {
    if (!isTauri() || !b || !dropEnabled) return;
    let un: (() => void) | undefined;
    let gone = false;
    import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((e) => {
          if (gone || screenRef.current === "drop") return;
          const p = e.payload;
          if (p.type === "enter" || p.type === "over") {
            setGlobalDrag(true);
            setHover(true);
          } else if (p.type === "drop") {
            setGlobalDrag(false);
            setHover(false);
            fxRipple("drop", p.position.x / devicePixelRatio, p.position.y / devicePixelRatio);
            b.submitPaths(p.paths)
              .then((report) => {
                const fb = dropReportFeedback(report, undefined, false, t);
                toast(fb.text, fb.level);
              })
              .catch((err) => toast(String(err), "warn"));
          } else {
            setGlobalDrag(false);
            setHover(false);
          }
        })
        .then((u) => (gone ? u() : (un = u))),
    );
    return () => {
      gone = true;
      un?.();
      setGlobalDrag(false);
      setHover(false);
    };
  }, [b, dropEnabled, setHover, toast, t]);

  useEffect(() => {
    try {
      localStorage.setItem("sy.screen", JSON.stringify(screen));
    } catch {
      /* stockage indisponible : préférence non mémorisée */
    }
  }, [screen]);

  const firstRun = status !== null && status.vaults.length === 0;
  const { centerOpen, openCenter, closeCenter } = notif;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      const inField = e.target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName);
      if (firstRun || e.defaultPrevented || e.isComposing) return;
      const dialog = document.querySelector('[aria-modal="true"]');
      if (dialog?.matches(".palette:not(.palette-confirm)") && e.key === "Escape") {
        setPalette(false);
        return;
      }
      if (dialog && !(mod && e.key.toLowerCase() === "k" && dialog.matches(".palette:not(.palette-confirm)"))
        && !(mod && e.shiftKey && e.key.toLowerCase() === "n" && dialog.matches(".nc"))) return;
      if (isSidebarToggle(e)) {
        e.preventDefault();
        toggleSide();
      } else if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteQuery("");
        setPalette((p) => !p);
      } else if (e.key === "?" && !mod && !inField && !(e.target instanceof HTMLElement && e.target.isContentEditable)) {
        // Aide-mémoire des raccourcis (T-019).
        e.preventDefault();
        setPaletteQuery(L.t("palette.shortcutsQuery"));
        setPalette(true);
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (centerOpen) closeCenter();
        else openCenter();
      } else if (mod && e.shiftKey && e.key.toLowerCase() === "p") {
        e.preventDefault();
        void togglePause();
      } else if (mod && !e.shiftKey && !e.altKey) {
        const key = e.key.toLowerCase();
        // Laisse ⌘F natif libre dans les champs de saisie (sauf hors champ).
        if (key === "f" && inField) return;
        const p = PAGES.find((x) => x.key === key);
        if (p) {
          e.preventDefault();
          go(p.id);
        }
      } else if (e.key === "Escape") setPalette(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [firstRun, go, centerOpen, openCenter, closeCenter, toggleSide, togglePause, L]);

  const { page, section } = findPage(screen);
  const Current = page.C;
  // un onglet (Machine, Sécurité) allume son parent dans le menu
  const menuId = page.parent ?? page.id;
  const tabs = tabsOf(page.id);
  const head = tabs[0] ?? page;
  useEffect(() => {
    if (firstRun) {
      hadFirstRun.current = true;
      if (screen !== "onboarding") setScreen("onboarding");
    } else if (hadFirstRun.current && screen !== "onboarding") {
      hadFirstRun.current = false;
      if (screen === "home" && tourEngine.loadTourStatus() === null) setTour(tourEngine.start());
    }
  }, [firstRun, screen]);
  // Pré-chauffe discrète du fond gravure de Recherche après démarrage pour un accès instantané.
  useEffect(() => {
    if (!ready || firstRun || mountedSearch) return;
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(() => setMountedSearch(true), { timeout: 600 });
      return () => w.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(() => setMountedSearch(true), 180);
    return () => window.clearTimeout(id);
  }, [ready, firstRun, mountedSearch]);
  useEffect(() => {
    if (page.id === "home") setMountedHome(true);
    if (page.id === "search") setMountedSearch(true);
    if (contentRef.current) contentRef.current.scrollTop = 0;
  }, [page.id]);
  const selectVault = (id: string) => {
    setAdding(id === "+");
    if (id !== "+") setVault(id);
  };
  const fullCanvasScreen = screen === "home" || screen === "search";

  if (recovery) {
    return (
      <>
        <RecoveryView recovery={recovery} b={b} onRecovered={retryStartup} />
        <Toasts />
      </>
    );
  }

  return (
    <AppearanceProvider enabled={ascii}>
      <AsciiBackground state={scene} enabled={ascii} suspended={fullCanvasScreen} />
      <div className={`shell${collapsed ? " side-collapsed" : ""}${tour.status === "active" ? " tour-active" : ""}${firstRun ? " first-run" : ""}`}>
        <div className="drag-region" data-tauri-drag-region />
        {!firstRun && <Sidebar menuId={menuId} go={go} selected={vault} notes={notes}
          select={(id) => { selectVault(id); go("vaults"); }}
          collapsed={collapsed} toggleSide={toggleSide} pause={togglePause} pausing={pausing}
          commands={() => { setPaletteQuery(""); setPalette(true); }} />}
        <main className="content" ref={contentRef}>
          <UpdateBanner b={b} toast={toast} />
          {startupError && (
            <div className="callout warn" role="alert">
              <p>{ready ? t("shell.refreshFailed") : t("shell.startupFailed")} — {startupError}</p>
              <button type="button" className="btn btn-sm" onClick={retryStartup}>{t("shell.retry")}</button>
            </div>
          )}
          {status && status.profile_errors.length > 0 && (
            <div className="callout warn profile-alert" role="alert">
              <details>
                <summary>{t("shell.profileWarnings", { n: status.profile_errors.length })}</summary>
                <ul>{status.profile_errors.map((message, index) => <li key={index}>{message}</li>)}</ul>
              </details>
            </div>
          )}
          {(!startupError || ready) && (
            firstRun && screen !== "onboarding" ? (
              <ScreenBoundary key="onboarding">
                <Suspense fallback={<LoadingBlock label={t("shell.loadingOnboarding")} rows={3} />}>
                  <div className="page" data-screen-ready="onboarding">
                    <Onboarding go={go} ascii={ascii} setAscii={setAscii} />
                  </div>
                </Suspense>
              </ScreenBoundary>
            ) : (
              <>
                {mountedHome && (
                  <div
                    className="page page-home"
                    hidden={page.id !== "home"}
                    aria-hidden={page.id !== "home" || undefined}
                    data-screen-ready={page.id === "home" ? "home" : undefined}
                  >
                    <ScreenBoundary>
                      <Dashboard
                        go={go}
                        ascii={ascii}
                        setAscii={setAscii}
                        onVaultCounts={setNotes}
                        active={page.id === "home"}
                        visitKey={visitKeys.home}
                      />
                    </ScreenBoundary>
                  </div>
                )}
                {mountedSearch && (
                  <div
                    className="page"
                    hidden={page.id !== "search"}
                    aria-hidden={page.id !== "search" || undefined}
                    data-screen-ready={page.id === "search" ? "search" : undefined}
                  >
                    <ScreenBoundary>
                      <Search
                        go={go}
                        ascii={ascii}
                        setAscii={setAscii}
                        active={page.id === "search"}
                        visitKey={visitKeys.search}
                      />
                    </ScreenBoundary>
                  </div>
                )}
                {page.id !== "home" && page.id !== "search" && (
                  <div className="page" data-screen-ready={page.id}>
                    {page.id !== "onboarding" && (
                      <header className={`page-head${tabs.length ? " has-tabs" : ""}`} data-tour="page-head">
                        <div>
                          {(section.label || section.foot) && (
                            <span className="page-eyebrow">
                              <Decode text={L.section(section) || L.t("section.system")} />
                            </span>
                          )}
                          <h1>
                            <Decode text={L.page(head)} />
                          </h1>
                        </div>
                        {tabs.length > 0 && (
                          <div className="page-tabs" role="tablist" onKeyDown={navigateTabs} aria-label={L.t("shell.tabsOf", { page: L.page(head) })}>
                            {tabs.map((t) => (
                              <button key={t.id} role="tab" tabIndex={t.id === page.id ? 0 : -1} aria-selected={t.id === page.id} className={`page-tab${t.id === page.id ? " on" : ""}`} onClick={() => go(t.id)}>
                                {L.tab(t)}
                              </button>
                            ))}
                          </div>
                        )}
                      </header>
                    )}
                    <ScreenBoundary key={page.id}>
                      <Suspense fallback={<LoadingBlock label={t("shell.loadingSection")} rows={3} />}>
                        <div className="page-body" key={page.id}>
                          <Current
                            go={go}
                            ascii={ascii}
                            setAscii={setAscii}
                            activeVault={adding ? "+" : vault}
                            selectVault={selectVault}
                            focusJobId={focusJobId}
                            clearFocusJob={clearFocusJob}
                            howtoStep={howtoStep}
                          />
                        </div>
                      </Suspense>
                    </ScreenBoundary>
                  </div>
                )}
              </>
            )
          )}
        </main>
        {!firstRun && <Ticker />}
      </div>
      {howtoReturn && page.id !== "howto" && !firstRun && tour.status !== "active" && (
        <div className="howto-return" role="region" aria-label={t("shell.howtoReturnRegion")}>
          <button type="button" className="howto-return-go" onClick={() => go("howto")}>
            <span className="howto-return-arrow" aria-hidden="true">
              ←
            </span>
            <span>{t("shell.howtoReturn")}</span>
            <span className="howto-return-meta">
              {howtoReturn.stepIndex + 1}/{howtoReturn.total} · {howtoReturn.stepTitle}
            </span>
          </button>
          <button
            type="button"
            className="howto-return-close"
            aria-label={t("shell.howtoReturnHide")}
            title={t("shell.hide")}
            onClick={() => setHowtoReturn(null)}
          >
            ✕
          </button>
        </div>
      )}
      {globalDrag && (
        <div className="global-drop" aria-hidden="true">
          <Logo size={48} />
          <b>{t("shell.dropHere")}</b>
          <span>{t("shell.dropHint")}</span>
        </div>
      )}
      <Toasts />
      <NotificationCenter go={go} />
      {palette && <Palette onClose={() => setPalette(false)} go={go} initialQuery={paletteQuery} toggleSide={toggleSide} showNotifications={openCenter} togglePause={togglePause} />}
      {tour.status === "active" && <Tour index={tour.index} onNext={tourNext} onPrev={tourPrev} onSkip={tourSkip} go={go} />}
      <Splash />
    </AppearanceProvider>
  );
}
