import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { pathExample } from "../../platform";
import { isTauri, type DropReport } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, Panel, StageBar, StateTag } from "../../components/ui";
import { Icon, type IconName } from "../../components/Icon";
import { jobDestination } from "../../components/useJobLink";
import type { ScreenProps } from "../../nav";
import { Logo } from "../../brand/Logo";
import { Dither } from "../../ascii/Dither";
import { fxRipple } from "../../ascii/bus";
import { recentDrops, splitPaths, timeAgo } from "./model";
import { translate, useT, type Key, type TFn } from "../../i18n";
import "./drop.css";

// Seule la démo autonome remplace le sélecteur par un document fictif.
const sampleOnly = import.meta.env.MODE === "offline-demo";
let sampleNumber = 0;

type Tab = "files" | "paths" | "text";
const TABS: { id: Tab; label: Key; icon: IconName }[] = [
  { id: "files", label: "drop.tabFiles", icon: "drop" },
  { id: "paths", label: "drop.tabPaths", icon: "link" },
  { id: "text", label: "drop.tabText", icon: "pencil" },
];

/** Résumé concis d'un `DropReport` (SY-05) pour le toast. */
export function dropReportFeedback(
  report: DropReport,
  vault?: string,
  demo = false,
  t: TFn = (key, vars) => translate("fr", key, vars),
): { text: string; level: "ok" | "warn" | "error" | "info" } {
  const parts: string[] = [];
  if (report.added.length > 0) {
    const n = report.added.length;
    parts.push((vault ? t("drop.fbAddedTo", { n, vault }) : t("drop.fbAdded", { n })) + (demo ? t("drop.fbDemo") : ""));
  }
  if (report.duplicates.length > 0) parts.push(t("drop.fbDuplicates", { n: report.duplicates.length }));
  if (report.directories.length > 0) parts.push(t("drop.fbDirectories", { n: report.directories.length }));
  if (report.rejected.length > 0) parts.push(t("drop.fbRejected", { n: report.rejected.length }));
  if (report.truncated > 0) parts.push(t("drop.fbTruncated", { n: report.truncated }));
  if (parts.length === 0) {
    return { text: t("drop.fbEmpty"), level: "info" };
  }
  const hasIssues = report.rejected.length > 0 || report.truncated > 0 || report.directories.length > 0 || report.duplicates.length > 0;
  const level: "ok" | "warn" | "error" | "info" =
    report.added.length === 0 && report.rejected.length > 0
      ? "error"
      : hasIssues
        ? "warn"
        : "ok";
  return { text: parts.join(" · "), level };
}

/**
 * Déposer : un seul compositeur (onglets Fichiers / Chemins / Texte) avec le coffre cible dans son en-tête
 * et l'action principale dans son pied ; à côté, le fil des derniers dépôts. Glisser des fichiers n'importe
 * où sur l'écran bascule sur l'onglet Fichiers et allume la zone.
 */
