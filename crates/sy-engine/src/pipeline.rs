//! Exécution des étapes d'un job. Chaque étape lit/écrit ses artefacts dans
//! `sy-queue` : elle est idempotente et un job interrompu reprend là où il s'est arrêté.
//!
//! Ajouter une étape : `docs/extending/add-stage.md`.

use crate::ocr::{ocr_pdf_selected_pages, PageOcr, SelectedPagesOcr};
use crate::Engine;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::sync::Arc;
use sy_ingest::pdf::{limits as pdf_limits, PdfPageAnalysis, PdfRaster};
use sy_ingest::{Converted, Doc};
use sy_route::{RouteDecision, RouteInput, Router};
use sy_types::actions::{ActionKind, ActionOutput};
use sy_types::*;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PipelineCfg {
    pub name: String,
    pub stages: Vec<Stage>,
    #[serde(default = "d_prompt")]
    pub prompt: String,
    #[serde(default = "d_chars")]
    pub max_input_chars: usize,
    #[serde(default = "d_out")]
    pub max_output_tokens: u32,
    /// Plugins WASM exécutés juste après `redact`.
    #[serde(default)]
    pub plugins: Vec<String>,
    /// Nature de la sortie du LLM : une note (défaut) ou des faits de capture de session.
    #[serde(default)]
    pub output: PipelineOutput,
    /// Indique si ce pipeline privilégie l'application automatique fluide (ex. `capture.toml`).
    #[serde(default)]
    pub auto_apply: bool,
}

/// Contrat de sortie d'un pipeline. `Capture` : pas de routage, plans construits par `sy-plan::capture`.
/// `Cours` : routage miroir puis plan `sy-plan::courses` (sans LLM).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PipelineOutput {
    #[default]
    Note,
    Capture,
    /// Synchro de cours : fiche support + MOC construits sans LLM (`sy-plan::courses`).
    Cours,
}

fn d_prompt() -> String {
    "distill".into()
}
fn d_chars() -> usize {
    24_000
}
fn d_out() -> u32 {
    4_000
}

/// Liste triée des noms de pipelines disponibles (presets utilisateur > disque > embarqués).
pub fn list_names(user: &Path, bundled: &Path) -> Vec<String> {
    sy_config::presets::list_presets(Some(user), Some(bundled), "pipelines", "toml")
        .into_iter()
        .map(|(stem, _, _)| stem)
        .filter(|stem| !stem.is_empty() && stem.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .collect()
}

/// Charge `pipelines/<name>.toml` (presets utilisateur > disque > embarqués).
pub fn load(user: &Path, bundled: &Path, name: &str) -> SyResult<PipelineCfg> {
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(SyError::Config(format!("nom de pipeline invalide : {name}")));
    }
    let rel = format!("pipelines/{name}.toml");
    let Some((t, origin)) = sy_config::presets::read_preset(Some(user), Some(bundled), &rel) else {
        return Err(SyError::Config(format!("pipeline introuvable : {name}")));
    };
    sy_types::toml_depth::check(&t)?;
    let cfg: PipelineCfg = toml::from_str(&t).map_err(|e| SyError::Config(format!("{origin}:{rel} : {e}")))?;
    for must in [Stage::Detect, Stage::Convert, Stage::Archive, Stage::Redact, Stage::Plan, Stage::Review, Stage::Apply] {
        if !cfg.stages.contains(&must) {
            return Err(SyError::Config(format!("pipeline {name} : l'étape {must} est obligatoire (sécurité / traçabilité)")));
        }
    }
    Ok(cfg)
}

/// Estimation de tokens d'un job selon son pipeline : 0 sans étape LLM ; sinon distill
/// (`doc` borné à `max_input_chars`/4 + sortie/2) + classify (borné au classeur + 200).
pub(crate) fn estimate_pipeline_tokens(pipe: &PipelineCfg, classifier_chars: usize, doc_tokens: u64) -> u64 {
    let mut t = 0;
    if pipe.stages.contains(&Stage::Distill) {
        t += doc_tokens.min(pipe.max_input_chars as u64 / 4) + pipe.max_output_tokens as u64 / 2;
    }
    if pipe.stages.contains(&Stage::Classify) {
        t += doc_tokens.min(classifier_chars as u64 / 4) + 200;
    }
    t
}

impl Engine {
    /// Estimation d'un job (`doc_tokens` = tokens du texte, ou des octets bruts avant `Convert`).
    pub(crate) fn estimate_job_tokens(&self, pipeline: &str, doc_tokens: u64) -> u64 {
        let profile = self.profile();
        if profile.llm.policy == sy_config::LlmPolicy::Off {
            return 0;
        }
        match self.pipeline(pipeline) {
            Ok(pipe) => estimate_pipeline_tokens(&pipe, profile.llm.classifier.max_input_chars, doc_tokens),
            Err(_) => 0,
        }
    }
}

pub(crate) enum Flow {
    Next,
    /// S'arrête dans cet état (non terminal ou terminal).
    Stop(JobState, Option<String>),
    /// L'état final a déjà été persisté et émis atomiquement (ex. rebase de conflit).
    Done,
}

pub(crate) fn json<T: Serialize>(v: &T) -> Vec<u8> {
    serde_json::to_vec(v).unwrap_or_default()
}

#[derive(Serialize, Deserialize)]
struct VaultWriteIntent<'a> {
    vault: std::borrow::Cow<'a, str>,
    report: std::borrow::Cow<'a, sy_vault::ApplyReport>,
}

/// Intention d'archivage persistée avant écriture disque (SY-27) : garantit qu'une reprise
/// après un changement de mois réutilise le même chemin au lieu de créer un doublon.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct ArchivePending {
    pub vault: String,
    pub rel: String,
}

/// Archive obsolète dont la suppression a échoué lors d'une redirection/skip (SY-27).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct StaleArchive {
    pub vault: String,
    pub rel: String,
    pub sha: String,
    pub error: String,
}

fn planned_archive_rel(archive_dir: &str, raw: &[u8], name: &str, date_ym: (&str, &str)) -> String {
    let sha = sy_vault::sha256_hex(raw);
    let safe = sy_vault::render::slugify(name, 100);
    format!("{}/{}/{}/{}-{safe}", archive_dir.trim_end_matches('/'), date_ym.0, date_ym.1, &sha[..8])
}

fn parse_archive_ym(archive_dir: &str, rel: &str) -> Option<(String, String)> {
    let norm = rel.replace('\\', "/");
    let prefix = format!("{}/", archive_dir.trim_end_matches('/'));
    let rest = norm.strip_prefix(&prefix)?;
    let mut parts = rest.split('/');
    let y = parts.next()?;
    let m = parts.next()?;
    if y.len() == 4 && y.bytes().all(|b| b.is_ascii_digit()) && m.len() == 2 && m.bytes().all(|b| b.is_ascii_digit()) {
        Some((y.to_string(), m.to_string()))
    } else {
        None
    }
}

