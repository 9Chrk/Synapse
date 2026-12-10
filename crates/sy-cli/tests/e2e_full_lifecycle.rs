//! Scénario de bout en bout (T-023) via le binaire `sy`, isolé : profil agent-brain
//! simulé, deux coffres temporaires, dépôt git nu comme remote, trousseau en mémoire,
//! aucun fournisseur LLM (passe-plat déterministe).
//!
//! Cycle : `init --from-brain` → ingestion + capture → revue / auto-apply → recherche →
//! `sy mcp` → `garden --consolidate` → `undo` → `backup` sur deux « machines ».
#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use serde_json::Value;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

/// Environnement d'une « machine » : données Synapse et dossier personnel séparés.
struct Machine {
    sy_home: PathBuf,
    user_home: PathBuf,
}

impl Machine {
    /// Lance `sy` avec `stdin` éventuel ; renvoie (succès, stdout, stderr).
    fn sy(&self, args: &[&str], stdin: Option<&str>) -> (bool, String, String) {
        let mut c = Command::new(env!("CARGO_BIN_EXE_sy"));
        c.args(args)
            .env("SY_HOME", &self.sy_home)
            .env("HOME", &self.user_home)
            .env("USERPROFILE", &self.user_home)
            .env("SY_SECRETS", "memory")
            .env("SY_PRESETS", PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../presets"))
            .env_remove("BRAIN_PROFILE")
            .env_remove("SY_CHILD")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut ch = c.spawn().unwrap();
        let mut input = ch.stdin.take().unwrap();
        if let Some(s) = stdin {
            input.write_all(s.as_bytes()).unwrap();
        }
        drop(input);
        let o = ch.wait_with_output().unwrap();
        (o.status.success(), String::from_utf8_lossy(&o.stdout).into_owned(), String::from_utf8_lossy(&o.stderr).into_owned())
    }

    /// `sy --json …` qui doit réussir ; renvoie le JSON décodé.
    fn json(&self, args: &[&str]) -> Value {
        let mut all = vec!["--json"];
        all.extend_from_slice(args);
        let (ok, out, err) = self.sy(&all, None);
        assert!(ok, "sy {args:?} : {out}{err}");
        serde_json::from_str(&out).unwrap_or_else(|e| panic!("JSON invalide pour {args:?} ({e}) : {out}"))
    }
}

/// `git` dans `dir`, identité et configuration figées (indépendant du poste).
fn git(dir: &Path, args: &[&str]) -> String {
    let o = Command::new("git")
        .args([
            "-c",
            "user.name=E2E",
            "-c",
            "user.email=e2e@example.invalid",
            "-c",
            "init.defaultBranch=main",
            "-c",
            "commit.gpgsign=false",
        ])
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .unwrap();
    assert!(o.status.success(), "git {args:?} : {}", String::from_utf8_lossy(&o.stderr));
    String::from_utf8_lossy(&o.stdout).into_owned()
}

/// Empreinte (FNV-1a 64) de chaque fichier d'un dossier, hors `.git` et `.obsidian`.
fn tree_fingerprint(root: &Path) -> Vec<(String, u64)> {
    /// Parcours récursif qui remplit `out`.
    fn walk(root: &Path, dir: &Path, out: &mut Vec<(String, u64)>) {
        for e in std::fs::read_dir(dir).unwrap().flatten() {
            let p = e.path();
            let name = e.file_name().to_string_lossy().into_owned();
            if name == ".git" || name == ".obsidian" {
                continue;
            }
            if p.is_dir() {
                walk(root, &p, out);
            } else {
                let bytes = std::fs::read(&p).unwrap();
                let h = bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x100_0000_01b3));
                out.push((p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"), h));
            }
        }
    }
    let mut out = vec![];
    if root.exists() {
        walk(root, root, &mut out);
    }
    out.sort();
    out
}

/// Tous les fichiers `.md` d'un coffre (chemins relatifs).
fn notes(root: &Path) -> Vec<String> {
    tree_fingerprint(root).into_iter().map(|(p, _)| p).filter(|p| p.ends_with(".md")).collect()
}

/// Premier rapport de `sy --json backup` (tableau, ou objet `{ vaults: [...] }`).
fn first_backup(rep: &Value) -> Value {
    let list = rep.as_array().cloned().or_else(|| rep["vaults"].as_array().cloned()).unwrap_or_default();
    list.first().cloned().unwrap_or_else(|| panic!("rapport de sauvegarde vide : {rep}"))
}

/// Modèle local simulé (format Ollama `/api/chat`) sur 127.0.0.1. Répond selon le schéma
/// demandé : capture (`facts`) ou note distillée (`folder`, premier dossier autorisé) ; une
/// erreur 500 sinon. Garde chaque requête reçue pour vérifier ce qui sort vers le modèle.
fn fake_local_model() -> (String, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let body = read_http_body(&stream);
            log.lock().unwrap().push(body.clone());
            let req: Value = serde_json::from_str(&body).unwrap_or_default();
            let reply = model_reply(&req);
            let (status, payload) = match reply {
                Some(content) => (
                    "200 OK",
                    serde_json::json!({"message": {"content": content.to_string()}, "prompt_eval_count": 10, "eval_count": 10}).to_string(),
                ),
                None => ("500 Internal Server Error", r#"{"error":"schéma non simulé"}"#.to_string()),
            };
            let mut out = stream;
            let _ = write!(
                out,
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{payload}",
                payload.len()
            );
        }
    });
    (base, seen)
}

