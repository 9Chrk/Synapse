//! Hôte de plugins WebAssembly (interpréteur `wasmi`, pur Rust).
//!
//! Sandbox **par construction** :
//! * le module ne peut déclarer **aucun import** → pas de WASI, pas de FS, pas
//!   de réseau, pas d'horloge : il ne voit que les octets qu'on lui passe ;
//! * carburant limité (boucle infinie ⇒ arrêt), mémoire plafonnée ;
//! * entrée/sortie : texte UTF-8, sortie bornée en taille ;
//! * manifeste `plugin.toml` déclaratif (nom, version, étape, permissions).
//!
//! ABI (voir `docs/extending/add-plugin.md`) :
//! ```text
//! (export "memory" (memory 1))
//! (export "sy_alloc"   (func (param i32) (result i32)))        ;; réserve n octets, rend le pointeur
//! (export "sy_process" (func (param i32 i32) (result i64)))    ;; (ptr,len) texte → (ptr<<32 | len)
//! ```

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use sy_types::{SyError, SyResult};
use wasmi::{Config, Engine, Linker, Module, Store, StoreLimits, StoreLimitsBuilder};

pub const DEFAULT_FUEL: u64 = 200_000_000;
pub const MAX_MEMORY: usize = 64 * 1024 * 1024;
pub const MAX_OUTPUT: usize = 4 * 1024 * 1024;
pub const MAX_MODULE_BYTES: u64 = 16 * 1024 * 1024;
pub const TEST_MAX_INPUT: usize = 256 * 1024;
pub const TEST_FUEL: u64 = 20_000_000;
pub const TEST_MAX_MEMORY: usize = 8 * 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Manifest {
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    /// Étape après laquelle le plugin s'exécute (v2 : `redact` uniquement).
    #[serde(default = "d_stage")]
    pub stage: String,
    /// Permissions déclarées. Seule `text` existe : lire/transformer le texte du job.
    #[serde(default)]
    pub permissions: Vec<String>,
    /// Fichier `.wasm` ou `.wat` relatif au dossier du plugin.
    pub module: String,
    #[serde(default)]
    pub fuel: Option<u64>,
}

fn d_stage() -> String {
    "redact".into()
}

struct HostState {
    limits: StoreLimits,
}

pub struct Plugin {
    pub manifest: Manifest,
    engine: Engine,
    module: Module,
}

impl Plugin {
    /// Charge depuis des octets `.wasm` (ou du texte `.wat`).
    pub fn from_bytes(manifest: Manifest, bytes: &[u8]) -> SyResult<Self> {
        if manifest.permissions.iter().any(|p| p != "text") {
            return Err(SyError::Config(format!("plugin {} : permission inconnue (seule « text » existe)", manifest.name)));
        }
        let wasm = if bytes.starts_with(b"\0asm") {
            bytes.to_vec()
        } else {
            wat::parse_bytes(bytes).map_err(|_| SyError::Config(format!("plugin {} : syntaxe WAT invalide", manifest.name)))?.into_owned()
        };
        let mut cfg = Config::default();
        cfg.consume_fuel(true);
        cfg.wasm_multi_memory(false);
        let engine = Engine::new(&cfg);
        let module =
            Module::new(&engine, &wasm[..]).map_err(|e| SyError::Config(format!("plugin {} : module invalide ({e})", manifest.name)))?;
        if let Some(imp) = module.imports().next() {
            return Err(SyError::Config(format!(
                "plugin {} : import interdit « {}::{} » (aucun accès hôte n'est fourni)",
                manifest.name,
                imp.module(),
                imp.name()
            )));
        }
        Ok(Self { manifest, engine, module })
    }

    /// Charge un dossier de plugin (`plugin.toml` + module), sans sortir du dossier.
    pub fn load_dir(dir: &Path) -> SyResult<Self> {
        let canon_dir = std::fs::canonicalize(dir).map_err(|e| SyError::Config(format!("{} : {e}", dir.display())))?;
        let mt = std::fs::read_to_string(canon_dir.join("plugin.toml")).map_err(|e| SyError::Config(format!("{} : {e}", dir.display())))?;
        sy_types::toml_depth::check(&mt)?;
        let m: Manifest = toml::from_str(&mt).map_err(|e| SyError::Config(format!("plugin.toml : {e}")))?;
        if !sy_types::distill::is_safe_relative(&m.module) {
            return Err(SyError::Config(format!("plugin {} : chemin de module invalide", m.name)));
        }
        let mod_path = canon_dir.join(&m.module);
        let sym = std::fs::symlink_metadata(&mod_path).map_err(|e| SyError::Config(format!("{} : {e}", m.module)))?;
        if sym.file_type().is_symlink() {
            return Err(SyError::Config(format!("plugin {} : lien symbolique interdit", m.name)));
        }
        let canon_mod = std::fs::canonicalize(&mod_path).map_err(|e| SyError::Config(format!("{} : {e}", m.module)))?;
        if !canon_mod.starts_with(&canon_dir) {
            return Err(SyError::Config(format!("plugin {} : chemin hors du dossier du plugin", m.name)));
        }
        let meta = std::fs::metadata(&canon_mod).map_err(|e| SyError::Config(format!("{} : {e}", m.module)))?;
        if !meta.is_file() {
            return Err(SyError::Config(format!("plugin {} : le module n'est pas un fichier régulier", m.name)));
        }
        if meta.len() > MAX_MODULE_BYTES {
            return Err(SyError::Config(format!("plugin {} : module trop volumineux", m.name)));
        }
        let bytes = std::fs::read(&canon_mod).map_err(|e| SyError::Config(format!("{} : {e}", m.module)))?;
        Self::from_bytes(m, &bytes)
    }

