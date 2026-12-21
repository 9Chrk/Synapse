import { useEffect, useRef, type RefObject } from "react";

/** Éléments focalisables au clavier dans un conteneur (hors éléments désactivés ou masqués). */
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** Liste ordonnée des éléments focalisables visibles de `root`. */
export function focusables(root: HTMLElement): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.closest('[inert], [hidden], [aria-hidden="true"]'));
}

interface Options {
  /** Piège actif (dialogue ouvert). */
  active: boolean;
  /** Appelé sur Échap ; absent : Échap n'est pas intercepté. */
  onEscape?: () => void;
  /** Ne déplace pas le focus à l'ouverture (le composant le gère lui-même, ex. champ de recherche). */
  keepInitialFocus?: boolean;
}

/**
 * Piège de focus d'un dialogue (WCAG 2.4.3, 2.1.2) : Tab et Maj+Tab bouclent dans `ref`,
 * Échap appelle `onEscape`, et le focus revient à l'élément déclencheur à la fermeture.
 */
export function useFocusTrap(ref: RefObject<HTMLElement | null>, { active, onEscape, keepInitialFocus = false }: Options) {
  const close = useRef(onEscape);
  close.current = onEscape;
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!keepInitialFocus && !root.contains(document.activeElement)) {
      (focusables(root)[0] ?? root).focus();
    }
    /** Boucle Tab / Maj+Tab et ferme sur Échap. */
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && close.current) {
        e.preventDefault();
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables(root);
      if (items.length === 0) {
        e.preventDefault();
        root.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (e.shiftKey && (current === first || !root.contains(current))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (current === last || !root.contains(current))) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      if (opener && document.contains(opener)) opener.focus();
    };
  }, [ref, active, keepInitialFocus]);
}
