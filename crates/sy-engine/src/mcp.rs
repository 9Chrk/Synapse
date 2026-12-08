//! Façade MCP de [`Engine`] : interrogation mémoire, inspection de coffres/notes
//! et proposition d'écriture strictement bornée par [`WritePlan`] et `sy-vault`.
//!
//! Aucun réseau, aucune écriture directe sur disque : toute mutation passe par
//! le redactor, un `WritePlan` pré-validé et la file `sy-queue` (revue / undo).

use crate::Engine;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use sy_types::{now_iso, today, JobKind, JobState, ReviewPolicy, SourceKind, SourceRef, Stage, SyError, SyResult, WriteOp, WritePlan};
use sy_vault::Vault;

static MCP_SEQ: AtomicU64 = AtomicU64::new(0);

/// Résumé d'un coffre exposé au client MCP (aucun chemin système absolu).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct McpVaultSummary {
    pub id: String,
    pub policy: ReviewPolicy,
    pub note_count: usize,
    pub allowed_folders: Vec<String>,
    pub available: bool,
}

/// Mode d'écriture demandé par l'outil MCP `propose_note`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProposeMode {
    #[default]
    Create,
    Append,
}

/// Requête d'écriture proposée par un agent via MCP (`propose_note`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProposeNoteRequest {
    pub vault: String,
    pub path: String,
    pub title: String,
    pub body: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub links: Vec<String>,
    #[serde(default)]
    pub mode: ProposeMode,
}

/// Résultat d'une proposition d'écriture MCP.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProposeNoteOutcome {
    pub status: String,
    pub job_id: String,
    pub vault: String,
    pub path: String,
    pub ops_count: usize,
    pub written: Vec<String>,
    pub undo_command: Option<String>,
}

fn format_tags(tags: &[String]) -> String {
    let mut clean: Vec<String> = tags
        .iter()
        .map(|t| t.trim().trim_start_matches('#').to_string())
        .filter(|t| !t.is_empty() && t.chars().all(|c| c.is_alphanumeric() || "-_/".contains(c)))
        .collect();
    if clean.is_empty() {
        clean.push("note".into());
    }
    clean.dedup();
    format!("[{}]", clean.join(", "))
}

fn unique_candidate_path(vault: &Vault, clean_path: &str) -> SyResult<String> {
    if !vault.exists(clean_path) {
        return Ok(clean_path.to_string());
    }
    let p = Path::new(clean_path);
    let stem = p.file_stem().and_then(|s| s.to_str()).unwrap_or("note");
    let dir = p.parent().and_then(|d| d.to_str()).unwrap_or("");
    for i in 2u32.. {
        let candidate = if dir.is_empty() { format!("{stem} {i}.md") } else { format!("{dir}/{stem} {i}.md") };
        vault.jail(&candidate)?;
        if !vault.exists(&candidate) {
            return Ok(candidate);
        }
    }
    Err(SyError::Other("impossible d'allouer un chemin de note unique".into()))
}

impl Engine {
    /// Liste les coffres configurés sans divulguer les chemins système absolus.
    pub fn mcp_list_vaults(&self) -> SyResult<Vec<McpVaultSummary>> {
        let profile = self.profile();
        let mut out = Vec::with_capacity(profile.vaults.len());
        for vcfg in &profile.vaults {
            match self.open_vault_existing(&vcfg.id) {
                Ok(v) => out.push(McpVaultSummary {
                    id: vcfg.id.clone(),
                    policy: vcfg.policy,
                    note_count: v.iter_notes().len(),
                    allowed_folders: v.allowed_folders().to_vec(),
                    available: true,
                }),
                Err(_) => out.push(McpVaultSummary {
                    id: vcfg.id.clone(),
                    policy: vcfg.policy,
                    note_count: 0,
                    allowed_folders: vcfg.allowed_folders(),
                    available: false,
                }),
            }
        }
        Ok(out)
    }

    /// Inventaire compact des notes d'un coffre, filtrable par sous-dossier vérifié via la jail.
    pub fn mcp_list_notes(&self, vault: &str, folder: Option<&str>, limit: usize) -> SyResult<Vec<String>> {
        let v = self.open_vault_existing(vault)?;
        let cap = limit.clamp(1, 500);
        let prefix = match folder.map(str::trim).filter(|s| !s.is_empty()) {
            Some(raw) => {
                let norm = raw.replace('\\', "/");
                let clean = norm.trim_end_matches('/');
                if !sy_types::distill::is_safe_relative(clean) {
                    return Err(SyError::Jail(format!("{raw} (chemin non relatif ou traversée)")));
                }
                let _ = v.jail(clean)?;
                Some(clean.to_string())
            }
            None => None,
        };
        let notes = v.iter_notes();
        let iter = notes.into_iter().filter(|n| match &prefix {
            Some(p) => n == p || n.starts_with(&format!("{p}/")),
            None => true,
        });
        Ok(iter.take(cap).collect())
    }

    /// Lit une note via la jail du coffre puis masque tout secret détecté avant renvoi au client MCP.
    pub fn mcp_read_note(&self, vault: &str, path: &str) -> SyResult<String> {
        let raw = self.read_note(vault, path)?;
        Ok(self.scrub_secrets(&raw))
    }

