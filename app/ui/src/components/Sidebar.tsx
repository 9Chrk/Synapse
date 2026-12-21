import { useEffect, useRef, useState } from "react";
import { useT } from "../i18n";
import { type CortexGraphData, fmtCost, fmtTokens } from "../ipc/api";
import { type ScreenProps, SECTIONS, type Section } from "../nav";
import { modKey } from "../platform";
import { useSy } from "../store";
import { Logo } from "../brand/Logo";
import { Bell } from "../features/notifications/Bell";
import { Icon } from "./Icon";
import { Count } from "./Count";
import { toggleIn, usePref, visiblePages } from "./collapse";

interface SidebarProps {
  menuId: string;
  go: ScreenProps["go"];
  selected: string | null;
  select: (id: string) => void;
  notes: CortexGraphData["vaults"];
  collapsed: boolean;
  toggleSide: () => void;
  commands: () => void;
  pause: () => void;
  pausing: boolean;
}

/** Plie automatiquement la barre sans perdre le choix fait dans une grande fenêtre. */
export function useRail() {
  const [manual, save] = usePref("sy.side.collapsed", false);
  const [compact, setCompact] = useState(() => window.matchMedia?.("(max-width: 1099px)").matches ?? false);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 1099px)");
    const change = () => {
      setCompact(media.matches);
      setExpanded(false);
    };
    media?.addEventListener?.("change", change);
    return () => media?.removeEventListener?.("change", change);
  }, []);
  return {
    collapsed: compact ? !expanded : manual,
    toggleSide: () => compact ? setExpanded((v) => !v) : save((v) => !v),
  };
}

/** Accès direct à une fiche, sans modifier la règle d’aiguillage par défaut. */
function VaultPicker({ selected, select, notes, collapsed }: SidebarProps) {
  const { status, profile } = useSy();
  const { t, locale } = useT();
  const vaults = status?.vaults ?? [];
  const current = vaults.find(([id]) => id === selected) ?? vaults.find(([id]) => id === profile?.default_vault) ?? vaults[0];
  const count = notes.find((v) => v.id === current?.[0])?.note_count;
  const [open, setOpen] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => {
      if (!container.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  const choose = (id: string) => {
    setOpen(false);
    select(id);
    trigger.current?.focus();
  };
  if (!current) return null;
  const label = current[0];
  return (
    <div className="vault-picker" ref={container}
      onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => { if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); } }}>
      <button ref={trigger} className="vault-current" aria-expanded={open} aria-label={t("shell.pickVault", { name: label })}
        title={collapsed ? label : current[1]} onClick={() => setOpen(!open)}>
        <span className="vault-initial" aria-hidden="true">{Array.from(label)[0]?.toLocaleUpperCase(locale)}</span>
        <span className="vault-caption">
          <span data-i18n-data>{label}</span>
          <small>{count == null ? t("shell.vaultDetails") : t(count === 1 ? "shell.oneNote" : "shell.notes", { n: count.toLocaleString(locale) })}</small>
        </span>
        <Icon name="switcher" />
      </button>
      {open && (
        <div className="vault-menu" role="group" aria-label={t("nav.vaults")}>
          {vaults.map(([id, path]) => (
            <button key={id} onClick={() => choose(id)} title={path}>
              <Icon name="folder" /><span data-i18n-data>{id}</span>{id === label && <Icon name="check" />}
            </button>
          ))}
          <button onClick={() => choose("+")}><Icon name="plus" />{t("shell.addVault")}</button>
        </div>
      )}
    </div>
  );
}

