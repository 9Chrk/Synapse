//! `sy` — CLI headless de Synapse. Même cœur que l'app : utile sur un
//! serveur, dans un script, depuis un hook d'agent, et pour qu'un agent teste
//! une modification sans lancer l'interface.

use anyhow::{bail, Context, Result};
use clap::{Parser, Subcommand};
use std::io::{BufRead, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use sy_config::{AppPaths, Profile};
use sy_engine::{Engine, ExportFormat};
use sy_onboarding::{Answer, Answers, Questionnaire};
use sy_types::*;

mod capture;
mod guard;
mod mcp;
mod search;

#[derive(Parser)]
#[command(name = "sy", version, about = "Synapse — ingestion sûre vers des coffres Obsidian")]
struct Cli {
    /// Sortie JSON (pour scripts et agents).
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Questionnaire d'onboarding → profile.toml (et CUSTOM_NEEDS.md si besoin).
    Init {
        /// Réponses pré-remplies (JSON : {"id_question": "texte" | ["option", …]}).
        #[arg(long)]
        answers: Option<PathBuf>,
        /// Pré-remplir coffres et [capture] depuis ~/.config/agent-brain/profile.conf.
        #[arg(long)]
        from_brain: bool,
        /// Chemin explicite vers profile.conf d'agent-brain (implique --from-brain).
        #[arg(long)]
        brain_profile: Option<PathBuf>,
        /// Écraser un profil existant.
        #[arg(long)]
        force: bool,
    },
    /// État : file, pauses, fournisseurs, tokens du jour / du mois.
    Status,
    /// Déposer des fichiers.
    Add {
        files: Vec<PathBuf>,
        #[arg(long)]
        vault: Option<String>,
    },
    /// Capturer une page Web HTTPS (`app.allow_url_fetch = true` requis).
    AddUrl {
        url: String,
        #[arg(long)]
        vault: Option<String>,
    },
    /// Déposer un texte lu sur stdin (hooks d'agents).
    Text {
        #[arg(long)]
        title: String,
        #[arg(long)]
        vault: Option<String>,
        #[arg(long)]
        pipeline: Option<String>,
    },
    /// Traiter la file jusqu'à ce qu'elle soit vide.
    Run {
        #[arg(long, default_value_t = 1000)]
        max: usize,
    },
    /// Garde-fou PreToolUse de Claude Code : JSON du hook sur stdin, code 2 = bloquer.
    /// Chemin rapide : n'ouvre ni profil ni base.
    Guard,
    /// Capture d'une session d'agent (hooks Stop / PreCompact / SessionEnd) : faits durables + récap.
    Capture(capture::CaptureArgs),
    /// Contexte mémoire du projet courant (hook SessionStart, lecture seule).
    Context(capture::ContextArgs),
    /// Watchers + worker en continu (`install|uninstall|status` pour le service OS).
    Daemon {
        #[command(subcommand)]
        action: Option<DaemonCmd>,
    },
    /// Régulation thermique : état courant (JSON) ou changement de profil (`--mode`).
    Thermal {
        /// `performance`, `balanced`, `quiet` ou `auto` (persisté dans le profil).
        #[arg(long)]
        mode: Option<String>,
    },
    /// Lister les jobs.
    Queue {
        #[arg(long)]
        state: Option<String>,
        #[arg(long, default_value_t = 50)]
        limit: usize,
        #[arg(long, default_value_t = 0)]
        offset: usize,
    },
    /// Revue des WritePlan.
    Review {
        #[command(subcommand)]
        action: ReviewCmd,
    },
    /// Relancer un job échoué / annulé / bloqué, ou `--failed` : tous les échecs et les jobs
    /// ignorés faute d'outil (OCR / transcription).
    Retry {
        /// Identifiant du job (inutile avec `--failed`).
        #[arg(conflicts_with = "failed")]
        job: Option<String>,
        /// Relancer tous les jobs échoués (et ignorés faute d'outil local).
        #[arg(long)]
        failed: bool,
    },
    /// Annuler un job (en attente) ou défaire ses écritures (`--undo`).
    Cancel { job: String },
    /// Purger un job : annule ses écritures dans le coffre et supprime son archive brute.
    Purge { job: String },
    /// Défaire : un job, ou les N dernières heures.
    Undo {
        job: Option<String>,
        #[arg(long)]
        hours: Option<i64>,
    },
    /// Mettre en pause : `global`, `provider:<id>`, `source:<watcher>` ou `source:vault:<id>`.
    Pause { scope: Option<String> },
    /// Reprendre (même syntaxe que pause).
    Resume { scope: Option<String> },
    /// Clés API dans le trousseau de l'OS.
    Secrets {
        #[command(subcommand)]
        action: SecretCmd,
    },
    /// Tester la connexion d'un fournisseur.
    TestProvider { id: String },
    /// Rapport qualité d'un coffre.
    Lint { vault: Option<String> },
    /// Jardinage : liens automatiques + couleurs du graphe (ou consolidation mémoire avec `--consolidate`).
    Garden {
        vault: Option<String>,
        /// Fusionne les faits quasi-doublons, archive les récaps > N jours et met à jour `00-Index/MEMORY.md`.
        #[arg(long)]
        consolidate: bool,
        /// Prévisualise les changements de `--consolidate` sans écrire dans le coffre.
        #[arg(long)]
        dry_run: bool,
    },
    /// Sauvegarde git des coffres `git_backup = true` (push vers origin si `git_push = true`).
    Backup {
        #[arg(long)]
        vault: Option<String>,
        /// Commit local seulement, même pour les coffres `git_push = true`.
        #[arg(long)]
        no_push: bool,
    },
    /// Journal des sorties réseau (ou export audit/usage CSV/JSON sans secret).
    Audit {
        #[arg(long, default_value_t = 50)]
        limit: usize,
        #[arg(long, default_value_t = 0)]
        offset: usize,
        /// Format de sortie : `table` (défaut), `csv` ou `json`.
        #[arg(long, value_parser = ["table", "csv", "json"])]
        format: Option<String>,
        /// Exporte vers ce fichier (sans aucun secret).
        #[arg(long)]
        export: Option<PathBuf>,
        /// Exporte l'usage LLM (tokens, coûts, pipeline) au lieu du journal réseau.
        #[arg(long)]
        usage: bool,
    },
    /// Où irait ce fichier ?
    RouteTest {
        name: String,
        #[arg(long, default_value = "")]
        content: String,
    },
    /// Importer kb/config.json (pipeline Python) en profil.
    ImportKbConfig {
        path: PathBuf,
        #[arg(long)]
        force: bool,
        /// Affiche le profil qui serait créé (TOML) et les avertissements, sans rien écrire.
        #[arg(long)]
        dry_run: bool,
    },
    /// Exporter / importer le profil (sans secret) pour recréer un setup.
    Profile {
        #[command(subcommand)]
        action: ProfileCmd,
    },
    /// Recherche plein texte locale (FTS5, classement BM25) dans les coffres.
    Search {
        /// Mots recherchés (saisie libre, préfixes acceptés).
        #[arg(required = true)]
        query: Vec<String>,
        #[arg(long)]
        vault: Option<String>,
        #[arg(long, default_value_t = 5)]
        limit: usize,
    },
    /// Reconstruit/rafraîchit l'index de recherche (incrémental).
    Reindex {
        #[arg(long)]
        vault: Option<String>,
    },
    /// Synchro one-shot d'un dossier suivi : met en file tous les fichiers éligibles
    /// (globs du watcher, hors cachés / `.icloud`) ; les fichiers inchangés sont dédupliqués.
    Sync {
        /// Identifiant du watcher (`[[watchers]]` du profil).
        watcher: String,
        /// Traite aussitôt les jobs mis en file (sinon `sy run` / `sy daemon`).
        #[arg(long)]
        run: bool,
    },
    /// Diagnostic : profil, coffres, trousseau, fournisseurs, outils (`--bundle` = JSON sans secret).
    Doctor {
        /// Affiche un rapport diagnostique JSON sans secret (redirigeable vers un fichier).
        #[arg(long)]
        bundle: bool,
    },
    /// Entretien de la base interne SQLite (`compact`).
    Db {
        #[command(subcommand)]
        action: DbCmd,
    },
    /// Serveur MCP natif sur stdio (JSON-RPC 2.0, zéro Node, zéro réseau).
    Mcp,
}

#[derive(Subcommand)]
enum DbCmd {
    /// Purge les gros artefacts transitoires terminés (> N jours) puis exécute `VACUUM`.
    Compact {
        #[arg(long)]
        retention_days: Option<u32>,
    },
}

#[derive(Subcommand)]
enum ReviewCmd {
    /// Liste les jobs en attente de revue.
    List {
        /// Filtrer par coffre cible.
        #[arg(long)]
        vault: Option<String>,
        /// Filtrer par pipeline.
        #[arg(long)]
        pipeline: Option<String>,
    },
    Show {
        job: String,
    },
    /// Approuve un plan en revue (ou tout un lot filtré avec `--all`).
    Approve {
        #[arg(required_unless_present = "all", conflicts_with = "all")]
        job: Option<String>,
        #[arg(long)]
        all: bool,
        #[arg(long, requires = "all", conflicts_with = "job")]
        vault: Option<String>,
        #[arg(long, requires = "all", conflicts_with = "job")]
        pipeline: Option<String>,
        #[arg(long, requires = "all", conflicts_with = "job")]
        dry_run: bool,
    },
    /// Rejette un plan en revue (ou tout un lot filtré avec `--all`).
    Reject {
        #[arg(required_unless_present = "all", conflicts_with = "all")]
        job: Option<String>,
        #[arg(long)]
        all: bool,
        #[arg(long, requires = "all", conflicts_with = "job")]
        vault: Option<String>,
        #[arg(long, requires = "all", conflicts_with = "job")]
        pipeline: Option<String>,
        #[arg(long, requires = "all", conflicts_with = "job")]
        dry_run: bool,
    },
    /// Envoie un plan en revue vers l'Inbox (ou tout un lot filtré avec `--all`).
    Inbox {
        #[arg(required_unless_present = "all", conflicts_with = "all")]
        job: Option<String>,
        #[arg(long)]
        all: bool,
        #[arg(long, requires = "all", conflicts_with = "job")]
        vault: Option<String>,
        #[arg(long, requires = "all", conflicts_with = "job")]
        pipeline: Option<String>,
        #[arg(long, requires = "all", conflicts_with = "job")]
        dry_run: bool,
    },
}

#[derive(Subcommand)]
enum SecretCmd {
    /// Lit la clé sans écho (ou sur stdin si redirigé).
    Set {
        provider: String,
    },
    Delete {
        provider: String,
    },
    Has {
        provider: String,
    },
}

#[derive(Subcommand)]
enum ProfileCmd {
    Show,
    Export {
        path: PathBuf,
    },
    Import {
        path: PathBuf,
        #[arg(long)]
        force: bool,
    },
    Validate {
        path: Option<PathBuf>,
    },
}

#[derive(Subcommand)]
enum DaemonCmd {
    /// Installer et activer le service système (launchd sur macOS, systemd --user sur Linux).
    Install,
    /// Désactiver et retirer le service système.
    Uninstall,
    /// État du service système.
    Status,
}

/// Presets livrés : `SY_PRESETS`, à côté du binaire, ou dans les sources.
fn presets_dir() -> PathBuf {
    if let Ok(p) = std::env::var("SY_PRESETS") {
        return PathBuf::from(p);
    }
    if let Ok(exe) = std::env::current_exe() {
        for c in ["../presets", "../share/synapse/presets", "../Resources/presets", "presets"] {
            if let Some(d) = exe.parent().map(|p| p.join(c)) {
                if d.join("questionnaire.yaml").is_file() {
                    return d;
                }
            }
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets")
}

fn engine_for(paths: AppPaths) -> Result<Arc<Engine>> {
    let secrets: Arc<dyn sy_secrets::SecretStore> = Arc::from(sy_secrets::default_store());
    Ok(Engine::open(paths, presets_dir(), secrets)?)
}

fn engine() -> Result<Arc<Engine>> {
    engine_for(AppPaths::resolve()?)
}

fn out<T: serde::Serialize>(json: bool, v: &T, human: impl FnOnce()) {
    if json {
        println!("{}", serde_json::to_string_pretty(v).unwrap_or_default());
    } else {
        human();
    }
}

fn parse_scope(s: Option<&str>) -> Result<PauseScope> {
    let s = s.unwrap_or("global");
    if s == "global" {
        return Ok(PauseScope::Global);
    }
    PauseScope::from_key(s).with_context(|| format!("portée inconnue « {s} » (global | provider:<id> | source:<id>)"))
}

fn vault_or_default(e: &Engine, v: Option<String>) -> Result<String> {
    v.or_else(|| e.default_vault()).context("aucun coffre : lancez `sy init`")
}

fn prompt_line(q: &str, default: Option<&str>) -> Result<String> {
    print!("{q}{} ", default.map(|d| format!(" [{d}]")).unwrap_or_default());
    std::io::stdout().flush()?;
    let mut s = String::new();
    std::io::stdin().lock().read_line(&mut s)?;
    let s = s.trim().to_string();
    Ok(if s.is_empty() { default.unwrap_or("").to_string() } else { s })
}

fn ask(q: &sy_onboarding::Question) -> Result<Option<Answer>> {
    use sy_onboarding::Kind;
    println!("\n▸ {}", q.question);
    if let Some(h) = &q.help {
        println!("  ({h})");
    }
    match q.kind {
        Kind::Single | Kind::Multi => {
            for (i, o) in q.options.iter().enumerate() {
                println!("  {}. {}", i + 1, o.label);
            }
            let hint = if q.kind == Kind::Multi { "numéros séparés par des virgules" } else { "numéro" };
            let def = q.default.as_ref().and_then(|d| q.options.iter().position(|o| &o.id == d)).map(|i| (i + 1).to_string());
            loop {
                let a = prompt_line(&format!("  → {hint} :"), def.as_deref())?;
                if a.is_empty() {
                    return Ok(None);
                }
                let ids: Option<Vec<String>> = a
                    .split(',')
                    .map(|x| x.trim().parse::<usize>().ok().and_then(|n| q.options.get(n.wrapping_sub(1))).map(|o| o.id.clone()))
                    .collect();
                match ids {
                    Some(v) if !v.is_empty() && (q.kind == Kind::Multi || v.len() == 1) => return Ok(Some(Answer::Choices(v))),
                    _ => println!("  réponse invalide"),
                }
            }
        }
        _ => {
            let a = prompt_line("  →", q.default.as_deref())?;
            Ok(if a.is_empty() { None } else { Some(Answer::Free(a)) })
        }
    }
}

fn cmd_init(e: &Engine, answers: Option<PathBuf>, from_brain: bool, brain_profile: Option<PathBuf>, force: bool) -> Result<()> {
    if e.paths.profile().exists() && !force {
        bail!("un profil existe déjà ({}) : --force pour le remplacer", e.paths.profile().display());
    }
    if from_brain {
        return cmd_init_from_brain(e, answers.as_deref(), brain_profile.as_deref());
    }
    let presets = presets_dir();
    let user_presets = e.paths.user_presets();
    let q = Questionnaire::load(Some(&user_presets), Some(&presets))?;
    let mut a: Answers = match &answers {
        Some(p) => serde_json::from_str(&std::fs::read_to_string(p)?)?,
        None => Answers::new(),
    };
    if answers.is_none() {
        println!("Synapse — configuration (≈ 3 min). Entrée = valeur par défaut.");
        let mut cur: Option<String> = None;
        while let Some(question) = q.next_after(cur.as_deref(), &a).cloned() {
            let answer = ask(&question)?;
            question.check_answer(answer.as_ref())?;
            if let Some(ans) = answer {
                a.insert(question.id.clone(), ans);
            }
            cur = Some(question.id);
        }
    }
    let cur_prof = e.profile();
    let base = (!cur_prof.vaults.is_empty()).then_some(&cur_prof);
    let mut p = q.build_profile_with_user(Some(&user_presets), &a, &presets, base)?;
    sy_onboarding::detect_folders(&mut p);
    e.install_onboarding_profile(p.clone(), &cur_prof)?;
    println!("✓ profil écrit : {}", e.paths.profile().display());
    if let Some(Answer::Free(need)) = a.get(sy_onboarding::CUSTOM_NEEDS_ID) {
        if !need.trim().is_empty() {
            let docs = sy_onboarding::extending_index(&presets.join("../docs/extending"));
            let md = sy_onboarding::custom_needs_md(need, &p, &docs);
            let path = e.paths.config_dir.join("CUSTOM_NEEDS.md");
            sy_onboarding::write_custom_needs(&path, &md)?;
            println!("✓ besoin spécifique décrit dans {} (prompt prêt à coller dans ton agent)", path.display());
        }
    }
    for pc in p.providers.iter().filter(|x| x.kind == ProviderKind::Api) {
        println!("→ enregistre la clé de {} : sy secrets set {}", pc.id, pc.id);
        if pc.model_fast.as_deref() == Some("A-RENSEIGNER") {
            println!("→ renseigne model_fast / model_smart de {} dans {}", pc.id, e.paths.profile().display());
        }
    }
    Ok(())
}

fn cmd_init_from_brain(e: &Engine, answers: Option<&Path>, brain_profile: Option<&Path>) -> Result<()> {
    let cur_prof = e.profile();
    let preview = sy_onboarding::inspect_agent_brain(brain_profile)?.with_context(|| {
        let looked = sy_onboarding::resolve_brain_profile_path(brain_profile)
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "~/.config/agent-brain/profile.conf".into());
        format!("aucun profil agent-brain détecté ({looked})")
    })?;
    if preview.vaults.is_empty() {
        bail!("profil agent-brain trouvé ({}), mais MEMORY={} : aucun coffre à importer", preview.profile_path, preview.memory_mode);
    }

    let presets = presets_dir();
    let user_presets = e.paths.user_presets();
    let mut p = if let Some(ans_path) = answers {
        let q = Questionnaire::load(Some(&user_presets), Some(&presets))?;
        let a: Answers = serde_json::from_str(&std::fs::read_to_string(ans_path)?)?;
        let mut built = q.build_profile_with_user(Some(&user_presets), &a, &presets, None)?;
        sy_onboarding::apply_brain_preview(&mut built, &preview)?;
        built
    } else {
        let mut built = sy_onboarding::profile_from_brain(&preview)?;
        configure_brain_default_llm(e, &mut built)?;
        built
    };

    sy_onboarding::detect_folders(&mut p);
    e.install_onboarding_profile(p.clone(), &cur_prof)?;

    println!("✓ profil Synapse créé depuis {} (MEMORY={})", preview.profile_path, preview.memory_mode);
    for v in &p.vaults {
        let role_note = if p.capture.vault.as_deref() == Some(&v.id) {
            "capture agents"
        } else if p.capture.prefs_vault.as_deref() == Some(&v.id) {
            "préférences perso"
        } else {
            "coffre"
        };
        println!("  • {} ({role_note}) → {} [policy={:?}, git_backup={}]", v.id, v.path, v.policy, v.git_backup);
    }
    println!(
        "  • [capture] enabled={}, vault={}, prefs_vault={}",
        p.capture.enabled,
        p.capture.vault.as_deref().unwrap_or("—"),
        p.capture.prefs_vault.as_deref().unwrap_or("—")
    );
    for pc in p.providers.iter().filter(|x| x.kind == ProviderKind::Api) {
        println!("→ enregistre la clé de {} : sy secrets set {}", pc.id, pc.id);
    }
    println!("✓ profil écrit : {}", e.paths.profile().display());
    Ok(())
}

fn configure_brain_default_llm(e: &Engine, p: &mut Profile) -> Result<()> {
    let det = e.detect_llms();
    if atty_stdin() {
        println!("Fournisseur LLM par défaut :");
        if det.ollama.reachable {
            println!("  1. Ollama local détecté ({}) [défaut]", det.ollama.models.first().map(String::as_str).unwrap_or("llama3.2:3b"));
        } else {
            println!("  1. Ollama local (http://127.0.0.1:11434)");
        }
        let first_agent = det.agents.first().map(|a| a.name.as_str()).unwrap_or("claude");
        println!("  2. Agent CLI ({first_agent})");
        println!("  3. API Anthropic (clé via `sy secrets set anthropic`)");
        println!("  4. Sans IA pour l'instant (règles déterministes)");
        let def = if det.ollama.reachable {
            "1"
        } else if !det.agents.is_empty() {
            "2"
        } else {
            "4"
        };
        match prompt_line("  → choix :", Some(def))?.trim() {
            "1" => add_ollama_provider(p, &det.ollama),
            "2" => add_agent_provider(p, first_agent),
            "3" => add_anthropic_provider(p),
            _ => p.llm.policy = sy_config::LlmPolicy::Off,
        }
    } else if det.ollama.reachable {
        add_ollama_provider(p, &det.ollama);
    } else {
        p.llm.policy = sy_config::LlmPolicy::Off;
    }
    Ok(())
}

fn add_ollama_provider(p: &mut Profile, ollama: &sy_types::OllamaProbe) {
    let model = ollama.models.first().cloned().or_else(|| Some("llama3.2:3b".into()));
    p.llm.policy = sy_config::LlmPolicy::LocalOnly;
    p.providers.push(sy_config::ProviderCfg {
        id: "ollama".into(),
        kind: ProviderKind::Local,
        flavor: Some("ollama".into()),
        base_url: Some(ollama.base_url.clone()),
        model_fast: model.clone(),
        model_smart: model,
        command: None,
        adapter: None,
        budget: None,
        timeout_s: 120,
        enabled: true,
        priority: 100,
    });
}

fn add_agent_provider(p: &mut Profile, name: &str) {
    p.llm.policy = sy_config::LlmPolicy::LocalFirst;
    p.providers.push(sy_config::ProviderCfg {
        id: name.into(),
        kind: ProviderKind::Agent,
        flavor: None,
        base_url: None,
        model_fast: None,
        model_smart: None,
        command: Some(name.into()),
        adapter: Some(if name == "claude" { "claude-code" } else { name }.into()),
        budget: None,
        timeout_s: 120,
        enabled: true,
        priority: 100,
    });
}

fn add_anthropic_provider(p: &mut Profile) {
    p.llm.policy = sy_config::LlmPolicy::CloudFirst;
    p.providers.push(sy_config::ProviderCfg {
        id: "anthropic".into(),
        kind: ProviderKind::Api,
        flavor: Some("anthropic".into()),
        base_url: None,
        model_fast: Some("claude-haiku-4-5".into()),
        model_smart: Some("claude-sonnet-4-6".into()),
        command: None,
        adapter: None,
        budget: None,
        timeout_s: 120,
        enabled: true,
        priority: 100,
    });
}

fn print_job(j: &Job) {
    println!(
        "{}  {:<14} {:<8} {:<30} {}",
        j.id,
        j.state.as_str(),
        j.stage.as_str(),
        j.source.name.chars().take(30).collect::<String>(),
        j.last_error.clone().unwrap_or_default().chars().take(80).collect::<String>()
    );
}

fn import_kb_config(path: &std::path::Path, destination: Option<(&Engine, bool)>) -> Result<()> {
    let report = sy_config::kb_import::from_kb_json_report(&std::fs::read_to_string(path)?)?;
    if let Some((engine, force)) = destination {
        if engine.paths.profile().exists() && !force {
            bail!("un profil existe déjà : --force pour le remplacer");
        }
        engine.set_profile(report.profile)?;
        println!("✓ profil importé depuis {}", path.display());
    } else {
        println!("{}", report.profile.to_toml()?);
    }
    for note in report.notes {
        println!("ℹ {note}");
    }
    for warning in report.warnings {
        println!("⚠ {warning}");
    }
    Ok(())
}

fn main() -> Result<()> {
    // `sy guard` passe avant clap : une dérive de drapeaux ne doit jamais renvoyer 2
    // (= bloquer tous les appels d'outils). Il ne lit que stdin.
    let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
    if args.get(1).is_some_and(|a| a == "guard") {
        std::process::exit(guard::run());
    }
    // Hooks capture / contexte : une erreur d'usage ne doit jamais bloquer l'agent (code 0).
    let cli = match Cli::try_parse() {
        Ok(c) => c,
        Err(e) if args.iter().any(|a| a == "--hook") && e.use_stderr() => {
            eprintln!("{e}");
            std::process::exit(0);
        }
        Err(e) => e.exit(),
    };
    let json = cli.json;
    // Hooks : jamais d'échec bruyant (code 0).
    match &cli.cmd {
        Cmd::Capture(a) if a.hook => std::process::exit(capture::run_capture_hook(json, a)),
        Cmd::Context(a) if a.hook => std::process::exit(capture::run_context_hook(a)),
        _ => {}
    }
    if matches!(cli.cmd, Cmd::Guard) {
        std::process::exit(guard::run());
    }
    if std::env::var("SY_CHILD").is_ok() && matches!(cli.cmd, Cmd::Text { .. } | Cmd::Add { .. } | Cmd::AddUrl { .. }) {
        // Appel depuis un agent lancé par Synapse lui-même : pas de boucle.
        return Ok(());
    }
    if let Cmd::ImportKbConfig { path, dry_run: true, .. } = &cli.cmd {
        return import_kb_config(path, None);
    }
    let e = engine()?;
    match cli.cmd {
        Cmd::Init { answers, from_brain, brain_profile, force } => {
            cmd_init(&e, answers, from_brain || brain_profile.is_some(), brain_profile, force)?
        }
        Cmd::Status => {
            let s = e.status()?;
            out(json, &s, || {
                println!("File : {:?}", s.counts);
                println!("En attente : {} job(s) ≈ {} tokens", s.pending_jobs, s.pending_tokens);
                println!("Pauses : {:?}", s.paused.iter().map(|p| p.key()).collect::<Vec<_>>());
                for p in &s.providers {
                    println!(
                        "  {:<14} {:?}{}  aujourd'hui {} tok / {:.3} $  ·  mois {} tok / {:.3} $",
                        p.id,
                        p.kind,
                        if p.paused { " [PAUSE]" } else { "" },
                        p.tokens_today,
                        p.cost_today,
                        p.tokens_month,
                        p.cost_month
                    );
                }
                println!(
                    "Mois {} : {} tok / {:.3} $  ·  prévision fin de mois : {:.3} $ ({} tok)",
                    s.usage_breakdown.month,
                    s.usage_breakdown.month_tokens,
                    s.usage_breakdown.month_cost_usd,
                    s.usage_breakdown.projected_month_cost_usd,
                    s.usage_breakdown.projected_month_tokens
                );
                println!("Hôtes réseau autorisés : {:?}", s.allowed_hosts);
                for err in &s.profile_errors {
                    println!("⚠ {err}");
                }
            });
        }
        Cmd::Add { files, vault } => {
            let mut failed = 0;
            for f in files {
                match e.submit_file(&f, SourceKind::Cli, vault.as_deref()) {
                    Ok((j, true)) => println!("+ {} {}", j.id, f.display()),
                    Ok((j, false)) => println!("= {} déjà en file ({})", j.id, f.display()),
                    Err(err) => {
                        failed += 1;
                        eprintln!("✗ {} : {err}", f.display());
                    }
                }
            }
            if failed > 0 {
                bail!("{failed} fichier(s) n'ont pas été ajoutés");
            }
        }
        Cmd::AddUrl { url, vault } => {
            let (j, created) = e.clip_url(&url, vault.as_deref())?;
            out(json, &j, || println!("{} {} ({url})", if created { "+" } else { "=" }, j.id));
        }
        Cmd::Text { title, vault, pipeline } => {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s)?;
            let (j, created) = e.submit_text(&title, &s, vault.as_deref(), pipeline.as_deref())?;
            out(json, &j, || println!("{} {}", if created { "+" } else { "=" }, j.id));
        }
        Cmd::Run { max } => {
            let n = e.run_until_idle(max)?;
            println!("{n} job(s) traité(s)");
            for scope in e.queue.paused_scopes()? {
                if let PauseScope::Provider(id) = scope {
                    eprintln!("Fournisseur {id} en pause. Reprise : sy resume provider:{id}");
                }
            }
        }
        Cmd::Capture(a) => capture::cmd_capture(&e, json, &a)?,
        Cmd::Context(a) => capture::run_context(&a, Some(&e))?,
        Cmd::Guard => unreachable!("traité avant l'ouverture du moteur"),
        Cmd::Daemon { action } => match action {
            None => {
                let rx = e.subscribe();
                let _h = e.spawn_daemon()?;
                let _thermal = e.spawn_thermal(Box::new(sy_system::OsProbe::new()));
                println!("synapse : watchers actifs (Ctrl+C pour arrêter)");
                for ev in rx {
                    match ev {
                        Event::JobUpdated { job } => print_job(&job),
                        Event::Log { level, message } => println!("[{level}] {message}"),
                        Event::Egress { record } => println!("[réseau] {} → {} ({})", record.provider, record.host, record.reason),
                        Event::BudgetWarning { scope, ratio } => println!("[budget] {scope} : {:.0} % du plafond atteint", ratio * 100.0),
                        _ => {}
                    }
                }
            }
            Some(DaemonCmd::Install) => {
                let exe = std::env::current_exe().context("chemin de l'exécutable introuvable")?;
                let st = sy_agents::daemon::install_daemon(&exe, &e.paths.logs_dir)?;
                out(json, &st, || println!("✓ service {} installé ({})", st.platform, st.service_path));
            }
            Some(DaemonCmd::Uninstall) => {
                let st = sy_agents::daemon::uninstall_daemon()?;
                out(json, &st, || println!("✓ service {} désinstallé ({})", st.platform, st.service_path));
            }
            Some(DaemonCmd::Status) => {
                let st = sy_agents::daemon::daemon_status()?;
                out(json, &st, || {
                    println!(
                        "service {} : {}, {} ({})",
                        st.platform,
                        if st.installed { "installé" } else { "absent" },
                        if st.running { "actif" } else { "inactif" },
                        st.service_path
                    );
                });
            }
        },
        Cmd::Thermal { mode } => {
            let status = match mode {
                Some(m) => {
                    let mode = serde_json::from_value(serde_json::Value::String(m.clone()))
                        .with_context(|| format!("mode inconnu {m} (performance, balanced, quiet, auto)"))?;
                    e.set_thermal_mode(mode)?
                }
                None => {
                    // Un processus court n'a pas d'historique : deux mesures espacées (la charge CPU en exige deux).
                    e.set_system_probe(Box::new(sy_system::OsProbe::new()));
                    e.thermal_tick()?;
                    std::thread::sleep(std::time::Duration::from_millis(300));
                    e.thermal_tick()?;
                    e.thermal_status()
                }
            };
            println!("{}", serde_json::to_string_pretty(&status)?);
        }
        Cmd::Queue { state, limit, offset } => {
            let st = state.as_deref().map(|s| JobState::parse(s).with_context(|| format!("état inconnu {s}"))).transpose()?;
            let jobs = e.queue.list_paged(st, limit, offset)?;
            out(json, &jobs, || jobs.iter().for_each(print_job));
        }
        Cmd::Review { action } => run_review_cmd(&e, action, json)?,
        Cmd::Retry { job: Some(job), .. } => e.retry(&job)?,
        Cmd::Retry { job: None, failed: true } => {
            let n = e.retry_failed()?;
            out(json, &serde_json::json!({ "relances": n }), || println!("{n} jobs relancés"));
        }
        Cmd::Retry { job: None, failed: false } => {
            bail!("indiquez un job (`sy retry <job>`) ou `--failed` pour relancer tous les échecs");
        }
        Cmd::Cancel { job } => e.cancel(&job)?,
        Cmd::Purge { job } => {
            let r = e.purge(&job)?;
            println!(
                "purgé : {} écriture(s) annulée(s), archive {}",
                r.reverted,
                if r.archive_removed { "supprimée" } else { "conservée" }
            );
            if let Some(n) = &r.archive_note {
                println!("note archive : {n}");
            }
            for k in &r.kept {
                println!("conservée (modifiée depuis) : {k}");
            }
        }
        Cmd::Undo { job, hours } => {
            let (n, conflicts) = match (job, hours) {
                (Some(j), _) => e.undo_job(&j)?,
                (None, Some(h)) => e.undo_since_hours(h)?,
                _ => bail!("préciser un job ou --hours N"),
            };
            println!("{n} écriture(s) annulée(s)");
            for c in conflicts {
                println!("⚠ {c} modifié depuis : non annulé (vérifiez à la main)");
            }
        }
        Cmd::Pause { scope } => {
            let s = parse_scope(scope.as_deref())?;
            e.set_pause(s.clone(), true)?;
            println!("⏸ {}", s.key());
        }
        Cmd::Resume { scope } => {
            let s = parse_scope(scope.as_deref())?;
            e.set_pause(s.clone(), false)?;
            println!("▶ {}", s.key());
        }
        Cmd::Secrets { action } => match action {
            SecretCmd::Set { provider } => {
                if e.profile().provider(&provider).is_none() {
                    bail!("fournisseur inconnu dans le profil : {provider}");
                }
                let key = if atty_stdin() {
                    rpassword::prompt_password(format!("Clé pour {provider} (masquée) : "))?
                } else {
                    let mut s = String::new();
                    std::io::stdin().read_line(&mut s)?;
                    s
                };
                e.secrets().set(&provider, key.trim())?;
                println!("✓ clé enregistrée dans le trousseau de l'OS (jamais sur disque en clair)");
            }
            SecretCmd::Delete { provider } => e.secrets().delete(&provider)?,
            SecretCmd::Has { provider } => println!("{}", e.secrets().has(&provider)),
        },
        Cmd::TestProvider { id } => {
            let u = e.test_provider(&id)?;
            out(json, &u, || {
                println!("✓ {} répond ({} ms, {} tokens{})", id, u.latency_ms, u.total_tokens(), if u.measured { "" } else { ", estimés" })
            });
        }
        Cmd::Lint { vault } => {
            let v = vault_or_default(&e, vault)?;
            let r = e.lint(&v)?;
            out(json, &r, || {
                println!("{} notes, {} problème(s)", r.notes, r.issues());
                for (n, m) in &r.missing_fields {
                    println!("  champs manquants {n} : {}", m.join(", "));
                }
                for (n, l) in &r.broken_links {
                    println!("  lien cassé {n} → [[{l}]]");
                }
                for n in &r.orphans {
                    println!("  orpheline {n}");
                }
                for n in &r.outside_allowed {
                    println!("  hors dossiers autorisés {n}");
                }
                for (n, h) in &r.duplicate_sections {
                    println!("  sections dupliquées {n} : {}", h.join(" | "));
                }
            });
        }
        Cmd::Garden { vault, consolidate, dry_run } => {
            let v = vault_or_default(&e, vault)?;
            if consolidate {
                let rep = e.garden_consolidate(&v, dry_run)?;
                out(json, &rep, || {
                    if rep.dry_run {
                        println!(
                            "Aperçu consolidation ({}) : {} doublon(s), {} récap(s) archivé(s), MEMORY.md {}",
                            rep.vault,
                            rep.duplicates_pruned,
                            rep.recaps_archived,
                            if rep.memory_index_updated { "à jour" } else { "inchangé" }
                        );
                    } else if let Some(jid) = &rep.job_id {
                        println!(
                            "Consolidation appliquée ({}) : {} doublon(s) fusionné(s), {} récap(s) archivé(s), {} fichier(s) (annulable : sy undo {jid})",
                            rep.vault,
                            rep.duplicates_pruned,
                            rep.recaps_archived,
                            rep.files_touched.len()
                        );
                    } else {
                        println!("Rien à consolider dans {}.", rep.vault);
                    }
                });
            } else {
                println!("{} fichier(s) mis à jour (annulable : sy undo --hours 1)", e.garden(&v)?);
            }
        }
        Cmd::Backup { vault, no_push } => {
            let r = e.backup(vault.as_deref(), !no_push)?;
            out(json, &r, || {
                if r.is_empty() {
                    println!("aucun coffre avec git_backup = true");
                }
                for b in &r {
                    println!("{:<16} {}", b.vault, b.summary());
                }
            });
        }
        Cmd::Audit { limit, offset, format, export, usage } => {
            let resolve_fmt = |path: Option<&Path>| -> ExportFormat {
                match format.as_deref() {
                    Some("csv") => ExportFormat::Csv,
                    Some("json") => ExportFormat::Json,
                    _ if json => ExportFormat::Json,
                    _ if path.and_then(|p| p.extension()).and_then(|s| s.to_str()).is_some_and(|ext| ext.eq_ignore_ascii_case("csv")) => {
                        ExportFormat::Csv
                    }
                    _ => ExportFormat::Json,
                }
            };
            if let Some(dest) = export {
                let fmt = resolve_fmt(Some(&dest));
                let n = if usage { e.export_usage_to(&dest, fmt, limit)? } else { e.export_audit_to(&dest, fmt, limit)? };
                out(json, &serde_json::json!({ "path": dest, "rows": n, "kind": if usage { "usage" } else { "audit" } }), || {
                    println!("✓ {n} ligne(s) exportée(s) (sans secret) → {}", dest.display())
                });
            } else if usage || matches!(format.as_deref(), Some("csv" | "json")) {
                let fmt = resolve_fmt(None);
                let text = if usage { e.format_usage_export(fmt, limit)? } else { e.format_audit_export(fmt, limit)? };
                println!("{text}");
            } else {
                let r = e.queue.list_egress_paged(limit, offset)?;
                out(json, &r, || {
                    for x in &r {
                        println!(
                            "{} {:<5} {:<12} {:<28} ↑{} ↓{} {} {}",
                            x.at,
                            if x.allowed { "OK" } else { "REFUS" },
                            x.provider,
                            x.host,
                            x.bytes_out,
                            x.bytes_in,
                            &x.payload_sha256[..12.min(x.payload_sha256.len())],
                            x.reason
                        );
                    }
                });
            }
        }
        Cmd::RouteTest { name, content } => {
            let d = e.route_test(&name, &content, None)?;
            out(json, &d, || println!("{d:?}"));
        }
        Cmd::ImportKbConfig { path, force, .. } => {
            import_kb_config(&path, Some((&e, force)))?;
        }
        Cmd::Profile { action } => match action {
            ProfileCmd::Show => println!("{}", e.profile().to_toml()?),
            ProfileCmd::Export { path } => {
                export_profile(&e.profile(), &path)?;
                println!("✓ exporté (sans secret) : {}", path.display());
            }
            ProfileCmd::Import { path, force } => {
                if e.paths.profile().exists() && !force {
                    bail!("un profil existe déjà : --force pour le remplacer");
                }
                e.set_profile(Profile::load(&path)?)?;
                println!("✓ importé. Ressaisis les clés API : sy secrets set <id>");
            }
            ProfileCmd::Validate { path } => {
                let p = match path {
                    Some(p) => Profile::load(&p)?,
                    None => e.profile(),
                };
                let errs = p.validate();
                if errs.is_empty() {
                    println!("✓ profil valide");
                } else {
                    for x in &errs {
                        println!("✗ {x}");
                    }
                    std::process::exit(1);
                }
            }
        },
        Cmd::Search { query, vault, limit } => search::cmd_search(&e, json, &query, vault, limit)?,
        Cmd::Reindex { vault } => search::cmd_reindex(&e, json, vault)?,
        Cmd::Sync { watcher, run } => {
            let r = e.sync_watcher(&watcher)?;
            let done = if run { Some(e.run_until_idle(usize::MAX)?) } else { None };
            out(json, &serde_json::json!({ "report": r, "processed": done }), || {
                println!(
                    "{} fichier(s) éligible(s) : {} mis en file, {} inchangé(s), {} en échec",
                    r.scanned, r.enqueued, r.unchanged, r.failed
                );
                if let Some(n) = done {
                    println!("{n} job(s) traité(s)");
                }
            });
        }
        Cmd::Doctor { bundle } => doctor(&e, bundle)?,
        Cmd::Db { action } => match action {
            DbCmd::Compact { retention_days } => {
                let r = e.compact_db(retention_days)?;
                out(json, &r, || {
                    println!(
                        "✓ base compactée : {} artefact(s) purgé(s), {} B -> {} B ({} -> {} pages)",
                        r.pruned_artifacts, r.bytes_before, r.bytes_after, r.pages_before, r.pages_after
                    );
                });
            }
        },
        Cmd::Mcp => mcp::run(&e)?,
    }
    Ok(())
}

fn atty_stdin() -> bool {
    use std::io::IsTerminal;
    std::io::stdin().is_terminal()
}

fn export_profile(p: &Profile, path: &Path) -> Result<()> {
    // `save` valide (refuse un secret) et écrit de façon atomique.
    p.save(path)?;
    Ok(())
}

fn auto_vacuum_label(v: u32) -> &'static str {
    match v {
        0 => "none",
        1 => "full",
        2 => "incremental",
        _ => "unknown",
    }
}