    /// Exécute la transformation texte → texte avec les bornes nominales du manifeste.
    pub fn process(&self, input: &str) -> SyResult<String> {
        let fuel = self.manifest.fuel.unwrap_or(DEFAULT_FUEL).min(DEFAULT_FUEL * 5);
        self.process_with_limits(input, fuel, MAX_MEMORY)
    }

    /// Exécute un essai interactif en bac à sable avec bornes renforcées (taille d'entrée, carburant, mémoire).
    pub fn process_sandbox_test(&self, input: &str) -> SyResult<String> {
        if input.len() > TEST_MAX_INPUT {
            return Err(SyError::Other(format!(
                "plugin {} : texte de test trop volumineux (max {} Ko)",
                self.manifest.name,
                TEST_MAX_INPUT / 1024
            )));
        }
        let fuel = self.manifest.fuel.unwrap_or(TEST_FUEL).min(TEST_FUEL);
        self.process_with_limits(input, fuel, TEST_MAX_MEMORY)
    }

    /// Exécute la transformation texte → texte en appliquant explicitement `max_fuel` et `max_memory`.
    pub fn process_with_limits(&self, input: &str, max_fuel: u64, max_memory: usize) -> SyResult<String> {
        let err = |m: String| SyError::Other(format!("plugin {} : {m}", self.manifest.name));
        let limits = StoreLimitsBuilder::new().memory_size(max_memory).memories(1).tables(4).table_elements(10_000).instances(1).build();
        let mut store = Store::new(&self.engine, HostState { limits });
        store.limiter(|s| &mut s.limits);
        store.set_fuel(max_fuel).map_err(|e| err(e.to_string()))?;
        let linker = Linker::<HostState>::new(&self.engine);
        let inst = linker.instantiate(&mut store, &self.module).and_then(|p| p.start(&mut store)).map_err(|e| err(e.to_string()))?;
        let mem = inst.get_memory(&store, "memory").ok_or_else(|| err("export « memory » manquant".into()))?;
        // Les plugins compilés avant le renommage exportent `vk_alloc` / `vk_process` : toujours acceptés.
        let alloc = inst
            .get_typed_func::<i32, i32>(&store, "sy_alloc")
            .or_else(|_| inst.get_typed_func::<i32, i32>(&store, "vk_alloc"))
            .map_err(|e| err(format!("sy_alloc : {e}")))?;
        let process = inst
            .get_typed_func::<(i32, i32), i64>(&store, "sy_process")
            .or_else(|_| inst.get_typed_func::<(i32, i32), i64>(&store, "vk_process"))
            .map_err(|e| err(format!("sy_process : {e}")))?;
        let len = i32::try_from(input.len()).map_err(|_| err("entrée trop grande".into()))?;
        let ptr = alloc.call(&mut store, len).map_err(|e| err(e.to_string()))?;
        mem.write(&mut store, ptr as u32 as usize, input.as_bytes()).map_err(|e| err(e.to_string()))?;
        let packed = process.call(&mut store, (ptr, len)).map_err(|e| err(format!("exécution : {e}")))?;
        let (optr, olen) = ((packed >> 32) as u32 as usize, (packed & 0xffff_ffff) as u32 as usize);
        if olen > MAX_OUTPUT {
            return Err(err("sortie trop grande".into()));
        }
        let mut buf = vec![0u8; olen];
        mem.read(&store, optr, &mut buf).map_err(|e| err(format!("sortie hors mémoire : {e}")))?;
        String::from_utf8(buf).map_err(|_| err("sortie non UTF-8".into()))
    }
}

/// Plugins installés : sous-dossiers de `dir` contenant un `plugin.toml`.
pub fn discover(dir: &Path) -> Vec<(PathBuf, SyResult<Plugin>)> {
    let mut v: Vec<(PathBuf, SyResult<Plugin>)> = std::fs::read_dir(dir)
        .map(|rd| {
            rd.flatten().filter(|e| e.path().join("plugin.toml").is_file()).map(|e| (e.path(), Plugin::load_dir(&e.path()))).collect()
        })
        .unwrap_or_default();
    v.sort_by(|a, b| a.0.cmp(&b.0));
    v
}

#[cfg(test)]
mod tests;
