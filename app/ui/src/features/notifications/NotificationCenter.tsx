// Tiroir « Notifications ».
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as RKeyboardEvent } from "react";
import { useFocusTrap } from "../../components/useFocusTrap";
import type { ScreenId } from "../../nav";
import { useNotifications } from "./NotificationsProvider";
import {
  counterLabel, filterGroups, groupSubtitle, levelCounts, type LevelFilter, type Notice, type NoticeGroup,
} from "./group";
import { localizeNotice, type ActionId } from "./signature";
import { frT, useT, type Key, type TFn } from "../../i18n";

const PAGE = 50;
const FILTERS: Array<{ id: LevelFilter; label: Key }> = [
  { id: "all", label: "notif.fAll" },
  { id: "error", label: "notif.fErrors" },
  { id: "info", label: "notif.fInfos" },
];
const LINKS: Partial<Record<ActionId, { label: Key; screen: ScreenId }>> = {
  open_models: { label: "notif.openModels", screen: "models" },
  open_vaults: { label: "notif.openVaults", screen: "vaults" },
  open_routing: { label: "notif.openRouting", screen: "routing" },
};

const hhmm = (at: number, locale: string) => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
/** « il y a 2 min » sous une heure, sinon l'heure. */
export function whenLabel(at: number, now = Date.now(), t: TFn = frT, locale = "fr-FR"): string {
  const m = Math.floor((now - at) / 60000);
  if (m < 1) return t("time.now");
  return m < 60 ? t("time.min", { n: m }) : hhmm(at, locale);
}

const FOCUSABLE = 'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

/** Affiche le centre uniquement pendant son ouverture explicite. */
export function NotificationCenter({ go }: { go?: (s: ScreenId) => void }) {
  const ctx = useNotifications();
  if (!ctx.centerOpen) return null;
  return <Drawer go={go} />;
}

