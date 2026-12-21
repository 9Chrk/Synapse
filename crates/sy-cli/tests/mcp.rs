//! Tests d'intégration du serveur MCP natif `sy mcp` (JSON-RPC 2.0 sur stdio,
//! 6 outils, jail anti-traversée, masquage de secrets, undo, SY_CHILD et zéro réseau).
#![allow(clippy::disallowed_methods, clippy::disallowed_types)]

use serde_json::Value;
use std::collections::BTreeSet;
use std::io::Write;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;

fn setup(d: &Path) -> (PathBuf, PathBuf, PathBuf, PathBuf) {
    let home = d.join("home");
    let vaults_root = d.join("Coffres");
    let auto_v = vaults_root.join("AutoVault");
    let review_v = vaults_root.join("ReviewVault");
    let locked_v = vaults_root.join("LockedVault");
    for v in [&auto_v, &review_v, &locked_v] {
        std::fs::create_dir_all(v.join("01-Projets")).unwrap();
    }
    std::fs::create_dir_all(home.join("config")).unwrap();
    let toml = format!(
        "version = 1\n\
         default_vault = 'auto_v'\n\n\
         [[vaults]]\n\
         id = 'auto_v'\n\
         path = '{}'\n\
         policy = 'auto'\n\
         auto_threshold = 0.7\n\
         [vaults.folders.\"01-Projets\"]\n\n\
         [[vaults]]\n\
         id = 'review_v'\n\
         path = '{}'\n\
         policy = 'review'\n\
         [vaults.folders.\"01-Projets\"]\n\n\
         [[vaults]]\n\
         id = 'locked_v'\n\
         path = '{}'\n\
         policy = 'never_llm'\n\
         [vaults.folders.\"01-Projets\"]\n",
        auto_v.display(),
        review_v.display(),
        locked_v.display()
    );
    std::fs::write(home.join("config/profile.toml"), toml).unwrap();
    (home, auto_v, review_v, locked_v)
}

fn run_mcp(home: &Path, lines: &[&str], extra_env: &[(&str, &str)]) -> (Option<i32>, Vec<Value>, String) {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_sy"));
    cmd.args(["mcp"])
        .env("SY_HOME", home)
        .env("SY_SECRETS", "memory")
        .env_remove("SY_CHILD")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().unwrap();
    {
        let stdin = child.stdin.as_mut().unwrap();
        for l in lines {
            writeln!(stdin, "{l}").unwrap();
        }
    }
    let out = child.wait_with_output().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
    let responses = stdout
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str::<Value>(l).unwrap_or_else(|e| panic!("ligne stdout non JSON ({e}) : {l}")))
        .collect();
    (out.status.code(), responses, stderr)
}