fn format_storage_stats(stats: &sy_queue::StorageStats) -> String {
    let total_bytes = stats.page_count.saturating_mul(stats.page_size);
    let by_state = if stats.artifacts_by_state.is_empty() {
        "aucun".to_string()
    } else {
        stats.artifacts_by_state.iter().map(|(st, bytes)| format!("{st}={bytes} B")).collect::<Vec<_>>().join(", ")
    };
    format!(
        "pages={} ({total_bytes} B), freelist={}, auto_vacuum={} ({}), artefacts par état : {by_state}",
        stats.page_count,
        stats.freelist_count,
        auto_vacuum_label(stats.auto_vacuum),
        stats.auto_vacuum
    )
}

fn app_updates_notice(p: &Profile) -> Option<&'static str> {
    p.app.updates.then_some(
        "app.updates = true : l'app desktop vérifie les GitHub Releases signées au plus toutes les 12 h (audit réseau « updater », installeur vérifié par minisign) ; la CLI sy ne se met jamais à jour seule",
    )
}

fn format_hook_diag_notice(summary: &capture::HookDiagSummary) -> Option<String> {
    if summary.failure_count == 0 {
        return None;
    }
    let breakdown = summary.by_status.iter().map(|(st, n)| format!("{st}={n}")).collect::<Vec<_>>().join(", ");
    Some(format!("{} incident(s) récent(s) dans {} ({breakdown})", summary.failure_count, summary.path.display()))
}