/// Corps d'une requête HTTP/1.1 (lu d'après `Content-Length`).
fn read_http_body(stream: &std::net::TcpStream) -> String {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut len = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
            break;
        }
        if let Some(v) = line.to_ascii_lowercase().strip_prefix("content-length:") {
            len = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0u8; len];
    let _ = reader.read_exact(&mut body);
    String::from_utf8_lossy(&body).into_owned()
}

/// Réponse JSON du modèle simulé pour une requête donnée (`None` = schéma non simulé).
fn model_reply(req: &Value) -> Option<Value> {
    let props = req.pointer("/format/properties")?;
    if props.get("facts").is_some() {
        return Some(serde_json::json!({
            "facts": [{"kind": "architecture_decision", "status": "confirmed", "title": "File SQLite en WAL",
                       "content": "La file reste en SQLite WAL, avec un verrou par coffre.", "rationale": "Décision de la session.", "source_refs": []}],
            "recap": {"title": "Session E2E", "summary": "Décisions sur la file et les captures.", "decisions": ["SQLite en WAL"], "next_steps": []}
        }));
    }
    let folder = props.pointer("/folder/enum/0")?.as_str()?;
    Some(serde_json::json!({
        "title": "Groupes distingués", "folder": folder, "note_type": "cours", "tags": ["maths"],
        "summary": "Sous-groupes distingués.", "body": "Un sous-groupe distingué est stable par automorphisme.",
        "links": [], "confidence": 0.9, "rationale": "Note de cours."
    }))
}

/// État partagé entre les étapes du scénario.
struct Scenario {
    root: PathBuf,
    a: Machine,
    agent: PathBuf,
    personal: PathBuf,
    remote: PathBuf,
    secret: String,
    /// Requêtes reçues par le modèle simulé.
    model_requests: Arc<Mutex<Vec<String>>>,
}

/// Étape 1 : profil agent-brain → deux coffres ; le coffre agent est suivi par git avec un remote nu.
fn setup(root: &Path) -> Scenario {
    let a = Machine { sy_home: root.join("a/sy-home"), user_home: root.join("a/home") };
    let (agent, personal) = (a.user_home.join("Coffres/AgentVault"), a.user_home.join("Coffres/PersonalVault"));
    let brain = root.join("profile.conf");
    std::fs::write(
        &brain,
        "MEMORY='agent+personal'\nOBSIDIAN_HOME='~/Coffres'\nAGENT_VAULT='AgentVault'\nPERSONAL_VAULT='PersonalVault'\nHOOKS='format synapse guards'\n",
    )
    .unwrap();
    let (ok, out, err) = a.sy(&["init", "--from-brain", "--brain-profile", brain.to_str().unwrap()], None);
    assert!(ok, "init --from-brain : {out}{err}");
    for v in [&agent, &personal] {
        std::fs::create_dir_all(v).unwrap();
    }
    let remote = root.join("remote.git");
    std::fs::create_dir_all(&remote).unwrap();
    git(&remote, &["init", "--bare", "-q"]);
    git(&agent, &["init", "-q"]);
    std::fs::write(agent.join("README.md"), "# AgentVault\n").unwrap();
    git(&agent, &["add", "-A"]);
    git(&agent, &["commit", "-q", "-m", "init"]);
    git(&agent, &["remote", "add", "origin", remote.to_str().unwrap()]);
    git(&agent, &["push", "-q", "-u", "origin", "main"]);
    // Sauvegarde poussée, et un seul modèle : le modèle local simulé (aucun modèle réel du poste).
    let profile_path = a.sy_home.join("config/profile.toml");
    let mut profile = sy_config::Profile::load(&profile_path).unwrap();
    profile.vaults.iter_mut().find(|v| v.id == "agent").expect("coffre agent").git_push = true;
    let (base, served) = fake_local_model();
    profile.providers = vec![serde_json::from_value(serde_json::json!({
        "id": "local", "kind": "local", "flavor": "ollama", "base_url": base, "model_fast": "e2e", "model_smart": "e2e", "timeout_s": 10
    }))
    .unwrap()];
    profile.llm.policy = sy_config::LlmPolicy::LocalOnly;
    profile.save(&profile_path).unwrap();
    let (ok, out, err) = a.sy(&["profile", "validate"], None);
    assert!(ok, "profil modifié : {out}{err}");
    // Jeton factice assemblé à l'exécution : le masquage doit l'effacer partout.
    let secret = ["xo", "xb-", "E2Efake0000token1111"].concat();
    Scenario { root: root.to_path_buf(), a, agent, personal, remote, secret, model_requests: served }
}