/** Liste des écrans, badges calculés exclusivement depuis la file et le dernier état reçu. */
function Navigation({ section, menuId, go, collapsed, closed, toggle }: Pick<SidebarProps, "menuId" | "go" | "collapsed"> & { section: Section; closed: boolean; toggle: () => void }) {
  const L = useT();
  const { status, jobs } = useSy();
  const pages = visiblePages(section.pages, closed, menuId, collapsed);
  const counts: Record<string, number> = {
    review: status ? status.counts.needs_review ?? 0 : jobs.filter((j) => j.state === "needs_review").length,
    queue: status ? (status.counts.running ?? 0) + (status.counts.queued ?? 0)
      : jobs.filter((j) => j.state === "running" || j.state === "queued").length,
  };
  return (
    <div className="nav-section" role="group" aria-label={L.section(section) || L.t(section.foot ? "shell.settingsGroup" : "section.start")}>
      {section.label && !collapsed && (
        <button className="nav-head" aria-expanded={!closed} aria-controls={"nav-" + section.id}
          onClick={toggle}>
          {L.section(section)}<Icon name="chevron" className="chev" />
        </button>
      )}
      <div className="nav-pages" id={"nav-" + section.id}>
        {pages.map((p) => {
          const label = L.page(p) + (counts[p.id] ? " (" + counts[p.id] + ")" : "");
          return (
            <button key={p.id} className={menuId === p.id ? "nav active" : "nav"} data-page={p.id}
              onClick={() => go(p.id)} aria-current={menuId === p.id ? "page" : undefined}
              aria-label={label} title={collapsed ? label : undefined}>
              <Icon name={p.icon} size={18} className="glyph" />
              <span className="label">{L.page(p)}</span>
              {!!counts[p.id] && <span className="badge"><Count value={counts[p.id]} /></span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Raccourcis de lecture et ajout d’un coffre, y compris si aucun graphe n’est disponible. */
function VaultList({ select, notes }: SidebarProps) {
  const { status } = useSy();
  const { t, locale } = useT();
  if (!status?.vaults.length) return null;
  return (
    <div className="nav-section vault-links">
      <div className="nav-head">{t("nav.vaults")}
        <button className="icon-btn" onClick={() => select("+")} aria-label={t("shell.addVault")} title={t("shell.addVault")}>
          <Icon name="plus" />
        </button>
      </div>
      {status.vaults.map(([id, path]) => (
        <button key={id} className="nav" title={path} onClick={() => select(id)}>
          <Icon name="folder" size={18} /><span className="label" data-i18n-data>{id}</span>
          <span className="note-count">{notes.find((v) => v.id === id)?.note_count.toLocaleString(locale)}</span>
        </button>
      ))}
    </div>
  );
}

/** Rassemble les commandes de session en pied pour libérer la surface de travail. */
export function Sidebar(props: SidebarProps) {
  const { t } = useT();
  const { status, globalPaused } = useSy();
  const { collapsed, toggleSide, commands, go, pause, pausing } = props;
  const toggleLabel = t(collapsed ? "shell.expandSidebar" : "shell.collapseSidebar");
  const pauseLabel = t(globalPaused ? "palette.resumeAll" : "palette.pauseAll");
  const tokens = status?.providers.reduce((a, p) => a + p.tokens_today, 0) ?? 0;
  const cost = status?.providers.reduce((a, p) => a + p.cost_today, 0) ?? 0;
  const [saved, save] = usePref<string[]>("sy.nav.folded", []);
  const folded = Array.isArray(saved) ? saved : [];
  const render = (section: Section) => <Navigation key={section.id} section={section} {...props}
    closed={folded.includes(section.id)} toggle={() => save(toggleIn(folded, section.id))} />;
  return (
    <nav className="sidebar" aria-label={t("shell.screensNav")} data-tour="nav">
      <div className="brand-row" data-tauri-drag-region>
        <button className="brand" onClick={() => go("home")} aria-label={t("shell.brandTitle")}>
          <Logo size={26} /><span>Synapse</span>
        </button>
        <button className="icon-btn side-toggle" onClick={toggleSide} aria-expanded={!collapsed} aria-label={toggleLabel} title={toggleLabel}>
          {collapsed && <Logo size={26} />}
          <Icon name="sidebar" size={18} />
        </button>
      </div>
      <VaultPicker {...props} />
      <button className="command-box" data-tour="palette" onClick={commands} title={t("palette.label")} aria-label={t("palette.label")}>
        <Icon name={collapsed ? "command" : "search"} size={18} /><span>{t("shell.quickFind")}</span><kbd className="kbd">{modKey()}K</kbd>
      </button>
      <div className="side-scroll">
        {SECTIONS.filter((s) => !s.foot).map(render)}
        {!collapsed && <VaultList {...props} />}
      </div>
      <div className="sidebar-foot">
        <div className="session-controls" role="group" aria-label={t("shell.tools")}>
          <Bell />
          <button className={"icon-btn pause-btn" + (globalPaused ? " paused" : "")} data-tour="pause" onClick={pause} disabled={pausing}
            aria-label={pauseLabel} title={pauseLabel}><Icon name={globalPaused ? "play" : "pause"} size={18} /></button>
          {tokens > 0 && !collapsed && <button className="session-cost" title={t("shell.usageTitle")} onClick={() => go("models")}>
            {fmtTokens(tokens)} · {fmtCost(cost)}
          </button>}
        </div>
        {SECTIONS.filter((s) => s.foot).map(render)}
      </div>
    </nav>
  );
}