fn doctor_bundle_json(e: &Engine) -> Result<serde_json::Value> {
    let p = e.profile();
    let status = e.status()?;
    let ocr = sy_agents::tools::ocr_status();
    let storage_stats = e.queue.storage_stats().ok();
    let db_bytes = storage_stats.as_ref().map(|s| s.page_count.saturating_mul(s.page_size));
    let db_integrity = e.queue.integrity_check().ok();
    let hook_diagnostics = capture::summarize_hook_diagnostics(&e.paths);
    let log_file = e.paths.logs_dir.join("sy.log");
    let recent_logs: Vec<String> = std::fs::read_to_string(&log_file)
        .map(|s| s.lines().rev().take(80).map(String::from).collect::<Vec<_>>().into_iter().rev().collect())
        .unwrap_or_default();
    let (presets_origin, presets_user_overrides) =
        sy_config::presets::presets_source_summary(Some(&e.paths.user_presets()), Some(&e.presets_dir));
    Ok(serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
        "profile_exists": e.paths.profile().exists(),
        "profile_errors": p.validate(),
        "presets_source": presets_origin.to_string(),
        "presets_user_overrides": presets_user_overrides,
        "presets_dir": e.presets_dir.display().to_string(),
        "counts": status.counts,
        "failed_open": status.failed_open,
        "storage_stats": storage_stats,
        "db_bytes": db_bytes,
        "db_integrity": db_integrity,
        "app_updates_notice": app_updates_notice(&p),
        "hook_diagnostics": hook_diagnostics,
        "vaults": p.vaults_health(),
        "providers": status.providers,
        "tools": sy_agents::tools::available(),
        "agent_sandbox": sy_agents::agent_sandbox_label(),
        "ocr": { "tesseract": ocr.tesseract, "fra": ocr.fra },
        "legacy_coexistence": detect_legacy_coexistence(),
        "recent_logs": recent_logs,
    }))
}

