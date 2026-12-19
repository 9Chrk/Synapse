# Ajouter un écran

1. `app/ui/src/features/<nom>/<Nom>.tsx` : le composant (un dossier = un écran).
2. `app/ui/src/nav.ts` : une entrée `Page` dans la bonne **section** de `SECTIONS` (libellé, glyphe mono, phrase `blurb`, raccourci ⌘ facultatif, `hidden` si l'écran n'apparaît pas au menu). Le titre, la navigation et la palette ⌘K en découlent. **Une fonction = un seul écran** : si elle existe déjà ailleurs, y renvoyer (`go("…")`) au lieu de la dupliquer.
   Utiliser les composants de `app/ui/src/components/` et les feuilles importées depuis `design/app.css`. Ranger les styles propres à l’écran dans `features/<nom>/<nom>.css`. Les couleurs, dimensions et durées proviennent de `docs/design/tokens.json`. Exécuter `node scripts/design-tokens.mjs` après toute modification de cette source. Respecter `prefers-reduced-motion`.
3. Données : une commande dans `app/src-tauri/src/lib.rs` (`#[tauri::command]`, **mince** : un appel à `Engine`) + `generate_handler!`.
4. `app/ui/src/ipc/api.ts` : méthode du `Backend` + `tauriBackend` ; `app/ui/src/ipc/mock.ts` : version simulée.
5. Type partagé nouveau ? Le définir dans `sy-types` avec `cfg_attr(feature = "ts", …)` puis `just gen-bindings`.
6. Logique pure → fichier `.ts` + test vitest.

**Vérifications** — Exécuter `npm --prefix app/ui test`, `npm --prefix app/ui run build` et `just lint`. Ajouter la destination au parcours de `scripts/audit-ui.mjs`, puis contrôler `just audit-ui --screenshots` et `just audit-ui --stress --macos`. Pour une inspection ponctuelle, `just ui` lance le backend simulé.

**Checklist sécurité**
- [ ] Aucun `dangerouslySetInnerHTML` / `innerHTML` / `eval` ; contenu de document affiché en texte.
- [ ] Aucune URL distante (CSP).
- [ ] Aucune commande qui renverrait un secret.

**Checklist accessibilité** (vérifiée par `src/a11y.test.tsx` sur chaque écran du menu)
- [ ] Chaque bouton-icône a un `aria-label` (ou un `title`), chaque champ une étiquette (`<label htmlFor>`, `aria-label`).
- [ ] Une modale ou un tiroir utilise `useFocusTrap` (`components/useFocusTrap.ts`) : Tab y reste, Échap ferme, le focus revient au déclencheur.
- [ ] Jamais `outline: none` sans remplacement visible (`:focus-visible`, `:focus-within`).
- [ ] Couleurs : uniquement les jetons de `tokens.css`, dont les contrastes AA sont testés (`design/contrast.test.ts`).
- [ ] Un raccourci clavier nouveau ? L'ajouter au groupe « Raccourcis » de la Palette (touche `?`).
- [ ] Vérifier les listes déroulantes dans la largeur de colonne réellement disponible. L'option sélectionnée peut être coupée alors que le contrôle tient dans la fenêtre.
- [ ] Rejouer les interactions avec `just audit-ui --journeys --screenshots`. Pour un canevas, contrôler aussi le clavier, les libellés en anglais et le repli sans accélération graphique.