/// Fusionne pages numériques et résultats d'OCR sélectif dans l'ordre exact des pages (SY-29).
/// Retourne `(doc, uncovered_pages_1_based)`.
pub(crate) fn merge_mixed_pdf_pages(
    title: String,
    mut pages: Vec<Option<String>>,
    missing_pages: &[usize],
    ocr_result: Option<SelectedPagesOcr>,
) -> (Doc, Vec<usize>) {
    let mut meta = vec![("format".into(), "pdf".into())];
    let mut uncovered = Vec::new();
    match ocr_result {
        Some(sel) => {
            let mut by_idx: BTreeMap<usize, PageOcr> = sel.pages.into_iter().collect();
            for &idx in missing_pages {
                match by_idx.remove(&idx) {
                    Some(PageOcr::Text(t)) => {
                        if let Some(slot) = pages.get_mut(idx) {
                            *slot = Some(t);
                        }
                    }
                    Some(PageOcr::Empty) => {}
                    Some(PageOcr::Failed(_)) | None => uncovered.push(idx + 1),
                }
            }
            meta.push(("pages_ocr".into(), format!("{}/{}", sel.with_text, missing_pages.len())));
            if sel.truncated {
                let raison = if sel.stopped_by_time { "échéance dépassée" } else { "limite de pages" };
                meta.push(("ocr_tronque".into(), format!("{} page(s) sur {} traitée(s) ({raison})", sel.processed, sel.requested)));
            }
        }
        None => {
            uncovered.extend(missing_pages.iter().map(|i| i + 1));
        }
    }
    let mut out = String::new();
    for (idx, maybe_text) in pages.into_iter().enumerate() {
        let page_num = idx + 1;
        if let Some(t) = maybe_text {
            let trimmed = t.trim();
            if !trimmed.is_empty() {
                out.push_str(&format!("[page {page_num}]\n{trimmed}\n\n"));
            }
        } else if uncovered.contains(&page_num) {
            out.push_str(&format!("[page {page_num} : page scannée non OCRisée]\n\n"));
        }
    }
    if !uncovered.is_empty() {
        let list = uncovered.iter().map(usize::to_string).collect::<Vec<_>>().join(", ");
        meta.push(("uncovered_pages".into(), list.clone()));
        meta.push(("avertissement".into(), format!("PDF mixte : pages scannées non couvertes ({list})")));
    }
    let mut doc = Doc { title, text: out.trim_end().to_string(), meta };
    sy_ingest::normalize_doc(&mut doc);
    (doc, uncovered)
}

impl Engine {
    fn write_gate_for_run(&self, job: &str, run_id: i64) -> SyResult<sy_vault::FileLock> {
        let g = self.write_gate(job)?;
        if self.queue.job_run_id(job)? != Some(run_id) {
            return Err(SyError::Cancelled);
        }
        Ok(g)
    }

    fn put_json_run<T: Serialize>(&self, id: &str, run_id: i64, key: &str, v: &T) -> SyResult<()> {
        if !self.queue.put_json_for_run(id, run_id, key, v)? {
            return Err(SyError::Cancelled);
        }
        Ok(())
    }

    fn put_artifact_run(&self, id: &str, run_id: i64, key: &str, bytes: &[u8]) -> SyResult<()> {
        if !self.queue.put_artifact_for_run(id, run_id, key, bytes)? {
            return Err(SyError::Cancelled);
        }
        Ok(())
    }

    fn log_stage_breadcrumb(&self, job: &Job) {
        self.hub.log("debug", format!("job={} stage={} state={}", job.id, job.stage.as_str(), job.state.as_str()));
    }