fn doctor(e: &Engine, bundle: bool) -> Result<()> {
    if bundle {
        let report = doctor_bundle_json(e)?;
        println!("{}", serde_json::to_string_pretty(&report)?);
        return Ok(());
    }
    let mut ok = true;
    let mut line = |good: bool, msg: String| {
        println!("{} {msg}", if good { "✓" } else { "✗" });
        ok &= good;
    };
    let p = e.profile();
    line(e.paths.profile().exists(), format!("profil : {}", e.paths.profile().display()));
    let errs = p.validate();
    line(errs.is_empty(), format!("profil valide{}", if errs.is_empty() { String::new() } else { format!(" : {}", errs.join(" ; ")) }));
    line(!p.vaults.is_empty(), format!("{} coffre(s) configuré(s)", p.vaults.len()));
    for v in &p.vaults {
        let r = v.root();
        let writable = std::fs::metadata(&r).map(|m| !m.permissions().readonly()).unwrap_or(false);
        line(r.is_dir() && writable, format!("coffre {} : {} {}", v.id, r.display(), if r.is_dir() { "" } else { "(introuvable)" }));
    }
    for w in &p.watchers {
        line(w.root().is_dir(), format!("watcher {} : {}", w.id, w.root().display()));
    }
    for pc in &p.providers {
        match pc.kind {
            ProviderKind::Api => line(e.secrets().has(&pc.id), format!("{} : clé dans le trousseau", pc.id)),
            ProviderKind::Agent => {
                let command = pc.command.as_deref().unwrap_or("");
                let sandbox = sy_agents::agent_sandbox_label();
                line(
                    sy_agents::which(command).is_some() && sandbox.is_some(),
                    format!("{} : commande « {command} », confinement {}", pc.id, sandbox.unwrap_or("indisponible")),
                );
            }
            ProviderKind::Local => line(
                true,
                format!("{} : local ({}) — testez avec `sy test-provider {}`", pc.id, pc.base_url.clone().unwrap_or_default(), pc.id),
            ),
        }
    }
    for (t, present) in sy_agents::tools::available() {
        if !t.starts_with("ocr") {
            println!("{} outil optionnel {t}", if present { "✓" } else { "·" });
        }
    }
    // OCR : tesseract + données françaises ; rasterisation des PDF intégrée (hayro, Rust pur).
    let ocr = sy_agents::tools::ocr_status();
    match &ocr.tesseract {
        Some(v) => println!("✓ OCR : tesseract ({v})"),
        None => println!("✗ OCR : tesseract absent"),
    }
    println!("{} OCR : données de langue française (fra)", if ocr.fra { "✓" } else { "✗" });
    println!("✓ OCR : rasterisation des PDF intégrée (hayro)");
    if ocr.tesseract.is_none() || !ocr.fra {
        println!("  → pour activer l'OCR : {} (puis `sy retry --failed`)", sy_agents::tools::OCR_INSTALL_HINT);
    }
    println!("{} git (snapshots optionnels)", if sy_agents::which("git").is_some() { "✓" } else { "·" });
    println!("· agents détectés : {:?}", sy_agents::detect_agents().iter().map(|a| a.0.clone()).collect::<Vec<_>>());
    let (presets_origin, presets_user_overrides) =
        sy_config::presets::presets_source_summary(Some(&e.paths.user_presets()), Some(&e.presets_dir));
    let presets_detail = match (presets_origin, presets_user_overrides) {
        (sy_config::PresetOrigin::User, _) => format!("user ({})", e.paths.user_presets().display()),
        (sy_config::PresetOrigin::Disk, true) => {
            format!("disk ({}) + surcharges user ({})", e.presets_dir.display(), e.paths.user_presets().display())
        }
        (sy_config::PresetOrigin::Disk, false) => format!("disk ({})", e.presets_dir.display()),
        (sy_config::PresetOrigin::Embedded, true) => {
            format!("embedded + surcharges user ({})", e.paths.user_presets().display())
        }
        (sy_config::PresetOrigin::Embedded, false) => "embedded".to_string(),
    };
    println!("· presets : {presets_detail}");
    println!("· données : {}", e.paths.data_dir.display());
    match e.queue.integrity_check() {
        Ok(chk) => line(chk.ok, format!("intégrité SQLite : {}", chk.messages.join(" ; "))),
        Err(err) => line(false, format!("intégrité SQLite : erreur ({err})")),
    }
    match e.queue.storage_stats() {
        Ok(stats) => println!("· stockage SQLite : {}", format_storage_stats(&stats)),
        Err(err) => println!("! stockage SQLite : indisponible ({err})"),
    }
    if let Ok(counts) = e.queue.counts() {
        let total_jobs: u64 = counts.values().sum();
        let details = counts.iter().map(|(k, v)| format!("{k}={v}")).collect::<Vec<_>>().join(", ");
        println!("· jobs SQLite : {total_jobs} total{}", if details.is_empty() { String::new() } else { format!(" ({details})") });
    }
    if let Some(notice) = app_updates_notice(&p) {
        println!("! {notice}");
    }
    if let Some(summary) = capture::summarize_hook_diagnostics(&e.paths) {
        if let Some(notice) = format_hook_diag_notice(&summary) {
            println!("! diagnostics hooks : {notice}");
        }
    }
    for w in detect_legacy_coexistence() {
        println!("! coexistence legacy : {w}");
    }
    if !ok {
        std::process::exit(1);
    }
    Ok(())
}

