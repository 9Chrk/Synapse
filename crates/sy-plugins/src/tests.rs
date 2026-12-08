use super::*;

fn plugins_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../plugins")
}

fn manifest(name: &str) -> Manifest {
    Manifest {
        name: name.into(),
        version: "0".into(),
        description: String::new(),
        stage: "redact".into(),
        permissions: vec!["text".into()],
        module: "x.wat".into(),
        fuel: None,
    }
}

#[test]
fn shipped_examples_work() {
    let found = discover(&plugins_dir());
    assert_eq!(found.len(), 4);
    let up = Plugin::load_dir(&plugins_dir().join("majuscules")).unwrap();
    assert_eq!(up.process("Bonjour é!").unwrap(), "BONJOUR é!");
    let sp = Plugin::load_dir(&plugins_dir().join("espaces")).unwrap();
    assert_eq!(sp.process("a   b  \nc").unwrap(), "a b\nc");
    // grosse entrée : la mémoire grandit
    let big = "x ".repeat(200_000);
    assert_eq!(sp.process(&big).unwrap().len(), big.len() - 1);
}

#[test]
fn normaliser_frontmatter_normalizes_sorts_dedups_and_keeps_body() {
    let p = Plugin::load_dir(&plugins_dir().join("normaliser-frontmatter")).unwrap();

    // Syntaxe inline avec accents, majuscules, espaces, # et doublons
    let inline = "---\ntitle: Réunion\ntags: [Éducation, \"Projet Web\", #algo, education, #Algo, Cœur d'Étude]\n---\n\n# Corps avec #TagIntact\nTexte À Conserver.\n";
    let out = p.process(inline).unwrap();
    assert_eq!(
        out,
        "---\ntitle: Réunion\ntags: [algo, coeur-d-etude, education, projet-web]\n---\n\n# Corps avec #TagIntact\nTexte À Conserver.\n"
    );

    // Syntaxe multiligne YAML
    let multi = "---\ntags:\n  - Réseau Local\n  - Sécurité\n  - reseau local\nauthor: Ada\n---\nCorps.\n";
    let out_multi = p.process(multi).unwrap();
    assert_eq!(out_multi, "---\ntags: [reseau-local, securite]\nauthor: Ada\n---\nCorps.\n");

    // Sans frontmatter -> inchangé
    let plain = "# Sans frontmatter\ntags: [Éducation]\n";
    assert_eq!(p.process(plain).unwrap(), plain);
}

#[test]
fn nettoyer_transcript_strips_timestamps_cues_and_fillers() {
    let p = Plugin::load_dir(&plugins_dir().join("nettoyer-transcript")).unwrap();

    // Whisper + hésitations françaises/anglaises + mots proches préservés (« Bahamas »)
    let whisper = "[00:00:00.000 --> 00:00:04.200]   Euh, bonjour à tous, hm... on part aux Bahamas aujourd'hui.\n\
                   [00:00:04.200 --> 00:00:08.000] Alors uh on commence le module , euh. Merci!\n";
    assert_eq!(p.process(whisper).unwrap(), "bonjour à tous, on part aux Bahamas aujourd'hui.\nAlors on commence le module. Merci!\n");

    // SRT / WebVTT avec numéros de cue et horodatages nus ; nombre isolé normal conservé
    let srt = "WEBVTT\n\n1\n00:00:01,000 --> 00:00:03,500\nHmm, chapitre 42 commence.\n\n2\n00:00:04,000 --> 00:00:06,000\n42\n01:23 Suite du cours.\n";
    assert_eq!(p.process(srt).unwrap(), "chapitre 42 commence.\n\n42\nSuite du cours.\n");
}

#[test]
fn process_sandbox_test_caps_input_size_and_fuel() {
    let nf = Plugin::load_dir(&plugins_dir().join("normaliser-frontmatter")).unwrap();
    let too_big = "a".repeat(TEST_MAX_INPUT + 1);
    let err = nf.process_sandbox_test(&too_big).unwrap_err().to_string();
    assert!(err.contains("trop volumineux"), "{err}");

    let loop_wat = r#"(module (memory (export "memory") 1)
        (func (export "sy_alloc") (param i32) (result i32) (i32.const 0))
        (func (export "sy_process") (param i32 i32) (result i64) (loop $l (br $l)) (i64.const 0)))"#;
    let loop_p = Plugin::from_bytes(manifest("loop_test"), loop_wat.as_bytes()).unwrap();
    assert!(loop_p.process_sandbox_test("x").is_err());
}