/// Étapes 2-3 : dépôt d'une note (coffre personnel, en revue) et capture d'une session (coffre agent, auto).
fn ingest_and_capture(s: &Scenario) -> String {
    let doc = s.root.join("groupes-distingues.md");
    let body = format!("# Groupes distingués\nUn sous-groupe distingué est stable par automorphisme.\njeton : {}\n", s.secret);
    std::fs::write(&doc, body).unwrap();
    let (ok, out, err) = s.a.sy(&["add", doc.to_str().unwrap(), "--vault", "personal"], None);
    assert!(ok && out.starts_with('+'), "add : {out}{err}");
    let job = out.split_whitespace().nth(1).unwrap().to_string();

    let work = s.root.join("projet-e2e");
    std::fs::create_dir_all(&work).unwrap();
    let turns = [
        "Décision : on garde SQLite en WAL pour la file, avec un verrou par coffre.",
        "Runbook : si la base est verrouillée, lancer sy db compact puis relancer.",
        "Préférence durable : les commits sont en français et courts.",
        "Le parser de transcripts Codex doit ignorer les formats inconnus.",
    ];
    let jsonl: String = turns
        .iter()
        .flat_map(|t| {
            [
                serde_json::json!({"type":"user","message":{"role":"user","content":t}}),
                serde_json::json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":format!("Noté : {t}")}]}}),
            ]
        })
        .map(|v| v.to_string() + "\n")
        .collect();
    let transcript = s.root.join("session.jsonl");
    std::fs::write(&transcript, jsonl).unwrap();
    let args = ["capture", transcript.to_str().unwrap(), "--session", "e2e-1", "--cwd", work.to_str().unwrap(), "--recap", "--now"];
    let (ok, out, err) = s.a.sy(&args, None);
    assert!(ok, "capture : {out}{err}");
    job
}

/// Étape 4 : la note personnelle attend la revue, le jeton est masqué ; renvoie (notes écrites, empreinte d'avant).
fn review_and_apply(s: &Scenario, job: &str) -> (Vec<String>, Vec<(String, u64)>) {
    let (ok, out, err) = s.a.sy(&["run"], None);
    assert!(ok, "run : {out}{err}");
    let pending = s.a.json(&["review", "list"]);
    assert!(pending.to_string().contains(job), "job en revue attendu : {pending}");
    let (_, show, _) = s.a.sy(&["review", "show", job], None);
    assert!(!show.contains(&s.secret), "jeton visible dans le plan : {show}");
    let before = tree_fingerprint(&s.personal);
    let (ok, out, err) = s.a.sy(&["review", "approve", job], None);
    assert!(ok && out.contains("applied"), "approve : {out}{err}");
    let written: Vec<String> = notes(&s.personal).into_iter().filter(|p| !before.iter().any(|(q, _)| q == p)).collect();
    assert!(!written.is_empty(), "aucune note écrite dans PersonalVault");
    for p in &written {
        let body = std::fs::read_to_string(s.personal.join(p)).unwrap();
        assert!(!body.contains(&s.secret), "jeton écrit dans {p}");
    }
    let requests = s.model_requests.lock().unwrap().clone();
    assert!(requests.iter().any(|r| r.contains("\"facts\"")), "aucune capture demandée au modèle");
    assert!(requests.iter().all(|r| !r.contains(&s.secret)), "le jeton est parti vers le modèle");
    let agent_notes = notes(&s.agent);
    assert!(agent_notes.iter().any(|p| p != "README.md"), "la capture n'a rien écrit dans AgentVault : {agent_notes:?}");
    (written, before)
}

