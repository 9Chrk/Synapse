// Contenu de la visite guidée (lot C1). Ajouter une étape = une entrée ici + un `data-tour` sur l'élément
// (docs/extending/add-tour-step.md). Tous les textes de la visite vivent dans ce fichier.
import { TOUR_TEXT_EN, TOUR_UI_EN } from "./steps.en";

export type Placement = "top" | "bottom" | "left" | "right";

export interface TourStep {
  id: string;
  /** Valeur de l'attribut `data-tour` de l'élément à mettre en lumière. */
  target: string;
  /** Page (id de nav.ts) à ouvrir avant l'étape. */
  page?: string;
  title: string;
  body: string;
  /** Côté préféré de la bulle (sinon : là où il y a le plus de place). */
  placement?: Placement;
}

export const TOUR_UI = {
  prev: "Précédent",
  next: "Suivant",
  finish: "Terminer",
  skip: "Passer",
  label: "Visite guidée",
  restart: "Relancer la visite guidée",
};

export const TOUR_STEPS: TourStep[] = [
  {
    id: "nav",
    target: "nav",
    page: "home",
    title: "Le menu, à gauche",
    body: "Le menu rassemble Accueil, Rechercher et Déposer, puis ton activité. Ouvre Réglages pour configurer les coffres, les modèles et les dossiers suivis.",
    placement: "right",
  },
  {
    id: "home",
    target: "home-cortex",
    page: "home",
    title: "Le tableau de bord",
    body: "Explore tes notes et leurs liens dans Cortex. Fais défiler l’accueil pour suivre les traitements et relire les changements proposés.",
    placement: "bottom",
  },
  {
    id: "drop",
    target: "dropzone",
    page: "drop",
    title: "Dépose tes fichiers ici",
    body: "Glisse un PDF, une note ou une image, colle du texte ou saisis des chemins. L'app lit le contenu, le résume et prépare une note pour ton coffre Obsidian.",
    placement: "bottom",
  },
  {
    id: "queue",
    target: "page-head",
    page: "queue",
    title: "La file d'attente",
    body: "Tout ce qui est en cours de traitement passe par ici. Tu peux mettre en pause, changer la priorité ou annuler un fichier.",
    placement: "bottom",
  },
  {
    id: "review",
    target: "page-head",
    page: "review",
    title: "Tu valides avant l'écriture",
    body: "L'accueil signale les notes à vérifier. Ouvre la revue pour lire les changements et accepter ou refuser. Selon la politique du coffre, certaines notes peuvent être appliquées automatiquement.",
    placement: "bottom",
  },
  {
    id: "vaults",
    target: "page-head",
    page: "vaults",
    title: "Tes coffres",
    body: "Dans Réglages, retrouve tes coffres Obsidian, leurs politiques d’écriture et les outils qui entretiennent leurs liens.",
    placement: "bottom",
  },
  {
    id: "routing",
    target: "presets",
    page: "routing",
    title: "Les règles et les règles préfaites",
    body: "L'aiguillage décide où va chaque fichier. Pas envie de tout écrire ? Les règles préfaites s'ajoutent en un clic, sans rien écraser.",
    placement: "top",
  },
  {
    id: "watch",
    target: "page-head",
    page: "watch",
    title: "Les dossiers suivis",
    body: "Indique un dossier (Téléchargements, scans…) : tout ce qui y arrive part tout seul vers le bon coffre, sans que tu glisses quoi que ce soit.",
    placement: "bottom",
  },
  {
    id: "models",
    target: "page-head",
    page: "models",
    title: "Les modèles et le budget",
    body: "Choisis quel LLM travaille pour toi (API, local ou agent) et fixe une limite de tokens ou de coût. L'app s'arrête avant de la dépasser.",
    placement: "bottom",
  },
  {
    id: "machine",
    target: "machine-modes",
    page: "machine",
    title: "Ta machine, ménagée",
    body: "Si ton ordinateur chauffe ou que la batterie baisse, l'app ralentit toute seule. Ici, tu choisis ton profil : discret, équilibré ou plein régime.",
    placement: "top",
  },
  {
    id: "howto",
    target: "howto-track",
    page: "howto",
    title: "Le parcours d'un fichier",
    body: "Envie de comprendre ce qui se passe quand tu déposes un fichier ? Cet écran le montre étape par étape, de l'arrivée jusqu'à la note dans ton coffre.",
    placement: "bottom",
  },
  {
    id: "palette",
    target: "palette",
    title: "La recherche rapide",
    body: "Ouvre cette commande dans la barre latérale, ou tape ⌘K (Ctrl+K). Recherche un écran ou lance une action au clavier.",
    placement: "bottom",
  },
  {
    id: "pause",
    target: "pause",
    title: "Une pause à portée de main",
    body: "En bas du menu, suspends ou reprends le traitement. Les fichiers restent dans la file et attendent la reprise.",
    placement: "right",
  },
  {
    id: "notifications",
    target: "notifications",
    title: "Tes notifications",
    body: "La cloche, en bas du menu, rassemble les événements et les actions qui attendent ton attention.",
    placement: "right",
  },
  {
    id: "cli-updates",
    target: "cli-sy",
    page: "settings",
    title: "La CLI et les mises à jour",
    body: "Installe la commande `sy` en un clic pour piloter Synapse depuis un terminal ou un agent. Juste en dessous, active si tu veux la vérification des mises à jour : l'installeur n'est ouvert que si sa signature est valide.",
    placement: "top",
  },
  {
    id: "settings",
    target: "tour-restart",
    page: "settings",
    title: "Les réglages",
    body: "Tout se configure ici : coffres, sources, modèles, apparence et questionnaire de départ. Après le premier lancement, tu peux aussi relancer cette visite.",
    placement: "top",
  },
];

/** Libellés de la visite dans la langue demandée. */
export function tourUi(lang: string): typeof TOUR_UI {
  return lang === "en" ? TOUR_UI_EN : TOUR_UI;
}

/** Titre et texte d'une étape dans la langue demandée (repli sur le français). */
export function stepText(step: TourStep, lang: string): { title: string; body: string } {
  return (lang === "en" ? TOUR_TEXT_EN[step.id] : undefined) ?? { title: step.title, body: step.body };
}