fn run_sy(home: &Path, args: &[&str]) -> (Option<i32>, String, String) {
    let out = Command::new(env!("CARGO_BIN_EXE_sy"))
        .args(args)
        .env("SY_HOME", home)
        .env("SY_SECRETS", "memory")
        .env_remove("SY_CHILD")
        .output()
        .unwrap();
    (out.status.code(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
}

#[test]
fn sy_mcp_help_exits_zero() {
    let out = Command::new(env!("CARGO_BIN_EXE_sy")).args(["mcp", "--help"]).output().unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(text.contains("MCP") || text.contains("stdio"), "{text}");
}

#[test]
fn mcp_full_session_tools_security_and_undo() {
    let d = tempfile::tempdir().unwrap();
    let (home, auto_v, review_v, locked_v) = setup(d.path());

    let work = d.path().join("mon-projet");
    std::fs::create_dir_all(work.join("docs/plan")).unwrap();
    std::fs::write(work.join("docs/plan/phases.md"), "---\nphase: 6\nnom: Phase test MCP\n---\n# Phases\n").unwrap();

    let fake_secret = format!("{}{}{}", "sk-", "ant-", "1234567890abcdefghijklmnopqr");
    let req_init = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","clientInfo":{"name":"test","version":"1.0"}}}"#;
    let notif_init = r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#;
    let req_ping = r#"{"jsonrpc":"2.0","id":2,"method":"ping"}"#;
    let req_list_tools = r#"{"jsonrpc":"2.0","id":3,"method":"tools/list"}"#;
    let req_list_vaults = r#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"list_vaults","arguments":{}}}"#;
    let req_propose_auto = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 5,
        "method": "tools/call",
        "params": {
            "name": "propose_note",
            "arguments": {
                "vault": "auto_v",
                "path": "01-Projets/Note MCP",
                "title": "Décision MCP",
                "body": format!("Clé à masquer {fake_secret} et jetonuniquemcpt006."),
                "tags": ["mcp", "architecture"],
                "mode": "create"
            }
        }
    })
    .to_string();
    let req_read_note = r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"read_note","arguments":{"vault":"auto_v","path":"01-Projets/Note MCP.md"}}}"#;
    let req_read_trav = r#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"read_note","arguments":{"vault":"auto_v","path":"../etc/passwd"}}}"#;
    let req_list_notes = r#"{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"list_notes","arguments":{"vault":"auto_v","folder":"01-Projets","limit":20}}}"#;
    let req_list_trav =
        r#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"list_notes","arguments":{"vault":"auto_v","folder":"../etc"}}}"#;
    let req_search = r#"{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"search_memory","arguments":{"query":"jetonuniquemcpt006","vault":"auto_v","limit":5}}}"#;
    let req_ctx = serde_json::json!({
        "jsonrpc": "2.0",
        "id": 11,
        "method": "tools/call",
        "params": {
            "name": "get_project_context",
            "arguments": { "cwd": work.display().to_string() }
        }
    })
    .to_string();
    let req_propose_review = r#"{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"propose_note","arguments":{"vault":"review_v","path":"01-Projets/EnRevue","title":"À valider","body":"Note mise en revue"}}}"#;
    let req_propose_locked = r#"{"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"propose_note","arguments":{"vault":"locked_v","path":"01-Projets/Refus","title":"Interdit","body":"Jamais écrit"}}}"#;
    let malformed = "{json invalide";
    let req_ping2 = r#"{"jsonrpc":"2.0","id":14,"method":"ping"}"#;

    let lines: Vec<&str> = vec![
        req_init,
        notif_init,
        req_ping,
        req_list_tools,
        req_list_vaults,
        &req_propose_auto,
        req_read_note,
        req_read_trav,
        req_list_notes,
        req_list_trav,
        req_search,
        &req_ctx,
        req_propose_review,
        req_propose_locked,
        malformed,
        req_ping2,
    ];

    let (code, resps, stderr) = run_mcp(&home, &lines, &[]);
    assert_eq!(code, Some(0), "stderr={stderr}");
    // 15 réponses : la notification `notifications/initialized` ne doit émettre aucune ligne.
    assert_eq!(resps.len(), 15, "réponses={resps:?}");

    let by_id = |id: i64| -> &Value { resps.iter().find(|r| r.get("id").and_then(Value::as_i64) == Some(id)).unwrap() };

    let r1 = by_id(1);
    assert_eq!(r1["result"]["serverInfo"]["name"], "synapse");
    assert!(r1["result"]["capabilities"]["tools"].is_object());
    assert_eq!(r1["result"]["protocolVersion"], "2024-11-05");

    assert_eq!(by_id(2)["result"], serde_json::json!({}));

    let tools: BTreeSet<String> =
        by_id(3)["result"]["tools"].as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap().to_string()).collect();
    assert_eq!(
        tools,
        BTreeSet::from([
            "get_project_context".into(),
            "list_notes".into(),
            "list_vaults".into(),
            "propose_note".into(),
            "read_note".into(),
            "search_memory".into(),
        ])
    );

    let r4_text = by_id(4)["result"]["content"][0]["text"].as_str().unwrap();
    assert!(!by_id(4)["result"]["isError"].as_bool().unwrap());
    assert!(r4_text.contains("auto_v") && r4_text.contains("review_v") && r4_text.contains("locked_v"));
    assert!(!r4_text.contains(&d.path().display().to_string()), "aucun chemin système absolu ne doit fuiter");

    let r5 = &by_id(5)["result"];
    assert_eq!(r5["isError"], false, "{r5}");
    let out5: Value = serde_json::from_str(r5["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(out5["status"], "applied");
    let job_id_auto = out5["job_id"].as_str().unwrap().to_string();
    let note_disk = auto_v.join("01-Projets/Note MCP.md");
    let disk_txt = std::fs::read_to_string(&note_disk).unwrap();
    assert!(!disk_txt.contains(&fake_secret), "secret en clair sur disque interdit");
    assert!(disk_txt.contains("[secret masqué]"));
    assert!(disk_txt.contains("jetonuniquemcpt006"));

    let r6 = &by_id(6)["result"];
    assert_eq!(r6["isError"], false);
    assert!(r6["content"][0]["text"].as_str().unwrap().contains("jetonuniquemcpt006"));

    let r7 = &by_id(7)["result"];
    assert_eq!(r7["isError"], true, "traversée ../etc/passwd doit échouer");

    let r8 = &by_id(8)["result"];
    assert_eq!(r8["isError"], false);
    assert!(r8["content"][0]["text"].as_str().unwrap().contains("01-Projets/Note MCP"));

    let r9 = &by_id(9)["result"];
    assert_eq!(r9["isError"], true, "folder traversée doit échouer");

    let r10 = &by_id(10)["result"];
    assert_eq!(r10["isError"], false);
    let search_json: Value = serde_json::from_str(r10["content"][0]["text"].as_str().unwrap()).unwrap();
    assert!(search_json["count"].as_u64().unwrap() >= 1, "{search_json}");
    assert_eq!(search_json["mode"], "full_text", "{search_json}");

    let r11 = &by_id(11)["result"];
    assert_eq!(r11["isError"], false);
    assert!(r11["content"][0]["text"].as_str().unwrap().contains("Phase test MCP"));

    let r12 = &by_id(12)["result"];
    assert_eq!(r12["isError"], false);
    let out12: Value = serde_json::from_str(r12["content"][0]["text"].as_str().unwrap()).unwrap();
    assert_eq!(out12["status"], "needs_review");
    let job_id_review = out12["job_id"].as_str().unwrap();
    assert!(!review_v.join("01-Projets/EnRevue.md").exists());
    let (rc_rev, out_rev, _) = run_sy(&home, &["--json", "review", "list"]);
    assert_eq!(rc_rev, Some(0));
    assert!(out_rev.contains(job_id_review), "{out_rev}");

    let r13 = &by_id(13)["result"];
    assert_eq!(r13["isError"], true);
    assert!(r13["content"][0]["text"].as_str().unwrap().contains("never_llm"));
    assert!(!locked_v.join("01-Projets/Refus.md").exists());

    let err_parse = resps.iter().find(|r| r.get("id") == Some(&Value::Null)).unwrap();
    assert_eq!(err_parse["error"]["code"], -32700);
    assert_eq!(by_id(14)["result"], serde_json::json!({}));

    let (rc_undo, _, err_undo) = run_sy(&home, &["undo", &job_id_auto]);
    assert_eq!(rc_undo, Some(0), "sy undo échoué : {err_undo}");
    assert!(!note_disk.exists(), "la note doit être retirée par sy undo");
}

#[test]
fn mcp_respects_sy_child_for_writes() {
    let d = tempfile::tempdir().unwrap();
    let (home, auto_v, _, _) = setup(d.path());

    let req_vaults = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_vaults","arguments":{}}}"#;
    let req_write = r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"propose_note","arguments":{"vault":"auto_v","path":"01-Projets/Enfant","title":"Boucle","body":"Refus"}}}"#;

    let (code, resps, _) = run_mcp(&home, &[req_vaults, req_write], &[("SY_CHILD", "1")]);
    assert_eq!(code, Some(0));
    assert_eq!(resps.len(), 2);
    assert_eq!(resps[0]["result"]["isError"], false);
    assert_eq!(resps[1]["result"]["isError"], true);
    assert!(resps[1]["result"]["content"][0]["text"].as_str().unwrap().contains("SY_CHILD"));
    assert!(!auto_v.join("01-Projets/Enfant.md").exists());
}