/// Détecte si les anciens jobs launchd ou hooks Python (`lifecycle.sh`) sont encore branchés
/// en parallèle de Synapse (risque de double écriture sur les coffres).
fn detect_legacy_coexistence() -> Vec<String> {
    let mut warns = vec![];
    let launch_dir = sy_config::expand_home("~/Library/LaunchAgents");
    if let Ok(rd) = std::fs::read_dir(&launch_dir) {
        let plists: Vec<String> = rd
            .flatten()
            .filter_map(|e| e.file_name().into_string().ok())
            .filter(|n| n.ends_with(".plist") && n.contains(".obsidian."))
            .collect();
        if !plists.is_empty() {
            warns.push(format!(
                "{} plist(s) launchd legacy présent(s) dans {} ({}) — pensez à les décharger (`launchctl bootout`) avant d'activer `sy daemon`",
                plists.len(),
                launch_dir.display(),
                plists.join(", ")
            ));
        }
    }
    let claude_settings = sy_config::expand_home("~/.claude/settings.json");
    if let Ok(txt) = std::fs::read_to_string(&claude_settings) {
        if txt.contains("lifecycle.sh") {
            warns.push(format!(
                "{} référence encore `lifecycle.sh` (pipeline Python legacy) — installez les hooks sy d'agent-brain (hooks/install-sy-hooks.sh) pour basculer",
                claude_settings.display()
            ));
        }
    }
    warns
}

