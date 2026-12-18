//! Corpus adversarial (T-023) : un profil TOML ou un import `kb` malformé, tronqué ou hostile
//! donne une erreur claire (ou un profil valide), jamais un panic.

use std::panic::{catch_unwind, AssertUnwindSafe};
use sy_config::Profile;

/// Profils de référence livrés avec l'app (base des mutations).
fn seeds() -> Vec<String> {
    let dir = format!("{}/../../presets/profiles", env!("CARGO_MANIFEST_DIR"));
    let mut out: Vec<String> = std::fs::read_dir(dir).unwrap().flatten().map(|e| std::fs::read_to_string(e.path()).unwrap()).collect();
    out.sort();
    assert!(!out.is_empty());
    out
}

/// Analyse + validation sans laisser passer un panic.
fn parse_no_panic(text: &str) {
    catch_unwind(AssertUnwindSafe(|| {
        if let Ok(p) = Profile::parse(text) {
            let _ = p.validate();
            let _ = p.to_toml();
        }
    }))
    .unwrap_or_else(|_| panic!("panic sur le profil : {:?}", text.chars().take(200).collect::<String>()));
}

#[test]
fn profils_tronques_a_chaque_position_ne_paniquent_pas() {
    for seed in seeds() {
        let cuts: Vec<usize> = seed.char_indices().map(|(i, _)| i).step_by(7).collect();
        for cut in cuts {
            parse_no_panic(&seed[..cut]);
        }
    }
}

#[test]
fn mutations_ponctuelles_ne_paniquent_pas() {
    let junk = ["", "\"", "'''", "[", "]]", "[[vaults]]", "=", "\u{0}", "\u{feff}", "é", "1e999", "-9223372036854775809", "{", "}", "\n"];
    for seed in seeds() {
        let positions: Vec<usize> = seed.char_indices().map(|(i, _)| i).step_by(37).collect();
        for (k, pos) in positions.into_iter().enumerate() {
            let insert = junk[k % junk.len()];
            parse_no_panic(&format!("{}{insert}{}", &seed[..pos], &seed[pos..]));
        }
    }
}

#[test]
fn valeurs_hostiles_sont_refusees_ou_neutres() {
    let hostile = [
        "version = 999999999999\n",
        "version = -1\n",
        "version = \"deux\"\n",
        "version = 1\n[[vaults]]\nid = ''\npath = ''\n",
        "version = 1\n[[vaults]]\nid = '../../etc'\npath = '/'\n",
        "version = 1\n[[vaults]]\nid = 'a'\npath = 'x'\n[[vaults]]\nid = 'a'\npath = 'y'\n",
        "version = 1\n[[vaults]]\nid = 'a'\npath = 'x'\nauto_threshold = 1e309\n",
        "version = 1\n[[providers]]\nid = 'p'\nkind = 'api'\nbase_url = 'file:///etc/passwd'\ntimeout_s = 18446744073709551615\n",
        "version = 1\n[[watchers]]\nid = 'w'\npath = ''\nvault = 'inconnu'\ninclude = ['[']\n",
        "version = 1\n[routing]\nrules = [{ match = '(((((', vault = 'x' }]\n",
        &format!("version = 1\n{}\n", "[a]\n".repeat(10_000)),
        &format!("version = 1\nx = {}{}\n", "[".repeat(5_000), "]".repeat(5_000)),
        &format!("version = 1\nx = '{}'\n", "é".repeat(1_000_000)),
    ];
    for text in hostile {
        parse_no_panic(text);
    }
}

#[test]
fn import_kb_malforme_ne_panique_pas() {
    let fixture = std::fs::read_to_string(format!("{}/tests/fixtures/kb-config.json", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let mut inputs: Vec<String> = fixture.char_indices().map(|(i, _)| i).step_by(11).map(|i| fixture[..i].to_string()).collect();
    inputs.extend(["null", "[]", "{\"vaults\": 3}", "{\"vaults\": {\"a\": {\"path\": null}}}", "\"\u{0}\""].map(String::from));
    inputs.push("[".repeat(10_000));
    for text in inputs {
        catch_unwind(AssertUnwindSafe(|| {
            let _ = sy_config::kb_import::from_kb_json(&text);
        }))
        .unwrap_or_else(|_| panic!("panic sur l'import kb : {:?}", text.chars().take(120).collect::<String>()));
    }
}