#[test]
fn imports_are_forbidden() {
    for wat in [
        r#"(module (import "wasi_snapshot_preview1" "fd_write" (func (param i32 i32 i32 i32) (result i32))))"#,
        r#"(module (import "env" "socket" (func)))"#,
        r#"(module (import "env" "mem" (memory 1)))"#,
    ] {
        let r = Plugin::from_bytes(manifest("evil"), wat.as_bytes());
        assert!(r.is_err(), "{wat}");
    }
}

#[test]
fn infinite_loop_runs_out_of_fuel() {
    let wat = r#"(module (memory (export "memory") 1)
        (func (export "sy_alloc") (param i32) (result i32) (i32.const 0))
        (func (export "sy_process") (param i32 i32) (result i64) (loop $l (br $l)) (i64.const 0)))"#;
    let p = Plugin::from_bytes(manifest("loop"), wat.as_bytes()).unwrap();
    let t = std::time::Instant::now();
    assert!(p.process("x").is_err());
    assert!(t.elapsed() < std::time::Duration::from_secs(20));
}

#[test]
fn memory_bomb_is_capped() {
    let wat = r#"(module (memory (export "memory") 1)
        (func (export "sy_alloc") (param i32) (result i32) (i32.const 0))
        (func (export "sy_process") (param i32 i32) (result i64)
          (if (i32.eq (memory.grow (i32.const 60000)) (i32.const -1)) (then unreachable))
          (i64.const 0)))"#;
    let p = Plugin::from_bytes(manifest("bomb"), wat.as_bytes()).unwrap();
    assert!(p.process("x").is_err(), "la croissance au-delà de 64 Mo doit échouer");
}

#[test]
fn out_of_bounds_output_rejected() {
    let wat = r#"(module (memory (export "memory") 1)
        (func (export "sy_alloc") (param i32) (result i32) (i32.const 0))
        (func (export "sy_process") (param i32 i32) (result i64) (i64.const 0x0000FFFF00001000)))"#;
    let p = Plugin::from_bytes(manifest("oob"), wat.as_bytes()).unwrap();
    assert!(p.process("x").is_err());
}

#[test]
fn unknown_permission_and_path_traversal_rejected() {
    let mut m = manifest("p");
    m.permissions = vec!["network".into()];
    assert!(Plugin::from_bytes(m, b"(module)").is_err());
    let d = tempfile::tempdir().unwrap();
    #[allow(clippy::disallowed_methods)]
    std::fs::write(d.path().join("plugin.toml"), "name='x'\nversion='0'\nmodule='../../etc/passwd'\n").unwrap();
    assert!(Plugin::load_dir(d.path()).is_err());
}

#[test]
fn multi_memory_and_huge_table_rejected() {
    let multi_mem = r#"(module (memory (export "memory") 1) (memory 1))"#;
    assert!(Plugin::from_bytes(manifest("multi"), multi_mem.as_bytes()).is_err());

    let huge_table = r#"(module (memory (export "memory") 1) (table 1000000 funcref) (func (export "process") (param i32 i32) (result i64) i64.const 0))"#;
    match Plugin::from_bytes(manifest("table_bomb"), huge_table.as_bytes()) {
        Err(_) => {}
        Ok(p) => {
            let err = p.process("x").unwrap_err().to_string();
            assert!(!err.contains("sy_alloc"), "devrait échouer sur la limite de table : {err}");
        }
    }
}

#[test]
fn wat_parse_error_does_not_leak_source_content() {
    let secret = "TOP_SECRET_API_KEY_99887766";
    let err = Plugin::from_bytes(manifest("bad"), secret.as_bytes()).err().expect("expected parse error").to_string();
    assert!(!err.contains(secret), "fuite dans l'erreur WAT : {err}");
}

#[cfg(unix)]
#[test]
fn symlink_escape_rejected_without_leaking_file_contents() {
    let secret_dir = tempfile::tempdir().unwrap();
    let secret_file = secret_dir.path().join("secret.txt");
    let secret_body = "CONFIDENTIAL_SECRET_LINE_424242";
    #[allow(clippy::disallowed_methods)]
    std::fs::write(&secret_file, secret_body).unwrap();

    let plugin_dir = tempfile::tempdir().unwrap();
    #[allow(clippy::disallowed_methods)]
    std::fs::write(plugin_dir.path().join("plugin.toml"), "name='sym'\nversion='0'\nmodule='x.wat'\n").unwrap();
    std::os::unix::fs::symlink(&secret_file, plugin_dir.path().join("x.wat")).unwrap();

    let err = Plugin::load_dir(plugin_dir.path()).err().expect("expected symlink rejection").to_string();
    assert!(!err.contains(secret_body), "contenu du fichier secret divulgué : {err}");
}