fn print_batch_review_report(rep: &sy_types::BatchReviewReport) {
    println!("Revue par lot : {} réussi(s), {} conflit(s), {} erreur(s)", rep.succeeded.len(), rep.conflicts.len(), rep.errors.len());
    if !rep.conflicts.is_empty() {
        println!("Conflits :");
        for id in &rep.conflicts {
            println!("  ! {id}");
        }
    }
    if !rep.errors.is_empty() {
        println!("Erreurs :");
        for err in &rep.errors {
            println!("  x {}: {}", err.job_id, err.reason);
        }
    }
}

struct ReviewTarget {
    job: Option<String>,
    all: bool,
    vault: Option<String>,
    pipeline: Option<String>,
    dry_run: bool,
}

fn apply_review_target(e: &Engine, action: sy_types::ReviewAction, target: ReviewTarget, json: bool) -> Result<()> {
    if target.all {
        let ids = e.pending_review_ids(target.vault.as_deref(), target.pipeline.as_deref())?;
        if target.dry_run {
            out(json, &serde_json::json!({ "dry_run": true, "action": action, "job_ids": ids }), || {
                println!("{} job(s) ciblé(s) (simulation)", ids.len());
                for id in &ids {
                    println!("  - {id}");
                }
            });
            return Ok(());
        }
        let rep = e.batch_review(&ids, action)?;
        out(json, &rep, || print_batch_review_report(&rep));
        return Ok(());
    }
    let id = target.job.context("identifiant de job requis (ou utilisez `--all`)")?;
    match action {
        sy_types::ReviewAction::Approve => {
            let j = e.approve(&id, None)?;
            out(json, &j, || print_job(&j));
        }
        sy_types::ReviewAction::Reject => {
            e.reject(&id)?;
            if json {
                println!("{}", serde_json::json!({ "rejected": id }));
            }
        }
        sy_types::ReviewAction::SendToInbox => {
            let j = e.send_to_inbox(&id)?;
            out(json, &j, || print_job(&j));
        }
    }
    Ok(())
}

