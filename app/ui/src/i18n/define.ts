/**
 * Déclare le dictionnaire d'un écran : textes français de référence et traduction anglaise.
 * TypeScript impose à `en` exactement les clés de `fr` ; `fr.ts` et `en.ts` les fusionnent.
 */
export function screen<F extends Record<string, string>>(fr: F, en: { [K in keyof F]: string }): { fr: F; en: { [K in keyof F]: string } } {
  return { fr, en };
}
