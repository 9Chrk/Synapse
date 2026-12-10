import { createContext, useContext, useEffect, useMemo } from "react";
import type { Page, Section } from "../nav";
import { en } from "./en";
import { fr } from "./fr";

/** Clé de traduction (celles du dictionnaire français de référence). */
export type Key = keyof typeof fr;
/** Dictionnaire complet d'une langue. */
export type Dict = Record<Key, string>;
/** Fonction de traduction passée aux helpers hors composant (`useT().t`). */
export type TFn = (key: Key, vars?: Record<string, string | number>) => string;
/** Langues de l'interface (`profile.app.language`). */
export type Lang = "fr" | "en";

export const DICTS: Record<Lang, Dict> = { fr, en };

/** Langue de l'interface depuis la valeur du profil (tout sauf `en` ⇒ français). */
export function langOf(value: string | undefined | null): Lang {
  return value === "en" ? "en" : "fr";
}

/** Locale `Intl` d'une langue (dates, nombres). */
export function localeOf(lang: Lang): string {
  return lang === "en" ? "en-US" : "fr-FR";
}

/** Traduit `key` et remplace les variables `{nom}` ; repli sur le français puis sur la clé. */
export function translate(lang: Lang, key: Key, vars: Record<string, string | number> = {}): string {
  const raw = DICTS[lang][key] ?? fr[key] ?? key;
  return raw.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

/** Traduction française par défaut des helpers purs (tests, appels hors interface). */
export const frT: TFn = (key, vars) => translate("fr", key, vars);

/** Clé dynamique de navigation (`nav.<id>`, `nav.<id>.blurb`, `section.<id>`), si elle existe. */
function dynKey(key: string): Key | null {
  return key in fr ? (key as Key) : null;
}

/** Libellés traduits d'un écran et d'une section ; repli sur les textes de `nav.ts`. */
export function navText(lang: Lang) {
  /** Traduit une clé dynamique ou renvoie le texte de repli. */
  const pick = (key: string, fallback: string) => {
    const k = dynKey(key);
    return k ? translate(lang, k) : fallback;
  };
  return {
    page: (p: Page) => pick(`nav.${p.id}`, p.label),
    blurb: (p: Page) => pick(`nav.${p.id}.blurb`, p.blurb),
    tab: (p: Page) => (p.tab ? pick(`nav.${p.id}.tab`, p.tab) : pick(`nav.${p.id}`, p.label)),
    section: (s: Section) => (s.label ? pick(`section.${s.id}`, s.label) : ""),
  };
}

/** Langue courante, fournie par `SyProvider` depuis le profil ; français hors fournisseur (tests, écrans isolés). */
export const LangContext = createContext<Lang>("fr");

/** Hook de traduction : langue du profil chargé, `t()`, libellés de navigation ; pose `<html lang>`. */
export function useT() {
  const lang = useContext(LangContext);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return useMemo(() => ({ lang, locale: localeOf(lang), t: (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars), ...navText(lang) }), [lang]);
}