fn run_review_cmd(e: &Engine, action: ReviewCmd, json: bool) -> Result<()> {
    match action {
        ReviewCmd::List { vault, pipeline } => {
            let jobs = e.pending_review_jobs(vault.as_deref(), pipeline.as_deref())?;
            out(json, &jobs, || jobs.iter().for_each(print_job));
        }
        ReviewCmd::Show { job } => {
            let plan = e.plan_of(&job)?.context("aucun plan")?;
            let pv = e.preview(&job)?;
            out(json, &(plan.clone(), pv.clone()), || {
                println!("Confiance {:.2} — {}", plan.confidence, plan.rationale);
                for p in &pv {
                    println!("\n── {} {} ──", p.op, p.path);
                    println!("{}", p.after);
                }
                if let Ok(Some(pr)) = e.prompt_of(&job) {
                    println!("\n── prompt envoyé ({} caractères) ──", pr.chars().count());
                }
            });
        }
        ReviewCmd::Approve { job, all, vault, pipeline, dry_run } => {
            apply_review_target(e, sy_types::ReviewAction::Approve, ReviewTarget { job, all, vault, pipeline, dry_run }, json)?;
        }
        ReviewCmd::Reject { job, all, vault, pipeline, dry_run } => {
            apply_review_target(e, sy_types::ReviewAction::Reject, ReviewTarget { job, all, vault, pipeline, dry_run }, json)?;
        }
        ReviewCmd::Inbox { job, all, vault, pipeline, dry_run } => {
            apply_review_target(e, sy_types::ReviewAction::SendToInbox, ReviewTarget { job, all, vault, pipeline, dry_run }, json)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    #![allow(clippy::disallowed_methods)]
    use super::*;

    #[test]
    fn doctor_helpers_cover_storage_updates_and_hook_diagnostics() {
        let stats = sy_queue::StorageStats {
            page_count: 10,
            freelist_count: 2,
            page_size: 4096,
            auto_vacuum: 2,
            artifacts_by_key: vec![("raw".into(), 512)],
            artifacts_by_state: vec![("queued".into(), 512), ("applied".into(), 128)],
        };
        let rendered = format_storage_stats(&stats);
        assert!(rendered.contains("pages=10 (40960 B)"), "{rendered}");
        assert!(rendered.contains("freelist=2"), "{rendered}");
        assert!(rendered.contains("auto_vacuum=incremental (2)"), "{rendered}");
        assert!(rendered.contains("queued=512 B, applied=128 B"), "{rendered}");

        let p_default = Profile::parse("version = 2\n").unwrap();
        assert!(app_updates_notice(&p_default).is_none());
        let p_updates = Profile::parse("version = 2\n[app]\nupdates = true\n").unwrap();
        let notice = app_updates_notice(&p_updates).unwrap();
        assert!(notice.contains("app.updates") && notice.contains("GitHub Releases"), "{notice}");

        let d = tempfile::tempdir().unwrap();
        let paths = AppPaths::under(&d.path().join("sy-home"));
        capture::record_hook_diag(&paths, "claude", "Stop", "queued", Some("job1"));
        capture::record_hook_diag(&paths, "claude", "Stop", "skipped", Some("below_threshold"));
        let clean = capture::summarize_hook_diagnostics(&paths).unwrap();
        assert!(format_hook_diag_notice(&clean).is_none());

        capture::record_hook_diag(&paths, "codex", "Stop", "unknown_transcript_format", None);
        capture::record_hook_diag(&paths, "codex", "Stop", "engine_unavailable", None);
        let with_failures = capture::summarize_hook_diagnostics(&paths).unwrap();
        let diag_line = format_hook_diag_notice(&with_failures).unwrap();
        assert!(diag_line.contains("2 incident(s) récent(s)"), "{diag_line}");
        assert!(diag_line.contains("engine_unavailable=1"), "{diag_line}");
        assert!(diag_line.contains("unknown_transcript_format=1"), "{diag_line}");
    }

    #[test]
    fn doctor_bundle_includes_storage_updates_notice_and_hook_diag_summary() {
        let d = tempfile::tempdir().unwrap();
        let vault = d.path().join("Mem");
        std::fs::create_dir_all(&vault).unwrap();
        let paths = AppPaths::under(&d.path().join("sy-home"));
        paths.ensure().unwrap();
        let profile = format!("version = 2\n[app]\nupdates = true\n[[vaults]]\nid = 'mem'\npath = '{}'\n", vault.display());
        std::fs::write(paths.profile(), profile).unwrap();
        capture::record_hook_diag(&paths, "codex", "Stop", "missing_transcript_path", None);

        let e = Engine::open(paths, presets_dir(), Arc::new(sy_secrets::MemoryStore::default())).unwrap();
        let bundle = doctor_bundle_json(&e).unwrap();
        assert!(bundle["storage_stats"]["page_count"].as_u64().unwrap_or(0) > 0);
        assert!(bundle["db_bytes"].as_u64().unwrap_or(0) > 0);
        assert_eq!(bundle["db_integrity"]["ok"].as_bool(), Some(true));
        assert!(bundle["app_updates_notice"].as_str().unwrap().contains("GitHub Releases"));
        assert_eq!(bundle["hook_diagnostics"]["failure_count"].as_u64(), Some(1));
    }

    #[test]
    fn cli_parses_pagination_offset_and_fast_guard() {
        let q = Cli::try_parse_from(["sy", "queue", "--state", "queued", "--limit", "10", "--offset", "20"]).unwrap();
        match q.cmd {
            Cmd::Queue { state, limit, offset } => {
                assert_eq!(state.as_deref(), Some("queued"));
                assert_eq!((limit, offset), (10, 20));
            }
            _ => panic!("commande queue attendue"),
        }
        let a = Cli::try_parse_from(["sy", "audit", "--limit", "25", "--offset", "50"]).unwrap();
        match a.cmd {
            Cmd::Audit { limit, offset, .. } => assert_eq!((limit, offset), (25, 50)),
            _ => panic!("commande audit attendue"),
        }
        let g = Cli::try_parse_from(["sy", "guard"]).unwrap();
        assert!(matches!(g.cmd, Cmd::Guard));
    }

    #[test]
    fn review_cli_parses_batch_flags_and_filters() {
        assert!(Cli::try_parse_from(["sy", "review", "list", "--vault", "main", "--pipeline", "ingest-default"]).is_ok());
        let parsed =
            Cli::try_parse_from(["sy", "review", "approve", "--all", "--vault", "main", "--pipeline", "ingest", "--dry-run"]).unwrap();
        match parsed.cmd {
            Cmd::Review { action: ReviewCmd::Approve { job, all, vault, pipeline, dry_run } } => {
                assert!(job.is_none());
                assert!(all && dry_run);
                assert_eq!(vault.as_deref(), Some("main"));
                assert_eq!(pipeline.as_deref(), Some("ingest"));
            }
            _ => panic!("commande review approve attendue"),
        }
        assert!(Cli::try_parse_from(["sy", "review", "reject", "abc123"]).is_ok());
        assert!(Cli::try_parse_from(["sy", "review", "inbox", "--all", "--dry-run"]).is_ok());
        assert!(Cli::try_parse_from(["sy", "review", "approve", "abc123", "--all"]).is_err());
        assert!(Cli::try_parse_from(["sy", "review", "approve"]).is_err());
        assert!(Cli::try_parse_from(["sy", "review", "approve", "abc123", "--vault", "main"]).is_err());

        let d = tempfile::tempdir().unwrap();
        let vault = d.path().join("Mem");
        std::fs::create_dir_all(&vault).unwrap();
        let paths = AppPaths::under(&d.path().join("sy-home"));
        paths.ensure().unwrap();
        let profile = format!("version = 2\n[[vaults]]\nid = 'mem'\npath = '{}'\n", vault.display());
        std::fs::write(paths.profile(), profile).unwrap();
        let e = Engine::open(paths, presets_dir(), Arc::new(sy_secrets::MemoryStore::default())).unwrap();
        run_review_cmd(
            &e,
            ReviewCmd::Approve { job: None, all: true, vault: Some("mem".into()), pipeline: Some("ingest".into()), dry_run: true },
            false,
        )
        .unwrap();
    }
}