export function Drop({ go }: ScreenProps) {
  const { t, lang, locale } = useT();
  const { b, jobs, setHover, toast, globalPaused, status } = useSy();
  const [tab, setTab] = useState<Tab>("files");
  const [over, setOver] = useState(false);
  const [vault, setVault] = useState(""); // "" = laisser l'aiguillage décider
  const [paths, setPaths] = useState("");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [allowUrlFetch, setAllowUrlFetch] = useState<boolean | null>(null);
  const [lastReport, setLastReport] = useState<DropReport | null>(null);
  const zone = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const pathField = useRef<HTMLTextAreaElement>(null);
  const textField = useRef<HTMLTextAreaElement>(null);
  const tabRefs = useRef<Record<Tab, HTMLButtonElement | null>>({ files: null, paths: null, text: null });
  const dragDepth = useRef(0);
  const vaultRef = useRef(vault);
  vaultRef.current = vault;

  useEffect(() => {
    if (!b || typeof b.profileJson !== "function") return;
    let cancelled = false;
    b.profileJson()
      .then((p) => {
        if (!cancelled) setAllowUrlFetch(Boolean(p.app?.allow_url_fetch));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [b, status]);

  const vaults = status?.vaults ?? [];
  const tauri = isTauri();
  const pathList = splitPaths(paths);
  const target = vault ? t("drop.targetVault", { vault }) : t("drop.targetAuto");

  /** Le fond « avale » le dépôt : anneau qui se referme sur le point de chute. */
  const dropFx = (x?: number, y?: number) => {
    const r = zone.current?.getBoundingClientRect();
    fxRipple("drop", x ?? (r ? r.left + r.width / 2 : undefined), y ?? (r ? r.top + r.height / 2 : undefined));
  };

  const dragOn = () => {
    setTab("files");
    setOver(true);
    setHover(true);
  };
  const dragOff = () => {
    dragDepth.current = 0;
    setOver(false);
    setHover(false);
  };

  const submit = async (list: string[], demo = false) => {
    if (!b || list.length === 0) return false;
    setBusy(true);
    try {
      const report = await b.submitPaths(list, vaultRef.current || undefined);
      setLastReport(report);
      const fb = dropReportFeedback(report, vaultRef.current || undefined, demo, t);
      toast(fb.text, fb.level);
      return report.added.length > 0;
    } catch (e) {
      toast(t("drop.dropRefused", { v0: String(e) }), "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  // Glisser-déposer natif (Tauri fournit les chemins réels des fichiers), actif sur toute la fenêtre.
  useEffect(() => {
    if (!isTauri() || !b) return;
    let un: (() => void) | undefined;
    let gone = false;
    import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((e) => {
          const p = e.payload;
          if (p.type === "enter" || p.type === "over") dragOn();
          else if (p.type === "drop") {
            dragOff();
            dropFx(p.position.x / devicePixelRatio, p.position.y / devicePixelRatio);
            submit(p.paths);
          } else dragOff();
        })
        .then((u) => (gone ? u() : (un = u))),
    );
    return () => {
      gone = true;
      un?.();
      setHover(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [b, setHover, toast]);

  const focusTab = (t: Tab) => {
    setTab(t);
    // le panneau est rendu au prochain cycle : on attend qu'il existe pour poser le focus
    requestAnimationFrame(() => (t === "paths" ? pathField.current : t === "text" ? textField.current : zone.current)?.focus());
  };

  /** Ouvre le sélecteur de fichiers natif de l'OS (Tauri) ou le sélecteur HTML en mode navigateur. */
  const pickFiles = async () => {
    if (sampleOnly) {
      dropFx();
      await submit([`${lang === "fr" ? "Exemple - Notes de cours" : "Sample - Class notes"} ${++sampleNumber}.md`], true);
      return;
    }
    if (tauri && b?.pickFiles) {
      try {
        const picked = await b.pickFiles();
        if (picked.length > 0) {
          dropFx();
          await submit(picked);
        }
      } catch (e) {
        toast(t("drop.pickFailed", { v0: String(e) }), "error");
      }
      return;
    }
    if (tauri) focusTab("paths");
    else picker.current?.click();
  };

  /** Ouvre le sélecteur de dossier natif de l'OS et dépose les fichiers réguliers qu'il contient. */
  const pickFolder = async () => {
    if (!b?.pickFolderFiles) return;
    try {
      const picked = await b.pickFolderFiles();
      if (picked.length > 0) {
        dropFx();
        await submit(picked);
      } else {
        toast(t("drop.noFileInFolder"), "info");
      }
    } catch (e) {
      toast(t("drop.pickFolderFailed", { v0: String(e) }), "error");
    }
  };

  const sendPaths = async () => {
    if (await submit(pathList)) setPaths("");
  };

  const sendText = async () => {
    if (!b || !text.trim()) return;
    setBusy(true);
    try {
      const noteTitle = title.trim() || t("drop.noteOf", { date: new Date().toLocaleDateString(locale) });
      await b.submitText(noteTitle, text, vaultRef.current || undefined);
      toast(vaultRef.current ? t("drop.textQueuedTo", { title: noteTitle, vault: vaultRef.current }) : t("drop.textQueued", { title: noteTitle }), "ok");
      dropFx();
      setText("");
      setTitle("");
    } catch (e) {
      toast(t("drop.textRefused", { v0: String(e) }), "error");
    } finally {
      setBusy(false);
    }
  };

  /** ⌘↵ / Ctrl+↵ envoie depuis n'importe quel champ du compositeur. */
  const onSubmitKey = (e: KeyboardEvent, send: () => void) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      send();
    }
  };

  /** Onglets : flèches gauche / droite, Début / Fin (motif ARIA « tabs », activation automatique). */
  const onTabKey = (e: KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next =
      e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i + TABS.length - 1) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const id = TABS[next].id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  const recent = recentDrops(jobs, 8);
  const now = Date.now();

  const action =
    tab === "files" ? (
      <div className="row" style={{ gap: "var(--space-2)", flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void pickFiles()}>
          {t("drop.browseFiles")}
        </button>
        {tauri && b?.pickFolderFiles && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void pickFolder()}>
            {t("drop.importFolder")}
          </button>
        )}
      </div>
    ) : tab === "paths" ? (
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || pathList.length === 0} onClick={() => void sendPaths()}>
        {pathList.length === 0 ? t("drop.add") : t(pathList.length === 1 ? "drop.addFile" : "drop.addFiles", { n: pathList.length })}
      </button>
    ) : (
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || !text.trim()} onClick={() => void sendText()}>
        {t("drop.send")}
      </button>
    );

  return (
    <div
      className="dp"
      onDragEnter={(e) => {
        if (tauri || !e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth.current += 1;
        dragOn();
      }}
      onDragOver={(e) => {
        if (!tauri && e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={() => {
        if (tauri) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) dragOff();
      }}
      onDrop={(e) => {
        if (tauri) return; // dans l'app, l'événement natif (chemins réels) prend le relais
        e.preventDefault();
        dragOff();
        if (sampleOnly) return void pickFiles();
        dropFx(e.clientX, e.clientY);
        void submit(Array.from(e.dataTransfer.files).map((f) => f.name), true);
      }}
    >
      {globalPaused && (
        <div className="dp-banner" role="status">
          <Icon name="pause" size={16} />
          <span>
            <b>{t("drop.paused")}</b> {t("drop.pausedHint")}
          </span>
          <button type="button" className="btn btn-sm" onClick={() => b?.setPause({ scope: "global" }, false)}>
            <Icon name="play" size={14} />
            {t("drop.resume")}
          </button>
        </div>
      )}

      {lastReport && (
        <div
          className={`callout${lastReport.rejected.length > 0 || lastReport.truncated > 0 || lastReport.directories.length > 0 || lastReport.duplicates.length > 0 ? " warn" : ""}`}
          role="status"
          aria-label={t("drop.lastResult")}
          style={{ marginBottom: "var(--space-3)" }}
        >
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)" }}>
            <b>{t("drop.result")}</b>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLastReport(null)}>
              {t("common.close")}
            </button>
          </div>
          <ul style={{ margin: "var(--space-2) 0 0", paddingLeft: "var(--space-5)" }}>
            {lastReport.added.length > 0 && (
              <li>
                <b>{lastReport.added.length} {t("drop.rAdded")}</b>{" "}
                {lastReport.added.map((j) => j.source.name).join(", ")}
              </li>
            )}
            {lastReport.duplicates.length > 0 && (
              <li>
                <b>{lastReport.duplicates.length} {t("drop.rDuplicates")}</b>{" "}
                {lastReport.duplicates.map((j) => j.source.name).join(", ")}
              </li>
            )}
            {lastReport.directories.length > 0 && (
              <li>
                <b>{lastReport.directories.length} {t("drop.rDirectories")}</b>{" "}
                {lastReport.directories.join(", ")} {t("drop.rDirectoriesHint")}
              </li>
            )}
            {lastReport.rejected.length > 0 && (
              <li>
                <b>{lastReport.rejected.length} {t("drop.rRejected")}</b>
                <ul style={{ margin: "var(--space-1) 0 0", paddingLeft: "var(--space-5)" }}>
                  {lastReport.rejected.map((r, idx) => (
                    <li key={`${r.path}:${idx}`}>
                      <code>{r.path}</code> — {r.reason}
                    </li>
                  ))}
                </ul>
              </li>
            )}
            {lastReport.truncated > 0 && (
              <li>
                <b>{t("drop.rLimit")}</b> {lastReport.truncated} {t("drop.rLimitHint")}
              </li>
            )}
          </ul>
        </div>
      )}

      <div className="dp-layout">
        <section className="panel dp-composer" aria-label={t("drop.newDrop")} aria-busy={busy} data-tour="dropzone">
          <header className="dp-head">
            <div className="segmented dp-tabs" role="tablist" aria-label={t("drop.dropType")}>
              {TABS.map((tb) => (
                <button
                  key={tb.id}
                  ref={(el) => {
                    tabRefs.current[tb.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`dp-tab-${tb.id}`}
                  aria-selected={tab === tb.id}
                  aria-controls="dp-panel"
                  tabIndex={tab === tb.id ? 0 : -1}
                  onClick={() => setTab(tb.id)}
                  onKeyDown={onTabKey}
                >
                  <Icon name={tb.icon} size={14} />
                  {t(tb.label)}
                </button>
              ))}
            </div>
          </header>

          <div className="dp-body" id="dp-panel" role="tabpanel" aria-labelledby={`dp-tab-${tab}`}>
            {tab === "files" && (
              <div
                ref={zone}
                className={`dp-zone${over ? " over" : ""}`}
                role="button"
                tabIndex={0}
                aria-label={t("drop.zoneLabel")}
                onClick={() => void pickFiles()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void pickFiles();
                  }
                }}
              >
                <Dither active={over || busy} />
                <Logo size={52} />
                <span className="dp-title">{over ? t("drop.zoneRelease") : t("drop.zoneIdle")}</span>
                <span className="dp-sub">{over ? t("drop.destination", { target }) : t("drop.formats")}</span>
                {!over && <span className="dp-sub">{t("drop.zoneHint")}</span>}
                {!over && (
                  <span className="dp-safe">
                    <Icon name="check" size={13} />
                    {t("drop.zoneFoot")}
                  </span>
                )}
              </div>
            )}

            {tab === "paths" && (
              <div className="dp-fields">
                <label className="dp-label" htmlFor="dp-paths">
                  {t("drop.filePaths")}
                </label>
                <textarea
                  id="dp-paths"
                  ref={pathField}
                  className="dp-input dp-mono dp-grow"
                  placeholder={`${pathExample("Documents/cours.pdf")}\n${pathExample("Téléchargements/export.zip")}`}
                  value={paths}
                  onChange={(e) => setPaths(e.target.value)}
                  onKeyDown={(e) => onSubmitKey(e, () => void sendPaths())}
                  spellCheck={false}
                />
                <span className="dp-help">
                  {pathList.length === 0 ? t("drop.pathsHint") : t("drop.pathsRecognized", { n: pathList.length })}

                </span>
              </div>
            )}

            {tab === "text" && (
              <div className="dp-fields">
                <label className="dp-label" htmlFor="dp-title">
                  {t("drop.title")} <span className="dp-opt">{t("drop.optional")}</span>
                </label>
                <input
                  id="dp-title"
                  className="dp-input"
                  placeholder={t("drop.noteOf", { date: new Date().toLocaleDateString(locale) })}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => onSubmitKey(e, () => void sendText())}
                />
                <label className="dp-label" htmlFor="dp-text">
                  {t("drop.contentLabel")}
                </label>
                <textarea
                  id="dp-text"
                  ref={textField}
                  className="dp-input dp-grow"
                  placeholder={t("drop.contentPlaceholder")}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => onSubmitKey(e, () => void sendText())}
                />
                {/^https:\/\/\S+$/i.test(text.trim()) && (
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
                    <div className="row" style={{ alignItems: "center", gap: "var(--space-2)" }}>
                      <span className={allowUrlFetch === false ? "tag tag-warn" : "tag tag-ok"} data-testid="url-badge">
                        {t("drop.httpsUrl")}
                      </span>
                      <span className="dp-help">
                        {allowUrlFetch === false
                          ? t("drop.webOff")
                          : t("drop.webReady")}
                      </span>
                    </div>
                    <div className="row" style={{ alignItems: "center", gap: "var(--space-2)" }}>
                      {allowUrlFetch === false && (
                        <button type="button" className="btn btn-sm" onClick={() => go("settings")}>
                          {t("drop.enableInSettings")}
                        </button>
                      )}
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy || allowUrlFetch === false}
                        onClick={async () => {
                          if (!b) return;
                          setBusy(true);
                          try {
                            await b.clipUrl(text.trim(), vault || undefined);
                            setText("");
                            toast(t("drop.webQueued"), "ok");
                          } catch (e) {
                            toast(String(e), "error");
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        {t("drop.capture")}
                      </button>
                    </div>
                  </div>
                )}
                <span className="dp-help">
                  {text ? t("drop.chars", { n: text.length.toLocaleString(locale) }) : t("drop.secretsMasked")}

                </span>
              </div>
            )}
          </div>

          <footer className="dp-foot">
            <div className="dp-dest">
              <label htmlFor="dp-vault">{t("drop.to")}</label>
              <select id="dp-vault" value={vault} onChange={(e) => setVault(e.target.value)}>
                <option value="">{t("drop.auto")}</option>
                {vaults.map(([name, path, ok]) => (
                  <option key={name} value={name} disabled={!ok} title={path}>
                    {name}
                    {ok ? "" : " (introuvable)"}
                  </option>
                ))}
              </select>
              <button type="button" className="dp-link" onClick={() => go("routing")}>
                {t("drop.seeRules")}
              </button>
            </div>
            <span className="dp-send">
              {action}
            </span>
          </footer>
        </section>

        <Panel
          title={t("drop.recent")}
          id="drop-recent"
          collapsible={false}
          actions={
            <button type="button" className="dp-link" onClick={() => go("queue")}>
              {t("drop.fullQueue")}
            </button>
          }
        >
          {recent.length === 0 ? (
            <Empty>{t("drop.nothingYet")}</Empty>
          ) : (
            <ul className="dp-feed">
              {recent.map((j) => {
                const targetScreen = jobDestination(j.state);
                return (
                  <li key={j.id} className="dp-item">
                    <button
                      type="button"
                      className="dp-item-btn"
                      onClick={() => go(targetScreen, { jobId: j.id })}
                    >
                      <div className="dp-item-top">
                        <span className="dp-name" title={j.source.path ?? j.source.name}>
                          {j.source.name}
                        </span>
                        <StateTag job={j} />
                      </div>
                      <div className="dp-item-meta">
                        <span className="dp-vault">{j.vault ?? "auto"}</span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={j.created_at}>{timeAgo(j.created_at, now, lang)}</time>
                      </div>
                      <StageBar job={j} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>

      {!sampleOnly && <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const names = Array.from(e.target.files ?? []).map((f) => f.name);
          e.target.value = "";
          if (names.length) {
            dropFx();
            void submit(names, true);
          }
        }}
      />}
    </div>
  );
}
