//! État des mises à jour de l'app (T-003, ADR 0009). Aucune IO : la vérification réseau
//! vit dans `sy-llm::update`, l'ouverture de l'installeur dans `sy-agents::installer`.

use serde::{Deserialize, Serialize};

/// Résultat d'une vérification de mise à jour.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct UpdateInfo {
    /// Version en cours d'exécution.
    pub current_version: String,
    /// Dernière version publiée (`None` si la vérification n'a pas abouti).
    pub latest_version: Option<String>,
    /// Une version plus récente existe pour cet OS.
    pub available: bool,
    /// L'installeur peut être téléchargé et vérifié (clé publique embarquée, signature publiée).
    pub can_install: bool,
    /// Notes de version (texte brut, abrégé).
    pub notes: String,
    /// Date de publication (ISO 8601) si connue.
    pub published_at: Option<String>,
    /// Résumé lisible (erreur réseau, déjà à jour, clé absente…).
    pub detail: String,
    // L’AppImage Linux se télécharge sans ouvrir un second processus ni quitter l’application.
    pub download_only: bool,
}

impl UpdateInfo {
    /// La remise à l’assistant système est réservée au DMG macOS et au MSI Windows.
    pub const DOWNLOAD_ONLY: bool = !cfg!(any(target_os = "macos", windows));
}
