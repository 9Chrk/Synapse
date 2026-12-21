//! Valeurs typées du questionnaire et cibles issues de choix déjà validés.
use super::{Answer, Effect, Kind, Question, SyError, SyResult};
use std::collections::BTreeMap;

impl Question {
    /// Valide les réponses libres côté moteur, y compris les réponses JSON de la CLI.
    pub fn check_answer(&self, answer: Option<&Answer>) -> SyResult<()> {
        let expects_model =
            self.effects.iter().any(|e| matches!(e, Effect::Set { set } if set.values().any(|v| v.as_str() == Some("{{model}}"))));
        if expects_model {
            let model = match answer {
                Some(Answer::Free(value)) => value.trim(),
                _ => "",
            };
            // Ne jamais réafficher le contenu du champ dans l'erreur, notamment en cas de collage malheureux.
            if model.is_empty()
                || model.len() > 256
                || model.eq_ignore_ascii_case("A-RENSEIGNER")
                || model.starts_with('-')
                || model.to_ascii_lowercase().starts_with("sk-")
                || model.contains("://")
                || !model.bytes().all(|c| c.is_ascii_alphanumeric() || b"-._/+@:#".contains(&c))
            {
                return Err(SyError::Config("identifiant du modèle attendu. La clé API se renseigne séparément dans le trousseau.".into()));
            }
        }
        match (&self.kind, answer) {
            (Kind::Single, Some(Answer::Choices(ids))) if ids.len() != 1 => {
                Err(SyError::Config(format!("{} : une seule option attendue", self.id)))
            }
            (Kind::Single | Kind::Multi, Some(Answer::Free(_))) | (Kind::Text | Kind::Path | Kind::Number, Some(Answer::Choices(_))) => {
                Err(SyError::Config(format!("{} : type de réponse inattendu", self.id)))
            }
            _ => Ok(()),
        }
    }
}

/// Un segment dynamique n'accepte qu'une option déclarée d'une question simple déjà traitée.
/// Aucune valeur libre et aucun séparateur de chemin ne sont interpolés.
pub(super) fn resolve_target(path: &str, choices: &BTreeMap<&str, &str>) -> SyResult<String> {
    path.split('.')
        .map(|part| {
            let Some(question) = part.strip_prefix("{{choice:").and_then(|v| v.strip_suffix("}}")) else {
                return Ok(part);
            };
            choices
                .get(question)
                .copied()
                .filter(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
                .ok_or_else(|| SyError::Config(format!("choix manquant ou invalide pour {question}")))
        })
        .collect::<SyResult<Vec<_>>>()
        .map(|parts| parts.join("."))
}
