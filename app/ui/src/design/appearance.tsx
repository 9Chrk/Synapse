import { createContext, useContext, useLayoutEffect, type ReactNode } from "react";
import { readPref, usePref } from "../components/collapse";

export type Theme = "dark" | "light";
const DEFAULTS = { theme: "dark" as Theme, grain: 30, dither: 80 };
type Settings = typeof DEFAULTS;

/** Un choix explicite sur ce poste prime sur la valeur initiale du profil. */
export function asciiEnabled(local: unknown, profile?: boolean): boolean {
  return typeof local === "boolean" ? local : profile ?? true;
}

/** Empêche une ancienne préférence invalide de masquer ou saturer l’interface. */
export function normalizeAppearance(value: unknown): Settings {
  const saved = value as Partial<Settings> | null;
  const percent = (n: unknown, fallback: number) =>
    typeof n === "number" && Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : fallback;
  return {
    theme: saved?.theme === "light" ? "light" : "dark",
    grain: percent(saved?.grain, DEFAULTS.grain),
    dither: percent(saved?.dither, DEFAULTS.dither),
  };
}

const KEY = "sy.appearance";
const Appearance = createContext({
  ...DEFAULTS,
  enabled: true,
  update: (_change: Partial<Settings>) => {},
});

/** Applique la préférence avant le premier rendu, sans dépendance au thème système. */
export function initAppearance() {
  document.documentElement.dataset.theme = normalizeAppearance(readPref(KEY, DEFAULTS)).theme;
}

/** Partage les réglages de rendu locaux sans les mêler au profil exportable. */
export function AppearanceProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [saved, save] = usePref(KEY, DEFAULTS);
  const settings = normalizeAppearance(saved);
  const update = (change: Partial<Settings>) => save((prev) => ({ ...normalizeAppearance(prev), ...change }));
  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.style.setProperty("--grain", String(settings.grain / 100));
  }, [settings.theme, settings.grain]);
  return <Appearance.Provider value={{ ...settings, enabled, update }}>{children}</Appearance.Provider>;
}

/** Donne à chaque champ sa densité, son thème et son interrupteur commun. */
export const useAppearance = () => useContext(Appearance);