    /// Valide, masque et soumet une proposition de note via `WritePlan` + `sy-vault`.
    pub fn mcp_propose_note(&self, req: ProposeNoteRequest) -> SyResult<ProposeNoteOutcome> {
        let profile = self.profile();
        let vcfg = profile.vault(&req.vault).ok_or_else(|| SyError::Config(format!("coffre inconnu : {}", req.vault)))?.clone();
        if vcfg.policy == ReviewPolicy::NeverLlm {
            return Err(SyError::Config(format!("le coffre '{}' est en mode never_llm : aucune écriture MCP autorisée", req.vault)));
        }
        let v = self.open_vault_existing(&req.vault)?;
        if req.path.trim().is_empty() {
            return Err(SyError::InvalidOutput("chemin de note vide".into()));
        }
        let clean_path = Vault::note_rel(&req.path);
        v.jail(&clean_path)?;
        if !v.folder_allowed(&clean_path) {
            return Err(SyError::FolderNotAllowed(clean_path));
        }
        let stem = Path::new(&clean_path).file_stem().and_then(|s| s.to_str()).unwrap_or("").trim();
        if stem.is_empty() {
            return Err(SyError::InvalidOutput("nom de note vide".into()));
        }

        let redactor = self.redactor();
        let clean_title = redactor.scrub(&req.title).replace(['\n', '\r'], " ").trim().to_string();
        let clean_body = redactor.scrub(&req.body).trim().to_string();
        if clean_title.is_empty() || clean_body.is_empty() {
            return Err(SyError::InvalidOutput("titre ou contenu vide".into()));
        }
        let clean_tags: Vec<String> = req.tags.iter().map(|t| redactor.scrub(t).trim().to_string()).filter(|t| !t.is_empty()).collect();
        let clean_links: Vec<String> = req.links.iter().map(|l| redactor.scrub(l).trim().to_string()).filter(|l| !l.is_empty()).collect();

        let (final_path, is_append) = match req.mode {
            ProposeMode::Create => (unique_candidate_path(&v, &clean_path)?, false),
            ProposeMode::Append => {
                let exists = v.exists(&clean_path);
                (clean_path, exists)
            }
        };

        let day = today();
        let mut ops = if is_append {
            vec![WriteOp::AppendSection { path: final_path.clone(), heading: clean_title.clone(), body: clean_body }]
        } else {
            let note_body = if clean_body.starts_with("# ") { clean_body } else { format!("# {clean_title}\n\n{clean_body}") };
            let fm = vec![
                ("title".into(), clean_title),
                ("type".into(), "note".into()),
                ("tags".into(), format_tags(&clean_tags)),
                ("created".into(), day.clone()),
                ("updated".into(), day.clone()),
                ("source".into(), "mcp".into()),
            ];
            vec![WriteOp::CreateNote { path: final_path.clone(), frontmatter: fm, body: note_body }]
        };

        let existing = v.iter_notes();
        for link in clean_links {
            let norm = link.trim().trim_end_matches(".md");
            if let Some(target) = existing.iter().find(|n| n.as_str() == norm) {
                let label = target.rsplit('/').next().unwrap_or(target).to_string();
                ops.push(WriteOp::AddLink { from: final_path.clone(), to: target.clone(), label });
            }
        }

        let base = vec![(final_path.clone(), v.fingerprint(&final_path)?)];
        let mut plan = WritePlan {
            job_id: "mcp-pending".into(),
            vault: v.id.clone(),
            ops,
            confidence: 1.0,
            rationale: "proposition MCP".into(),
            provider_usage: vec![],
            base,
        };
        v.preview(&plan, &day)?;

        let seq = MCP_SEQ.fetch_add(1, Ordering::Relaxed);
        let sha =
            sy_ingest::sha256_hex(format!("mcp:{}:{}:{}:{}:{}", std::process::id(), now_iso(), seq, req.vault, final_path).as_bytes());
        let source = SourceRef { origin: SourceKind::Cli, path: None, name: format!("mcp:{final_path}"), sha256: sha };
        let (job, _) =
            self.queue.enqueue_at(JobKind::Text, source, "ingest-default", Some(&v.id), 10, 0, Stage::Review, JobState::Paused)?;
        plan.job_id = job.id.clone();
        if let Some(WriteOp::CreateNote { frontmatter, .. }) = plan.ops.first_mut() {
            frontmatter.push(("sy_job".into(), job.id.clone()));
        }
        self.queue.put_json(&job.id, "plan", &plan)?;
        let queued_job = self.queue.transition_state(&job.id, JobState::Paused, JobState::NeedsReview, None)?.unwrap_or(job);

        let ops_count = plan.ops.len();
        match vcfg.policy {
            ReviewPolicy::Review => {
                self.emit_job(&queued_job);
                Ok(ProposeNoteOutcome {
                    status: "needs_review".into(),
                    job_id: queued_job.id,
                    vault: v.id,
                    path: final_path,
                    ops_count,
                    written: vec![],
                    undo_command: None,
                })
            }
            ReviewPolicy::Auto => {
                let final_job = self.approve(&queued_job.id, None)?;
                if final_job.state == JobState::Applied {
                    let written: Vec<String> = self.queue.get_json(&final_job.id, "applied")?.unwrap_or_default();
                    let jid = final_job.id.clone();
                    Ok(ProposeNoteOutcome {
                        status: "applied".into(),
                        job_id: final_job.id,
                        vault: v.id,
                        path: final_path,
                        ops_count,
                        written,
                        undo_command: Some(format!("sy undo {jid}")),
                    })
                } else if final_job.state == JobState::NeedsReview {
                    Ok(ProposeNoteOutcome {
                        status: "needs_review".into(),
                        job_id: final_job.id,
                        vault: v.id,
                        path: final_path,
                        ops_count,
                        written: vec![],
                        undo_command: None,
                    })
                } else {
                    Err(SyError::Other(
                        final_job.last_error.unwrap_or_else(|| format!("application MCP échouée ({})", final_job.state.as_str())),
                    ))
                }
            }
            ReviewPolicy::NeverLlm => unreachable!("vérifié en début de mcp_propose_note"),
        }
    }
}
