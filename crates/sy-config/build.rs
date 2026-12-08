// Exception de frontière : script de build qui embarque `presets/` à la compilation.
#![allow(clippy::disallowed_methods)]

use std::env;
use std::fs;
use std::path::{Path, PathBuf};

fn collect_files(base: &Path, dir: &Path, out: &mut Vec<String>) {
    println!("cargo:rerun-if-changed={}", dir.display());
    let Ok(rd) = fs::read_dir(dir) else { return };
    let mut entries: Vec<PathBuf> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect_files(base, &path, out);
        } else if path.is_file() {
            let Ok(rel) = path.strip_prefix(base) else { continue };
            let rel_str = rel.to_string_lossy().replace('\\', "/");
            if rel_str == "AGENTS.md" {
                continue;
            }
            println!("cargo:rerun-if-changed={}", path.display());
            out.push(rel_str);
        }
    }
}

fn main() {
    let manifest_dir = env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR absent");
    let presets_root = Path::new(&manifest_dir).join("../../presets");
    println!("cargo:rerun-if-changed={}", presets_root.display());

    let mut files = Vec::new();
    collect_files(&presets_root, &presets_root, &mut files);
    files.sort();

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR absent"));
    let mut generated = String::from("pub const EMBEDDED_PRESETS: &[(&str, &str)] = &[\n");
    for rel in files {
        generated.push_str(&format!("    ({rel:?}, include_str!(concat!(env!(\"CARGO_MANIFEST_DIR\"), \"/../../presets/\", {rel:?}))),\n"));
    }
    generated.push_str("];\n");
    fs::write(out_dir.join("embedded_presets.rs"), generated).expect("écriture embedded_presets.rs");
}
