import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useSy } from "../store";
import { Icon } from "./Icon";
import { MarkdownView } from "./MarkdownView";
import { useFocusTrap } from "./useFocusTrap";
import { useT } from "../i18n";

export interface NoteTarget {
  vault: string;
  path: string;
  title?: string;
}

/** Tiroir latéral de lecture d'une note du coffre (lecture seule, wikilinks navigables). */
export function NoteDrawer({ note, onClose, onNavigate }: { note: NoteTarget | null; onClose: () => void; onNavigate?: (next: NoteTarget) => void }) {
  const { t } = useT();
  const { b, toast } = useSy();
  const [content, setContent] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!note || !b) return;
    let alive = true;
    setContent(null);
    setErr(null);
    b.readNote(note.vault, note.path)
      .then((md) => {
        if (alive) setContent(md);
      })
      .catch((e) => {
        if (alive) setErr(String(e));
      });
    return () => {
      alive = false;
    };
  }, [b, note]);

  // Piège de focus : Tab reste dans le tiroir, Échap ferme, le focus revient au déclencheur (T-019).
  const panelRef = useRef<HTMLElement>(null);
  useFocusTrap(panelRef, { active: !!note, onEscape: onClose });

  if (!note) return null;

  const cleanPath = note.path.replace(/\.md$/, "");
  const displayTitle = note.title || cleanPath.split("/").pop() || cleanPath;

  const openObsidian = () =>
    b
      ?.openNote(note.vault, note.path)
      .then(() => toast(t("search.openedInObsidian", { name: displayTitle }), "ok"))
      .catch((e) => toast(String(e), "error"));

  const copyLink = async () => {
    const link = `[[${cleanPath}]]`;
    try {
      await navigator.clipboard.writeText(link);
      toast(t("search.linkCopied", { link }), "ok");
    } catch {
      toast(t("shell.clipboardUnavailable"), "warn");
    }
  };

  return createPortal(
    <div className="note-drawer-backdrop" onClick={onClose}>
      <aside ref={panelRef} tabIndex={-1} className="note-drawer" role="dialog" aria-modal="true" aria-label={t("shell.previewOf", { displayTitle })} onClick={(e) => e.stopPropagation()}>
        <header className="note-drawer-head">
          <div className="note-drawer-title">
            <h2 title={displayTitle}>{displayTitle}</h2>
            <span className="muted" title={note.vault + " · " + cleanPath}>
              {note.vault} · {cleanPath}
            </span>
          </div>
          <div className="note-drawer-actions">
            <button type="button" className="btn btn-sm" onClick={copyLink} title={t("shell.copyWiki", { path: cleanPath })}>
              <Icon name="link" size={14} />
              {t("shell.link")}
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={openObsidian}>
              <Icon name="open" size={14} />
              Obsidian
            </button>
            <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={onClose} aria-label={t("shell.closePreview")} title={t("notif.closeEsc")}>
              ✕
            </button>
          </div>
        </header>
        <div className="note-drawer-body">
          {err ? (
            <p className="callout warn" role="alert">
              {t("shell.readFailed")} {err}
            </p>
          ) : content === null ? (
            <p className="muted">{t("shell.loadingNote")}</p>
          ) : (
            <MarkdownView
              content={content}
              onWikiLink={(target) => {
                if (onNavigate) onNavigate({ vault: note.vault, path: target });
              }}
            />
          )}
        </div>
      </aside>
    </div>, document.body,
  );
}
