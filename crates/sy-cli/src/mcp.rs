//! Serveur MCP natif sur stdio (JSON-RPC 2.0, zéro Node, zéro réseau).
//!
//! Protocole : 1 objet JSON-RPC 2.0 par ligne sur `stdin` / `stdout`.
//! Toute sortie autre que JSON-RPC sur `stdout` est interdite.

use anyhow::Result;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, BufWriter, Write};
use sy_engine::mcp::{ProposeMode, ProposeNoteRequest};
use sy_engine::Engine;

const PROTOCOL_VERSION: &str = "2024-11-05";
const SUPPORTED_VERSIONS: &[&str] = &["2024-11-05", "2025-03-26", "2025-06-18"];
const MAX_LINE_BYTES: usize = 1024 * 1024;

enum ReadLine {
    Eof,
    Line,
    TooLong,
}

fn read_bounded_line<R: BufRead>(reader: &mut R, buf: &mut Vec<u8>) -> std::io::Result<ReadLine> {
    buf.clear();
    let mut overflow = false;
    loop {
        let avail = reader.fill_buf()?;
        if avail.is_empty() {
            return Ok(if overflow {
                ReadLine::TooLong
            } else if buf.is_empty() {
                ReadLine::Eof
            } else {
                ReadLine::Line
            });
        }
        if let Some(pos) = avail.iter().position(|&b| b == b'\n') {
            if overflow || buf.len().saturating_add(pos) > MAX_LINE_BYTES {
                reader.consume(pos + 1);
                buf.clear();
                return Ok(ReadLine::TooLong);
            }
            buf.extend_from_slice(&avail[..pos]);
            reader.consume(pos + 1);
            if buf.last() == Some(&b'\r') {
                buf.pop();
            }
            return Ok(ReadLine::Line);
        }
        let len = avail.len();
        if !overflow {
            if buf.len().saturating_add(len) > MAX_LINE_BYTES {
                overflow = true;
                buf.clear();
            } else {
                buf.extend_from_slice(avail);
            }
        }
        reader.consume(len);
    }
}

fn jsonrpc_ok(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn jsonrpc_error(id: Value, code: i64, message: impl Into<String>) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message.into(),
        },
    })
}

fn tool_ok(text: impl Into<String>) -> Value {
    json!({
        "content": [{ "type": "text", "text": text.into() }],
        "isError": false,
    })
}

fn tool_error(text: impl Into<String>) -> Value {
    json!({
        "content": [{ "type": "text", "text": text.into() }],
        "isError": true,
    })
}

fn tool_definitions() -> Value {
    json!([
        {
            "name": "search_memory",
            "description": "Recherche plein texte (ou hybride locale) dans la mémoire Synapse.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "query": { "type": "string", "description": "Mots-clés ou requête de recherche." },
                    "vault": { "type": "string", "description": "Identifiant optionnel du coffre cible." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 50, "description": "Nombre maximal de résultats (défaut 8)." }
                },
                "required": ["query"],
                "additionalProperties": false
            }
        },
        {
            "name": "get_project_context",
            "description": "Assemble le briefing mémoire du projet courant sans appel LLM.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "cwd": { "type": "string", "description": "Dossier de travail du projet (défaut : répertoire courant)." },
                    "project": { "type": "string", "description": "Nom explicite du projet (prioritaire sur la détection git/dossier)." }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "list_vaults",
            "description": "Liste les coffres configurés dans Synapse avec leur politique et compteur de notes.",
            "inputSchema": {
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }
        },
        {
            "name": "list_notes",
            "description": "Inventaire compact des notes d'un coffre (filtrable par sous-dossier).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string", "description": "Identifiant du coffre." },
                    "folder": { "type": "string", "description": "Sous-dossier relatif optionnel." },
                    "limit": { "type": "integer", "minimum": 1, "maximum": 500, "description": "Nombre maximal de chemins (défaut 50)." }
                },
                "required": ["vault"],
                "additionalProperties": false
            }
        },
        {
            "name": "read_note",
            "description": "Lit le contenu d'une note du coffre via la jail de sécurité et le masquage des secrets.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string", "description": "Identifiant du coffre." },
                    "path": { "type": "string", "description": "Chemin relatif de la note dans le coffre." }
                },
                "required": ["vault", "path"],
                "additionalProperties": false
            }
        },
        {
            "name": "propose_note",
            "description": "Propose la création ou l'ajout à une note via WritePlan et sy-vault (jamais d'écriture brute).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "vault": { "type": "string", "description": "Identifiant du coffre cible." },
                    "path": { "type": "string", "description": "Chemin relatif de la note dans un dossier autorisé." },
                    "title": { "type": "string", "description": "Titre de la note ou de la section ajoutée." },
                    "body": { "type": "string", "description": "Contenu Markdown de la note ou section." },
                    "tags": { "type": "array", "items": { "type": "string" }, "description": "Tags optionnels." },
                    "links": { "type": "array", "items": { "type": "string" }, "description": "Chemins de notes liées existantes." },
                    "mode": { "type": "string", "enum": ["create", "append"], "description": "create (défaut) ou append sur une note existante." }
                },
                "required": ["vault", "path", "title", "body"],
                "additionalProperties": false
            }
        }
    ])
}

