// Glossaire des bulles d'aide « ? » (lot C3). Ajouter un terme = une entrée ici, puis <Help term="..." /> dans l'écran.
// Français simple, tutoiement, 1 à 3 phrases. Le test help.test.ts vérifie que chaque terme utilisé existe.
export interface GlossaryEntry {
  /** Nom court affiché en tête de la bulle. */
  label: string;
  /** 1 à 3 phrases, sans jargon non expliqué. */
  text: string;
}

export const GLOSSARY: Record<string, GlossaryEntry> = {
  "mises-a-jour": {
    label: "Mises à jour",
    text: "Synapse peut vérifier, au plus toutes les 12 h, si une nouvelle version est publiée sur GitHub. L'installeur téléchargé n'est ouvert que si sa signature correspond à la clé du projet : un fichier modifié est refusé. C'est désactivé par défaut.",
  },
  mcp: {
    label: "Serveur MCP",
    text: "`sy mcp` permet à un agent de code (Claude Code, Codex…) de chercher dans tes coffres et de proposer des notes. Il ne peut rien écrire seul : chaque note proposée passe par la même revue et reste annulable.",
  },
  consolidation: {
    label: "Consolidation",
    text: "Un ménage déterministe de ta mémoire : les vieux récaps sont archivés et les puces en double fusionnées. Rien n'est effacé, et `--dry-run` montre les changements avant de les faire.",
  },
  "synchro-git": {
    label: "Synchro Git",
    text: "Chaque coffre peut être sauvegardé dans Git, puis poussé vers ton propre dépôt si tu l'actives. C'est désactivé par défaut et visible dans le journal d'audit.",
  },
  "revue-lot": {
    label: "Revue en lot",
    text: "Coche plusieurs plans pour les accepter, les envoyer en Inbox ou les refuser d'un coup. « Accepter ≥ 85 % » ne valide que les plans dont l'IA est très sûre.",
  },
  "cli-sy": {
    label: "CLI sy",
    text: "La commande sy fait, dans un terminal, tout ce que fait l'app : déposer un fichier, chercher dans les coffres, revoir les écritures. Les agents de code l'utilisent aussi. Elle est livrée avec Synapse ; l'installer la rend accessible partout.",
  },
  "recherche-hybride": {
    label: "Recherche hybride",
    text: "La recherche combine les mots exacts et le sens des phrases, grâce à un petit modèle local (embeddings). « problème d'authentification » retrouve alors une note sur « JWT 401 ». Sans ce modèle, elle cherche les mots tels quels.",
  },
  coffre: {
    label: "Coffre",
    text: "Un coffre est un dossier Obsidian où l'app range tes notes. Tu peux en avoir plusieurs (cours, travail, perso). L'app n'écrit que dans les dossiers que tu as autorisés.",
  },
  pipeline: {
    label: "Pipeline",
    text: "C'est la chaîne d'étapes que suit chaque fichier : lecture, masquage des secrets, résumé par l'IA, puis écriture de la note. Tu peux la suivre étape par étape dans « Comment ça marche ».",
  },
  revue: {
    label: "Revue",
    text: "Avant d'écrire dans ton coffre, l'app peut te montrer ce qu'elle prévoit. Tu acceptes ou tu refuses. Rien n'est écrit sans ton accord quand une revue est demandée.",
  },
  sensibilite: {
    label: "Sensibilité",
    text: "Elle dit à quel point un contenu est privé (public, perso, confidentiel). Plus c'est sensible, plus l'app est prudente : par exemple, elle peut garder le fichier sur ta machine ou te demander ton avis.",
  },
  budget: {
    label: "Budget",
    text: "Une limite de tokens ou de coût par jour ou par mois. Quand elle est atteinte, l'app met l'IA en attente au lieu de dépasser. Conversion et masquage continuent.",
  },
  routage: {
    label: "Routage (aiguillage)",
    text: "Ce sont les règles qui décident où va chaque fichier (quel coffre, quel dossier) et quel modèle le traite. Le premier cas qui correspond gagne.",
  },
  thermique: {
    label: "Mode thermique",
    text: "Si ton ordinateur chauffe ou que la batterie est basse, l'app ralentit toute seule pour le ménager. Le mode règle à quel point : discret, équilibré ou plein régime.",
  },
  "dossier-suivi": {
    label: "Dossier suivi",
    text: "Un dossier de ta machine que l'app surveille. Chaque nouveau fichier qui y arrive part tout seul vers le bon coffre, sans que tu aies à le glisser.",
  },
  preset: {
    label: "Règle préfaite",
    text: "Un jeu de règles déjà écrit (cours, code, journal…). Tu l'ajoutes en un clic. Il s'ajoute à tes règles, sans rien écraser.",
  },
  fournisseur: {
    label: "Fournisseur et modèle",
    text: "Un fournisseur est l'endroit d'où vient l'IA : un service en ligne (API), un programme sur ta machine ou un agent en ligne de commande. Un modèle est le « cerveau » précis que tu choisis chez lui.",
  },
  annulation: {
    label: "Annulation",
    text: "Chaque écriture peut être défaite pendant un temps. L'app remet le coffre comme avant, sans rien supprimer d'autre.",
  },
  plan: {
    label: "Plan d'écriture",
    text: "La liste exacte de ce que l'app veut écrire : quelles notes, où, avec quel contenu. Le code vérifie le plan, puis l'écrit. L'IA, elle, ne fait que proposer.",
  },
  token: {
    label: "Token",
    text: "Un petit morceau de texte (environ trois quarts de mot). L'IA compte en tokens, et c'est ce qui fait varier le coût.",
  },
};
