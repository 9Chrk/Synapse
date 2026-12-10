import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { pathExample } from "../../platform";
import { isTauri, type DropReport } from "../../ipc/api";
import { useSy } from "../../store";
import { Empty, Panel, StageBar, StateTag } from "../../components/ui";
import { Icon, type IconName } from "../../components/Icon";
import type { ScreenProps } from "../../nav";
import { Logo } from "../../brand/Logo";
import { fxRipple } from "../../ascii/bus";
import { recentDrops, splitPaths, timeAgo } from "./model";
import "./drop.css";

type Tab = "files" | "paths" | "text";
const TABS: { id: Tab; label: string; icon: IconName }[] = [
  { id: "files", label: "Fichiers", icon: "drop" },
  { id: "paths", label: "Chemins", icon: "link" },
  { id: "text", label: "Texte", icon: "pencil" },
];

/** Résumé concis d'un `DropReport` (SY-05) pour le toast. */
export function dropReportFeedback(
  report: DropReport,
  vault?: string,
  demo = false,
): { text: string; level: "ok" | "warn" | "error" | "info" } {
  const parts: string[] = [];
  const where = vault ? ` vers « ${vault} »` : "";
  if (report.added.length > 0) {
    parts.push(`${report.added.length} fichier(s) ajouté(s)${where}${demo ? " (démo)" : ""}`);
  }
  if (report.duplicates.length > 0) {
    parts.push(`${report.duplicates.length} doublon(s) déjà connu(s)`);
  }
  if (report.directories.length > 0) {
    parts.push(`${report.directories.length} dossier(s) ignoré(s)`);
  }
  if (report.rejected.length > 0) {
    parts.push(`${report.rejected.length} refusé(s)`);
  }
  if (report.truncated > 0) {
    parts.push(`${report.truncated} tronqué(s) (limite du lot)`);
  }
  if (parts.length === 0) {
    return { text: "Aucun fichier ajouté (lot vide)", level: "info" };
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

/** Rappel du raccourci d'envoi, aligné à droite sous le champ. */
function Shortcut() {
  return (
    <span className="dp-key">
      <span className="kbd">⌘↵</span> pour envoyer
    </span>
  );
}

/**
 * Déposer : un seul compositeur (onglets Fichiers / Chemins / Texte) avec le coffre cible dans son en-tête
 * et l'action principale dans son pied ; à côté, le fil des derniers dépôts. Glisser des fichiers n'importe
 * où sur l'écran bascule sur l'onglet Fichiers et allume la zone.
 */
export function Drop({ go }: ScreenProps) {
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
  const target = vault ? `le coffre « ${vault} »` : "l'aiguillage automatique";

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
      const fb = dropReportFeedback(report, vaultRef.current || undefined, demo);
      toast(fb.text, fb.level);
      return report.added.length > 0;
    } catch (e) {
      toast(`Dépôt refusé : ${String(e)}`, "error");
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
    if (tauri && b?.pickFiles) {
      try {
        const picked = await b.pickFiles();
        if (picked.length > 0) {
          dropFx();
          await submit(picked);
        }
      } catch (e) {
        toast(`Sélection impossible : ${String(e)}`, "error");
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
        toast("Aucun fichier trouvé dans ce dossier.", "info");
      }
    } catch (e) {
      toast(`Sélection du dossier impossible : ${String(e)}`, "error");
    }
  };

  const sendPaths = async () => {
    if (await submit(pathList)) setPaths("");
  };

  const sendText = async () => {
    if (!b || !text.trim()) return;
    setBusy(true);
    try {
      const t = title.trim() || `Note du ${new Date().toLocaleDateString("fr-FR")}`;
      await b.submitText(t, text, vaultRef.current || undefined);
      toast(`Texte « ${t} » ajouté à la file${vaultRef.current ? ` vers « ${vaultRef.current} »` : ""}`, "ok");
      dropFx();
      setText("");
      setTitle("");
    } catch (e) {
      toast(`Texte refusé : ${String(e)}`, "error");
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
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => void pickFiles()}>
          Parcourir des fichiers…
        </button>
        {tauri && b?.pickFolderFiles && (
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => void pickFolder()}>
            Importer un dossier…
          </button>
        )}
      </div>
    ) : tab === "paths" ? (
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || pathList.length === 0} onClick={() => void sendPaths()}>
        {pathList.length === 0 ? "Ajouter" : `Ajouter ${pathList.length} fichier${pathList.length > 1 ? "s" : ""}`}
      </button>
    ) : (
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || !text.trim()} onClick={() => void sendText()}>
        Envoyer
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
        dropFx(e.clientX, e.clientY);
        void submit(Array.from(e.dataTransfer.files).map((f) => f.name), true);
      }}
    >
      {globalPaused && (
        <div className="dp-banner" role="status">
          <Icon name="pause" size={16} />
          <span>
            <b>Ingestion en pause.</b> Les dépôts sont acceptés : conversion et masquage continuent, l'IA attend la reprise.
          </span>
          <button type="button" className="btn btn-sm" onClick={() => b?.setPause({ scope: "global" }, false)}>
            <Icon name="play" size={14} />
            Reprendre
          </button>
        </div>
      )}

      {lastReport && (
        <div
          className={`callout${lastReport.rejected.length > 0 || lastReport.truncated > 0 || lastReport.directories.length > 0 || lastReport.duplicates.length > 0 ? " warn" : ""}`}
          role="status"
          aria-label="Résultat du dernier dépôt"
          style={{ marginBottom: 12 }}
        >
          <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <b>Résultat du dépôt</b>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setLastReport(null)}>
              Fermer
            </button>
          </div>
          <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
            {lastReport.added.length > 0 && (
              <li>
                <b>{lastReport.added.length} fichier(s) ajouté(s) :</b>{" "}
                {lastReport.added.map((j) => j.source.name).join(", ")}
              </li>
            )}
            {lastReport.duplicates.length > 0 && (
              <li>
                <b>{lastReport.duplicates.length} doublon(s) déjà connu(s) :</b>{" "}
                {lastReport.duplicates.map((j) => j.source.name).join(", ")}
              </li>
            )}
            {lastReport.directories.length > 0 && (
              <li>
                <b>{lastReport.directories.length} dossier(s) ignoré(s) :</b>{" "}
                {lastReport.directories.join(", ")} (utilise l'écran Sources pour suivre un dossier)
              </li>
            )}
            {lastReport.rejected.length > 0 && (
              <li>
                <b>{lastReport.rejected.length} fichier(s) refusé(s) :</b>
                <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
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
                <b>Limite du lot atteinte :</b> {lastReport.truncated} élément(s) supplémentaire(s) non traité(s) (tronqué).
              </li>
            )}
          </ul>
        </div>
      )}

      <div className="dp-layout">
        <section className="panel dp-composer" aria-label="Nouveau dépôt" aria-busy={busy} data-tour="dropzone">
          <header className="dp-head">
            <div className="segmented dp-tabs" role="tablist" aria-label="Type de dépôt">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  ref={(el) => {
                    tabRefs.current[t.id] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`dp-tab-${t.id}`}
                  aria-selected={tab === t.id}
                  aria-controls="dp-panel"
                  tabIndex={tab === t.id ? 0 : -1}
                  onClick={() => setTab(t.id)}
                  onKeyDown={onTabKey}
                >
                  <Icon name={t.icon} size={14} />
                  {t.label}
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
                aria-label="Zone de dépôt : glisse des fichiers ici, ou appuie sur Entrée pour parcourir ton ordinateur"
                onClick={() => void pickFiles()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    void pickFiles();
                  }
                }}
              >
                <Logo size={44} />
                <span className="dp-title">{over ? "Lâche, je m'en occupe" : "Glisse tes fichiers ici ou clique pour parcourir"}</span>
                <span className="dp-sub">{over ? `Destination : ${target}` : "PDF, Word, PPTX, XLSX, EPUB, Jupyter, BibTeX, EML, Markdown, images, audio…"}</span>
                {!over && <span className="dp-sub">Ils partent dès que tu les lâches.</span>}
                {!over && (
                  <span className="dp-safe">
                    <Icon name="check" size={13} />
                    Copie brute archivée · écritures annulables selon la politique du coffre
                  </span>
                )}
              </div>
            )}

            {tab === "paths" && (
              <div className="dp-fields">
                <label className="dp-label" htmlFor="dp-paths">
                  Chemins de fichiers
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
                  {pathList.length === 0 ? "Un chemin par ligne ; guillemets retirés, doublons ignorés." : `${pathList.length} chemin${pathList.length > 1 ? "s" : ""} reconnu${pathList.length > 1 ? "s" : ""}`}
                  <Shortcut />
                </span>
              </div>
            )}

            {tab === "text" && (
              <div className="dp-fields">
                <label className="dp-label" htmlFor="dp-title">
                  Titre <span className="dp-opt">facultatif</span>
                </label>
                <input
                  id="dp-title"
                  className="dp-input"
                  placeholder={`Note du ${new Date().toLocaleDateString("fr-FR")}`}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  onKeyDown={(e) => onSubmitKey(e, () => void sendText())}
                />
                <label className="dp-label" htmlFor="dp-text">
                  Contenu ou URL HTTPS
                </label>
                <textarea
                  id="dp-text"
                  ref={textField}
                  className="dp-input dp-grow"
                  placeholder="Colle ici une conversation, des notes, un article, ou une URL https://… (si la capture Web est activée)"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => onSubmitKey(e, () => void sendText())}
                />
                {/^https:\/\/\S+$/i.test(text.trim()) && (
                  <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <div className="row" style={{ alignItems: "center", gap: 8 }}>
                      <span className={allowUrlFetch === false ? "tag tag-warn" : "tag tag-ok"} data-testid="url-badge">
                        URL HTTPS
                      </span>
                      <span className="dp-help">
                        {allowUrlFetch === false
                          ? "Capture Web désactivée par défaut (opt-in, audité)."
                          : "Page Web prête à être capturée (HTTPS, garde-fou SSRF et Audit)."}
                      </span>
                    </div>
                    <div className="row" style={{ alignItems: "center", gap: 8 }}>
                      {allowUrlFetch === false && (
                        <button type="button" className="btn btn-sm" onClick={() => go("settings")}>
                          Activer dans Réglages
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
                            toast("Page Web ajoutée à la file", "ok");
                          } catch (e) {
                            toast(String(e), "error");
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        Capturer la page Web
                      </button>
                    </div>
                  </div>
                )}
                <span className="dp-help">
                  {text ? `${text.length.toLocaleString("fr-FR")} caractères` : "Les secrets sont masqués, puis le texte est traité comme un fichier."}
                  <Shortcut />
                </span>
              </div>
            )}
          </div>

          <footer className="dp-foot">
            <div className="dp-dest">
              <label htmlFor="dp-vault">Vers</label>
              <select id="dp-vault" value={vault} onChange={(e) => setVault(e.target.value)}>
                <option value="">Automatique (aiguillage)</option>
                {vaults.map(([name, path, ok]) => (
                  <option key={name} value={name} disabled={!ok} title={path}>
                    {name}
                    {ok ? "" : " (introuvable)"}
                  </option>
                ))}
              </select>
              <button type="button" className="dp-link" onClick={() => go("routing")}>
                Voir les règles
              </button>
            </div>
            <span className="dp-send">
              {action}
            </span>
          </footer>
        </section>

        <Panel
          title="Derniers dépôts"
          id="drop-recent"
          collapsible={false}
          actions={
            <button type="button" className="dp-link" onClick={() => go("queue")}>
              File complète →
            </button>
          }
        >
          {recent.length === 0 ? (
            <Empty>Rien de déposé pour l'instant. Glisse un fichier pour le voir avancer ici, étape par étape.</Empty>
          ) : (
            <ul className="dp-feed">
              {recent.map((j) => {
                const targetScreen = j.state === "needs_review" ? "review" : j.state === "applied" || j.state === "failed" ? "history" : "queue";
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
                        <time dateTime={j.created_at}>{timeAgo(j.created_at, now)}</time>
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

      <input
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
      />
    </div>
  );
}