/** Tiroir modal de notifications regroupées, avec clavier et retour au déclencheur. */
function Drawer({ go }: { go?: (s: ScreenId) => void }) {
  const { t } = useT();
  const { notices, groups, open, unseen, seenAt, failures, truncated, focusKey, openFilter, closeCenter, dismiss, retry, markAllSeen } =
    useNotifications();
  const [filter, setFilter] = useState<LevelFilter>(openFilter);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set(focusKey ? [focusKey] : []));
  const [shown, setShown] = useState<Record<string, number>>({});
  const [details, setDetails] = useState<ReadonlySet<string>>(new Set());
  const [copyError, setCopyError] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(focusKey);
  const root = useRef<HTMLDivElement>(null);
  useFocusTrap(root, { active: true, onEscape: closeCenter, keepInitialFocus: true });

  const visible = useMemo(() => filterGroups(groups, filter, seenAt), [groups, filter, seenAt]);
  useEffect(() => {
    if (root.current && !root.current.contains(document.activeElement)) {
      root.current.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
    }
  }, [visible]);
  const counts = useMemo(() => levelCounts(notices), [notices]);
  const headKey = visible.some((g) => g.key === active) ? active : (visible[0]?.key ?? null);

  // focus initial : premier filtre ; Échap ferme (même si le focus est ailleurs)
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus();
  }, []);
  useEffect(() => {
    setFilter(openFilter);
  }, [openFilter]);
  useEffect(() => {
    if (!focusKey) return;
    setExpanded((s) => (s.has(focusKey) ? s : new Set([...s, focusKey])));
    [...(root.current?.querySelectorAll<HTMLElement>("[data-nc-head]") ?? [])].find((h) => h.dataset.ncHead === focusKey)?.scrollIntoView?.({ block: "nearest" });
  }, [focusKey]);

  const toggle = (key: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (!n.delete(key)) n.add(key);
      return n;
    });
  const setOpen = (key: string, on: boolean) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (on) n.add(key);
      else n.delete(key);
      return n;
    });

  const onKeyDown = (e: RKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const el = e.target as HTMLElement;
    if (e.key === "Tab") {
      const f = [...(root.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])].filter((item) => item.tabIndex >= 0);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      return;
    }
    const head = el.closest<HTMLElement>("[data-nc-head]");
    if (head && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      const heads = [...(root.current?.querySelectorAll<HTMLElement>("[data-nc-head]") ?? [])];
      const t = heads[heads.indexOf(head) + (e.key === "ArrowDown" ? 1 : -1)];
      if (t) { t.focus(); setActive(t.dataset.ncHead ?? null); }
    } else if (head && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
      e.preventDefault();
      setOpen(head.dataset.ncHead ?? "", e.key === "ArrowRight");
    } else if (e.key === "Delete" || e.key === "Backspace") {
      const row = el.closest<HTMLElement>("[data-nc-row]");
      if (row?.dataset.ncRow) { e.preventDefault(); void dismiss([row.dataset.ncRow]); }
      else if (head) {
        e.preventDefault();
        const g = visible.find((x) => x.key === head.dataset.ncHead);
        if (g) void dismiss(g.items.map((i) => i.id));
      }
    }
  };

  const onTabKey = (e: RKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const i = FILTERS.findIndex((f) => f.id === filter);
    const n = FILTERS[(i + (e.key === "ArrowRight" ? 1 : FILTERS.length - 1)) % FILTERS.length];
    setFilter(n.id);
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`#nc-tab-${n.id}`)?.focus());
  };

  const copy = async (id: string, text: string) => {
    try {
      setCopyError(false);
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1500);
    } catch {
      setCopyError(true);
    }
  };
  const goTo = (s: ScreenId) => {
    closeCenter();
    go?.(s);
  };
  const allIds = visible.flatMap((g) => g.items.map((i) => i.id));
  const tabCount = (id: LevelFilter) => (id === "all" ? counts.all : id === "error" ? counts.error : counts.info);

  return (
    <>
      <div className="nc-scrim" onClick={closeCenter} aria-hidden="true" />
      <div ref={root} className="nc" role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby="nc-title" onKeyDown={onKeyDown}>
        <header className="nc-head">
          <h2 id="nc-title">{t("notif.title")}</h2>
          <span className="nc-count">{counterLabel(open, unseen, t)}</span>
          <button className="nc-x" onClick={closeCenter} aria-label={t("common.close")} title={t("notif.closeEsc")}>×</button>
        </header>
        <div className="nc-bar">
          <div className="nc-tabs" role="tablist" aria-label={t("notif.filterLevel")} onKeyDown={onTabKey}>
            {FILTERS.map((f) => (
              <button
                key={f.id} id={`nc-tab-${f.id}`} role="tab" aria-selected={filter === f.id}
                tabIndex={filter === f.id ? 0 : -1} className={`nc-tab${filter === f.id ? " on" : ""}`}
                onClick={() => setFilter(f.id)}
              >
                {t(f.label)} <span className="nc-n">{tabCount(f.id)}</span>
              </button>
            ))}
          </div>
          <div className="nc-bulk">
            <button className="nc-link" onClick={() => void markAllSeen()} disabled={unseen === 0}>{t("notif.allRead")}</button>
            <button className="nc-link" onClick={() => void dismiss(allIds)} disabled={allIds.length === 0}>{t("notif.clearAll")}</button>
          </div>
        </div>
        {copyError && <p className="nc-note" role="alert">{t("notif.copyError")}</p>}
        <div className="nc-list">
          {visible.length === 0 && (
            <div className="nc-empty">
              <b>{t("notif.nothing")}</b>
              <span>{t("notif.clearedHint")}</span>
            </div>
          )}
          {visible.map((g) => (
            <GroupView
              key={g.key} g={g} seenAt={seenAt} isOpen={expanded.has(g.key)} tab={g.key === headKey}
              limit={shown[g.key] ?? PAGE} details={details} copied={copied}
              onToggle={() => { setActive(g.key); toggle(g.key); }}
              onMore={() => setShown((s) => ({ ...s, [g.key]: (s[g.key] ?? PAGE) + PAGE }))}
              onDetail={(id) => setDetails((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; })}
              onCopy={copy}
              onRetry={(ids) => void retry(ids)}
              onDismiss={(ids) => void dismiss(ids)}
              onGo={goTo}
            />
          ))}
          {truncated && <p className="nc-note">{truncated}</p>}
        </div>
        {failures > 0 && (
          <footer className="nc-foot">{t(failures > 1 ? "notif.keptMany" : "notif.keptOne", { n: failures })}</footer>
        )}
      </div>
    </>
  );
}

interface GroupProps {
  g: NoticeGroup;
  seenAt: number;
  isOpen: boolean;
  tab: boolean;
  limit: number;
  details: ReadonlySet<string>;
  copied: string | null;
  onToggle(): void;
  onMore(): void;
  onDetail(id: string): void;
  onCopy(id: string, text: string): void;
  onRetry(ids: string[]): void;
  onDismiss(ids: string[]): void;
  onGo(s: ScreenId): void;
}