/// Étapes 5-6 : `sy search` puis `search_memory` via `sy mcp` retrouvent la note, sans le jeton.
fn search_and_mcp(s: &Scenario) {
    let found = s.a.json(&["search", "automorphisme"]);
    assert!(found["count"].as_u64().unwrap_or(0) >= 1, "{found}");
    assert!(matches!(found["mode"].as_str(), Some("hybrid" | "full_text")), "{found}");

    let rpc: String = [
        serde_json::json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"e2e","version":"0"}}}),
        serde_json::json!({"jsonrpc":"2.0","method":"notifications/initialized"}),
        serde_json::json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"search_memory","arguments":{"query":"automorphisme"}}}),
    ]
    .iter()
    .map(|v| v.to_string() + "\n")
    .collect();
    let (ok, out, err) = s.a.sy(&["mcp"], Some(&rpc));
    assert!(ok, "mcp : {out}{err}");
    let replies: Vec<Value> = out.lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
    let search = replies.iter().find(|r| r["id"] == 2).unwrap_or_else(|| panic!("pas de réponse search_memory : {out}"));
    assert!(search.get("error").is_none(), "{search}");
    assert!(search.to_string().contains("automorphisme") || search.to_string().contains("Groupes"), "{search}");
    assert!(!out.contains(&s.secret));
}

/// Étapes 7-8 : consolidation (l'aperçu n'écrit rien), puis undo qui restaure l'état d'avant revue.
fn consolidate_and_undo(s: &Scenario, job: &str, written: &[String], before: &[(String, u64)]) {
    let before_dry = tree_fingerprint(&s.agent);
    let (ok, out, err) = s.a.sy(&["garden", "agent", "--consolidate", "--dry-run"], None);
    assert!(ok, "consolidate --dry-run : {out}{err}");
    assert_eq!(tree_fingerprint(&s.agent), before_dry, "--dry-run a modifié le coffre");
    let (ok, out, err) = s.a.sy(&["garden", "agent", "--consolidate"], None);
    assert!(ok, "consolidate : {out}{err}");

    let (ok, out, err) = s.a.sy(&["undo", job], None);
    assert!(ok, "undo : {out}{err}");
    for p in written {
        assert!(!s.personal.join(p).exists(), "{p} toujours présent après undo");
    }
    assert_eq!(tree_fingerprint(&s.personal), before, "undo n'a pas restauré l'état d'avant");
}

/// Étape 9 : A pousse, B (clone) ajoute une note et pousse, A la récupère sans conflit.
fn backup_two_machines(s: &Scenario) {
    let r = first_backup(&s.a.json(&["backup", "--vault", "agent"]));
    assert!(r["error"].is_null() && r["pushed"] == Value::Bool(true), "backup A : {r}");

    let b = Machine { sy_home: s.root.join("b/sy-home"), user_home: s.root.join("b/home") };
    let agent_b = b.user_home.join("Coffres/AgentVault");
    std::fs::create_dir_all(agent_b.parent().unwrap()).unwrap();
    git(agent_b.parent().unwrap(), &["clone", "-q", s.remote.to_str().unwrap(), "AgentVault"]);
    assert_eq!(notes(&agent_b), notes(&s.agent), "le clone B ne reflète pas A");
    std::fs::create_dir_all(b.sy_home.join("config")).unwrap();
    let profile = format!(
        "version = 2\n[[vaults]]\nid = 'agent'\npath = '{}'\npolicy = 'auto'\ngit_backup = true\ngit_push = true\n",
        agent_b.display()
    );
    std::fs::write(b.sy_home.join("config/profile.toml"), profile).unwrap();
    std::fs::write(agent_b.join("note-machine-b.md"), "# Depuis B\n").unwrap();
    let r = first_backup(&b.json(&["backup"]));
    assert!(r["error"].is_null() && r["pushed"] == Value::Bool(true), "backup B : {r}");

    let r = first_backup(&s.a.json(&["backup", "--vault", "agent"]));
    assert!(r["error"].is_null() && r["conflict"] == Value::Bool(false), "backup A (retour) : {r}");
    assert!(s.agent.join("note-machine-b.md").is_file(), "A n'a pas reçu la note de B");
}

/// Cycle complet, de `init --from-brain` à la sauvegarde partagée entre deux machines.
#[test]
fn full_lifecycle_from_brain_to_multi_machine_backup() {
    if Command::new("git").arg("--version").output().is_err() {
        eprintln!("git absent : scénario E2E ignoré");
        return;
    }
    let d = tempfile::tempdir().unwrap();
    let s = setup(d.path());
    let job = ingest_and_capture(&s);
    let (written, before) = review_and_apply(&s, &job);
    search_and_mcp(&s);
    consolidate_and_undo(&s, &job, &written, &before);
    backup_two_machines(&s);
}