fn req_str<'a>(args: &'a Value, key: &str) -> std::result::Result<&'a str, String> {
    args.get(key).and_then(Value::as_str).ok_or_else(|| format!("paramètre requis manquant ou non textuel : {key}"))
}

fn opt_str<'a>(args: &'a Value, key: &str) -> std::result::Result<Option<&'a str>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(format!("paramètre invalide (chaîne attendue) : {key}")),
    }
}

fn opt_usize(args: &Value, key: &str, default: usize) -> std::result::Result<usize, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(Value::Number(n)) => {
            n.as_u64().and_then(|u| usize::try_from(u).ok()).ok_or_else(|| format!("paramètre invalide (entier positif attendu) : {key}"))
        }
        Some(_) => Err(format!("paramètre invalide (entier attendu) : {key}")),
    }
}

fn opt_str_vec(args: &Value, key: &str) -> std::result::Result<Vec<String>, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(vec![]),
        Some(Value::Array(items)) => {
            items.iter().map(|v| v.as_str().map(str::to_string).ok_or_else(|| format!("élément non textuel dans {key}"))).collect()
        }
        Some(_) => Err(format!("paramètre invalide (tableau attendu) : {key}")),
    }
}

fn call_tool(engine: &Engine, name: &str, args: &Value) -> std::result::Result<Value, (i64, String)> {
    match name {
        "search_memory" => {
            let query = req_str(args, "query").map_err(|m| (-32602, m))?;
            let vault = opt_str(args, "vault").map_err(|m| (-32602, m))?;
            let limit = opt_usize(args, "limit", 8).map_err(|m| (-32602, m))?.clamp(1, 50);
            match engine.search_report(query, vault, limit) {
                Ok(report) => {
                    let payload = json!({
                        "query": query,
                        "mode": report.mode,
                        "count": report.hits.len(),
                        "results": report.hits,
                    });
                    Ok(tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".into())))
                }
                Err(e) => Ok(tool_error(e.to_string())),
            }
        }
        "get_project_context" => {
            let cwd_opt = opt_str(args, "cwd").map_err(|m| (-32602, m))?;
            let project = opt_str(args, "project").map_err(|m| (-32602, m))?;
            let cwd_owned = match cwd_opt.map(str::trim).filter(|s| !s.is_empty()) {
                Some(c) => c.to_string(),
                None => std::env::current_dir().map(|p| p.display().to_string()).unwrap_or_else(|_| ".".into()),
            };
            match engine.project_context(&cwd_owned, project) {
                Ok(text) => Ok(tool_ok(text)),
                Err(e) => Ok(tool_error(e.to_string())),
            }
        }
        "list_vaults" => match engine.mcp_list_vaults() {
            Ok(vaults) => {
                let payload = json!({ "vaults": vaults });
                Ok(tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".into())))
            }
            Err(e) => Ok(tool_error(e.to_string())),
        },
        "list_notes" => {
            let vault = req_str(args, "vault").map_err(|m| (-32602, m))?;
            let folder = opt_str(args, "folder").map_err(|m| (-32602, m))?;
            let limit = opt_usize(args, "limit", 50).map_err(|m| (-32602, m))?.clamp(1, 500);
            match engine.mcp_list_notes(vault, folder, limit) {
                Ok(notes) => {
                    let payload = json!({ "vault": vault, "folder": folder, "count": notes.len(), "notes": notes });
                    Ok(tool_ok(serde_json::to_string_pretty(&payload).unwrap_or_else(|_| "{}".into())))
                }
                Err(e) => Ok(tool_error(e.to_string())),
            }
        }
        "read_note" => {
            let vault = req_str(args, "vault").map_err(|m| (-32602, m))?;
            let path = req_str(args, "path").map_err(|m| (-32602, m))?;
            match engine.mcp_read_note(vault, path) {
                Ok(text) => Ok(tool_ok(text)),
                Err(e) => Ok(tool_error(e.to_string())),
            }
        }
        "propose_note" => {
            let vault = req_str(args, "vault").map_err(|m| (-32602, m))?.to_string();
            let path = req_str(args, "path").map_err(|m| (-32602, m))?.to_string();
            let title = req_str(args, "title").map_err(|m| (-32602, m))?.to_string();
            let body = req_str(args, "body").map_err(|m| (-32602, m))?.to_string();
            let tags = opt_str_vec(args, "tags").map_err(|m| (-32602, m))?;
            let links = opt_str_vec(args, "links").map_err(|m| (-32602, m))?;
            let mode = match opt_str(args, "mode").map_err(|m| (-32602, m))? {
                None | Some("create") => ProposeMode::Create,
                Some("append") => ProposeMode::Append,
                Some(other) => return Err((-32602, format!("mode invalide : {other} (attendu : create ou append)"))),
            };
            if std::env::var_os("SY_CHILD").is_some() {
                return Ok(tool_error("écriture MCP refusée : processus enfant Synapse (SY_CHILD)"));
            }
            let req = ProposeNoteRequest { vault, path, title, body, tags, links, mode };
            match engine.mcp_propose_note(req) {
                Ok(out) => Ok(tool_ok(serde_json::to_string_pretty(&out).unwrap_or_else(|_| "{}".into()))),
                Err(e) => Ok(tool_error(e.to_string())),
            }
        }
        other => Err((-32602, format!("outil inconnu : {other}"))),
    }
}

fn handle_request(engine: &Engine, req: Value) -> Option<Value> {
    let Some(obj) = req.as_object() else {
        return Some(jsonrpc_error(Value::Null, -32600, "objet JSON attendu"));
    };
    let id = obj.get("id").cloned();
    let version_ok = obj.get("jsonrpc").and_then(Value::as_str) == Some("2.0");
    let Some(method) = obj.get("method").and_then(Value::as_str) else {
        return id
            .map(|i| jsonrpc_error(i, -32600, "champ method manquant"))
            .or_else(|| Some(jsonrpc_error(Value::Null, -32600, "champ method manquant")));
    };
    if !version_ok {
        return id
            .map(|i| jsonrpc_error(i, -32600, "version jsonrpc 2.0 attendue"))
            .or_else(|| Some(jsonrpc_error(Value::Null, -32600, "version jsonrpc 2.0 attendue")));
    }
    if method.starts_with("notifications/") || id.is_none() {
        return None;
    }
    let req_id = id.expect("vérifié ci-dessus");
    let params = obj.get("params");

    let resp = match method {
        "initialize" => {
            let requested = params.and_then(|p| p.get("protocolVersion")).and_then(Value::as_str);
            let chosen = requested.filter(|v| SUPPORTED_VERSIONS.contains(v)).unwrap_or(PROTOCOL_VERSION);
            jsonrpc_ok(
                req_id,
                json!({
                    "protocolVersion": chosen,
                    "capabilities": { "tools": {} },
                    "serverInfo": {
                        "name": "synapse",
                        "version": env!("CARGO_PKG_VERSION"),
                    },
                }),
            )
        }
        "ping" => jsonrpc_ok(req_id, json!({})),
        "tools/list" => jsonrpc_ok(req_id, json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let Some(p_obj) = params.and_then(Value::as_object) else {
                return Some(jsonrpc_error(req_id, -32602, "params objet attendu pour tools/call"));
            };
            let Some(name) = p_obj.get("name").and_then(Value::as_str) else {
                return Some(jsonrpc_error(req_id, -32602, "params.name requis"));
            };
            let empty_args = Value::Object(serde_json::Map::new());
            let args = match p_obj.get("arguments") {
                None | Some(Value::Null) => &empty_args,
                Some(a) if a.is_object() => a,
                Some(_) => return Some(jsonrpc_error(req_id, -32602, "params.arguments doit être un objet JSON")),
            };
            match call_tool(engine, name, args) {
                Ok(res) => jsonrpc_ok(req_id, res),
                Err((code, msg)) => jsonrpc_error(req_id, code, msg),
            }
        }
        other => jsonrpc_error(req_id, -32601, format!("méthode inconnue : {other}")),
    };
    Some(resp)
}

/// Boucle serveur MCP stdio (lit une requête JSON-RPC 2.0 par ligne, répond sur stdout).
pub fn run(engine: &Engine) -> Result<()> {
    let stdin = std::io::stdin();
    let stdout = std::io::stdout();
    let mut reader = BufReader::new(stdin.lock());
    let mut writer = BufWriter::new(stdout.lock());
    let mut buf = Vec::with_capacity(4096);

    loop {
        match read_bounded_line(&mut reader, &mut buf)? {
            ReadLine::Eof => break,
            ReadLine::TooLong => {
                let err = jsonrpc_error(Value::Null, -32700, "ligne JSON dépassant la limite (1 Mio)");
                writeln!(writer, "{err}")?;
                writer.flush()?;
            }
            ReadLine::Line => {
                let Ok(line) = std::str::from_utf8(&buf) else {
                    let err = jsonrpc_error(Value::Null, -32700, "UTF-8 invalide");
                    writeln!(writer, "{err}")?;
                    writer.flush()?;
                    continue;
                };
                if line.trim().is_empty() {
                    continue;
                }
                let val: Value = match serde_json::from_str(line) {
                    Ok(v) => v,
                    Err(_) => {
                        let err = jsonrpc_error(Value::Null, -32700, "JSON invalide");
                        writeln!(writer, "{err}")?;
                        writer.flush()?;
                        continue;
                    }
                };
                if let Some(resp) = handle_request(engine, val) {
                    writeln!(writer, "{resp}")?;
                    writer.flush()?;
                }
            }
        }
    }
    Ok(())
}