/** Présente la cause et les actions d’un groupe de notifications. */
function GroupView({ g, seenAt, isOpen, tab, limit, details, copied, onToggle, onMore, onDetail, onCopy, onRetry, onDismiss, onGo }: GroupProps) {
  const { t, locale } = useT();
  const n = g.items.length;
  const ids = g.items.map((i) => i.id);
  const jobIds = g.items.filter((i) => i.jobId).map((i) => i.id);
  const canRetry = g.actions.includes("retry") && jobIds.length > 0;
  const shown = localizeNotice(g.rule, g.title, g.cause, t);
  const label = `${shown.title}, ${t(n > 1 ? "notif.nNotifMany" : "notif.nNotifOne", { n })}${g.unseen ? `, ${t(g.unseen > 1 ? "notif.newMany" : "notif.newOne", { n: g.unseen })}` : ""}`;
  const subtitle = g.key.startsWith("session:") ? "" : groupSubtitle(g);
  return (
    <section className={`nc-group nc-lv-${g.level}`}>
      <button className="nc-ghead" data-nc-head={g.key} aria-expanded={isOpen} aria-label={label} tabIndex={tab ? 0 : -1} onClick={onToggle}>
        <span className="nc-chev" aria-hidden="true">{isOpen ? "▾" : "▸"}</span>
        <span className={`nc-dot${g.unseen ? " new" : ""}`} aria-hidden="true">{g.unseen ? "●" : g.level === "error" ? "⨯" : " "}</span>
        <span className="nc-title">{shown.title}</span>
        <span className="nc-x-n">×{n}</span>
        <time>{whenLabel(g.latest, Date.now(), t, locale)}</time>
      </button>
      {subtitle && <p className="nc-sub">{subtitle}</p>}
      {shown.cause && <p className="nc-cause">{shown.cause}</p>}
      <div className="nc-acts">
        {canRetry && <button className="nc-btn nc-btn-primary" onClick={() => onRetry(jobIds)}>{jobIds.length > 1 ? t("notif.retryN", { v0: jobIds.length }) : t("notif.retry")}</button>}
        {g.actions.map((a) => LINKS[a] && <button key={a} className="nc-btn" onClick={() => onGo(LINKS[a]!.screen)}>{t(LINKS[a]!.label)}</button>)}
        <button className="nc-btn nc-btn-subtle" onClick={() => onDismiss(ids)}>{n > 1 || g.key.startsWith("session:") ? t("notif.clearGroup") : t("notif.clear")}</button>
      </div>
      {isOpen && (
        <ul className="nc-rows">
          {g.items.slice(0, limit).map((it) => (
            <Row key={it.id} it={it} isNew={it.at > seenAt} open={details.has(it.id)} copied={copied === it.id}
              onDetail={() => onDetail(it.id)} onCopy={onCopy} onRetry={onRetry} onDismiss={onDismiss} onGo={onGo} />
          ))}
          {n > limit && (
            <li className="nc-more">
              <button className="nc-btn" onClick={onMore}>{t("routing.showMore", { n: PAGE })}</button> <span>{t("notif.pageOf", { n: limit, total: n })}</span>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

interface RowProps {
  it: Notice;
  isNew: boolean;
  open: boolean;
  copied: boolean;
  onDetail(): void;
  onCopy(id: string, text: string): void;
  onRetry(ids: string[]): void;
  onDismiss(ids: string[]): void;
  onGo(s: ScreenId): void;
}

/** Présente un fichier et ses détails techniques uniquement à la demande. */
function Row({ it, isNew, open, copied, onDetail, onCopy, onRetry, onDismiss, onGo }: RowProps) {
  const { t, locale } = useT();
  const name = it.file ?? it.raw;
  const tech = [it.path, it.raw].filter(Boolean).join("\n");
  return (
    <li className="nc-row" data-nc-row={it.id}>
      <div className="nc-rowmain">
        {isNew && <span className="nc-dot new" role="img" aria-label={t("notif.newBadge")}>●</span>}
        <span className="nc-file" data-i18n-data>{name}</span>
        <time>{hhmm(it.at, locale)}</time>
        {it.jobId && it.actions.includes("retry") && (
          <button className="nc-ic" aria-label={t("notif.retryFile", { file: it.fileName ?? "" }).trim()} title={t("notif.retry")} onClick={() => onRetry([it.id])}>↻</button>
        )}
        <button className="nc-ic" aria-label={t("notif.clearFile", { file: it.fileName ?? "" }).trim()} title={t("notif.clear")} onClick={() => onDismiss([it.id])}>×</button>
      </div>
      {it.jobId && (
        <>
          <button className="nc-detailbtn" aria-expanded={open} onClick={onDetail}>
            <span aria-hidden="true">{open ? "▾" : "▸"}</span> {t("notif.techDetail")}
          </button>
          {open && (
            <div className="nc-detail">
              <pre>{tech}</pre>
              <div className="nc-detail-bar">
                <button className="nc-link" onClick={() => onGo("history")}>{t("notif.seeHistory")}</button>
                <button className="nc-btn" onClick={() => onCopy(it.id, tech)}>{copied ? t("common.copied") : t("common.copy")}</button>
              </div>
            </div>
          )}
        </>
      )}
    </li>
  );
}
