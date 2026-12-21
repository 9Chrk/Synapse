import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GLOSSARY } from "../help/glossary";
import { GLOSSARY_EN } from "../help/glossary.en";
import { useT } from "../i18n";
import "./help.css";

/** Petite bulle d'aide « ? » : s'ouvre au clic et au focus clavier, se ferme sur Échap ou clic dehors. */
export function Help({ term }: { term: string }) {
  const { t, lang } = useT();
  const entry = (lang === "en" ? GLOSSARY_EN[term] : undefined) ?? GLOSSARY[term];
  const id = useId();
  const [open, setOpen] = useState(false);

  const root = useRef<HTMLSpanElement>(null);
  const pop = useRef<HTMLSpanElement>(null);
  const byFocus = useRef(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node) && !pop.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  // Suit le bouton pendant un défilement, y compris dans une carte imbriquée.
  useLayoutEffect(() => {
    const source = root.current, bubble = pop.current;
    if (!open || !source || !bubble) return;
    const tokens = getComputedStyle(document.documentElement);
    const gap = parseFloat(tokens.getPropertyValue("--space-2")) || 0;
    const inset = parseFloat(tokens.getPropertyValue("--space-3")) || 0;
    /** Place la définition du côté où elle tient et préserve le bord de la fenêtre. */
    function position() {
      const r = source!.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = bubble!;
      const below = r.bottom + gap;
      const top = below + height <= innerHeight - inset ? below : r.top - gap - height;
      bubble!.style.left = Math.max(inset, Math.min(r.left, innerWidth - width - inset)) + "px";
      bubble!.style.top = Math.max(inset, Math.min(top, innerHeight - height - inset)) + "px";
    }
    position();
    window.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  }, [open, entry]);

  if (!entry) return null;
  return (
    <span className="help" ref={root}>
      <button
        type="button"
        className="help-btn"
        aria-label={t("common.helpFor", { label: entry.label })}
        aria-expanded={open}
        aria-describedby={open ? id : undefined}
        onFocus={() => {
          byFocus.current = !open;
          setOpen(true);
        }}
        onBlur={() => { byFocus.current = false; setOpen(false); }}
        onClick={() => {
          if (byFocus.current) byFocus.current = false;
          else setOpen((o) => !o);
        }}
      >
        ?
      </button>
      {open && createPortal(
        <span ref={pop} id={id} role="tooltip" className="help-pop" onMouseDown={(e) => e.preventDefault()}>
          <b>{entry.label}</b>
          <span>{entry.text}</span>
        </span>, document.body,
      )}
    </span>
  );
}
