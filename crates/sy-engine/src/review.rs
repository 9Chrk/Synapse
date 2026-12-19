//! Données strictement nécessaires à l’aperçu édité et à la confirmation d’un lot.
use crate::Engine;
use sy_types::{today, JobState, OpPreview, ReviewAction, SyError, SyResult, WritePlan};

/// Diff édité et empreintes des cibles au moment de cet aperçu.
#[derive(Debug, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct EditedReview {
    pub preview: Vec<OpPreview>,
    pub base: Vec<(String, Option<String>)>,
}

/// Récapitulatif d’une décision sans contenu de note, document source ou prompt.
#[derive(Debug, serde::Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS), ts(export))]
pub struct ReviewTarget {
    pub job_id: String,
    pub revision: String,
    pub vault: String,
    pub confidence: f32,
    pub paths: Vec<String>,
}

impl Engine {
    /// Vérifie uniquement les opérations concernées. Un refus ne dépend jamais du montage du coffre.
    pub fn review_target(&self, job: &str, action: ReviewAction) -> SyResult<ReviewTarget> {
        let bytes = self.review_plan_bytes(job, None)?;
        let mut plan: WritePlan = serde_json::from_slice(&bytes).map_err(|e| SyError::Other(e.to_string()))?;
        if plan.job_id != job || !self.queue.get(job)?.is_some_and(|j| j.state == JobState::NeedsReview) {
            return Err(SyError::Conflict("ce traitement n’est plus en revue".into()));
        }
        let paths = match action {
            ReviewAction::Reject => Vec::new(),
            ReviewAction::SendToInbox => {
                let vault = self.open_vault(&plan.vault)?;
                sy_plan::redirect_to_inbox(&mut plan, &vault)?;
                if vault.preview(&plan, &today())?.is_empty() {
                    return Err(SyError::Other("aucune note à envoyer en boîte de réception".into()));
                }
                // Un nom libre peut être suffixé lors de l’écriture. Seul le dossier est promis.
                vec![format!("{}/", vault.inbox_dir)]
            }
            ReviewAction::Approve => {
                let preview = self.open_vault(&plan.vault)?.preview(&plan, &today())?;
                if preview.is_empty() {
                    return Err(SyError::Other("aucune opération à appliquer".into()));
                }
                let mut seen = std::collections::BTreeSet::new();
                preview.into_iter().map(|op| op.path).filter(|path| seen.insert(path.clone())).collect()
            }
        };
        Ok(ReviewTarget {
            job_id: plan.job_id,
            revision: sy_ingest::sha256_hex(&bytes),
            vault: plan.vault,
            confidence: plan.confidence,
            paths,
        })
    }
}
