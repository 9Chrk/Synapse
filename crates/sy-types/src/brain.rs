//! Aperçu d'import d'un profil `agent-brain` (`profile.conf`). Pure donnée, aucune IO.

use crate::ReviewPolicy;
use serde::{Deserialize, Serialize};

/// Rôle d'un coffre détecté depuis `agent-brain`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub enum BrainVaultRole {
    /// Coffre de mémoire partagée des agents (`AGENT_VAULT`).
    Agent,
    /// Coffre personnel de l'utilisateur (`PERSONAL_VAULT`).
    Personal,
    /// Coffre supplémentaire (`EXTRA_VAULTS`).
    Extra,
}

/// Un coffre issu de `agent-brain/profile.conf`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct BrainVaultPreview {
    /// Identifiant Synapse proposé (`agent`, `personal`, ou slug dérivé).
    pub id: String,
    pub role: BrainVaultRole,
    /// Nom d'affichage / nom du dossier Obsidian d'origine.
    pub name: String,
    /// Chemin résolu sur disque (`~` développé).
    pub path: String,
    pub review_policy: ReviewPolicy,
    pub git_backup: bool,
}

/// Prévisualisation d'un profil `agent-brain` prêt à pré-remplir Synapse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct BrainImportPreview {
    /// Chemin du `profile.conf` lu.
    pub profile_path: String,
    /// Valeur de `MEMORY` (`none`, `agent`, `agent+personal`).
    pub memory_mode: String,
    /// `true` si `HOOKS` contient `synapse`.
    pub hooks_synapse: bool,
    /// Coffres déduits de `profile.conf`.
    pub vaults: Vec<BrainVaultPreview>,
}
