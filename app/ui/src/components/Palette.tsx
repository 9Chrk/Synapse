import { useEffect, useMemo, useRef, useState } from "react";
import { PAGES, SECTIONS, type ScreenId } from "../nav";
import type { SearchHit } from "../ipc/api";
import { useSy } from "../store";
import { tourUi } from "../features/tour/steps";
import { Icon, type IconName } from "./Icon";
import { useT } from "../i18n";
import { modKey } from "../platform";

interface Item {
  id: string;
  label: string;
  icon: IconName;
  group: string;
  where?: string;
  run: () => unknown;
}


/** Recherche ⌘/Ctrl+K : écrans, actions et recherche rapide de notes en direct. */
export function Palette({
  onClose,
  go,
  initialQuery = "",
  liquidGlass = false,
  setLiquidGlass,
}: {
  onClose: () => void;
  go: (s: ScreenId) => void;
  /** Filtre initial (ex. « Raccourcis » ouvert par la touche `?`). */
  initialQuery?: string;
  liquidGlass?: boolean;
  setLiquidGlass?: (v: boolean) => void;
}) {
  const { b, globalPaused, refresh, toast, status, startTour } = useSy();
  const [q, setQ] = useState(initialQuery);
  const L = useT();
  const MOD = modKey();
  const [sel, setSel] = useState(0);
  const [noteHits, setNoteHits] = useState<SearchHit[]>([]);
  const prevFocus = useRef<HTMLElement | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Sauvegarde et restaure le focus à la fermeture.
  useEffect(() => {
    prevFocus.current = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      prevFocus.current?.focus?.();
    };
  }, []);

  // Recherche de notes en direct (débouncée à 200 ms) dès 2 caractères.
  useEffect(() => {
    const trimmed = q.trim();
    if (!b || trimmed.length < 2) {
      setNoteHits([]);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      b.searchNotes(trimmed, undefined, 6)
        .then((hits) => {
          if (alive) setNoteHits(hits);
        })
        .catch(() => {
          if (alive) setNoteHits([]);
        });
    }, 200);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [b, q]);

  const items = useMemo(() => {
    const sectionOf = (id: string) => {
      const sec = SECTIONS.find((x) => x.pages.some((p) => p.id === id));
      return sec ? L.section(sec) : "";
    };
    const base: Item[] = [
      ...PAGES.map((p) => ({
        id: `page-${p.id}`,
        label: L.page(p),
        icon: p.icon,
        group: L.t("palette.group.goto"),
        where: [sectionOf(p.id), p.key ? `${MOD}${p.key}` : ""].filter(Boolean).join(" · "),
        run: () => go(p.id),
      })),
      ...(setLiquidGlass
        ? [
            {
              id: "act-liquid-glass",
              label: L.t(liquidGlass ? "palette.liquidOff" : "palette.liquidOn"),
              icon: "settings" as IconName,
              group: L.t("palette.group.actions"),
              where: L.t("palette.appearance"),
              run: () => setLiquidGlass(!liquidGlass),
            },
          ]
        : []),
      {
        id: "act-pause",
        label: L.t(globalPaused ? "palette.resumeAll" : "palette.pauseAll"),
        icon: globalPaused ? "play" : "pause",
        group: L.t("palette.group.actions"),
        run: () => b?.setPause({ scope: "global" }, !globalPaused),
      },
      {
        id: "act-undo-1h",
        label: L.t("palette.undoHour"),
        icon: "history",
        group: L.t("palette.group.actions"),
        where: L.t("palette.history"),
        run: async () => {
          const r = await b!.undoHours(1);
          const { undoFeedback } = await import("../features/history/model");
          const fb = undoFeedback(r, L.t);
          toast(fb.text, fb.level);
        },
      },
      { id: "act-tour", label: tourUi(L.lang).restart, icon: "onboarding", group: L.t("palette.group.actions"), run: startTour },
      { id: "act-refresh", label: L.t("palette.refresh"), icon: "refresh", group: L.t("palette.group.actions"), run: refresh },
      { id: "kb-palette", label: L.t("palette.kb.palette"), where: `${MOD}K`, icon: "search", group: L.t("palette.group.globalKeys"), run: () => {} },
      { id: "kb-help", label: L.t("palette.kb.help"), where: L.t("palette.key", { key: "?" }), icon: "search", group: L.t("palette.group.globalKeys"), run: () => {} },
      { id: "kb-side", label: L.t("palette.kb.side"), where: `${MOD}B`, icon: "home", group: L.t("palette.group.globalKeys"), run: () => {} },
      { id: "kb-notif", label: L.t("palette.kb.notif"), where: `${MOD}⇧N`, icon: "history", group: L.t("palette.group.globalKeys"), run: () => {} },
      { id: "kb-pause", label: L.t("palette.kb.pause"), where: `${MOD}⇧P`, icon: "pause", group: L.t("palette.group.globalKeys"), run: () => b?.setPause({ scope: "global" }, !globalPaused) },
      { id: "kb-close", label: L.t("palette.kb.close"), where: L.t("palette.kb.escape"), icon: "search", group: L.t("palette.group.globalKeys"), run: () => {} },
      { id: "rev-nav", label: L.t("palette.rev.nav"), where: L.t("palette.key", { key: "J / K" }), icon: "review", group: L.t("palette.group.reviewKeys"), run: () => go("review") },
      { id: "rev-approve", label: L.t("palette.rev.approve"), where: L.t("palette.key", { key: "A" }), icon: "review", group: L.t("palette.group.reviewKeys"), run: () => go("review") },
      { id: "rev-edit", label: L.t("palette.rev.edit"), where: L.t("palette.key", { key: "E" }), icon: "review", group: L.t("palette.group.reviewKeys"), run: () => go("review") },
      { id: "rev-inbox", label: L.t("palette.rev.inbox"), where: L.t("palette.key", { key: "I" }), icon: "review", group: L.t("palette.group.reviewKeys"), run: () => go("review") },
      { id: "rev-reject", label: L.t("palette.rev.reject"), where: L.t("palette.key", { key: "R" }), icon: "review", group: L.t("palette.group.reviewKeys"), run: () => go("review") },
      { id: "rev-undo", label: L.t("palette.rev.undo"), where: L.t("palette.key", { key: "U" }), icon: "history", group: L.t("palette.group.reviewKeys"), run: () => go("review") },
      ...(status?.vaults ?? []).map(([id]) => ({
        id: `vault-garden-${id}`,
        label: L.t("palette.garden", { vault: id }),
        icon: "vaults" as IconName,
        group: L.t("palette.group.vaults"),
        run: async () => toast(L.t("palette.gardened", { n: await b!.garden(id) }), "ok"),
      })),
    ];
    const n = q.trim().toLowerCase();
    const filtered = n ? base.filter((i) => `${i.label} ${i.where ?? ""} ${i.group}`.toLowerCase().includes(n)) : base;
    const notes: Item[] = noteHits.map((h) => ({
      id: `note-${h.vault}-${h.path}`,
      label: h.title || h.path.split("/").pop() || h.path,
      icon: "search",
      group: L.t("palette.group.notes"),
      where: `${h.vault} · ${h.path}`,
      run: () => {
        b?.openNote(h.vault, h.path)
          .then(() => toast(L.t("palette.openedInObsidian", { title: h.title || h.path }), "ok"))
          .catch((e) => toast(String(e), "error"));
      },
    }));
    return [...notes, ...filtered];
  }, [q, b, globalPaused, go, refresh, toast, status, startTour, noteHits, liquidGlass, setLiquidGlass, L, MOD]);

  const activeIdx = Math.min(sel, Math.max(items.length - 1, 0));

  const run = (i: number) => {
    items[i]?.run();
    onClose();
  };

  let lastGroup = "";
  return (
    <div className="palette-backdrop" onClick={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label={L.t("palette.label")}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "Tab") {
            // Piège le focus dans la palette.
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
      >
        <div className="palette-input">
          <Icon name="search" size={17} className="glyph" />
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-autocomplete="list"
            placeholder={L.t("palette.placeholder")}
            value={q}
            aria-activedescendant={items.length > 0 ? `pal-${activeIdx}` : undefined}
            onChange={(e) => {
              setQ(e.target.value);
              setSel(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setSel((s) => Math.min(s + 1, items.length - 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setSel((s) => Math.max(s - 1, 0));
              } else if (e.key === "Enter" && items.length > 0) {
                e.preventDefault();
                run(activeIdx);
              }
            }}
          />
          <span className="kbd">esc</span>
        </div>
        <ul id="pal-list" role="listbox">
          {items.map((it, i) => {
            const head = it.group !== lastGroup ? it.group : null;
            lastGroup = it.group;
            return [
              head && (
                <li key={`g-${head}`} className="group" role="presentation">
                  {head}
                </li>
              ),
              <li
                key={it.id}
                id={`pal-${i}`}
                role="option"
                aria-selected={i === activeIdx}
                className={`item ${i === activeIdx ? "sel" : ""}`}
                onMouseEnter={() => setSel(i)}
                onClick={() => run(i)}
              >
                <Icon name={it.icon} size={16} className="glyph" />
                {it.label}
                {it.where && <span className="where">{it.where}</span>}
              </li>,
            ];
          })}
          {items.length === 0 && <li className="item muted">{L.t("palette.empty")}</li>}
        </ul>
        <footer className="palette-foot" aria-hidden="true">
          <span><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> {L.t("palette.navigate")}</span>
          <span><kbd className="kbd">↵</kbd> {L.t("palette.open")}</span>
          <span><kbd className="kbd">esc</kbd> {L.t("palette.close")}</span>
        </footer>
      </div>
    </div>
  );
}
