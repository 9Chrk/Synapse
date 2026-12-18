//! Régénère les textes du questionnaire de démonstration depuis les données embarquées.
use serde_json::Value;
use std::path::Path;
use sy_onboarding::Questionnaire;

/// Exclut les effets réservés au moteur et conserve les champs utiles au rendu.
fn presentation(mut value: Value) -> Value {
    if let Some(fields) = value.as_object_mut() {
        fields.retain(|name, value| name != "effects" && !value.is_null());
    }
    value
}

/// Produit la même fixture compacte sur toutes les machines, sans lire les presets personnels.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let q = Questionnaire::parse(&std::fs::read_to_string(root.join("presets/questionnaire.yaml"))?)?;
    let target = root.join("app/ui/src/ipc/mock-questionnaire.ts");
    let mut out = String::from("// Copie de présentation du questionnaire. Régénérer avec `just gen-questionnaire`.\nimport type { Question } from \"./api\";\n\nexport const MOCK_QUESTIONNAIRE: Question[] = [\n");
    for question in q.questions {
        let mut data = presentation(serde_json::to_value(question)?);
        if let Some(options) = data["options"].as_array_mut() {
            for option in options {
                *option = presentation(option.take());
            }
        }
        let text = serde_json::to_string_pretty(&data)?;
        out.push_str("  ");
        out.push_str(&text.replace('\n', "\n  "));
        out.push_str(",\n");
    }
    out.push_str("];\n");
    if std::env::args().any(|arg| arg == "--check") {
        if std::fs::read_to_string(&target)?.replace("\r\n", "\n") != out {
            return Err("Questionnaire de démonstration périmé. Lance just gen-questionnaire.".into());
        }
    } else {
        print!("{out}");
    }
    Ok(())
}
