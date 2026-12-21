//! État de l'installation de la CLI `sy` embarquée dans l'app (T-002).
//! Aucune IO : l'installation vit dans `sy-agents::cli_install`.

use serde::{Deserialize, Serialize};

/// État de `~/.local/bin/sy` vis-à-vis du binaire `sy` livré avec l'app.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct CliInstallStatus {
    /// Un `sy` existe à l'emplacement cible (lien, copie ou binaire installé autrement).
    pub installed: bool,
    /// La cible pointe vers le binaire embarqué (lien) ou en est une copie identique.
    pub up_to_date: bool,
    /// Le dossier de la cible figure dans le `PATH`.
    pub in_path: bool,
    /// Emplacement cible (`~/.local/bin/sy`, `sy.exe` sous Windows).
    pub target_path: String,
    /// Binaire embarqué dans le bundle ; absent en développement.
    pub bundled_path: Option<String>,
    /// Dossier à ajouter au Path utilisateur sous Windows, ou commande pour le shell Unix.
    pub path_hint: Option<String>,
    /// Résumé lisible de l'état.
    pub detail: String,
    // La cible est libre ou correspond exactement à la dernière installation gérée.
    pub can_install: bool,
    // Une copie reste disponible hors du montage temporaire du paquet.
    pub uses_copy: bool,
}
