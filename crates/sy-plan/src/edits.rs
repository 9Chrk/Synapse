//! Report des changements de titre et de dossier sur les opérations liées du plan.
use super::{rewrite_wikilinks, strip_md, BTreeMap, Vault, WriteOp, WritePlan};
use sy_types::{OpPreview, SyError, SyResult};

/// Garde les empreintes d’origine et lie chaque nouvelle cible aux octets du diff,
/// sans seconde lecture susceptible de voir un autre état du disque.
pub fn bind_preview(plan: &mut WritePlan, original: &WritePlan, preview: &[OpPreview]) -> SyResult<()> {
    if preview.len() != plan.ops.len() {
        return Err(SyError::Conflict("aperçu incomplet du plan édité".into()));
    }
    super::update_base(plan, &original.base, |index, op, path| {
        let view = &preview[index];
        let before = if view.path == path {
            view.before.as_deref()
        } else if matches!(op, WriteOp::MoveToInbox { .. }) {
            // Le déplacement montre l’arrivée, dont le contenu est celui de la source.
            Some(view.after.as_str())
        } else {
            return Err(SyError::Conflict("la destination diffère de l’aperçu".into()));
        };
        Ok(before.map(|text| sy_ingest::sha256_hex(text.as_bytes())))
    })
}

/// L’éditeur garde l’ordre des opérations. Une création renommée emporte les ajouts
/// associés et les liens internes, sans modifier la note à l’ancien emplacement.
pub fn follow_renames(original: &WritePlan, edited: &mut WritePlan) {
    let mut renamed = BTreeMap::new();
    for (before, after) in original.ops.iter().zip(&edited.ops) {
        if let (WriteOp::CreateNote { path: old, .. }, WriteOp::CreateNote { path: new, .. }) = (before, after) {
            let (old, new) = (Vault::note_rel(old), Vault::note_rel(new));
            if old != new {
                renamed.insert(strip_md(&old).to_owned(), strip_md(&new).to_owned());
            }
        }
    }
    if renamed.is_empty() {
        return;
    }
    for op in &mut edited.ops {
        match op {
            WriteOp::CreateNote { body, .. } => *body = rewrite_wikilinks(body, &renamed),
            WriteOp::AppendBullet { path, bullet: text, .. } | WriteOp::AppendSection { path, body: text, .. } => {
                retarget(path, &renamed);
                *text = rewrite_wikilinks(text, &renamed);
            }
            WriteOp::AddLink { from, to, .. } => {
                retarget(from, &renamed);
                if let Some(new) = renamed.get(strip_md(&Vault::note_rel(to))) {
                    to.clone_from(new);
                }
            }
            // Le déplacement et la maintenance visent des notes qui existaient déjà.
            WriteOp::MoveToInbox { .. }
            | WriteOp::ReplaceMarkedBlock { .. }
            | WriteOp::PruneBullets { .. }
            | WriteOp::ArchiveSection { .. } => {}
        }
    }
}

/// Résout chaque cible une fois, même si deux notes échangent leurs noms.
fn retarget(path: &mut String, renamed: &BTreeMap<String, String>) {
    if let Some(new) = renamed.get(strip_md(&Vault::note_rel(path))) {
        *path = format!("{new}.md");
    }
}
