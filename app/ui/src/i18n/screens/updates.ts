import { screen } from "../define";

// Textes de l'écran « updates » : français de référence, puis anglais (mêmes clés, vérifiées par TypeScript).
export const updates = screen(
  {
    "updates.installerOpened": "Installeur vérifié et ouvert ({path}). Synapse va se fermer.",
    "updates.closeHint": "Enregistre ton travail. Synapse se fermera à l’ouverture de l’installeur.",
    "updates.opened": "Installeur ouvert.",
    "updates.download": "Télécharger l’AppImage",
    "updates.linuxHint": "L’AppImage fonctionne séparément. Si tu as installé un paquet .deb ou .rpm, utilise le même format pour la mise à jour.",
    "updates.downloaded": "AppImage vérifiée et enregistrée ({path}).",
    "updates.linuxReady": "AppImage vérifiée. Ferme Synapse avant de lancer ce fichier.",
    "updates.readFailed": "Impossible de lire ce réglage.",
    // @fr-end
  },
  {
    "updates.installerOpened": "Installer verified and opened ({path}). Synapse will close.",
    "updates.closeHint": "Save your work. Synapse will close when the installer opens.",
    "updates.opened": "Installer opened.",
    "updates.download": "Download AppImage",
    "updates.linuxHint": "The AppImage runs separately. If you installed a .deb or .rpm package, use the same format to update.",
    "updates.downloaded": "AppImage verified and saved ({path}).",
    "updates.linuxReady": "AppImage verified. Close Synapse before running this file.",
    "updates.readFailed": "Could not read this setting.",
    // @en-end
  },
);
