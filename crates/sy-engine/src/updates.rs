//! Mises à jour de l'app (T-003, ADR 0009) : orchestration seulement.
//!
//! Réseau et signature : `sy_llm::update` ; dépôt et ouverture de l'installeur :
//! `sy_agents::installer`. Ici : opt-in (`app.updates`), cadence (au plus une vérification
//! automatique toutes les 12 h, horodatage dans la `meta` SQLite), audit via le puits réseau.

use crate::Engine;
use std::path::PathBuf;
use sy_types::{now_iso, SyError, SyResult, UpdateInfo};

/// Clé `meta` de la dernière vérification automatique (format `now_iso`).
const LAST_CHECK_KEY: &str = "updates.last_check";
/// Intervalle minimal entre deux vérifications automatiques.
const AUTO_INTERVAL_SECS: i64 = 12 * 3600;
/// Le bandeau et les réglages partagent une seule installation à la fois.
static INSTALL: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Secondes écoulées depuis un horodatage au format de `now_iso` (`None` s'il est illisible).
fn secs_since(iso: &str) -> Option<i64> {
    let then = jiff::fmt::strtime::parse("%Y-%m-%dT%H:%M:%S%z", iso).ok()?.to_timestamp().ok()?;
    Some(jiff::Timestamp::now().as_second() - then.as_second())
}

/// État « pas de vérification » (désactivée ou trop récente).
fn idle(current: &str, detail: &str) -> UpdateInfo {
    UpdateInfo {
        current_version: current.into(),
        latest_version: None,
        available: false,
        can_install: false,
        notes: String::new(),
        published_at: None,
        detail: detail.into(),
        download_only: UpdateInfo::DOWNLOAD_ONLY,
    }
}

/// L’offre relue doit correspondre à la version que l’utilisateur a choisie.
fn validate_offer(info: &UpdateInfo, expected: &str) -> SyResult<()> {
    if expected.is_empty() || info.latest_version.as_deref() != Some(expected) {
        return Err(SyError::Conflict("la version proposée a changé, vérifie à nouveau les mises à jour".into()));
    }
    if !info.available || !info.can_install {
        return Err(SyError::Other(info.detail.clone()));
    }
    Ok(())
}

impl Engine {
    /// Active ou coupe la vérification automatique des mises à jour (`app.updates`).
    pub fn set_auto_updates(&self, enabled: bool) -> SyResult<bool> {
        self.update_profile_retrying(|p| {
            p.app.updates = enabled;
            Ok(())
        })?;
        Ok(enabled)
    }

    /// Vérifie la dernière version publiée. `manual` : demande explicite de l'utilisateur
    /// (« Vérifier maintenant »), permise même si `app.updates = false` ; sinon, opt-in et
    /// cadence de 12 h respectés, sans aucune requête réseau.
    pub fn check_update(&self, current: &str, manual: bool) -> SyResult<UpdateInfo> {
        if !manual {
            if !self.profile().app.updates {
                return Ok(idle(current, "vérification automatique désactivée (app.updates = false)"));
            }
            let last = self.queue.get_meta(LAST_CHECK_KEY)?;
            if last.as_deref().and_then(secs_since).is_some_and(|s| (0..AUTO_INTERVAL_SECS).contains(&s)) {
                return Ok(idle(current, "dernière vérification il y a moins de 12 h"));
            }
            self.queue.set_meta(LAST_CHECK_KEY, &now_iso())?;
        }
        sy_llm::update::check(self.egress_sink(), current).map(|(info, _)| info)
    }

    /// Vérifie la version choisie et la signature avant le dépôt. Sous Linux, l’utilisateur
    /// décide quand lancer l’AppImage ou mettre à jour le paquet de sa distribution.
    pub fn install_update(&self, current: &str, expected: &str) -> SyResult<PathBuf> {
        let _install = INSTALL.try_lock().map_err(|_| SyError::Conflict("une mise à jour est déjà en cours".into()))?;
        let sink = self.egress_sink();
        let (info, manifest) = sy_llm::update::check(sink.clone(), current)?;
        validate_offer(&info, expected)?;
        let (name, bytes) = sy_llm::update::download_verified(sink, &manifest)?;
        let path = sy_agents::installer::stage_installer(&sy_agents::installer::download_dir()?, &name, &bytes)?;
        if !info.download_only {
            sy_agents::installer::open_installer(&path)?;
        }
        Ok(path)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Un changement entre la vérification et le clic doit imposer une nouvelle lecture.
    #[test]
    fn installation_requires_the_displayed_version_and_an_installable_offer() {
        let mut info = idle("1.0.0", "version indisponible");
        assert_eq!(info.download_only, cfg!(target_os = "linux"));
        info.latest_version = Some("1.2.0".into());
        info.available = true;
        assert!(validate_offer(&info, "1.2.0").is_err());
        info.can_install = true;
        assert!(matches!(validate_offer(&info, "1.1.0"), Err(SyError::Conflict(_))));
        assert!(validate_offer(&info, "").is_err());
        assert!(validate_offer(&info, "1.2.0").is_ok());
        info.available = false;
        assert!(validate_offer(&info, "1.2.0").is_err());
    }

    /// Horodatages : récent, ancien, illisible.
    #[test]
    fn secs_since_reads_rfc3339() {
        assert!(secs_since(&now_iso()).is_some_and(|s| (0..5).contains(&s)));
        assert!(secs_since("2000-01-01T00:00:00+0000").is_some_and(|s| s > AUTO_INTERVAL_SECS));
        assert!(secs_since("hier").is_none());
    }
}
