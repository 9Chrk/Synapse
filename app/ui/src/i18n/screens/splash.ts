import { screen } from "../define";

// Textes de l'écran « splash » : français de référence, puis anglais (mêmes clés, vérifiées par TypeScript).
export const splash = screen(
  {
    "splash.core": "cœur joint",
    "splash.profile": "profil lu",
    "splash.queue": "file chargée",
    "splash.providers": "fournisseurs",
    "splash.nVault": "{n} coffre",
    "splash.nVaults": "{n} coffres",
    "splash.pending": "{n} en attente",
    "splash.nActive": "{n} actif",
    "splash.nActives": "{n} actifs",
    "splash.starting": "Démarrage de Synapse",
    "splash.wait": "En attente…",
    "splash.ready": "Prêt",
    "splash.readyLower": "prêt",
    // @fr-end
  },
  {
    "splash.core": "core joined",
    "splash.profile": "profile read",
    "splash.queue": "queue loaded",
    "splash.providers": "providers",
    "splash.nVault": "{n} vault",
    "splash.nVaults": "{n} vaults",
    "splash.pending": "{n} pending",
    "splash.nActive": "{n} active",
    "splash.nActives": "{n} active",
    "splash.starting": "Starting Synapse",
    "splash.wait": "Waiting…",
    "splash.ready": "Ready",
    "splash.readyLower": "ready",
    // @en-end
  },
);
