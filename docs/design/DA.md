---
status: brouillon            # brouillon | validée — seul le développeur passe à « validée »
projet: Synapse
version: 1
mis_a_jour: 2026-12-11
---

# Direction artistique — Synapse

Toute valeur de ce document a son token dans [`tokens.json`](tokens.json), et inversement. Aucun hex, aucune taille, aucune durée en dur dans le code.

## 1. Intention

| | |
| --- | --- |
| **C’est** | précis · silencieux · futuriste · sobre · premium |
| **Ce n’est pas** | bavard · clinquant · gadget |
| **Public** | le développeur et ses proches : des **débutants** qui veulent que leur mémoire (besoins, préférences, décisions) vive dans un coffre Obsidian, pour qu’un nouvel agent IA sache tout sans qu’on lui réexplique. Ils veulent que ça tourne sans savoir comment. |
| **Émotion visée** | la stupéfaction : « waouh, ça marche, et c’est superbement fait ». On **voit** le travail se faire : quel fichier est ingéré, à quelle étape, ce qui sera écrit où. |
| **Type d’outil** | outil personnel / geek → **sombre par défaut**, clair en option |

Phrase de cap : « Une machine de précision qui travaille en silence, sous tes yeux. »

Conséquences pour l’interface :
- **Montrer, pas expliquer** : l’état du pipeline se lit (étapes, progression, fichier courant) ; le texte se limite à ce qui sert une décision.
- **Débutant d’abord** : une action principale par écran, des mots simples, le jargon (tokens, WritePlan, jail) réservé à l’aide `?` et aux réglages avancés.
- **Le moment clé est la revue** : diff lisible, « Appliquer » / « Refuser » évidents, annulation rassurante.

## 2. Références

