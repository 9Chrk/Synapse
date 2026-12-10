//! Corpus adversarial (T-023) : aucune entrée, même corrompue ou hostile, ne fait paniquer
//! la conversion ni le masquage. Une erreur claire est acceptée ; un panic, jamais.

use std::io::Write;
use std::panic::{catch_unwind, AssertUnwindSafe};
use sy_ingest::{Converted, Registry};

/// Extensions couvertes par les convertisseurs (et quelques inconnues).
const NAMES: &[&str] = &[
    "a.pdf",
    "a.docx",
    "a.odt",
    "a.pptx",
    "a.odp",
    "a.xlsx",
    "a.ods",
    "a.epub",
    "a.ipynb",
    "a.bib",
    "a.eml",
    "a.html",
    "a.csv",
    "a.json",
    "a.md",
    "a.txt",
    "a.png",
    "a.mp3",
    "a.zip",
    "sans-extension",
    ".cache",
    "CON",
    "a\u{0}b.md",
];

/// Générateur pseudo-aléatoire déterministe (xorshift64) : corpus reproductible.
fn noise(seed: u64, len: usize) -> Vec<u8> {
    let mut x = seed.wrapping_mul(0x9e37_79b9_7f4a_7c15) | 1;
    (0..len)
        .map(|_| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            (x & 0xff) as u8
        })
        .collect()
}

/// Convertit sans jamais laisser passer un panic ; renvoie le résultat pour inspection.
fn convert_no_panic(name: &str, bytes: &[u8]) -> sy_types::SyResult<Converted> {
    let reg = Registry::default();
    catch_unwind(AssertUnwindSafe(|| reg.convert(name, bytes).map(|(_, c)| c)))
        .unwrap_or_else(|_| panic!("panic pour {name:?} ({} octets)", bytes.len()))
}

/// Archive zip en mémoire à partir de (nom d'entrée, contenu).
fn zip_of(entries: &[(&str, &[u8])]) -> Vec<u8> {
    let mut buf = std::io::Cursor::new(Vec::new());
    {
        let mut z = zip::ZipWriter::new(&mut buf);
        let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for (name, data) in entries {
            z.start_file(*name, opts).unwrap();
            z.write_all(data).unwrap();
        }
        z.finish().unwrap();
    }
    buf.into_inner()
}

#[test]
fn bruit_vide_et_tronque_ne_paniquent_jamais() {
    for (i, name) in NAMES.iter().enumerate() {
        let _ = convert_no_panic(name, b"");
        for (j, len) in [1usize, 7, 512, 65_536].into_iter().enumerate() {
            let _ = convert_no_panic(name, &noise((i * 31 + j) as u64, len));
        }
        // En-têtes plausibles suivis de déchets : les détecteurs se fient à la signature.
        for magic in [&b"%PDF-1.7\n"[..], b"PK\x03\x04", b"{\"cells\":", b"<html><body>", b"From: a@b\r\n", b"\x89PNG\r\n\x1a\n"] {
            let mut bytes = magic.to_vec();
            bytes.extend(noise(i as u64, 2048));
            let _ = convert_no_panic(name, &bytes);
        }
    }
}

#[test]
fn pdf_tronque_a_chaque_longueur_ne_panique_pas() {
    let pdf = std::fs::read(format!("{}/tests/fixtures/pdf/texte.pdf", env!("CARGO_MANIFEST_DIR"))).unwrap();
    let step = (pdf.len() / 64).max(1);
    for cut in (0..pdf.len()).step_by(step) {
        let _ = convert_no_panic("tronque.pdf", &pdf[..cut]);
    }
}

#[test]
fn bombe_de_decompression_est_refusee() {
    // ~64 Mo de zéros compressés en quelques dizaines de ko : au-delà de MAX_UNZIPPED.
    let zeros = vec![0u8; 64 * 1024 * 1024];
    let docx = zip_of(&[("word/document.xml", &zeros)]);
    assert!(docx.len() < 1024 * 1024, "archive de test trop grosse : {}", docx.len());
    let r = convert_no_panic("bombe.docx", &docx);
    assert!(r.is_err(), "bombe acceptée : {r:?}");
}

#[test]
fn entrees_d_archive_hostiles_ne_creent_rien() {
    let xml = b"<?xml version=\"1.0\"?><w:document xmlns:w=\"w\"><w:body><w:p><w:r><w:t>ok</w:t></w:r></w:p></w:body></w:document>";
    let evil = b"# evil";
    let listing = || std::fs::read_dir(".").unwrap().flatten().map(|e| e.file_name()).collect::<Vec<_>>();
    for name in ["../../evil.md", "/etc/evil.md", "C:\\evil.md", "word/../../evil.md"] {
        // L'archive embarque une entrée au nom hostile : la conversion ne lit que ses parties
        // connues, n'écrit aucun fichier et ne panique pas.
        let before = listing();
        for (ext, part) in [("docx", "word/document.xml"), ("epub", "META-INF/container.xml"), ("pptx", "ppt/slides/slide1.xml")] {
            let archive = zip_of(&[(part, xml), (name, evil)]);
            let _ = convert_no_panic(&format!("hostile.{ext}"), &archive);
        }
        assert_eq!(before, listing(), "un fichier est apparu pour l'entrée {name:?}");
    }
}

#[test]
fn json_html_csv_profonds_ou_geants_ne_paniquent_pas() {
    let deep_json = "[".repeat(100_000) + &"]".repeat(100_000);
    let _ = convert_no_panic("profond.json", deep_json.as_bytes());
    let _ = convert_no_panic("profond.ipynb", deep_json.as_bytes());
    // Imbrication pathologique : html2text est quadratique en profondeur, le repli linéaire prend le relais.
    let deep_html = "<div>".repeat(50_000) + "texte profond" + &"</div>".repeat(50_000);
    let started = std::time::Instant::now();
    match convert_no_panic("profond.html", deep_html.as_bytes()) {
        Ok(Converted::Docs(d)) => assert!(d[0].text.contains("texte profond"), "{}", d[0].text),
        other => panic!("attendu Docs : {other:?}"),
    }
    assert!(started.elapsed() < std::time::Duration::from_secs(5), "HTML profond trop lent : {:?}", started.elapsed());
    let wide_csv = (0..2_000).map(|i| format!("c{i}")).collect::<Vec<_>>().join(",") + "\n";
    let _ = convert_no_panic("large.csv", wide_csv.repeat(200).as_bytes());
}

#[test]
fn masquage_tient_face_aux_entrees_extremes() {
    let r = sy_ingest::redact::Redactor::new(&[], true);
    // En-tête PEM assemblé à l'exécution (le dépôt ne contient aucune clé, même factice).
    let pem = ["-----BEGIN ", "PRIVATE", " KEY-----"].concat();
    let inputs = [
        String::new(),
        "\u{0}".repeat(10_000),
        "é".repeat(500_000),
        pem.repeat(5_000),
        String::from_utf8_lossy(&noise(42, 1_000_000)).into_owned(),
        "4111 1111 1111 1111 ".repeat(20_000),
    ];
    for input in inputs {
        catch_unwind(AssertUnwindSafe(|| {
            let _ = r.redact(&input);
        }))
        .unwrap_or_else(|_| panic!("panic du masquage ({} caractères)", input.chars().count()));
    }
}
