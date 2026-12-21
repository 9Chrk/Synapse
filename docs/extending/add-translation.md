# Ajouter un texte traduit (FR / EN)

L'interface lit `profile.app.language` (`fr` par défaut, `en`) ; **Réglages › Apparence › Langue de l'interface** la bascule aussitôt.

1. Ajoute la clé dans le dictionnaire de l'écran, `app/ui/src/i18n/screens/<écran>.ts` (`screen({ … fr }, { … en })`), fusionné dans `fr.ts` / `en.ts`. TypeScript refuse une clé absente ou en trop côté anglais (`Dict`).
2. Dans le composant :

   ```tsx
   const { t } = useT();
   <button aria-label={t("palette.close")}>…</button>
   toast(t("palette.gardened", { n }), "ok");
   ```

3. Variables : `{nom}` dans les deux langues (`i18n.test.tsx` vérifie qu'elles sont identiques).
4. Un nouvel écran : ajoute `nav.<id>` et `nav.<id>.blurb` (et `nav.<id>.tab` s'il a un onglet) ; le test échoue sinon.
5. Raccourci clavier : `modKey()` (`⌘` sur macOS, `Ctrl+` ailleurs) ; exemple de chemin : `pathExample("Documents/cours.pdf")` (`platform.ts`).

```mermaid
flowchart LR
  P[profile.app.language] --> S[store : profile]
  S --> U[useT]
  U --> T["t(clé, variables)"]
  FR[fr.ts] --> T
  EN[en.ts : Dict] --> T
```

## Cas particuliers

- **Libellés en table** (`STATE_LABEL`, `KIND_LABEL`…) : stocke des `Key`, traduis à l'affichage (`t(STATE_LABEL[s])`).
- **Fonction pure** (modèle testé sans React) : paramètre `t: TFn = frT` ; le composant passe son `t`.
- **Pluriels** : deux clés (`…One` / `…Many`).
- **Contenu long** (glossaire, états vides, visite, guide) : un fichier `*.en.ts` à côté du français, même structure, test de parité.
- **Contenu venu du moteur** (noms de presets, questions du questionnaire, raisons renvoyées par Rust) : non traduit côté UI ; marque l'élément `data-i18n-data`.
- **Dates et nombres** : `locale` de `useT()` (`toLocaleString(locale)`), jamais `"fr-FR"` en dur.

`src/i18n/english.test.tsx` bascule l'app en anglais, visite chaque écran, onglet et surface (guide, notifications, palette, visite, questionnaire) et échoue sur tout texte français restant.