| # | Référence | Ce qu’on prend | Ce qu’on rejette | Capture |
| --- | --- | --- | --- | --- |
| 1 | [Linear](https://linear.app) | densité maîtrisée, hiérarchie typographique nette, accent unique et rare, listes rapides | dégradés du site marketing | `refs/linear.png` |
| 2 | [Raycast](https://www.raycast.com) | palette ⌘K, raccourcis visibles, sombre très propre, pilotage clavier | halos animés qui tournent (bannières « Introducing… ») | `refs/raycast.png` |
| 3 | [Vercel · Geist](https://vercel.com/geist/introduction) | quasi-monochrome noir / blanc, Geist Sans + Geist Mono, filets fins, journaux et états lisibles | froideur totale (on garde le fond ASCII et le violet du cerveau) | `refs/vercel-geist.png` |

Écartées : Obsidian (propre mais trop générique et léger), Teenage Engineering (formes géométriques décoratives), Nothing (pas assez abouti pour ici).

Statut des références : ☑ proposées par l’agent · ☑ validées par le développeur (2026-12-11)

## 3. Signature

- **Fond ASCII animé** (`app/ui/src/ascii/`) : conservé, monochrome, discret ; il reflète l’activité (repos, ingestion, erreur) sans jamais gêner la lecture. Coupé par `prefers-reduced-motion`.
- **Cerveau / cortex violet** : seul endroit où l’accent est présent en permanence. Ailleurs, le violet signale (focus, étape active, nouveauté), il ne décore pas.

## 4. Couleurs

### 4.1 Primitives

<!-- palette:start — ne pas modifier sans validation humaine -->
| Échelle | 0 | 50 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 850 | 900 | 950 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `neutral` | #FFFFFF | #F5F5F7 | #EBEBEF | #D9D9DF | #B4B4BD | #8E8E99 | #6B6B76 | #52525B | #3A3A41 | #26262B | #1A1A1E | #121215 | #0A0A0C |
| `accent` (violet signal) | | | | #D6D0FF | #BDB3FF | #A598FF | #8B7CFF | #6A58EB | #5443CC | #40329E | | | |

États : `green` #4ADE80 (sombre) / #15803D (clair) · `amber` #FBBF24 / #A15C07 · `red` #F87171 / #B91C1C.

### 4.2 Tokens sémantiques

| Token | Clair | Sombre | Usage |
| --- | --- | --- | --- |
| `bg` | `neutral.0` | `neutral.950` | fond de page |
| `surface` | `neutral.50` | `neutral.900` | panneaux, cartes, barre latérale |
| `surface-raised` | `neutral.0` | `neutral.850` | menus, modales, palette ⌘K |
| `border` | `neutral.200` | `neutral.800` | filets, séparateurs (décoratifs) |
| `border-strong` | `neutral.500` | `neutral.500` | contour des champs et contrôles (≥ 3:1) |
| `border-hover` | `neutral.300` | `neutral.700` | filet au survol, contour des touches clavier |
| `text` | `neutral.900` | `neutral.50` | texte principal |
| `text-muted` | `neutral.600` | `neutral.400` | texte secondaire, métadonnées |
| `primary` | `neutral.900` | `neutral.50` | bouton d’action principale (monochrome) |
| `primary-hover` | `neutral.700` | `neutral.200` | survol du bouton principal |
| `primary-fg` | `neutral.0` | `neutral.950` | texte sur `primary` |
| `accent` | `accent.600` | `accent.400` | signal : étape active, nouveauté, lien actif, cerveau |
| `accent-fg` | `neutral.0` | `neutral.950` | texte sur `accent` |
| `focus` | `accent.600` | `accent.300` | anneau de focus clavier |
| `success` / `warning` / `danger` | `green.700` / `amber.700` / `red.700` | `green.400` / `amber.400` / `red.400` | états |
<!-- palette:end -->

Répartition : **≈ 85 % neutres · ≈ 10 % texte et filets · ≤ 5 % accent et états.** L’action principale est **monochrome** (`primary`), comme chez Vercel et Linear ; le violet n’est jamais un fond de bouton.

### 4.3 Thèmes

| Thème | Retenu | Justification |
| --- | --- | --- |
| Sombre | oui, **par défaut** | outil personnel, geek ; le fond ASCII et le cerveau y prennent tout leur sens |
| Clair | oui, en option | lisibilité en plein jour ; mêmes tokens, aucune règle propre |

### 4.4 Contrastes (WCAG 2.2, mesurés par `contrast.py`)

Seuils : texte ≥ 4,5:1 · composants ≥ 3:1. 36 paires sur 36 passent.

**theme.dark**

| Premier plan | Fond | Ratio | Seuil | |
|---|---|---|---|---|
| `text` | `bg` | 18.17:1 | 4.5:1 | ✅ |
| `text` | `surface` | 17.17:1 | 4.5:1 | ✅ |
| `text` | `surface-raised` | 15.93:1 | 4.5:1 | ✅ |
| `text-muted` | `bg` | 6.10:1 | 4.5:1 | ✅ |
| `text-muted` | `surface` | 5.77:1 | 4.5:1 | ✅ |
| `accent-fg` | `accent` | 8.04:1 | 4.5:1 | ✅ |
| `accent` | `bg` | 8.04:1 | 3.0:1 | ✅ |
| `focus` | `bg` | 10.41:1 | 3.0:1 | ✅ |
| `danger` | `bg` | 7.15:1 | 3.0:1 | ✅ |
| `success` | `bg` | 11.35:1 | 3.0:1 | ✅ |
| `warning` | `bg` | 11.85:1 | 3.0:1 | ✅ |
| `text-muted` | `surface-raised` | 5.35:1 | 4.5:1 | ✅ |
| `border-strong` | `bg` | 3.76:1 | 3.0:1 | ✅ |
| `border-strong` | `surface` | 3.55:1 | 3.0:1 | ✅ |
| `primary-fg` | `primary` | 18.17:1 | 4.5:1 | ✅ |
| `primary-fg` | `primary-hover` | 14.07:1 | 4.5:1 | ✅ |
| `accent` | `surface` | 7.60:1 | 3.0:1 | ✅ |
| `danger` | `surface` | 6.76:1 | 3.0:1 | ✅ |

**theme.light**

| Premier plan | Fond | Ratio | Seuil | |
|---|---|---|---|---|
| `text` | `bg` | 18.70:1 | 4.5:1 | ✅ |
| `text` | `surface` | 17.17:1 | 4.5:1 | ✅ |
| `text` | `surface-raised` | 18.70:1 | 4.5:1 | ✅ |
| `text-muted` | `bg` | 7.73:1 | 4.5:1 | ✅ |
| `text-muted` | `surface` | 7.10:1 | 4.5:1 | ✅ |
| `accent-fg` | `accent` | 4.99:1 | 4.5:1 | ✅ |
| `accent` | `bg` | 4.99:1 | 3.0:1 | ✅ |
| `focus` | `bg` | 4.99:1 | 3.0:1 | ✅ |
| `danger` | `bg` | 6.47:1 | 3.0:1 | ✅ |
| `success` | `bg` | 5.02:1 | 3.0:1 | ✅ |
| `warning` | `bg` | 5.19:1 | 3.0:1 | ✅ |
| `text-muted` | `surface-raised` | 7.73:1 | 4.5:1 | ✅ |
| `border-strong` | `bg` | 5.26:1 | 3.0:1 | ✅ |
| `border-strong` | `surface` | 4.83:1 | 3.0:1 | ✅ |
| `primary-fg` | `primary` | 18.70:1 | 4.5:1 | ✅ |
| `primary-fg` | `primary-hover` | 11.28:1 | 4.5:1 | ✅ |
| `accent` | `surface` | 4.58:1 | 3.0:1 | ✅ |
| `danger` | `surface` | 5.94:1 | 3.0:1 | ✅ |

Toutes les paires passent.

## 5. Typographie

| Rôle | Famille | Pourquoi | Source / licence |
| --- | --- | --- | --- |
| Texte d’interface | **Geist** (Sans) | nette, technique sans être froide, chiffres réguliers, accents français complets ; référence Vercel retenue | paquet npm `geist`, SIL OFL 1.1, **auto-hébergée** (CSP stricte, aucun CDN) |
| Données, chemins, journaux, fond ASCII | **Geist Mono** | même dessin que Geist : le mono s’intègre au lieu de jurer ; signature « machine » | même paquet, OFL |

Échelle (px) : `xs` 12 · `sm` 13 · `base` 14 · `md` 15 · `lg` 17 · `xl` 20 · `2xl` 28 · `3xl` 40. **Plancher : 12 px**, réservé aux libellés mono et métadonnées ; tout texte à lire fait au moins 14 px.
Graisses : 400 texte, 500 libellés et boutons, 600 titres. Jamais de 700+ sauf le chiffre clé d’un écran.
Interlignage : 1.5 texte courant, 1.25 titres, 1.4 mono. Chiffres : `font-variant-numeric: tabular-nums` pour compteurs, tokens, tailles, heures.
Titres : `2xl` / 600, approche -0,02em. Corps : `base` (14 px) ; `md` (15 px) pour les textes d’aide.

## 6. Espacements, grille et mise en page

- Base **4 px** (`space.unit`) ; paliers utilisés : 4, 8, 12, 16, 24, 32, 48, 64.
- Structure : barre latérale fixe (264 px) + contenu ; contenu lisible limité à 960 px, tableaux et revue jusqu’à 1280 px.
- Fenêtre minimale 960 × 600 ; en dessous de 1100 px de large, la barre latérale se replie en icônes (56 px).
- Alignement à gauche ; rien de centré hors états vides et onboarding.

### Barre latérale

De haut en bas, séparée par des filets 1 px `border` :
1. **Sélecteur de coffre** : `Synapse / <coffre>` + chevron, hauteur 40 px, contour `border` (`border-hover` au survol) ; ouvre la liste des coffres.
2. **Navigation** : icône 18 px + libellé `base` 500 + à droite un compteur (pastille mono `xs`, seulement s’il est non nul : file, revue) puis la touche de raccourci (`kbd`). Hauteur 36 px, actif = fond `surface-raised` + texte `text`.
3. **Section « Coffres »** : titre en petites capitales `xs` 600 `text-muted` + bouton icône `+` (ajout rapide d’un coffre) ; chaque coffre = icône dossier + nom + nombre de notes en mono `text-muted`.
4. **Pied** (collé en bas) : « Réglages » comme entrée de navigation normale (icône engrenage + `⌘,`), pas comme un titre de section.

## 7. Formes et profondeur

- Rayons : `xs` 4 (badges) · `sm` 6 (champs, boutons) · `md` 8 (panneaux, cartes) · `lg` 12 (modales, palette) · `pill` (pastilles d’état).
- Profondeur par **surfaces et filets 1 px** (`border`), pas par ombres. Une seule ombre : `shadow.overlay`, pour ce qui flotte (menu, modale, palette).
- Aucun flou d’arrière-plan, aucun verre, aucun reflet, aucune lueur.

## 8. Iconographie et illustration

- Jeu **maison** existant (`components/Icon.tsx`) : grille 20 × 20, trait 1,5 px, bouts ronds, rendu 16 px (18 px dans la barre latérale). Duoton rempli à l’état actif seulement.
- Couleur : `text-muted` au repos, `text` au survol, `accent` seulement pour l’entrée active de la navigation.
- Pas d’illustration : les états vides montrent une icône, une phrase, une action. Pas d’emoji dans l’interface.

## 9. Motion

| Durée | Token | Usage |
| --- | --- | --- |
| 80 ms | `instant` | survol, pression |
| 140 ms | `fast` | apparition d’un menu, bascule |
| 220 ms | `base` | changement d’écran, ouverture de panneau |
| 420 ms | `slow` | entrée du tableau de bord, transitions du pipeline |

Courbes : `standard` (mouvements), `enter` (apparitions), `exit` (disparitions, plus courtes).
### Micro-interactions : y penser à chaque fois

Chaque élément interactif a **une** micro-interaction définie (ou « aucune », écrit explicitement). Petite, rapide, porteuse de sens ; jamais deux à la fois sur le même élément.

| Élément | Déclencheur | Animation | Durée / courbe |
| --- | --- | --- | --- |
| Engrenage (Réglages) | survol | rotation de 60° | `base` / `standard` |
| `+` (ajouter un coffre, une règle…) | survol | rotation de 90° | `base` / `standard` |
| Flèche de téléchargement (Déposer) | survol | petit rebond de 2 px vers le bas | `slow` |
| Flèche de téléchargement | envoi en cours | boucle : la flèche tombe et disparaît | 1,1 s, boucle tant que ça dure |
| Flèche `→` du bouton principal | survol | glisse de 3 px | `base` |
| Coche (succès) | apparition | se trace (`stroke-dashoffset`) | `slow` / `enter` |
| Chevron (menus) | ouverture | rotation de 180° | `fast` |
| Loupe (Recherche) | survol | agrandissement 108 % | `fast` |
| Compteurs (tokens, notes, file) | changement de valeur | défilement des chiffres (`components/Count.tsx`) | `base` |
| Étape du pipeline | passage à « faite » | la barre se remplit, puis la coche se trace | `slow` |
| Ligne de revue appliquée | succès | se replie vers le haut et disparaît | `base` / `exit` |
| Zone de dépôt | fichier glissé au-dessus | filet `accent` en tirets qui défile lentement | 1,5 s, boucle tant que survolé |
| Bouton | pression | échelle 98 % | `instant` |

Règle : l’icône bouge, pas le bloc entier ; amplitude ≤ 3 px ou ≤ 90° ; tout est coupé par `prefers-reduced-motion`.

Chorégraphie : on anime **l’état du travail** (étape qui avance, fichier qui passe d’une colonne à l’autre, compteur qui défile), jamais la décoration. Pas d’animation en boucle hors fond ASCII et indicateur d’activité.
`prefers-reduced-motion` : durées ramenées à 0, fond ASCII figé, compteurs affichés directement.

## 10. Composants et états

| Composant | Défaut | Survol | Focus clavier | Actif / pressé | Désactivé | Chargement | Erreur |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Bouton principal | fond `primary`, texte `primary-fg`, hauteur 36 px, icône d’action à droite (→) ou à gauche (dépôt) | fond `primary-hover` + **double filet** (anneau 1 px `border-hover` décalé de 3 px) + l’icône glisse de 3 px | anneau 2 px `focus`, décalage 2 px | translation 0,5 px | opacité 40 % (reste plein), curseur interdit | libellé conservé + indicateur 3 points | — |
| Bouton secondaire | fond transparent, filet `border-strong`, texte `text` | fond `surface-raised`, filet `text-muted` | idem | idem | idem | idem | — |
| Bouton danger | texte `danger`, filet `border-strong` | fond `danger` à 10 % | idem | idem | idem | idem | — |
| Champ | fond `bg`, filet `border-strong` | filet `text-muted` | anneau `focus` | — | opacité 40 % | — | filet `danger` + message sous le champ |
| Ligne de liste / tableau | fond transparent | fond `surface` | anneau `focus` interne | barre 2 px `accent` à gauche | — | squelette `surface` | icône `danger` + raison |
| Pastille d’état | texte `text-muted` + point 6 px de couleur d’état, sans fond ni contour | — | — | — | — | point qui pulse (`slow`) | point `danger` |
| Étape du pipeline | à venir : numéro et libellé `text-muted`, **aucune barre** | — | — | **active : numéro + % en `accent`, barre de progression 2 px `accent` sur piste `border`** ; faite : coche `success` + barre pleine `text-muted` | — | — | `danger` + action « réessayer » |
| Diff de revue | Geist Mono `sm`, gouttière numéros de ligne `text-muted`, colonne de signe | — | — | ajout : barre 2 px `success` à gauche + signe `+` `success`, texte `text` ; contexte : `text-muted` ; **jamais de fond teinté** | — | — | — |

Réussite d’une action principale : le bouton se transforme brièvement en « Appliqué » avec une coche `success` qui se trace, puis revient (1,2 s).

États d’écran : chaque écran a un **vide expliqué** (`help/empty.ts`), un **chargement** (squelette, jamais de spinner plein écran), une **erreur** (cause + action).

## 11. Voix et microcopy

- **Tutoiement**, phrases courtes, verbes d’action (« Déposer », « Appliquer », « Annuler l’écriture »).
- On dit ce qui se passe et ce que l’utilisateur peut faire, rien de plus. Pas d’exclamation, pas d’humour, pas d’emoji.
- Erreur type : « Impossible de lire `rapport.pdf` : fichier protégé. Retire le mot de passe puis redépose-le. »
- Succès type : « 3 notes écrites dans Travail. » (+ lien « Annuler »).
- Le jargon technique va dans l’aide `?`, jamais dans un titre.

## 12. Compréhension implicite de chaque page

Chaque écran répond sans texte d’explication à : **où suis-je** (titre `2xl`), **que se passe-t-il** (état ou chiffre clé), **que puis-je faire** (une seule action `primary`). Le reste est secondaire et le paraît.

## 13. Anti-patterns interdits (projet)

- Mode **Liquid Glass** : retiré (décision du 2026-12-11), avec son grain.
- **Lueur qui suit le pointeur** (`components/spotlight.ts`) : retirée, contraire à « pas de halos ni de lueurs ».
- Violet en fond de bouton, en dégradé ou sur de grandes surfaces.
- Spinner plein écran, toasts empilés au-delà de 3, badges partout, pastilles à fond teinté.
- Point ou puce décoratif sans information (ex. point violet sur l’entrée active : le fond `surface-raised` suffit).
- Bascule de thème au même poids qu’une action : c’est une icône discrète ou un réglage.
- Textes d’explication en tête d’écran (l’aide est derrière `?`).
- Valeurs en dur (hex, px, ms) hors `tokens.css` généré depuis `tokens.json`.
- Héritage des goûts globaux : halos animés, formes géométriques décoratives, gloss, pages surchargées, Inter par défaut, emojis en icônes.

## 14. Définition de terminé visuelle

- [ ] Toutes les couleurs, tailles, rayons, ombres et durées viennent des tokens.
- [ ] Sombre et clair vérifiés ; `contrast.py --tokens` vert.
- [ ] Clavier complet, focus visible partout, `prefers-reduced-motion` respecté.
- [ ] États vide / chargement / erreur présents sur chaque écran.
- [ ] Captures `docs/screenshots/<page>-<etat>.png` régénérées (`just captures`).

## 15. Historique

| Date | Version | Changement |
| --- | --- | --- |
| 2026-12-11 | 1.2 | Barre latérale détaillée (sélecteur de coffre, compteurs, section Coffres avec ajout rapide, Réglages en pied), catalogue de micro-interactions, texte agrandi (corps 14 px, plancher 12 px), bouton principal plus affirmé (double filet, icône animée, état « Appliqué »). |
| 2026-12-11 | 1.1 | Revue critique externe : tokens `primary-hover` et `border-hover`, matrice d’états titrée, pipeline (coche / progression / rien), diff à gouttière, point décoratif retiré, bascule de thème discrète. |
| 2026-12-11 | 1 | Création : intention, références (Linear, Raycast, Vercel Geist), palette, Geist + Geist Mono, retrait Liquid Glass et lueur du pointeur. |
