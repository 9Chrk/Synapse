---
status: brouillon            # brouillon | validée — seul le développeur passe à « validée »
projet: Synapse
version: 1
mis_a_jour: 2026-12-11
---

# Direction artistique — Synapse

Toute valeur de ce document a son token dans [`tokens.json`](tokens.json), et inversement. Aucun hex, aucune taille, aucune durée en dur dans le code.

La maquette illustre l’organisation des écrans. L’identité de Synapse reste celle de l’emblème mauve à facettes de `app/src-tauri/icons/source/` et de `app/ui/src/brand/Logo.tsx`. Les icônes de l’application, le favicon et la barre des menus conservent leurs déclinaisons d’origine.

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
| 4 | [Ask](https://www.thisisask.com/) | **identité ASCII / dither maîtrisée** : l’interface flotte dans des champs tramés de points fins qui s’estompent ; carte « Needs your OK » (question, tableau clé / valeur, Refuser + action) ; réglage pour doser ou couper la trame ; aucun raccourci affiché dans la barre latérale | rien de notable ; on ne copie pas son noir chaud (palette validée) | `refs/ask-1.png`, `ask-2.png`, `ask-3.png` |

Écartées : Obsidian (propre mais trop générique et léger), Teenage Engineering (formes géométriques décoratives), Nothing (pas assez abouti pour ici).

Statut des références : ☑ proposées par l’agent · ☑ validées par le développeur (2026-12-11)

## 3. Signature : l’identité ASCII

Synapse **ose** une identité forte, mais contrôlée : la trame ASCII. C’est elle qui rend l’app reconnaissable ; tout le reste (surfaces, typo, boutons) reste sobre pour la laisser respirer.

- **Fond ASCII animé** (`app/ui/src/ascii/`) : conservé, monochrome, discret ; il reflète l’activité (repos, ingestion, erreur) sans jamais gêner la lecture. Coupé par `prefers-reduced-motion`.
- **Champs tramés** (inspiration Ask) : aux moments clés, l’élément important **flotte** (surface + filet 1 px + `shadow.overlay`) dans un cadre (`radius.container`, filet `border`) rempli d’une trame de points fins.
  - Glyphes : rampe `  ..··:∙•` en Geist Mono 9 px, couleur `text-muted`, opacité 50 %.
  - Densité = bruit lent × distance au centre : la trame est **vide sous le contenu** et se densifie vers les bords (masque radial).
  - Mouvement : dérive très lente (≈ 10 images / s) ; s’accélère et vire à l’`accent` **seulement** quand il se passe quelque chose (fichier survolé, ingestion qui avance).
  - Emplacements autorisés, et seulement eux : panneau « Ingestion en cours » de l’accueil, zone de dépôt, états vides, en-tête de l’onboarding, écran de démarrage. **Un seul champ tramé visible par écran.**
  - Jamais derrière du texte courant ; jamais colorée au repos ; figée par `prefers-reduced-motion`.
  - Réglages › Apparence : curseurs **Trame** (densité) et **Grain** (fond ASCII), interrupteur pour tout couper.
- **Chiffre tramé** (facultatif) : le chiffre clé de l’accueil peut être rendu en points tramés, une fois par écran au plus.
- **Cerveau / cortex violet** : seul endroit où l’accent est présent en permanence. Ailleurs, le violet signale (focus, étape active, nouveauté), il ne décore pas.

### Composition de l’accueil

Le réseau Cortex occupe la première section sous le titre, sur toute la largeur de lecture et environ 65 % de la hauteur d’une fenêtre de bureau. Conserver le même espace pendant le chargement. L’ingestion et la revue suivent dans l’ordre du défilement. En l’absence de notes, privilégier une invitation compacte au premier dépôt.

La barre du graphe réunit les modes, le zoom, le recentrage et la pause. La scène apparaît en fondu. Le panneau de détail entre sur 3 px et la caméra dégage la place nécessaire. La rotation s’interrompt hors écran. En mouvement réduit, les commandes changent directement la vue. La trame d’ingestion reste fixe en l’absence de traitement.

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

## 6. Géométrie : règles strictes (non négociables)

Ces valeurs sont **fermées** : aucune autre n’existe. Un besoin qui n’y entre pas se discute et modifie ce document **avant** le code ; on ne « tente » jamais une valeur à côté. Chacune a son token dans `tokens.json`.

### 6.1 Espacements

| Token | `space.1` | `space.2` | `space.3` | `space.4` | `space.6` | `space.8` | `space.12` | `space.16` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Valeur | 4 px | 8 px | 12 px | 16 px | 24 px | 32 px | 48 px | 64 px |

| Relation | Valeur |
| --- | --- |
| icône ↔ texte dans un bouton | `space.2` (8) |
| icône ↔ texte dans la navigation | `space.3` (12) |
| entre deux boutons côte à côte | `space.2` (8) |
| entre deux entrées de navigation | 2 px (seule exception, liste dense) |
| padding horizontal d’un contrôle | `space.3` (12) ; bouton principal `space.4` (16) |
| padding d’un panneau | `space.4` (16) ; zone de lecture `space.6` (24) |
| libellé ↔ champ | `space.2` (8) |
| titre de section ↔ contenu | `space.4` (16) |
| entre deux sections d’un écran | `space.12` (48) |
| marges du contenu | `space.12` (48) horizontal, `space.12` (48) en haut |
| bloc de marque ↔ sélecteur de coffre ↔ navigation (barre latérale) | `space.3` (12) puis `space.6` (24) |

### 6.2 Bordures et traits

| Token | Valeur | Usage exclusif |
| --- | --- | --- |
| `border-width.hairline` | **1 px** | tous les filets, contours de contrôles, panneaux, séparateurs |
| `border-width.indicator` | **2 px** | barres de progression, marque d’ajout du diff, barre de ligne sélectionnée |
| `border-width.focus` | **2 px**, décalé de 2 px | anneau de focus clavier |
| trait d’icône | **1,5 px**, bouts et angles ronds | toutes les icônes |

Aucune autre épaisseur. Pointillés : uniquement la zone de dépôt (tirets 1 px).

### 6.3 Rayons : un seul angle, partout

Comme chez Apple, la même courbure revient partout, et les rayons imbriqués sont **concentriques** : `rayon intérieur = rayon extérieur − espacement entre les deux`.

| Token | Valeur | Usage exclusif |
| --- | --- | --- |
| `radius.micro` | 4 px | touches clavier, compteurs, avatar de coffre, pastilles de palette |
| `radius.control` | 8 px | boutons, champs, entrées de navigation, sélecteur de coffre, info-bulles |
| `radius.container` | 12 px | panneaux, cartes, modales, palette ⌘K, zone de dépôt, menus |
| `radius.dot` | cercle | uniquement les points d’état de 6 px |

Exemple : un menu (`container`, 12) avec 4 px de marge interne contient des entrées en `control` (8) : 12 − 4 = 8. Aucun rayon « à l’œil ».

### 6.4 Tailles fixes

| Élément | Hauteur / taille |
| --- | --- |
| contrôle compact (icône seule, filtres) | 28 px |
| bouton, champ, entrée de navigation | 36 px |
| contrôle large (onboarding, sélecteur de coffre : 52 px car deux lignes) | 40 px |
| icône de navigation / de bouton | 18 px / 16 px |
| point d’état | 6 px |
| barre latérale dépliée / repliée | 264 px / 64 px |

Toute hauteur est un multiple de 4.

### 6.5 Texte

| Taille | Interligne | Approche | Usage |
| --- | --- | --- | --- |
| `xs` 12 | 16 | 0 (capitales : 0,06em) | métadonnées mono, titres de section en capitales |
| `sm` 13 | 20 | 0 | libellés secondaires, messages sous les champs |
| `base` 14 | 22 | 0 | corps, navigation, boutons |
| `md` 15 | 24 | 0 | texte d’aide, paragraphes |
| `lg` 17 | 26 | 0 | sous-titres |
| `xl` 20 | 28 | −0,01em | titres de panneau |
| `2xl` 28 | 36 | −0,02em | titre d’écran |
| `3xl` 40 | 44 | −0,03em | chiffre clé |

- Plancher **12 px**, et seulement pour des métadonnées ; tout ce qui se lit fait ≥ 14 px.
- Une ligne de texte courant ne dépasse pas 720 px (≈ 75 caractères).
- Trois graisses seulement : 400, 500, 600.

### 6.6 Alignements

- Tout s’aligne sur une **grille de 4 px** ; positions et tailles en sont des multiples.
- **Bord gauche commun** : dans un écran, titres, sections, panneaux et tableaux partent de la même verticale.
- Colonnes de tableau : texte aligné à gauche, **nombres à droite** en chiffres tabulaires, dates et durées en mono.
- Dans une ligne, icône, texte, compteur et raccourci sont centrés verticalement ; compteur et raccourci sont collés à droite.
- Rien n’est centré horizontalement hors états vides, zone de dépôt et onboarding.

### 6.7 Relief

- La profondeur vient de **3 niveaux de surface** (`bg` → `surface` → `surface-raised`) et des filets 1 px ; une seule ombre (`shadow.overlay`) pour ce qui flotte.
- Le relief décoratif, c’est la **trame ASCII** (§3), pas un quadrillage. Le token `grid-line` sert uniquement aux séparations internes des tableaux denses (aucun quadrillage décoratif).

## 7. Mise en page

- Structure : barre latérale fixe (264 px) + contenu ; contenu lisible limité à 960 px, tableaux et revue jusqu’à 1280 px.
- Fenêtre minimale 720 × 520 ; en dessous de 1100 px de large, la barre latérale se replie en icônes (64 px).
- Alignement à gauche ; rien de centré hors états vides et onboarding.

### Barre latérale

De haut en bas, séparée par des filets 1 px `border` :
1. **Marque** : emblème Synapse historique à deux prismes et cœur mauve (26 px, dessin de 18 px) + « Synapse » (`md` 600) ; à droite, bouton icône **replier / déplier** (`⌘\\`), qui réduit la barre à un rail de 64 px (icônes seules, info-bulle avec libellé et compteur au survol, point 6 px si un compteur est non nul). L’état est mémorisé.
2. **Sélecteur de coffre**, `space.3` sous la marque : avatar 32 px (`radius.micro`, initiale du coffre en mono `accent`), nom du coffre (`base` 500) et nombre de notes (mono `xs` `text-muted`) sur deux lignes, icône ⇅ ; hauteur 52 px, contour 1 px `border`, `border-hover` au survol.
3. **Recherche** : champ minimal « Rechercher » + `⌘K` (fond `bg`, filet `border`), `space.3` sous le sélecteur et `space.6` au-dessus de la navigation. C’est **le seul raccourci affiché** dans la barre latérale.
4. **Navigation** : icône 18 px + libellé `base` 500 + à droite un compteur (pastille mono `xs`, seulement s’il est non nul : file, revue). **Aucune touche de raccourci affichée.** Hauteur 36 px, actif = fond `surface-raised` + texte `text`.
5. **Section « Coffres »** : titre en petites capitales `xs` 600 `text-muted` + bouton icône `+` (ajout rapide d’un coffre) ; chaque coffre = icône dossier + nom + nombre de notes en mono `text-muted`.
6. **Pied** (collé en bas) : « Réglages » comme entrée de navigation normale (icône engrenage), pas comme un titre de section.

## 8. Formes et profondeur

- Rayons et épaisseurs : voir §6.2 et §6.3 (seule source).
- Profondeur par **surfaces et filets 1 px** (`border`), pas par ombres. Une seule ombre : `shadow.overlay`, pour ce qui flotte (menu, modale, palette).
- Aucun flou d’arrière-plan, aucun verre, aucun reflet, aucune lueur.

## 9. Iconographie et illustration

- Jeu **maison** existant (`components/Icon.tsx`) : grille 20 × 20, trait 1,5 px, bouts ronds, rendu 16 px (18 px dans la barre latérale). Duoton rempli à l’état actif seulement.
- Couleur : `text-muted` au repos, `text` au survol, `accent` seulement pour l’entrée active de la navigation.
- Pas d’illustration : les états vides montrent une icône, une phrase, une action. Pas d’emoji dans l’interface.

## 10. Motion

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
| Replier la barre latérale | clic / `⌘\\` | largeur 264 → 64 px, libellés en fondu avant le repli | `base` / `standard` |

Règle : l’icône bouge, pas le bloc entier ; amplitude ≤ 3 px ou ≤ 90° ; tout est coupé par `prefers-reduced-motion`.

Chorégraphie : on anime **l’état du travail** (étape qui avance, fichier qui passe d’une colonne à l’autre, compteur qui défile), jamais la décoration. Les boucles sont réservées au fond ASCII, aux indicateurs d’activité et à la rotation contrôlable de Cortex.
`prefers-reduced-motion` : durées ramenées à 0, fond ASCII figé, compteurs affichés directement.

## 11. Composants et états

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

### Raccourcis clavier

Ils existent pour tout, mais **ne sont jamais écrits dans l’interface** (ni barre latérale, ni boutons, ni info-bulles). Deux seuls endroits les montrent :
1. la **palette ⌘K** : chaque commande y affiche son raccourci à droite (`kbd`, mono `xs`, filet `border-hover`, `radius.micro`) ;
2. l’aide-mémoire `?` (existant).
Seule exception visible : `⌘K` dans le champ de recherche de la barre latérale.

### Carte d’accord (revue)

Inspirée de « Needs your OK » : pastille « Attend ton accord » (point `accent`), question en `md` 500 (« Écrire « … » ? »), tableau clé / valeur (`sm`, clés `text-muted` 96 px : Où, Ajouts, Suppressions, Annulation), puis **Appliquer →** (principal) et **Refuser** (secondaire), alignés à gauche en bas de la carte.

États d’écran : chaque écran a un **vide expliqué** (`help/empty.ts`), un **chargement** (squelette, jamais de spinner plein écran), une **erreur** (cause + action).

## 12. Voix et microcopy

- **Tutoiement**, phrases courtes, verbes d’action (« Déposer », « Appliquer », « Annuler l’écriture »).
- On dit ce qui se passe et ce que l’utilisateur peut faire, rien de plus. Pas d’exclamation, pas d’humour, pas d’emoji.
- Erreur type : « Impossible de lire `rapport.pdf` : fichier protégé. Retire le mot de passe puis redépose-le. »
- Succès type : « 3 notes écrites dans Travail. » (+ lien « Annuler »).
- Le jargon technique va dans l’aide `?`, jamais dans un titre.

## 13. Compréhension implicite de chaque page

Chaque écran répond sans texte d’explication à : **où suis-je** (titre `2xl`), **que se passe-t-il** (état ou chiffre clé), **que puis-je faire** (une seule action `primary`). Le reste est secondaire et le paraît.

## 14. Anti-patterns interdits (projet)

- Mode **Liquid Glass** : retiré (décision du 2026-12-11), avec son grain.
- **Lueur qui suit le pointeur** (`components/spotlight.ts`) : retirée, contraire à « pas de halos ni de lueurs ».
- Violet en fond de bouton, en dégradé ou sur de grandes surfaces.
- Spinner plein écran, toasts empilés au-delà de 3, badges partout, pastilles à fond teinté.
- Point ou puce décoratif sans information (ex. point violet sur l’entrée active : le fond `surface-raised` suffit).
- Touches de raccourci affichées dans la navigation, les boutons ou les info-bulles (seulement dans la palette ⌘K et l’aide `?`).
- Plus d’un champ tramé visible par écran ; trame colorée au repos ; trame derrière du texte.
- Bascule de thème au même poids qu’une action : c’est une icône discrète ou un réglage.
- Textes d’explication en tête d’écran (l’aide est derrière `?`).
- Valeurs en dur (hex, px, ms) hors `tokens.css` généré depuis `tokens.json`.
- Héritage des goûts globaux : halos animés, formes géométriques décoratives, gloss, pages surchargées, Inter par défaut, emojis en icônes.

## 15. Définition de terminé visuelle

- [ ] Toutes les couleurs, tailles, rayons, ombres et durées viennent des tokens.
- [ ] Sombre et clair vérifiés ; `contrast.py --tokens` vert.
- [ ] Clavier complet, focus visible partout, `prefers-reduced-motion` respecté.
- [ ] États vide / chargement / erreur présents sur chaque écran.
- [ ] Captures `docs/screenshots/<page>-<etat>.png` régénérées (`just captures`).

## 16. Application à la fenêtre native

La barre de titre macOS réserve 32 px au déplacement et aux feux. Sous 1100 px, le rail de 64 px est automatique et peut se déplier. Les marges passent de 48 à 24 puis 16 px. La navigation conserve les écrans de configuration et l’historique. La cloche et la pause restent accessibles en pied. Le sélecteur ouvre la fiche du coffre sans changer la destination des écritures.

Les dimensions de composition sont des repères fluides, plafonnés à la largeur disponible. Les panneaux utilisent les tailles de la maquette (avatar 32, sélecteur 52, libellé de revue 96, dépôt 240, colonne 192 ou 280, menu 320, aperçu 360, lecture 480, tiroir 560, palette 640, configuration guidée 720, contenu courant 960). Les tracés de données utilisent un cadre de 160 et les contrôles courts une largeur de 120. La trame conserve son corps de 9 px. Le mouvement des icônes est limité à 3 px. Les durées d’envoi, de glisser et de confirmation sont celles du §10 et du §11.

La bulle de visite mesure au plus 340 px avec une hauteur estimée de 180 px avant mesure. L’attente d’une cible (3 s) et le temps de lecture du guide (4,5 s) sont indépendants des animations.

Les sources de couleur et de géométrie résident dans `tokens.json`. La commande `node scripts/design-tokens.mjs` produit le fichier CSS. Les variantes d’état sont des mélanges de la palette et les anciens noms de propriétés restent disponibles pour les vues existantes. Geist et Geist Mono sont les deux fichiers variables WOFF2 du paquet `geist@1.10.0`, sous licence OFL livrée avec les fichiers.

## 17. Historique

| Date | Version | Changement |
| --- | --- | --- |
| 2026-12-11 | 1.4 | Référence Ask : identité ASCII affirmée (champs tramés, règles d’emplacement et de mouvement, réglages Trame / Grain), carte d’accord pour la revue, raccourcis jamais affichés hors palette ⌘K et aide `?`, champ de recherche dans la barre latérale, quadrillage remplacé par la trame. |
| 2026-12-11 | 1.3 | §6 Géométrie stricte (espacements, traits, rayons concentriques, tailles, texte, alignements, relief) ; en-tête de barre latérale (marque + repli, sélecteur de coffre à deux lignes, respiration) ; rail replié ; zone de dépôt quadrillée ; tokens `space`, `border-width`, `size`, `line-height`, `letter-spacing`, `grid-line`, rayons renommés. |
| 2026-12-11 | 1.2 | Barre latérale détaillée (sélecteur de coffre, compteurs, section Coffres avec ajout rapide, Réglages en pied), catalogue de micro-interactions, texte agrandi (corps 14 px, plancher 12 px), bouton principal plus affirmé (double filet, icône animée, état « Appliqué »). |
| 2026-12-11 | 1.1 | Revue critique externe : tokens `primary-hover` et `border-hover`, matrice d’états titrée, pipeline (coche / progression / rien), diff à gouttière, point décoratif retiré, bascule de thème discrète. |
| 2026-12-11 | 1 | Création : intention, références (Linear, Raycast, Vercel Geist), palette, Geist + Geist Mono, retrait Liquid Glass et lueur du pointeur. |