    pub(crate) fn rollback_pending_write(&self, job: &str) -> SyResult<()> {
        let Some(intent) = self.queue.get_json::<VaultWriteIntent<'static>>(job, "write_intent")? else {
            return Ok(());
        };
        self.open_vault(&intent.vault)?.rollback_intent(&intent.report)?;
        self.queue.discard_write_intent(job)
    }

    fn apply_journaled(&self, id: &str, vault: &sy_vault::Vault, plan: &WritePlan, checkpoint: &str) -> SyResult<Vec<String>> {
        let report = vault.apply_with_intent(plan, &today(), |report| {
            self.queue.begin_vault_write(
                id,
                &VaultWriteIntent { vault: std::borrow::Cow::Borrowed(&plan.vault), report: std::borrow::Cow::Borrowed(report) },
            )
        })?;
        self.queue.commit_vault_write(id, &plan.vault, checkpoint, &report.written, &report.undo)?;
        Ok(report.written)
    }

    /// Fait avancer un job aussi loin que possible.
    #[allow(dead_code)]
    pub(crate) fn process(&self, job: Job) {
        let run_id = self.queue.job_run_id(&job.id).ok().flatten().unwrap_or(0);
        self.process_run(job, run_id);
    }

    pub(crate) fn process_run(&self, job: Job, run_id: i64) {
        let id = job.id.clone();
        {
            let mut active = self.active.lock().unwrap_or_else(|x| x.into_inner());
            // Détache tout ancien `run_id` supplanté afin que son jeton annulé n'empoisonne pas
            // `active_job_token(&id)` de la nouvelle exécution ; son propre clone reste annulé
            // et ses écritures SQLite/coffre restent cloisonnées par `run_id` (SY-66).
            let stale_keys: Vec<(String, i64)> =
                active.range((id.clone(), i64::MIN)..(id.clone(), run_id)).map(|(k, _)| k.clone()).collect();
            for k in stale_keys {
                if let Some(old) = active.remove(&k) {
                    old.token.cancel();
                }
            }
            active.insert((id.clone(), run_id), crate::ActiveJob::default());
        }
        self.process_inner(job, run_id);
        let ended = self.active.lock().unwrap_or_else(|x| x.into_inner()).remove(&(id.clone(), run_id));
        // Purgé pendant l'exécution : balayage final uniquement si la purge complète est toujours en vigueur
        // (jamais après une purge partielle qui garde `"archive"`, ni après une relance sur un nouveau `run_id`).
        if ended.map(|a| a.purged).unwrap_or(false) {
            if let Ok(Some(cur)) = self.queue.get(&id) {
                if cur.state == JobState::Cancelled && cur.last_error.as_deref().is_some_and(|e| e.starts_with("purgé")) {
                    let _ = self.queue.delete_artifacts(&id);
                }
            }
        }
    }

    fn process_inner(&self, mut job: Job, run_id: i64) {
        job.state = JobState::Running;
        match self.queue.update_for_run(&job, run_id) {
            Ok(true) => {
                job.updated_at = now_iso();
                job.acked_at = None;
            }
            // Annulé, purgé ou supplanté par un autre `run_id` avant de démarrer : rien à faire.
            Ok(false) => return,
            Err(e) => {
                let msg = e.to_string();
                self.record_worker_error(&msg);
                self.hub.log("error", msg);
                return;
            }
        }
        self.log_stage_breadcrumb(&job);
        self.emit_job(&job);
        let pipe = match self.pipeline(&job.pipeline) {
            Ok(p) => p,
            Err(e) => return self.finish(&mut job, run_id, JobState::Failed, Some(e.to_string())),
        };
        loop {
            if !pipe.stages.contains(&job.stage) && !matches!(job.stage, Stage::Review | Stage::Apply) {
                if !self.advance(&mut job, run_id) {
                    return;
                }
                continue;
            }
            let res = self.run_stage(&mut job, &pipe, run_id);
            match res {
                Ok(Flow::Next) => {
                    if !self.advance(&mut job, run_id) {
                        return;
                    }
                }
                Ok(Flow::Stop(st, msg)) => return self.finish(&mut job, run_id, st, msg),
                Ok(Flow::Done) => return,
                Err(SyError::Cancelled) => {
                    return self.finish(&mut job, run_id, JobState::Paused, Some("appel interrompu par la pause".into()));
                }
                Err(SyError::Paused(m)) => return self.finish(&mut job, run_id, JobState::Paused, Some(m)),
                Err(e @ SyError::ProviderUnreachable { .. }) => {
                    return self.finish(&mut job, run_id, JobState::Paused, Some(e.to_string()));
                }
                Err(SyError::Budget(m)) => return self.finish(&mut job, run_id, JobState::WaitingBudget, Some(m)),
                Err(
                    e @ (SyError::Jail(_)
                    | SyError::FolderNotAllowed(_)
                    | SyError::Locked(_)
                    | SyError::Sensitivity(_)
                    | SyError::Egress(_)),
                ) => {
                    // Refus de sécurité : jamais retenté automatiquement.
                    return self.finish(&mut job, run_id, JobState::Failed, Some(e.to_string()));
                }
                Err(e) => {
                    job.attempts += 1;
                    // Une conversion (PDF illisible, outil local en échec…) se reproduira à coup sûr :
                    // pas de réessai. Les réessais restent pour les étapes LLM (réseau 5xx, délai).
                    let deterministic = job.stage == Stage::Convert || matches!(e, SyError::Config(_));
                    let st = if job.attempts < 3 && !deterministic { JobState::Queued } else { JobState::Failed };
                    return self.finish(&mut job, run_id, st, Some(e.to_string()));
                }
            }
        }
    }

    /// Passe à l'étape suivante ; `false` si le job est terminé ou supplanté (`run_id`).
    pub(crate) fn advance(&self, job: &mut Job, run_id: i64) -> bool {
        match job.stage.next() {
            Some(s) => {
                job.stage = s;
                // Les étapes LLM sont derrière nous : plus rien à estimer pour ce job.
                if s > Stage::Distill {
                    job.est_tokens = 0;
                }
                match self.queue.update_for_run(job, run_id) {
                    Ok(true) => {
                        job.updated_at = now_iso();
                        if job.state != JobState::Failed {
                            job.acked_at = None;
                        }
                        self.log_stage_breadcrumb(job);
                        self.emit_job(job);
                        true
                    }
                    // Annulé, purgé ou supplanté par un autre `run_id` : on s'arrête sans événement obsolète.
                    Ok(false) => false,
                    Err(e) => {
                        let msg = e.to_string();
                        self.record_worker_error(&msg);
                        self.hub.log("error", msg);
                        false
                    }
                }
            }
            None => {
                self.finish(job, run_id, JobState::Applied, None);
                false
            }
        }
    }

    fn finish(&self, job: &mut Job, run_id: i64, st: JobState, msg: Option<String>) {
        job.state = st;
        job.last_error = msg.map(|m| self.redactor().scrub(&m));
        // Un job annulé, purgé ou relancé (`run_id` changé) en cours de route garde son état.
        match self.queue.update_for_run(job, run_id) {
            Ok(true) => {
                job.updated_at = now_iso();
                if st != JobState::Failed {
                    job.acked_at = None;
                }
                // La conversion attend encore son outil : il faudra le brut à la relance.
                let waiting_for_tool = job.last_error.as_deref().is_some_and(sy_agents::tools::is_tool_missing);
                if matches!(st, JobState::Applied | JobState::Skipped | JobState::Cancelled)
                    && !(st == JobState::Skipped && waiting_for_tool)
                {
                    let _ = self.queue.delete_transient_artifacts(&job.id);
                } else if st == JobState::Failed && !waiting_for_tool && job.source.path.as_deref().is_some_and(|p| Path::new(p).is_file())
                {
                    // SY-06 : original encore présent sur disque, inutile de gonfler SQLite avec `raw`/`doc`/`redacted`.
                    let _ = self.queue.delete_transient_artifacts_for_failed(&job.id);
                }
                self.log_stage_breadcrumb(job);
                self.emit_job(job);
            }
            Ok(false) => {}
            Err(e) => {
                let msg = e.to_string();
                self.record_worker_error(&msg);
                self.hub.log("error", msg);
            }
        }
    }

    fn doc(&self, job: &Job) -> SyResult<Doc> {
        self.queue.get_json(&job.id, "doc")?.ok_or_else(|| SyError::Other("document converti manquant".into()))
    }

    pub(crate) fn effective_policy(&self, job: &Job) -> (ReviewPolicy, f32) {
        let p = self.profile();
        let v = job.vault.as_deref().and_then(|v| p.vault(v));
        let w = match &job.source.origin {
            SourceKind::Watcher { id } => p.watcher(id),
            _ => None,
        };
        let pol = w.and_then(|w| w.policy).or(v.map(|v| v.policy)).unwrap_or_default();
        if job.pipeline == "capture"
            && p.capture.auto_apply
            && p.capture.vault.as_deref().is_some_and(|cv| job.vault.as_deref() == Some(cv))
            && pol != ReviewPolicy::NeverLlm
        {
            return (ReviewPolicy::Auto, 0.0);
        }
        (pol, v.map(|v| v.auto_threshold).unwrap_or(0.8))
    }

    /// Sensibilité du job : max(coffre, watcher, dossier imposé).
    pub(crate) fn sensitivity(&self, job: &Job, folder: Option<&str>) -> Sensitivity {
        let p = self.profile();
        let mut s = Sensitivity::Public;
        if let Some(v) = job.vault.as_deref().and_then(|v| p.vault(v)) {
            s = s.max(v.sensitivity);
            if let Some(f) = folder {
                s = s.max(v.sensitivity_of(f));
            }
        }
        if let SourceKind::Watcher { id } = &job.source.origin {
            if let Some(ws) = p.watcher(id).and_then(|w| w.sensitivity) {
                s = s.max(ws);
            }
        }
        match self.queue.get_json::<Sensitivity>(&job.id, "archive_source_sensitivity") {
            Ok(Some(source)) => s = s.max(source),
            Ok(None) => {}
            Err(_) => return Sensitivity::Secret,
        }
        // La classification (heuristique ou LLM) ne peut que relever la sensibilité.
        if let Ok(Some(c)) = self.queue.get_json::<sy_types::classify::Classification>(&job.id, "classification") {
            s = s.max(c.sensitivity);
        }
        s
    }

    /// Ne place un original dans le coffre que si le dossier d'archives est au moins aussi protégé (SY-27).
    fn archive_if_allowed(&self, job: &Job, run_id: i64, vault_id: &str, sensitivity: Sensitivity) -> SyResult<bool> {
        let profile = self.profile();
        let cfg = profile.vault(vault_id).ok_or_else(|| SyError::Config(format!("coffre inconnu : {vault_id}")))?;
        let (name, findings) = self.redactor().redact(&job.source.name);
        let sensitivity = if findings.is_empty() { sensitivity } else { Sensitivity::Secret };
        if cfg.sensitivity_of(&cfg.archive_dir) < sensitivity {
            self.hub.log("warn", format!("{} : original non archivé, protection du dossier d'archives insuffisante", job.id));
            return Ok(false);
        }
        let id = &job.id;
        let raw = self.queue.get_artifact(id, "raw")?.ok_or_else(|| SyError::Other("contenu brut manquant".into()))?;
        let existing_pending = self.queue.get_json::<Option<ArchivePending>>(id, "archive_pending")?.flatten();
        let existing_archive = self.queue.get_json::<String>(id, "archive")?;
        let existing_archive_vault = self.queue.get_json::<String>(id, "archive_vault")?;
        let (y, m) = if let Some(pending) = existing_pending.filter(|p| p.vault == vault_id) {
            parse_archive_ym(&cfg.archive_dir, &pending.rel).unwrap_or_else(year_month)
        } else if existing_archive_vault.as_deref() == Some(vault_id) {
            if let Some(rel) = existing_archive.as_deref() {
                let (y, m) = parse_archive_ym(&cfg.archive_dir, rel).unwrap_or_else(year_month);
                let pending = ArchivePending { vault: vault_id.to_string(), rel: rel.to_string() };
                self.put_json_run(id, run_id, "archive_pending", &pending)?;
                (y, m)
            } else {
                let (y, m) = year_month();
                let target_rel = planned_archive_rel(&cfg.archive_dir, &raw, &name, (&y, &m));
                let pending = ArchivePending { vault: vault_id.to_string(), rel: target_rel };
                self.put_json_run(id, run_id, "archive_pending", &pending)?;
                (y, m)
            }
        } else {
            let (y, m) = year_month();
            let target_rel = planned_archive_rel(&cfg.archive_dir, &raw, &name, (&y, &m));
            let pending = ArchivePending { vault: vault_id.to_string(), rel: target_rel };
            self.put_json_run(id, run_id, "archive_pending", &pending)?;
            (y, m)
        };
        let _gate = self.write_gate_for_run(id, run_id)?;
        let rel = self.open_vault(vault_id)?.archive_raw(&raw, &name, (&y, &m))?;
        if self.queue.job_run_id(id)? != Some(run_id) {
            return Err(SyError::Cancelled);
        }
        let rel_json = json(&rel);
        let vault_json = json(&vault_id);
        self.queue.put_artifacts(id, &[("archive", &rel_json), ("archive_vault", &vault_json), ("archive_pending", b"null")])?;
        Ok(true)
    }

    fn cleanup_old_archive(&self, job: &Job, run_id: i64, old_vault: &str, old_rel: &str) -> SyResult<()> {
        let _gate = self.write_gate_for_run(&job.id, run_id)?;
        if self.queue.other_live_job_with_archive(old_vault, old_rel, &job.id)? {
            return Ok(());
        }
        let res = self.open_vault_existing(old_vault).and_then(|src| src.purge_raw_archive(old_rel, &job.source.sha256));
        if let Err(e) = res {
            self.hub.log("warn", format!("{} : nettoyage archive obsolète impossible ({old_vault}) : {e}", job.id));
            let mut stale: Vec<StaleArchive> = self.queue.get_json(&job.id, "stale_archives")?.unwrap_or_default();
            stale.push(StaleArchive {
                vault: old_vault.to_string(),
                rel: old_rel.to_string(),
                sha: job.source.sha256.clone(),
                error: e.to_string(),
            });
            self.put_json_run(&job.id, run_id, "stale_archives", &stale)?;
        }
        Ok(())
    }

    fn convert_pdf(&self, job: &Job, run_id: i64, raw: &[u8]) -> SyResult<Result<Doc, String>> {
        let id = &job.id;
        let title = sy_ingest::title_from_name(&job.source.name);
        let analysis = sy_ingest::pdf::analyze_pages(raw).map_err(|e| SyError::Other(format!("{} : {e}", job.source.name)))?;
        match analysis {
            PdfPageAnalysis::Text(text) => {
                self.put_artifact_run(id, run_id, "mixed_pdf_uncovered", b"null")?;
                let mut doc = Doc { title, text, meta: vec![("format".into(), "pdf".into())] };
                sy_ingest::normalize_doc(&mut doc);
                Ok(Ok(doc))
            }
            PdfPageAnalysis::NeedsOcr => match self.run_needed_tool(job, "ocr", raw)? {
                Ok(mut doc) => {
                    self.put_artifact_run(id, run_id, "mixed_pdf_uncovered", b"null")?;
                    sy_ingest::normalize_doc(&mut doc);
                    Ok(Ok(doc))
                }
                Err(msg) => Ok(Err(msg)),
            },
            PdfPageAnalysis::Mixed { pages, missing_pages } => {
                let ocr_res = if sy_agents::which("tesseract").is_some() {
                    let cancel = self.cancel_token_for_tools(id);
                    let lang = self.profile().app.language.clone();
                    match PdfRaster::open(raw) {
                        Ok(raster) => {
                            match ocr_pdf_selected_pages(Arc::new(raster), &missing_pages, &cancel, pdf_limits::OCR_DEADLINE, |png, t| {
                                sy_agents::tools::ocr_image(png, &lang, t, &cancel)
                            }) {
                                Ok(sel) => Some(sel),
                                Err(SyError::Cancelled) => return Err(SyError::Cancelled),
                                Err(e) => {
                                    self.hub.log("warn", format!("{id} : OCR partiel PDF mixte impossible : {e}"));
                                    None
                                }
                            }
                        }
                        Err(e) => {
                            self.hub.log("warn", format!("{id} : rasterisation PDF mixte impossible : {e}"));
                            None
                        }
                    }
                } else {
                    None
                };
                let (doc, uncovered) = merge_mixed_pdf_pages(title, pages, &missing_pages, ocr_res);
                if uncovered.is_empty() {
                    self.put_artifact_run(id, run_id, "mixed_pdf_uncovered", b"null")?;
                } else {
                    self.put_json_run(id, run_id, "mixed_pdf_uncovered", &uncovered)?;
                }
                Ok(Ok(doc))
            }
        }
    }

    pub(crate) fn source_paused(&self, job: &Job) -> SyResult<bool> {
        let scopes = self.queue.paused_scopes()?;
        let by_watcher = matches!(&job.source.origin, SourceKind::Watcher { id } if scopes.contains(&PauseScope::Source(id.clone())));
        let by_vault = job.vault.as_ref().map(|v| scopes.contains(&PauseScope::Source(format!("vault:{v}")))).unwrap_or(false);
        Ok(by_watcher || by_vault)
    }

    pub(crate) fn run_stage(&self, job: &mut Job, pipe: &PipelineCfg, run_id: i64) -> SyResult<Flow> {
        let id = job.id.clone();
        match job.stage {
            Stage::Detect => {
                let raw = self.queue.get_artifact(&id, "raw")?.ok_or_else(|| SyError::Other("contenu brut manquant".into()))?;
                let kind = sy_ingest::detect(&job.source.name, &raw);
                self.put_json_run(&id, run_id, "kind", &kind)?;
                // Règles « skip » sur le nom : uniquement si le pipeline route, dans l'ordre exact
                // des règles et jamais si le watcher impose un dossier ou un miroir (SY-47).
                if pipe.stages.contains(&Stage::Route) {
                    let profile = self.profile_for(job);
                    let has_forced_or_mirror = match &job.source.origin {
                        SourceKind::Watcher { id: wid } => profile.watcher(wid).is_some_and(|w| w.mirror || w.folder.is_some()),
                        _ => false,
                    };
                    if let Some(reason) = Router::new(&profile)?.early_skip_on_name(&job.source.name, has_forced_or_mirror) {
                        return Ok(Flow::Stop(JobState::Skipped, Some(reason)));
                    }
                }
                Ok(Flow::Next)
            }
            Stage::Convert => {
                let raw = self.queue.get_artifact(&id, "raw")?.ok_or_else(|| SyError::Other("contenu brut manquant".into()))?;
                let kind =
                    self.queue.get_json::<sy_ingest::FileKind>(&id, "kind")?.unwrap_or_else(|| sy_ingest::detect(&job.source.name, &raw));
                let mut docs = if kind == sy_ingest::FileKind::Pdf {
                    match self.convert_pdf(job, run_id, &raw)? {
                        Ok(doc) => vec![doc],
                        Err(msg) => return Ok(Flow::Stop(JobState::Skipped, Some(msg))),
                    }
                } else {
                    let (_, conv) = match self.registry().convert(&job.source.name, &raw) {
                        Ok(x) => x,
                        Err(SyError::Egress(m)) => return Ok(Flow::Stop(JobState::Skipped, Some(m))),
                        Err(e) => return Err(e),
                    };
                    match conv {
                        Converted::Docs(d) => d,
                        Converted::NeedsTool(tool) => match self.run_needed_tool(job, &tool, &raw)? {
                            Ok(mut doc) => {
                                // Même normalisation que `Registry::convert` (borne `MAX_TEXT`, sans `\0`).
                                sy_ingest::normalize_doc(&mut doc);
                                vec![doc]
                            }
                            Err(msg) => return Ok(Flow::Stop(JobState::Skipped, Some(msg))),
                        },
                    }
                };
                if docs.is_empty() || docs.iter().all(|d| d.text.trim().is_empty()) {
                    return Ok(Flow::Stop(JobState::Skipped, Some("document vide".into())));
                }
                let has_item_sha = docs.iter().any(|d| d.meta.iter().any(|(k, _)| k == "item_sha256"));
                let d = if has_item_sha {
                    if self.queue.job_run_id(&id)? != Some(run_id) {
                        return Err(SyError::Cancelled);
                    }
                    let mut seen_in_job = std::collections::HashSet::new();
                    let mut kept = Vec::with_capacity(docs.len());
                    for d in docs {
                        let sha = d.meta.iter().find(|(k, _)| k == "item_sha256").map(|(_, v)| v.clone());
                        if let Some(ref s) = sha {
                            if !seen_in_job.insert(s.clone()) {
                                continue;
                            }
                            let key = format!("export_item:{s}");
                            if let Some(prev_id) = self.queue.get_meta(&key)? {
                                if prev_id != id && self.queue.get(&prev_id)?.is_some_and(|j| j.state != JobState::Cancelled) {
                                    continue;
                                }
                            }
                        }
                        kept.push((d, sha));
                    }
                    if kept.is_empty() {
                        return Ok(Flow::Stop(JobState::Skipped, Some("tous les éléments de l'export ont déjà été importés".into())));
                    }
                    let (first, first_sha) = kept.remove(0);
                    if let Some(s) = first_sha {
                        self.queue.set_meta(&format!("export_item:{s}"), &id)?;
                    }
                    for (d, sha) in kept {
                        let body = format!("# {}\n\n{}", d.title, d.text);
                        let name = format!("{}.md", sy_vault::render::slugify(&d.title, 80));
                        let (child, _) =
                            self.submit_bytes(&name, None, body.into_bytes(), job.source.origin.clone(), job.vault.as_deref())?;
                        if let Some(s) = sha {
                            self.queue.set_meta(&format!("export_item:{s}"), &child.id)?;
                        }
                    }
                    first
                } else {
                    // Un export de conversations produit plusieurs documents : un job par conversation.
                    if docs.len() > 1 {
                        if self.queue.job_run_id(&id)? != Some(run_id) {
                            return Err(SyError::Cancelled);
                        }
                        for d in docs.drain(1..) {
                            let body = format!("# {}\n\n{}", d.title, d.text);
                            let name = format!("{}.md", sy_vault::render::slugify(&d.title, 80));
                            self.submit_bytes(&name, None, body.into_bytes(), job.source.origin.clone(), job.vault.as_deref())?;
                        }
                    }
                    docs.remove(0)
                };
                // SY-08 : met à jour l'estimation réelle après extraction (notamment pour les PDF/scans soumis à 0).
                let classifier_chars = self.profile().llm.classifier.max_input_chars;
                let doc_tokens = estimate_tokens(&d.text.chars().take(pipe.max_input_chars.max(classifier_chars)).collect::<String>());
                job.est_tokens = self.estimate_job_tokens(&job.pipeline, doc_tokens);
                self.put_json_run(&id, run_id, "doc", &d)?;
                Ok(Flow::Next)
            }
            Stage::Archive => {
                let profile = self.profile();
                let folder = match &job.source.origin {
                    SourceKind::Watcher { id } => profile.watcher(id).and_then(|w| w.folder.as_deref()),
                    _ => None,
                };
                let routes = pipe.stages.contains(&Stage::Route);
                let mut source_sensitivity = self.sensitivity(job, folder);
                let has_findings = if routes {
                    false
                } else {
                    let (_, findings) = self.redactor().redact(&self.doc(job)?.text);
                    source_sensitivity = source_sensitivity.max(crate::classify::findings_floor(&findings));
                    !findings.is_empty()
                };
                self.put_json_run(&id, run_id, "archive_source_sensitivity", &source_sensitivity)?;
                if !routes {
                    let archive_sensitivity = if has_findings { Sensitivity::Secret } else { source_sensitivity };
                    self.archive_if_allowed(job, run_id, job.vault.as_deref().unwrap_or_default(), archive_sensitivity)?;
                }
                Ok(Flow::Next)
            }
            Stage::Redact => {
                let d = self.doc(job)?;
                let (mut text, findings) = self.redactor().redact(&d.text);
                for name in &pipe.plugins {
                    let plugin = self.load_plugin(name)?;
                    text = plugin.process(&text)?;
                    // Un plugin ne peut pas réintroduire un secret.
                    text = self.redactor().scrub(&text);
                }
                let title = self.redactor().scrub(&d.title);
                self.put_json_run(&id, run_id, "redacted", &(title, text))?;
                self.put_json_run(&id, run_id, "findings", &findings)?;
                if !findings.is_empty() {
                    self.hub.log("info", format!("{} : {} secret(s) masqué(s) avant tout envoi", job.source.name, findings.len()));
                }
                Ok(Flow::Next)
            }
            Stage::Classify => {
                self.classify_stage(job)?;
                Ok(Flow::Next)
            }
            Stage::Route => {
                // En pause globale, l'ingestion s'arrête après Redact (étapes gratuites).
                if self.queue.is_paused(&PauseScope::Global)? {
                    return Err(SyError::Paused("pause globale".into()));
                }
                if self.source_paused(job)? {
                    return Err(SyError::Paused("source en pause".into()));
                }
                let profile = self.profile_for(job);
                let (title, text): (String, String) = self.queue.get_json(&id, "redacted")?.unwrap_or_default();
                let vault = job.vault.clone().unwrap_or_default();
                let forced = match &job.source.origin {
                    SourceKind::Watcher { id } => profile.watcher(id).and_then(|w| w.folder.clone()),
                    _ => None,
                };
                let (pol, _) = self.effective_policy(job);
                let has_distill = pipe.stages.contains(&Stage::Distill);
                // Pause thermique uniquement si ce job est susceptible d'appeler un LLM :
                // les pipelines déterministes (`cours-sync`, `archive-only`, `NeverLlm`) passent.
                if has_distill && pol != ReviewPolicy::NeverLlm && profile.llm.policy != sy_config::LlmPolicy::Off {
                    self.thermal_gate()?;
                }
                let findings: Vec<sy_ingest::redact::Finding> = self.queue.get_json(&id, "findings")?.unwrap_or_default();
                let sens = self.sensitivity(job, forced.as_deref()).max(crate::classify::findings_floor(&findings));
                // Routage par contenu (D2) : seulement si une classification existe.
                let class: Option<sy_types::classify::Classification> = self.queue.get_json(&id, "classification")?;
                let paused = self.paused_providers()?;
                let resolve = |c: &sy_types::classify::Classification, s: Sensitivity| {
                    if profile.llm.policy == sy_config::LlmPolicy::Off {
                        return None;
                    }
                    let c = sy_types::classify::Classification { sensitivity: c.sensitivity.max(s), ..c.clone() };
                    sy_llm::route::resolve(&profile, &c, &paused).ok()
                };
                let route_plan = class.as_ref().and_then(|c| resolve(c, sens));
                let llm_allowed = has_distill
                    && pol != ReviewPolicy::NeverLlm
                    && profile.llm.policy != sy_config::LlmPolicy::Off
                    && (route_plan.is_some() || sy_llm::select(&profile, LlmTask::Distill, sens, &Default::default()).is_ok());
                let router = Router::new(&profile)?;
                let name = format!("{} {}", job.source.name, title);
                // Watcher `mirror` : le dossier du fichier source fait foi (ni règle ni LLM).
                let d = self.mirror_decision(job, &vault).unwrap_or_else(|| {
                    router.decide(
                        &profile,
                        &RouteInput { file_name: &name, text_head: &text, vault: &vault, forced_folder: forced.as_deref(), llm_allowed },
                    )
                });
                // Écrire le brut après le routage évite toute copie provisoire dans le coffre initial.
                if let RouteDecision::Route { vault: v, .. }
                | RouteDecision::Inbox { vault: v, .. }
                | RouteDecision::NeedsLlm { vault: v }
                | RouteDecision::ArchiveOnly { vault: v } = &d
                {
                    let dst = profile.vault(v).ok_or_else(|| SyError::Config(format!("coffre inconnu : {v}")))?;
                    let target_sensitivity = match &d {
                        RouteDecision::Route { folder, .. } => dst.sensitivity_of(folder),
                        RouteDecision::Inbox { .. } => dst.sensitivity_of(&dst.inbox_dir),
                        RouteDecision::ArchiveOnly { .. } => dst.sensitivity_of(&dst.archive_dir),
                        _ => dst.sensitivity,
                    };
                    if v != &vault && target_sensitivity < sens {
                        return Err(SyError::Sensitivity("routage vers un coffre moins protégé que la source".into()));
                    }
                    let old_rel: Option<String> = self.queue.get_json(&id, "archive")?;
                    let old_vault = self.queue.get_json::<String>(&id, "archive_vault")?.unwrap_or(vault.clone());
                    let archive_sensitivity = if findings.is_empty() { sens.max(target_sensitivity) } else { Sensitivity::Secret };
                    let archived = self.archive_if_allowed(job, run_id, v, archive_sensitivity)?;
                    if !archived && (matches!(d, RouteDecision::ArchiveOnly { .. }) || old_rel.is_some()) {
                        return Err(SyError::Sensitivity("protection du dossier d'archives insuffisante pour l'original".into()));
                    }
                    if archived && old_vault != *v {
                        if let Some(old_rel) = old_rel {
                            self.cleanup_old_archive(job, run_id, &old_vault, &old_rel)?;
                        }
                    }
                    job.vault = Some(v.clone());
                } else if matches!(d, RouteDecision::Skip { .. }) {
                    if let Some(old_rel) = self.queue.get_json::<String>(&id, "archive")? {
                        let av = self.queue.get_json::<String>(&id, "archive_vault")?.or_else(|| job.vault.clone());
                        if let Some(ov) = av.as_deref() {
                            self.cleanup_old_archive(job, run_id, ov, &old_rel)?;
                        }
                    }
                }
                self.put_json_run(&id, run_id, "route", &d)?;
                self.put_json_run(&id, run_id, "llm_allowed", &llm_allowed)?;
                // Dossier choisi par une règle : sa sensibilité peut relever celle du document.
                let eff_profile = self.profile_for(job);
                let route_plan = match (&class, &d) {
                    (Some(c), RouteDecision::Route { folder, .. }) => {
                        if eff_profile.llm.policy == sy_config::LlmPolicy::Off {
                            None
                        } else {
                            let c = sy_types::classify::Classification {
                                sensitivity: c.sensitivity.max(self.sensitivity(job, Some(folder))),
                                ..c.clone()
                            };
                            sy_llm::route::resolve(&eff_profile, &c, &paused).ok()
                        }
                    }
                    _ => route_plan,
                };
                if let Some(rp) = &route_plan {
                    self.put_json_run(&id, run_id, "route_plan", rp)?;
                }
                if !matches!(d, RouteDecision::Skip { .. } | RouteDecision::ArchiveOnly { .. }) {
                    let action = self.choose_action(job, &d, route_plan.as_ref(), llm_allowed)?;
                    self.put_json_run(&id, run_id, "action", &action)?;
                }
                match d {
                    RouteDecision::Skip { reason } => Ok(Flow::Stop(JobState::Skipped, Some(reason))),
                    RouteDecision::ArchiveOnly { .. } => Ok(Flow::Stop(JobState::Applied, Some("archivé sans note (règle)".into()))),
                    _ => Ok(Flow::Next),
                }
            }
            Stage::Distill if pipe.output == PipelineOutput::Capture => self.stage_distill_capture(job, pipe),
            Stage::Distill => self.stage_distill(job, pipe),
            Stage::Plan if pipe.output == PipelineOutput::Capture => self.stage_plan_capture(job),
            Stage::Plan if pipe.output == PipelineOutput::Cours && self.cours_folder(&id).is_some() => self.stage_plan_cours(job),
            Stage::Plan => {
                let d: RouteDecision =
                    self.queue.get_json(&id, "route")?.ok_or_else(|| SyError::Other("décision de routage manquante".into()))?;
                let archive: String = self.queue.get_json(&id, "archive")?.unwrap_or_default();
                let vault = self.open_vault(job.vault.as_deref().unwrap_or_default())?;
                let action: ActionKind = self.queue.get_json(&id, "action")?.unwrap_or_default();
                let action_out: Option<ActionOutput> = self.queue.get_json(&id, "action_output")?;
                let mut plan = if let Some(out) = self.queue.get_json::<DistillOutput>(&id, "distill")? {
                    let usage: Vec<Usage> = self.queue.get_json(&id, "usage")?.unwrap_or_default();
                    sy_plan::from_distill(&id, &vault, &out, &archive, usage)?
                } else if action != ActionKind::Create && (action_out.is_some() || action == ActionKind::Tasks) {
                    let usage: Vec<Usage> = self.queue.get_json(&id, "usage")?.unwrap_or_default();
                    let (title, text): (String, String) = self.queue.get_json(&id, "redacted")?.unwrap_or_default();
                    let title = if title.trim().is_empty() { sy_ingest::title_from_name(&job.source.name) } else { title };
                    let (journal_dir, tasks_note) = self.action_locations(&vault);
                    sy_plan::actions::build_action(sy_plan::actions::ActionInput {
                        job_id: &id,
                        vault: &vault,
                        kind: action,
                        output: action_out.as_ref(),
                        source: &archive,
                        original_text: &text,
                        title_of_source: &title,
                        today: &today(),
                        journal_dir: &journal_dir,
                        tasks_note: &tasks_note,
                        usage,
                    })?
                } else {
                    let (title, text): (String, String) = self.queue.get_json(&id, "redacted")?.unwrap_or_default();
                    let (folder, note_type, conf, why) = match &d {
                        RouteDecision::Route { folder, note_type, rule, .. } => {
                            (folder.clone(), note_type.clone().unwrap_or_else(|| "note".into()), 1.0, format!("règle {rule}"))
                        }
                        RouteDecision::Inbox { reason, .. } => (vault.inbox_dir.clone(), "note".into(), 0.5, reason.clone()),
                        _ => (vault.inbox_dir.clone(), "note".into(), 0.3, "LLM indisponible".into()),
                    };
                    let title = if title.trim().is_empty() { sy_ingest::title_from_name(&job.source.name) } else { title };
                    sy_plan::build(sy_plan::PlanInput {
                        job_id: &id,
                        vault: &vault,
                        folder: &folder,
                        title: &title,
                        note_type: &note_type,
                        tags: &[],
                        summary: "",
                        body: &text,
                        source: &archive,
                        links: &[],
                        confidence: conf,
                        rationale: &why,
                        usage: vec![],
                    })?
                };
                // Si la source est une image archivée, on l'intègre visuellement (`![[...]]`) dans la note créée.
                let kind: Option<sy_ingest::FileKind> = self.queue.get_json(&id, "kind")?;
                if kind == Some(sy_ingest::FileKind::Image) && !archive.trim().is_empty() {
                    let embed = format!("![[{archive}]]");
                    for op in &mut plan.ops {
                        if let WriteOp::CreateNote { body, .. } = op {
                            if !body.contains(&embed) {
                                if let Some((h, rest)) = body.split_once("\n\n") {
                                    *body = format!("{h}\n\n{embed}\n\n{rest}");
                                } else {
                                    *body = format!("{body}\n\n{embed}");
                                }
                            }
                        }
                    }
                }
                // Injecte les métadonnées Web/document (`source_url`, `author`, `published`) dans le frontmatter.
                let doc_meta = self.queue.get_json::<sy_ingest::Doc>(&id, "doc")?.map(|d| d.meta).unwrap_or_default();
                if !doc_meta.is_empty() {
                    for op in &mut plan.ops {
                        if let WriteOp::CreateNote { frontmatter, .. } = op {
                            for key in ["source_url", "author", "published"] {
                                if let Some((_, val)) = doc_meta.iter().find(|(k, v)| k == key && !v.trim().is_empty()) {
                                    if !frontmatter.iter().any(|(k, _)| k == key) {
                                        let clean = self.redactor().scrub(val.trim());
                                        if !clean.trim().is_empty() {
                                            frontmatter.push((key.to_string(), clean));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                self.put_json_run(&id, run_id, "plan", &plan)?;
                Ok(Flow::Next)
            }
            Stage::Review => {
                let plan_bytes = self.queue.get_artifact(&id, "plan")?.ok_or_else(|| SyError::Other("plan manquant".into()))?;
                let plan: WritePlan = serde_json::from_slice(&plan_bytes).map_err(|e| SyError::Other(e.to_string()))?;
                let plan_sha = sy_vault::sha256_hex(&plan_bytes);
                if self.queue.get_json::<bool>(&id, "approved")?.unwrap_or(false)
                    && self.queue.get_artifact(&id, "approved_plan_sha")?.as_deref() == Some(plan_sha.as_bytes())
                {
                    return Ok(Flow::Next);
                }
                // Désaccord entre deux modèles (mode vote) : revue humaine quelle que soit la politique.
                if self.queue.get_json::<bool>(&id, "force_review")?.unwrap_or(false) {
                    return Ok(Flow::Stop(JobState::NeedsReview, Some("désaccord entre les modèles : vérifiez l'aperçu".into())));
                }
                // SY-29 : PDF mixte dont certaines pages scannées n'ont pas pu être OCRisées.
                if let Some(uncovered) =
                    self.queue.get_json::<Option<Vec<usize>>>(&id, "mixed_pdf_uncovered")?.flatten().filter(|v| !v.is_empty())
                {
                    let list = uncovered.iter().map(usize::to_string).collect::<Vec<_>>().join(", ");
                    return Ok(Flow::Stop(
                        JobState::NeedsReview,
                        Some(format!("PDF mixte incomplet : pages scannées non OCRisées ({list}) — vérifiez l'aperçu")),
                    ));
                }
                // Synthèse Map-Reduce partielle : revue humaine requise plutôt qu'application silencieuse.
                if let Some(sp) = self.queue.get_json::<crate::actions::SynthesisPartial>(&id, "synthesis_partial")? {
                    return Ok(Flow::Stop(
                        JobState::NeedsReview,
                        Some(format!(
                            "synthèse partielle ({}/{} parties, ~{}%) : vérifiez l'aperçu",
                            sp.parts_done, sp.parts_total, sp.coverage_pct
                        )),
                    ));
                }
                let (pol, threshold) = self.effective_policy(job);
                let auto = match pol {
                    ReviewPolicy::NeverLlm => true,
                    ReviewPolicy::Auto => plan.confidence >= threshold,
                    ReviewPolicy::Review => false,
                };
                if auto {
                    self.put_json_run(&id, run_id, "approved", &true)?;
                    self.put_artifact_run(&id, run_id, "approved_plan_sha", plan_sha.as_bytes())?;
                    Ok(Flow::Next)
                } else {
                    Ok(Flow::Stop(JobState::NeedsReview, None))
                }
            }
            Stage::Apply => {
                let _gate = self.write_gate_for_run(&id, run_id)?;
                self.rollback_pending_write(&id)?;
                let plan_bytes = self.queue.get_artifact(&id, "plan")?.ok_or_else(|| SyError::Other("plan manquant".into()))?;
                let mut plan: WritePlan = serde_json::from_slice(&plan_bytes).map_err(|e| SyError::Other(e.to_string()))?;
                if let Some(written) = self.queue.get_json::<Vec<String>>(&id, "applied")? {
                    self.index_written(&plan.vault, &written);
                    self.mark_capture_applied(job);
                    return Ok(Flow::Next);
                }
                // SY-65 : refuse d'écrire si le plan ne correspond pas à la révision approuvée.
                let plan_sha = sy_vault::sha256_hex(&plan_bytes);
                if self.queue.get_artifact(&id, "approved_plan_sha")? != Some(plan_sha.as_bytes().to_vec()) {
                    job.stage = Stage::Review;
                    return Ok(Flow::Stop(JobState::NeedsReview, Some("plan modifié : nouvelle revue requise".into())));
                }
                let vault = self.open_vault(&plan.vault)?;
                if self.profile().vault(&plan.vault).map(|v| v.git_snapshot).unwrap_or(false) {
                    let _vlock = vault.lock_guard();
                    if let Err(e) = sy_agents::git::snapshot(vault.root(), &format!("synapse : avant le job {id}")) {
                        self.hub.log("warn", format!("snapshot git impossible : {e}"));
                    }
                }
                let written = match self.apply_journaled(&id, &vault, &plan, "applied") {
                    Ok(r) => r,
                    Err(SyError::Conflict(path)) => {
                        self.rollback_pending_write(&id)?;
                        // Modifié entre-temps (Obsidian, synchro) : on replanifie et on renvoie en revue atomiquement (SY-65).
                        sy_plan::rebase(&mut plan, &vault)?;
                        if self.queue.job_run_id(&id)? != Some(run_id) {
                            return Err(SyError::Cancelled);
                        }
                        let new_bytes = serde_json::to_vec(&plan).map_err(|e| SyError::Other(e.to_string()))?;
                        let msg = self.redactor().scrub(&format!("{path} a changé depuis la planification : vérifiez l'aperçu"));
                        match self.queue.rebase_plan_for_review(&id, &new_bytes, &msg) {
                            Ok(Some(rebased)) => {
                                *job = rebased;
                                self.log_stage_breadcrumb(job);
                                self.emit_job(job);
                                return Ok(Flow::Done);
                            }
                            Ok(None) => return Ok(Flow::Done),
                            Err(e) => {
                                let err_msg = e.to_string();
                                self.record_worker_error(&err_msg);
                                return Err(e);
                            }
                        }
                    }
                    Err(e) => return Err(e),
                };
                self.index_written(&plan.vault, &written); // index de recherche (best effort)
                self.mark_capture_applied(job);
                Ok(Flow::Next)
            }
            Stage::Garden => {
                let _gate = self.write_gate_for_run(&id, run_id)?;
                self.rollback_pending_write(&id)?;
                // SY-58 : sur reprise après checkpoint `garden_applied`, réindexe les notes modifiées.
                if let Some(raw_garden) = self.queue.get_artifact(&id, "garden_applied")? {
                    let vault_id =
                        job.vault.clone().or_else(|| self.queue.get_json::<WritePlan>(&id, "plan").ok().flatten().map(|p| p.vault));
                    if let (Some(v), Ok(garden_written)) = (vault_id.as_deref(), serde_json::from_slice::<Vec<String>>(&raw_garden)) {
                        self.index_written(v, &garden_written);
                    }
                    return Ok(Flow::Next);
                }
                let written: Vec<String> = self.queue.get_json(&id, "applied")?.unwrap_or_default();
                let profile = self.profile();
                let vcfg = job.vault.as_deref().and_then(|v| profile.vault(v)).cloned();
                let gardened = vcfg.as_ref().map(|c| c.gardened).unwrap_or(true);
                if let (Some(v), false, true) = (job.vault.as_deref(), written.is_empty(), gardened) {
                    let only: Vec<String> = written.iter().map(|w| w.trim_end_matches(".md").to_string()).collect();
                    let r = self.open_vault(v).and_then(|vault| {
                        if let Some(plan) = sy_garden::autolink_plan_with(&vault, vcfg.as_ref(), Some(&only), 5, true)? {
                            let garden_written = self.apply_journaled(&id, &vault, &plan, "garden_applied")?;
                            self.index_written(&plan.vault, &garden_written);
                        }
                        Ok(())
                    });
                    if let Err(e) = r {
                        if self.queue.get_artifact(&id, "write_intent")?.is_some() {
                            return Err(e);
                        }
                        self.hub.log("warn", format!("jardinage : {e}"));
                    }
                }
                Ok(Flow::Next)
            }
        }
    }

    pub(crate) fn load_plugin(&self, name: &str) -> SyResult<sy_plugins::Plugin> {
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(SyError::Config(format!("nom de plugin invalide : {name}")));
        }
        let dirs = [self.paths.config_dir.join("plugins"), self.presets_dir.join("../plugins")];
        for d in dirs {
            let p = d.join(name);
            if p.join("plugin.toml").is_file() {
                return sy_plugins::Plugin::load_dir(&p);
            }
        }
        Err(SyError::Config(format!("plugin introuvable : {name}")))
    }

    /// Liste tous les plugins WASM découverts (utilisateur prioritaire sur livré) et leurs pipelines actifs.
    pub fn list_plugins(&self) -> SyResult<PluginsOverview> {
        let pipelines = list_names(&self.paths.user_presets(), &self.presets_dir);
        let mut by_plugin: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for pipe_name in &pipelines {
            if let Ok(cfg) = self.pipeline(pipe_name) {
                for pname in cfg.plugins {
                    by_plugin.entry(pname).or_default().push(pipe_name.clone());
                }
            }
        }

        let dirs = [(self.paths.config_dir.join("plugins"), true), (self.presets_dir.join("../plugins"), false)];
        let mut seen_folders: BTreeSet<String> = BTreeSet::new();
        let mut seen_names: BTreeSet<String> = BTreeSet::new();
        let mut plugins: Vec<PluginInfo> = Vec::new();

        for (dir, user_installed) in dirs {
            for (plug_path, loaded) in sy_plugins::discover(&dir) {
                let folder = plug_path.file_name().and_then(|s| s.to_str()).unwrap_or("").to_string();
                if folder.is_empty() || !seen_folders.insert(folder.clone()) {
                    continue;
                }
                match loaded {
                    Ok(plugin) => {
                        let name = plugin.manifest.name.clone();
                        if !seen_names.insert(name.clone()) {
                            continue;
                        }
                        let active_pipes = by_plugin.remove(&name).unwrap_or_default();
                        plugins.push(PluginInfo {
                            name,
                            version: plugin.manifest.version,
                            description: plugin.manifest.description,
                            stage: plugin.manifest.stage,
                            permissions: plugin.manifest.permissions,
                            path: plug_path.display().to_string(),
                            user_installed,
                            enabled: !active_pipes.is_empty(),
                            pipelines: active_pipes,
                            error: None,
                        });
                    }
                    Err(e) => {
                        if !seen_names.insert(folder.clone()) {
                            continue;
                        }
                        let active_pipes = by_plugin.remove(&folder).unwrap_or_default();
                        plugins.push(PluginInfo {
                            name: folder,
                            version: String::new(),
                            description: String::new(),
                            stage: "redact".into(),
                            permissions: vec![],
                            path: plug_path.display().to_string(),
                            user_installed,
                            enabled: !active_pipes.is_empty(),
                            pipelines: active_pipes,
                            error: Some(e.to_string()),
                        });
                    }
                }
            }
        }

        plugins.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(PluginsOverview { plugins, pipelines })
    }

    /// Active ou désactive un plugin WASM sur un pipeline et persiste atomiquement la surcharge utilisateur.
    pub fn toggle_plugin(&self, name: &str, pipeline: &str, enabled: bool) -> SyResult<PluginsOverview> {
        if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
            return Err(SyError::Config(format!("nom de plugin invalide : {name}")));
        }
        if enabled {
            self.load_plugin(name)?;
        }
        let mut cfg = self.pipeline(pipeline)?;
        if enabled {
            if !cfg.plugins.iter().any(|p| p == name) {
                cfg.plugins.push(name.to_string());
            }
        } else {
            cfg.plugins.retain(|p| p != name);
        }
        let toml_text = toml::to_string_pretty(&cfg).map_err(|e| SyError::Config(format!("sérialisation pipeline {pipeline} : {e}")))?;
        self.paths.write_user_pipeline(pipeline, &toml_text)?;
        self.list_plugins()
    }

    /// Exécute un plugin WASM en bac à sable sur un texte d'exemple et masque tout secret éventuel en sortie.
    pub fn test_plugin(&self, name: &str, sample_text: &str) -> SyResult<PluginTestResult> {
        let plugin = self.load_plugin(name)?;
        let t0 = std::time::Instant::now();
        let raw = plugin.process_sandbox_test(sample_text)?;
        let duration_ms = t0.elapsed().as_millis() as u64;
        let output = self.redactor().scrub(&raw);
        let changed = output != sample_text;
        Ok(PluginTestResult { plugin: plugin.manifest.name, output, duration_ms, changed })
    }
}