#[test]
fn mcp_zero_network_with_spy_proxy() {
    let spy = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = spy.local_addr().unwrap().port();
    spy.set_nonblocking(true).unwrap();
    let hits = Arc::new(AtomicUsize::new(0));
    let h = hits.clone();
    let stop = Arc::new(AtomicBool::new(false));
    let s2 = stop.clone();
    let handle = std::thread::spawn(move || {
        while !s2.load(Ordering::SeqCst) {
            if spy.accept().is_ok() {
                h.fetch_add(1, Ordering::SeqCst);
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    });
    let proxy = format!("http://127.0.0.1:{port}");

    let d = tempfile::tempdir().unwrap();
    let (home, _, _, _) = setup(d.path());
    let req1 = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}"#;
    let req2 = r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"propose_note","arguments":{"vault":"auto_v","path":"01-Projets/Offline","title":"Offline","body":"Test zero reseau"}}}"#;
    let req3 = r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_memory","arguments":{"query":"Offline"}}}"#;

    let (code, resps, _) = run_mcp(
        &home,
        &[req1, req2, req3],
        &[("HTTP_PROXY", &proxy), ("HTTPS_PROXY", &proxy), ("ALL_PROXY", &proxy), ("http_proxy", &proxy), ("https_proxy", &proxy)],
    );
    stop.store(true, Ordering::SeqCst);
    handle.join().unwrap();

    assert_eq!(code, Some(0));
    assert_eq!(resps.len(), 3);
    assert_eq!(hits.load(Ordering::SeqCst), 0, "sy mcp ne doit ouvrir aucune connexion réseau");
}

