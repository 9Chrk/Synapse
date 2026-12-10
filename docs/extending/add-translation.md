# Ajouter un texte traduit (FR / EN)

L'interface lit `profile.app.language` (`fr` par défaut, `en`) ; **Réglages › Apparence › Langue de l'interface** la bascule aussitôt.

1. Ajoute la clé dans `app/ui/src/i18n/fr.ts` (texte de référence), puis dans `app/ui/src/i18n/en.ts`. TypeScript refuse une clé absente ou en trop dans `en.ts` (`Dict`).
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

Écrans pas encore migrés : leurs textes restent en français (tâche T-025 du plan).
