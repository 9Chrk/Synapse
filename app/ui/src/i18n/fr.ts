import { common } from "./screens/common";
import { shell } from "./screens/shell";
import { vaults } from "./screens/vaults";
import { review } from "./screens/review";
import { drop } from "./screens/drop";
import { home } from "./screens/home";
import { cortex } from "./screens/cortex";
import { llm } from "./screens/llm";
import { settings } from "./screens/settings";
import { search } from "./screens/search";
import { routing } from "./screens/routing";
import { history } from "./screens/history";
import { watch } from "./screens/watch";
import { machine } from "./screens/machine";
import { queue } from "./screens/queue";
import { audit } from "./screens/audit";
import { notif } from "./screens/notif";
import { splash } from "./screens/splash";
import { recovery } from "./screens/recovery";
import { onb } from "./screens/onb";
import { updates } from "./screens/updates";
// Dictionnaire de référence (français). Les textes propres à un écran vivent dans `screens/<écran>.ts`. Toute clé ajoutée ici doit exister dans `en.ts` :
// TypeScript le vérifie (`Dict`), et `i18n.test.ts` contrôle aussi les variables `{x}`.
/** Textes de la coquille, de la navigation, de la Palette et des mises à jour (socle T-021). */
export const frCore = {
  // Navigation : une entrée par écran de `nav.ts` (libellé + phrase d'en-tête).
  "nav.home": "Accueil",
  "nav.home.blurb": "Ton cerveau de notes et l'activité en direct.",
  "nav.search": "Rechercher",
  "nav.search.blurb": "Cherche dans tous tes coffres : titres, tags et contenu.",
  "nav.drop": "Déposer",
  "nav.drop.blurb": "Fichiers, chemins ou texte collé : choisis le coffre et suis chaque dépôt.",
  "nav.review": "À réviser",
  "nav.review.blurb": "Les écritures qui attendent ton accord avant d'arriver dans le coffre.",
  "nav.queue": "En cours",
  "nav.queue.blurb": "Ce qui est en traitement : priorité, pause, annulation, relance.",
  "nav.history": "Historique",
  "nav.history.blurb": "Ce qui a été écrit, fichier par fichier — et comment l'annuler.",
  "nav.watch": "Sources",
  "nav.watch.blurb": "Les dossiers surveillés et ce qu'ils envoient vers tes coffres.",
  "nav.routing": "Aiguillage",
  "nav.routing.blurb": "Où va chaque fichier, et quel modèle le traite.",
  "nav.models": "Modèles",
  "nav.models.blurb": "Tes LLM : interrupteurs, consommation, ajout guidé.",
  "nav.vaults": "Coffres",
  "nav.vaults.blurb": "Tes coffres Obsidian : ce qui y arrive, ce qui peut en sortir, comment ils se rangent.",
  "nav.settings": "Réglages",
  "nav.settings.tab": "Général",
  "nav.settings.blurb": "Apparence, configuration guidée, profil avancé.",
  "nav.machine": "Machine",
  "nav.machine.blurb": "Température, charge, batterie : comment l'app se bride.",
  "nav.audit": "Sécurité",
  "nav.audit.blurb": "Réseau autorisé, garanties et journal d'audit.",
  "nav.howto": "Comment ça marche",
  "nav.howto.blurb": "Le parcours d'un fichier, de son arrivée jusqu'à la note dans ton coffre.",
  "nav.onboarding": "Configuration guidée",
  "nav.onboarding.blurb": "Quelques questions pour préparer ton profil.",
  "section.start": "Essentiel",
  "section.activity": "Activité",
  "section.config": "Configuration",
  "section.system": "Système",

  // Coquille : barre latérale et barre du haut.
  "shell.settingsGroup": "Réglages",
  "shell.foldSection": "Replier la section",
  "shell.unfoldSection": "Déplier la section",
  "shell.expandSidebar": "Déplier la barre latérale",
  "shell.collapseSidebar": "Réduire la barre latérale",
  "shell.sidebarTitle": "{action} la barre latérale ({mod}B)",
  "shell.expand": "Déplier",
  "shell.collapse": "Réduire",
  "shell.tools": "Outils",
  "shell.pendingTitle": "Jobs en attente et estimation",
  "shell.pending": "{n} en attente · {tokens} tok",
  "shell.paletteTitle": "Palette de commandes ({mod}K)",
  "shell.tabsOf": "Sections de {page}",

  // Palette ⌘K.
  "palette.label": "Palette de commandes et recherche de notes",
  "palette.placeholder": "Chercher une note, aller à un écran, lancer une action…",
  "palette.empty": "Aucun résultat",
  "palette.navigate": "naviguer",
  "palette.open": "ouvrir",
  "palette.close": "fermer",
  "palette.group.goto": "Aller à",
  "palette.group.actions": "Actions",
  "palette.group.notes": "Notes",
  "palette.group.vaults": "Coffres",
  "palette.group.globalKeys": "Raccourcis globaux",
  "palette.group.reviewKeys": "Raccourcis Revue",
  "palette.shortcutsQuery": "Raccourcis",
  "palette.appearance": "Apparence",
  "palette.history": "Historique",
  "palette.key": "Touche {key}",
  "palette.light": "Passer au thème clair",
  "palette.dark": "Passer au thème sombre",
  "palette.pauseAll": "Mettre tout en pause",
  "palette.resumeAll": "Reprendre tout",
  "palette.undoWarning": "Les écritures de tous les coffres sur la dernière heure seront annulées. Les fichiers modifiés depuis seront préservés et signalés.",
  "palette.confirmUndo": "Confirmer l’annulation",
  "palette.undoHour": "Annuler les écritures de la dernière heure",
  "palette.refresh": "Rafraîchir",
  "palette.kb.palette": "Ouvrir la palette de commandes",
  "palette.kb.help": "Afficher cet aide-mémoire des raccourcis",
  "palette.kb.side": "Replier / déplier la barre latérale",
  "palette.kb.notif": "Centre de notifications",
  "palette.kb.pause": "Tout mettre en pause / reprendre",
  "palette.kb.close": "Fermer une fenêtre ou un tiroir",
  "palette.kb.escape": "Échap",
  "palette.rev.nav": "Revue — Suivant / précédent",
  "palette.rev.approve": "Revue — Approuver le plan sélectionné",
  "palette.rev.edit": "Revue — Éditer le plan sélectionné",
  "palette.rev.inbox": "Revue — Envoyer en Inbox",
  "palette.rev.reject": "Revue — Rejeter le plan sélectionné",
  "palette.rev.undo": "Revue — Annuler la dernière écriture",
  "palette.garden": "Jardiner le coffre {vault}",
  "palette.gardened": "{n} fichier(s) mis à jour",
  "palette.openedInObsidian": "Ouverture dans Obsidian : {title}",

  // Réglages › Langue.
  "settings.language": "Langue de l'interface",
  "settings.languageHint": "Français ou anglais. Les notes écrites dans tes coffres gardent leur propre langue.",
  "settings.languageSaved": "Interface en français.",

  // Mises à jour (T-003).
  "updates.title": "Mises à jour",
  "updates.intro":
    "Synapse interroge uniquement les releases GitHub du projet, en HTTPS. L'installeur n'est ouvert qu'après vérification de sa signature. Chaque requête apparaît dans Audit.",
  "updates.auto": "Vérifier automatiquement",
  "updates.autoHint": "Au plus toutes les 12 h, jamais bloquant hors ligne.",
  "updates.autoLabel": "Vérifier automatiquement les mises à jour",
  "updates.autoOn": "Vérification automatique activée (au plus toutes les 12 h).",
  "updates.autoOff": "Vérification automatique coupée.",
  "updates.checkNow": "Vérifier maintenant",
  "updates.checking": "Vérification…",
  "updates.install": "Mettre à jour et relancer",
  "updates.installing": "Téléchargement et vérification…",
  "updates.retry": "Réessayer",
  "updates.later": "Plus tard",
  "updates.hideLabel": "Masquer jusqu'au prochain démarrage",
  "updates.available": "est disponible",
} as const;

/** Dictionnaire complet : socle puis dictionnaires d'écran (`screens/`). */
export const fr = {
  ...frCore,
  ...common.fr,
  ...shell.fr,
  ...vaults.fr,
  ...review.fr,
  ...drop.fr,
  ...home.fr,
  ...cortex.fr,
  ...llm.fr,
  ...settings.fr,
  ...search.fr,
  ...routing.fr,
  ...history.fr,
  ...watch.fr,
  ...machine.fr,
  ...queue.fr,
  ...audit.fr,
  ...notif.fr,
  ...splash.fr,
  ...recovery.fr,
  ...onb.fr,
  ...updates.fr,
  // @screens-fr
};
