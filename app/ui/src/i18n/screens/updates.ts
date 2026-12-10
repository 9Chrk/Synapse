import { screen } from "../define";

// Textes de l'écran « updates » : français de référence, puis anglais (mêmes clés, vérifiées par TypeScript).
export const updates = screen(
  {
    "updates.installerOpened": "Installeur vérifié et ouvert ({path}) : Synapse va se fermer.",
    // @fr-end
  },
  {
    "updates.installerOpened": "Installer verified and opened ({path}): Synapse will close.",
    // @en-end
  },
);