/// T-023 : flux JSON-RPC hostile (tronqué, géant, binaire, profond, types faux, traversée) :
/// le serveur ne panique pas, répond en JSON valide et sert encore la requête suivante.
#[test]
fn mcp_flux_hostile_sans_panic_et_toujours_servi() {
    let d = tempfile::tempdir().unwrap();
    let (home, _auto_v, _review_v, _locked_v) = setup(d.path());
    let init = r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","clientInfo":{"name":"t","version":"1"}}}"#;
    let mut input: Vec<u8> = Vec::new();
    let mut line = |bytes: &[u8]| {
        input.extend_from_slice(bytes);
        input.push(b'\n');
    };
    line(init.as_bytes());
    line(br#"{"jsonrpc":"2.0","id":2,"method":"tools/li"#);
    line(&[b'{'; 3 * 1024 * 1024]);
    line(&[0xff, 0xfe, 0x00, 0x80, b'{', b'}']);
    line(format!("{}{}", "[".repeat(100_000), "]".repeat(100_000)).as_bytes());
    line(br#"{"jsonrpc":"2.0","id":{"x":1},"method":"tools/list"}"#);
    line(br#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":"pas un objet"}"#);
    line(br#"{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"read_note","arguments":{"vault":"auto_v","path":"../../../../etc/passwd"}}}"#);
    line(br#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"search_memory","arguments":{"query":7,"limit":-1}}}"#);
    line(
        format!(
            r#"{{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{{"name":"search_memory","arguments":{{"query":"{}"}}}}}}"#,
            "a".repeat(500_000)
        )
        .as_bytes(),
    );
    line(br#"{"jsonrpc":"2.0","id":7,"method":"inconnu/methode"}"#);
    line(br#"{"jsonrpc":"2.0","id":99,"method":"tools/list"}"#);

    let mut child = Command::new(env!("CARGO_BIN_EXE_sy"))
        .args(["mcp"])
        .env("SY_HOME", &home)
        .env("SY_SECRETS", "memory")
        .env_remove("SY_CHILD")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let writer = std::thread::spawn(move || {
        let _ = stdin.write_all(&input);
    });
    let out = child.wait_with_output().unwrap();
    writer.join().unwrap();
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!stderr.contains("panicked"), "panic : {stderr}");
    assert_eq!(out.status.code(), Some(0), "{stderr}");
    let replies: Vec<Value> = stdout
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap_or_else(|e| panic!("sortie non JSON ({e}) : {l}")))
        .collect();
    let by_id = |id: i64| replies.iter().find(|r| r["id"] == id);
    let last = by_id(99).unwrap_or_else(|| panic!("tools/list final non servi : {stdout}"));
    assert!(last["result"]["tools"].as_array().is_some_and(|t| !t.is_empty()), "{last}");
    let traversal = by_id(4).expect("réponse à la traversée");
    assert!(!traversal.to_string().contains("root:"), "contenu hors coffre servi : {traversal}");
    assert!(traversal.get("error").is_some() || traversal["result"]["isError"] == true, "traversée acceptée : {traversal}");
    assert!(by_id(7).and_then(|r| r.get("error")).is_some(), "méthode inconnue sans erreur");
}
