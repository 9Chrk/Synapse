//! Capture des sessions d'agents : analyse d'un transcript Claude Code (JSONL),
//! rendu pour le LLM, décision « faut-il extraire ? » et détection du projet.
//!
//! Port de `kb/capture.py` (V1). Aucune écriture ; seule lecture du FS :
//! [`project_of`] remonte les dossiers pour trouver un `.git` (sans sous-process).

use regex::Regex;
use serde_json::Value;
use std::path::Path;
use std::sync::OnceLock;
use sy_config::CaptureCfg;

/// Texte de l'IA tronqué au-delà de ce nombre de caractères dans [`render`].
pub const MAX_ASSISTANT_CHARS: usize = 2500;
/// Longueur max d'une description d'outil (`nom commande`).
const MAX_TOOL_CHARS: usize = 300;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    User,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Turn {
    /// Index (0-based) de la ligne du JSONL source : sert de curseur incrémental.
    pub line: usize,
    pub role: Role,
    pub text: String,
    pub tools: Vec<String>,
}

fn reminder_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"(?s)<system-reminder>.*?</system-reminder>").expect("regex"))
}

fn command_open_re() -> &'static Regex {
    static R: OnceLock<Regex> = OnceLock::new();
    R.get_or_init(|| Regex::new(r"<(command-[\w-]+|local-command-stdout)>").expect("regex"))
}

/// Retire les blocs `<command-*>…</command-*>` et `<local-command-stdout>…</…>`
/// (la crate `regex` n'a pas de référence arrière : on apparie les balises à la main).
fn strip_command_blocks(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(m) = command_open_re().captures(rest) {
        let whole = m.get(0).expect("match");
        let name = &m[1];
        let close = format!("</{name}>");
        match rest[whole.end()..].find(&close) {
            Some(i) => {
                out.push_str(&rest[..whole.start()]);
                rest = &rest[whole.end() + i + close.len()..];
            }
            None => {
                // balise ouvrante sans fermante : on la garde telle quelle et on continue après
                out.push_str(&rest[..whole.end()]);
                rest = &rest[whole.end()..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn clean_text(s: &str) -> String {
    let s = reminder_re().replace_all(s, "");
    strip_command_blocks(&s).trim().to_string()
}

/// Équivalent de `_blocks_text` : (texte, outils).
fn blocks_text(content: &Value, role: Role) -> (String, Vec<String>) {
    let mut texts = vec![];
    let mut tools = vec![];
    let single;
    let blocks: &[Value] = match content {
        Value::String(s) => {
            single = [serde_json::json!({"type": "text", "text": s})];
            &single
        }
        Value::Array(a) => a,
        _ => &[],
    };
    for b in blocks {
        match b.get("type").and_then(Value::as_str) {
            Some("text") => {
                let s = clean_text(b.get("text").and_then(Value::as_str).unwrap_or(""));
                if !s.is_empty() {
                    texts.push(s);
                }
            }
            Some("tool_use") if role == Role::Assistant => {
                let name = b.get("name").and_then(Value::as_str).unwrap_or("?");
                let cmd = b.pointer("/input/command").and_then(Value::as_str).unwrap_or("");
                tools.push(format!("{name} {cmd}").chars().take(MAX_TOOL_CHARS).collect());
            }
            _ => {}
        }
    }
    (texts.join("\n"), tools)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TranscriptFormat {
    ClaudeCode,
    CodexRollout,
    GeminiCli,
    GenericJsonl,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedTranscript {
    pub turns: Vec<Turn>,
    pub format: TranscriptFormat,
    pub recognized_records: usize,
    pub non_empty_lines: usize,
}

fn codex_blocks_text(content: &Value) -> String {
    let mut texts = vec![];
    match content {
        Value::String(s) => {
            let cleaned = clean_text(s);
            if !cleaned.is_empty() {
                texts.push(cleaned);
            }
        }
        Value::Array(blocks) => {
            for b in blocks {
                if matches!(b.get("type").and_then(Value::as_str), Some("input_text" | "output_text" | "text")) {
                    let s = clean_text(b.get("text").and_then(Value::as_str).unwrap_or(""));
                    if !s.is_empty() {
                        texts.push(s);
                    }
                }
            }
        }
        _ => {}
    }
    texts.join("\n")
}

fn codex_function_call_tool(payload: &Value) -> String {
    let name = payload.get("name").and_then(Value::as_str).unwrap_or("?");
    let parsed_args = match payload.get("arguments") {
        Some(Value::String(raw)) => serde_json::from_str::<Value>(raw).ok(),
        Some(v @ Value::Object(_)) => Some(v.clone()),
        _ => None,
    };
    let cmd = parsed_args.as_ref().and_then(|args| {
        let field = args.get("cmd").or_else(|| args.get("command"))?;
        match field {
            Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
            Value::Array(items) => {
                let parts: Vec<&str> = items.iter().filter_map(Value::as_str).collect();
                if parts.is_empty() {
                    None
                } else {
                    Some(parts.join(" "))
                }
            }
            _ => None,
        }
    });
    match cmd {
        Some(c) => format!("{name} {c}").chars().take(MAX_TOOL_CHARS).collect(),
        None => name.chars().take(MAX_TOOL_CHARS).collect(),
    }
}

/// Analyse détaillée d'un transcript JSONL (Claude Code ou Codex rollout).
/// Retourne les tours extraits, le format détecté et le nombre d'enregistrements reconnus.
fn gemini_value_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .filter_map(|item| item.as_str().map(String::from).or_else(|| item.get("text").and_then(Value::as_str).map(String::from)))
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(obj) => {
            obj.get("text").and_then(Value::as_str).or_else(|| obj.get("content").and_then(Value::as_str)).unwrap_or("").to_string()
        }
        _ => String::new(),
    }
}

fn gemini_parts_text_and_tools(parts: &Value) -> (String, Vec<String>) {
    let mut texts = vec![];
    let mut tools = vec![];
    if let Some(arr) = parts.as_array() {
        for p in arr {
            if p.get("thought").and_then(Value::as_bool) == Some(true) {
                continue;
            }
            if let Some(t) = p.get("text").and_then(Value::as_str) {
                if !t.is_empty() {
                    texts.push(t.to_string());
                }
            }
            if let Some(fc) = p.get("functionCall") {
                let name = fc.get("name").and_then(Value::as_str).unwrap_or("?");
                let arg = fc
                    .pointer("/args/command")
                    .or_else(|| fc.pointer("/args/path"))
                    .or_else(|| fc.pointer("/args/file_path"))
                    .and_then(Value::as_str)
                    .unwrap_or("");
                tools.push(format!("{name} {arg}").trim().chars().take(MAX_TOOL_CHARS).collect());
            }
        }
    }
    (texts.join("\n"), tools)
}

fn gemini_tool_calls(item: &Value) -> Vec<String> {
    let mut tools = vec![];
    if let Some(arr) = item.get("toolCalls").and_then(Value::as_array) {
        for tc in arr {
            let name = tc.get("name").and_then(Value::as_str).unwrap_or("?");
            let arg = tc
                .pointer("/args/command")
                .or_else(|| tc.pointer("/args/path"))
                .or_else(|| tc.pointer("/args/file_path"))
                .or_else(|| tc.pointer("/input/command"))
                .and_then(Value::as_str)
                .unwrap_or("");
            tools.push(format!("{name} {arg}").trim().chars().take(MAX_TOOL_CHARS).collect());
        }
    }
    tools
}

fn extract_gemini_turn(item: &Value, line: usize) -> Option<(Turn, bool)> {
    let role_raw = item.get("type").or_else(|| item.get("role")).or_else(|| item.get("sender")).and_then(Value::as_str)?;
    let role_lc = role_raw.to_ascii_lowercase();
    let (role, is_gemini_marker) = match role_lc.as_str() {
        "user" | "human" => (Role::User, false),
        "gemini" | "model" => (Role::Assistant, true),
        "assistant" | "ai" => (Role::Assistant, false),
        _ => return None,
    };
    let mut text = String::new();
    let mut tools = vec![];
    let mut parts_marker = false;
    if let Some(parts) = item.get("parts") {
        let (pt, ptools) = gemini_parts_text_and_tools(parts);
        text = pt;
        tools.extend(ptools);
        parts_marker = true;
    }
    if text.is_empty() {
        if let Some(content) = item.get("content") {
            let (bt, btools) = blocks_text(content, role);
            if !bt.is_empty() {
                text = bt;
            } else {
                text = gemini_value_text(content);
            }
            tools.extend(btools);
        } else if let Some(msg) = item.get("message") {
            text = gemini_value_text(msg);
        } else if let Some(t) = item.get("text").and_then(Value::as_str) {
            text = t.to_string();
        }
    }
    let tc = gemini_tool_calls(item);
    let has_tc = !tc.is_empty();
    tools.extend(tc);
    let has_thoughts = item.get("thoughts").is_some() || item.get("thought").is_some();
    let text = clean_text(&text);
    let text = if role == Role::Assistant { text.chars().take(MAX_ASSISTANT_CHARS).collect() } else { text };
    if text.is_empty() && tools.is_empty() {
        return None;
    }
    Some((Turn { role, text, tools, line }, is_gemini_marker || parts_marker || has_tc || has_thoughts))
}

fn whole_json_root_messages(raw: &str) -> Option<(serde_json::Map<String, Value>, Vec<Value>)> {
    let trimmed = raw.trim();
    if !trimmed.starts_with('{') {
        return None;
    }
    let Value::Object(map) = serde_json::from_str::<Value>(trimmed).ok()? else {
        return None;
    };
    let single_record = matches!(
        map.get("type").and_then(Value::as_str),
        Some("user" | "assistant" | "response_item" | "session_meta" | "turn_context" | "event_msg")
    ) || (map.get("role").is_some() && (map.get("content").is_some() || map.get("parts").is_some()));
    if single_record {
        return None;
    }
    let msgs = map.get("messages").or_else(|| map.get("history")).or_else(|| map.get("contents")).and_then(Value::as_array)?.clone();
    Some((map, msgs))
}

/// Indique si `raw` représente une session complète sérialisée en un seul objet JSON (ex. Gemini CLI),
/// et non un flux JSONL ligne par ligne.
pub fn is_whole_json_transcript(raw: &str) -> bool {
    whole_json_root_messages(raw).is_some()
}

fn parse_gemini_json_session(raw: &str) -> Option<ParsedTranscript> {
    let (map, msgs) = whole_json_root_messages(raw)?;
    let mut turns = vec![];
    let mut recognized = 0usize;
    let has_gemini_envelope = map.get("sessionId").is_some() || map.get("projectHash").is_some() || map.get("messages").is_some();
    for item in &msgs {
        if let Some((mut turn, _)) = extract_gemini_turn(item, turns.len()) {
            turn.line = turns.len();
            turns.push(turn);
            recognized += 1;
        } else if matches!(item.get("type").and_then(Value::as_str), Some("info" | "error" | "system")) {
            recognized += 1;
        }
    }
    if recognized == 0 && msgs.is_empty() && has_gemini_envelope {
        recognized = 1;
    }
    if recognized == 0 {
        return None;
    }
    let non_empty_lines = raw.lines().filter(|l| !l.trim().is_empty()).count().max(1);
    Some(ParsedTranscript { turns, format: TranscriptFormat::GeminiCli, recognized_records: recognized, non_empty_lines })
}

fn generic_role(raw: &str) -> Option<Role> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "user" | "human" | "utilisateur" => Some(Role::User),
        "assistant" | "ai" | "bot" | "agent" | "model" | "gemini" => Some(Role::Assistant),
        _ => None,
    }
}

fn parse_extra_jsonl_lines(raw: &str) -> (Vec<Turn>, TranscriptFormat, usize) {
    let mut turns = vec![];
    let mut gemini_records = 0usize;
    let mut generic_records = 0usize;

    for (line, entry) in raw.lines().enumerate() {
        let entry = entry.trim();
        if entry.is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(entry) else {
            continue;
        };
        if !v.is_object() {
            continue;
        }

        if let (Some(prompt), Some(response)) =
            (v.get("prompt").and_then(Value::as_str), v.get("response").or_else(|| v.get("completion")).and_then(Value::as_str))
        {
            let p_clean = clean_text(prompt);
            let r_clean: String = clean_text(response).chars().take(MAX_ASSISTANT_CHARS).collect();
            let has_pair = !p_clean.is_empty() || !r_clean.is_empty();
            if !p_clean.is_empty() {
                turns.push(Turn { role: Role::User, text: p_clean, tools: vec![], line });
            }
            if !r_clean.is_empty() {
                turns.push(Turn { role: Role::Assistant, text: r_clean, tools: vec![], line });
            }
            if has_pair {
                generic_records += 1;
            }
            continue;
        }

        if let Some((turn, is_gemini)) = extract_gemini_turn(&v, line) {
            turns.push(turn);
            if is_gemini {
                gemini_records += 1;
            } else {
                generic_records += 1;
            }
            continue;
        }

        let role_opt = v.get("role").or_else(|| v.get("sender")).or_else(|| v.get("author")).and_then(Value::as_str).and_then(generic_role);
        if let Some(role) = role_opt {
            let raw_text =
                v.get("content").or_else(|| v.get("text")).or_else(|| v.get("message")).map(gemini_value_text).unwrap_or_default();
            let cleaned = clean_text(&raw_text);
            let final_text = if role == Role::Assistant { cleaned.chars().take(MAX_ASSISTANT_CHARS).collect() } else { cleaned };
            if !final_text.is_empty() {
                turns.push(Turn { role, text: final_text, tools: vec![], line });
                generic_records += 1;
            }
        }
    }

    let recognized = gemini_records + generic_records;
    let format = if recognized == 0 {
        TranscriptFormat::Unknown
    } else if gemini_records > 0 {
        TranscriptFormat::GeminiCli
    } else {
        TranscriptFormat::GenericJsonl
    };
    (turns, format, recognized)
}

pub fn parse_transcript_detailed(raw: &str) -> ParsedTranscript {
    if let Some(parsed) = parse_gemini_json_session(raw) {
        return parsed;
    }
    let mut turns = vec![];
    let mut non_empty_lines = 0usize;
    let mut claude_records = 0usize;
    let mut codex_records = 0usize;

    for (line, entry) in raw.lines().enumerate() {
        if entry.trim().is_empty() {
            continue;
        }
        non_empty_lines += 1;
        let Ok(d) = serde_json::from_str::<Value>(entry) else { continue };
        let ty = d.get("type").and_then(Value::as_str).unwrap_or("");

        // 1. Format Claude Code (`type: "user" | "assistant"`, `message.content`)
        if matches!(ty, "user" | "assistant") && d.get("message").is_some() {
            claude_records += 1;
            if d.get("isSidechain").and_then(Value::as_bool).unwrap_or(false) {
                continue;
            }
            let msg = d.get("message").unwrap_or(&Value::Null);
            let role = match msg.get("role").and_then(Value::as_str).unwrap_or(ty) {
                "assistant" => Role::Assistant,
                _ => Role::User,
            };
            let (text, tools) = blocks_text(msg.get("content").unwrap_or(&Value::Null), role);
            if text.is_empty() && tools.is_empty() {
                continue;
            }
            if role == Role::User && text.is_empty() {
                continue; // résultats d'outils
            }
            turns.push(Turn { line, role, text, tools });
            continue;
        }

        // 2. Format Codex rollout (`type: "response_item"`, ou métadonnées rollout connues)
        if ty == "response_item" {
            let Some(payload) = d.get("payload").filter(|v| v.is_object()) else {
                continue;
            };
            codex_records += 1;
            match payload.get("type").and_then(Value::as_str) {
                Some("message") => {
                    let role = match payload.get("role").and_then(Value::as_str) {
                        Some("user") => Role::User,
                        Some("assistant") => Role::Assistant,
                        _ => continue,
                    };
                    let text = codex_blocks_text(payload.get("content").unwrap_or(&Value::Null));
                    if !text.is_empty() {
                        turns.push(Turn { line, role, text, tools: vec![] });
                    }
                }
                Some("function_call") => {
                    let tool = codex_function_call_tool(payload);
                    turns.push(Turn { line, role: Role::Assistant, text: String::new(), tools: vec![tool] });
                }
                _ => {}
            }
            continue;
        }

        if matches!(ty, "session_meta" | "turn_context" | "event_msg") && d.get("payload").is_some_and(Value::is_object) {
            codex_records += 1;
        }
    }

    let recognized_records = claude_records + codex_records;
    if recognized_records == 0 {
        let (extra_turns, extra_format, extra_recognized) = parse_extra_jsonl_lines(raw);
        if extra_recognized > 0 {
            return ParsedTranscript { turns: extra_turns, format: extra_format, recognized_records: extra_recognized, non_empty_lines };
        }
    }
    let format = if recognized_records == 0 {
        TranscriptFormat::Unknown
    } else if codex_records > claude_records {
        TranscriptFormat::CodexRollout
    } else {
        TranscriptFormat::ClaudeCode
    };

    ParsedTranscript { turns, format, recognized_records, non_empty_lines }
}

/// Analyse un transcript JSONL (Claude Code ou Codex rollout). Ignore les lignes invalides,
/// les `isSidechain`, et les tours utilisateur ne contenant que des résultats d'outils.
pub fn parse_transcript(jsonl: &str) -> Vec<Turn> {
    parse_transcript_detailed(jsonl).turns
}

fn format_turn(t: &Turn) -> String {
    let who = if t.role == Role::User { "UTILISATEUR" } else { "IA" };
    let mut body = t.text.clone();
    if t.role == Role::Assistant && body.chars().count() > MAX_ASSISTANT_CHARS {
        body = body.chars().take(MAX_ASSISTANT_CHARS).collect::<String>() + " […]";
    }
    if !t.tools.is_empty() {
        body.push_str(&format!("\n(outils : {})", t.tools.iter().take(6).cloned().collect::<Vec<_>>().join(" | ")));
    }
    format!("### {who}\n{body}")
}

/// Texte pour le LLM : étiquettes `### UTILISATEUR` / `### IA`, texte de l'IA
/// tronqué à 2500 caractères, outils listés ; on garde la **fin** si > `max_chars`.
pub fn render(turns: &[Turn], max_chars: usize) -> String {
    let parts: Vec<String> = turns.iter().map(format_turn).collect();
    let s = parts.join("\n\n");
    let n = s.chars().count();
    if n > max_chars {
        s.chars().skip(n - max_chars).collect()
    } else {
        s
    }
}

/// Condensé borné de toute la session pour un récap : préserve à la fois les premiers tours
/// (contexte et décisions initiales) et les derniers tours (résultats et clôture), avec un
/// marqueur explicite au milieu si la session dépasse `max_chars`.
pub fn render_session_recap(turns: &[Turn], max_chars: usize) -> String {
    const MARKER: &str = "\n\n[… milieu de session tronqué …]\n\n";

    if turns.is_empty() || max_chars == 0 {
        return String::new();
    }
    let parts: Vec<String> = turns.iter().map(format_turn).collect();
    let full = parts.join("\n\n");
    let full_len = full.chars().count();
    if full_len <= max_chars {
        return full;
    }

    let marker_len = MARKER.chars().count();
    if max_chars <= marker_len {
        if max_chars == 1 {
            return full.chars().take(1).collect();
        }
        let head_len = (max_chars - 1) / 2;
        let tail_len = max_chars - 1 - head_len;
        let head: String = full.chars().take(head_len).collect();
        let tail: String = full.chars().skip(full_len - tail_len).collect();
        return format!("{head}…{tail}");
    }

    let budget = max_chars - marker_len;
    let head_budget = budget / 2;

    let mut head_parts: Vec<&str> = vec![];
    let mut head_used = 0usize;
    for part in &parts {
        let len = part.chars().count();
        let sep = if head_parts.is_empty() { 0 } else { 2 };
        if head_used + sep + len <= head_budget {
            head_parts.push(part);
            head_used += sep + len;
        } else {
            break;
        }
    }

    let head_str = if head_parts.is_empty() { parts[0].chars().take(head_budget).collect::<String>() } else { head_parts.join("\n\n") };
    let head_chars = head_str.chars().count();
    let head_taken = head_parts.len().max(1);
    let tail_limit = budget.saturating_sub(head_chars);

    let mut tail_parts: Vec<&str> = vec![];
    let mut tail_used = 0usize;
    for part in parts[head_taken..].iter().rev() {
        let len = part.chars().count();
        let sep = if tail_parts.is_empty() { 0 } else { 2 };
        if tail_used + sep + len <= tail_limit {
            tail_parts.push(part);
            tail_used += sep + len;
        } else {
            break;
        }
    }
    tail_parts.reverse();

    let tail_str = if tail_parts.is_empty() {
        let last = parts.last().map(String::as_str).unwrap_or("");
        let last_len = last.chars().count();
        let take = tail_limit.min(last_len);
        last.chars().skip(last_len - take).collect::<String>()
    } else {
        tail_parts.join("\n\n")
    };

    format!("{head_str}{MARKER}{tail_str}")
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CaptureDecision {
    /// Extraire des faits ?
    pub facts: bool,
    /// Produire un récap de session ?
    pub recap: bool,
    pub new_user_turns: usize,
    pub new_chars: usize,
    pub milestone: bool,
}

impl CaptureDecision {
    /// Y a-t-il quelque chose à envoyer au LLM ?
    pub fn any(&self) -> bool {
        self.facts || self.recap
    }
}

/// Logique V1 : seuils de tours / caractères, évènements « majeurs »
/// (`PreCompact`, `SessionEnd`), jalons repérés dans les commandes d'outils.
pub fn decide(event: &str, new_turns: &[Turn], total_user_turns: usize, cfg: &CaptureCfg, force_recap: bool) -> CaptureDecision {
    let new_user_turns = new_turns.iter().filter(|t| t.role == Role::User).count();
    let new_chars: usize = new_turns.iter().map(|t| t.text.chars().count()).sum();
    let tools_blob = new_turns.iter().flat_map(|t| t.tools.iter()).cloned().collect::<Vec<_>>().join(" ");
    let milestone = cfg.milestone_patterns.iter().any(|p| !p.is_empty() && tools_blob.contains(p.as_str()));
    let big = matches!(event, "PreCompact" | "PreCompress" | "SessionEnd");
    let facts = new_user_turns >= cfg.min_new_user_turns || new_chars >= cfg.min_new_chars || (big && new_user_turns >= 1);
    let recap = force_recap || (big && total_user_turns >= cfg.recap_min_user_turns) || (milestone && new_user_turns >= 2);
    CaptureDecision { facts, recap, new_user_turns, new_chars, milestone }
}

/// Dossier temporaire (système ou conventionnel).
fn is_temp_dir(p: &Path) -> bool {
    let tmp = std::env::temp_dir();
    let tmp = tmp.canonicalize().unwrap_or(tmp);
    p.starts_with(&tmp) || p.starts_with("/tmp") || p.starts_with("/var/tmp") || p.starts_with("/private/var/folders")
}

/// Projet d'une session : dossier du plus proche ancêtre contenant `.git`
/// (dossier ou fichier de worktree), sinon le dernier segment du `cwd`.
/// Chaîne vide si éphémère (vide, « scratch », dossier temporaire).
pub fn project_of(cwd: &str) -> String {
    let cwd = cwd.trim();
    if cwd.is_empty() || cwd.to_lowercase().contains("scratch") {
        return String::new();
    }
    let p = Path::new(cwd);
    let root = p.ancestors().find(|a| a.join(".git").exists()).unwrap_or(p);
    let name = root.file_name().and_then(|n| n.to_str()).unwrap_or("").to_string();
    if name.is_empty() || name.to_lowercase().contains("scratch") || is_temp_dir(root) {
        return String::new();
    }
    name
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(ty: &str, content: Value) -> String {
        serde_json::json!({"type": ty, "message": {"role": ty, "content": content}}).to_string()
    }

    fn fixture() -> String {
        let mut v = vec![
            line("user", serde_json::json!("<system-reminder>ignore moi</system-reminder>Corrige le bug du worker")),
            line(
                "assistant",
                serde_json::json!([
                    {"type": "text", "text": "Je regarde."},
                    {"type": "tool_use", "name": "Bash", "input": {"command": "cargo test"}}
                ]),
            ),
            line("user", serde_json::json!([{"type": "tool_result", "content": "ok"}])),
            "pas du json".to_string(),
            serde_json::json!({"type": "assistant", "isSidechain": true, "message": {"role": "assistant", "content": "sous-agent"}})
                .to_string(),
            serde_json::json!({"type": "summary", "summary": "x"}).to_string(),
            line(
                "user",
                serde_json::json!([{"type": "text", "text": "<command-name>/clear</command-name>\n<local-command-stdout>bruit</local-command-stdout>merci, commit"}]),
            ),
            line("assistant", serde_json::json!([{"type": "tool_use", "name": "Bash", "input": {"command": "git commit -m fix"}}])),
        ];
        v.push(String::new());
        v.join("\n")
    }

    #[test]
    fn parses_with_v1_rules() {
        let t = parse_transcript(&fixture());
        assert_eq!(t.len(), 4);
        assert_eq!(t[0].text, "Corrige le bug du worker");
        assert_eq!(t[0].line, 0);
        assert_eq!(t[1].tools, vec!["Bash cargo test"]);
        assert_eq!(t[1].line, 1);
        // la ligne 2 (tool_result seul), 3 (invalide), 4 (sidechain), 5 (summary) sont sautées
        assert_eq!(t[2].line, 6);
        assert_eq!(t[2].text, "merci, commit");
        assert_eq!(t[3].tools, vec!["Bash git commit -m fix"]);
        assert_eq!(t[3].text, "");
    }

    #[test]
    fn render_labels_truncation_and_tail() {
        let t = parse_transcript(&fixture());
        let r = render(&t, 10_000);
        assert!(r.starts_with("### UTILISATEUR\nCorrige"));
        assert!(r.contains("### IA\nJe regarde.\n(outils : Bash cargo test)"));
        let long = Turn { line: 0, role: Role::Assistant, text: "é".repeat(3000), tools: vec![] };
        let r = render(&[long], 100_000);
        assert!(r.ends_with(" […]") && r.chars().count() < 2600);
        let r = render(&t, 40);
        assert_eq!(r.chars().count(), 40);
        assert!(r.ends_with("git commit -m fix)"));
    }

    #[test]
    fn decide_thresholds_and_milestone() {
        let cfg = CaptureCfg::default();
        let t = parse_transcript(&fixture());
        let d = decide("Stop", &t, 2, &cfg, false);
        assert!(d.milestone && d.new_user_turns == 2);
        // jalon + 2 tours ⇒ récap, mais pas de faits sous les seuils
        assert!(d.recap && !d.facts);
        let d = decide("SessionEnd", &t[..1], 1, &cfg, false);
        assert!(d.facts && !d.recap);
        let d = decide("SessionEnd", &t, 4, &cfg, false);
        assert!(d.facts && d.recap);
        let d = decide("Stop", &t[..1], 1, &cfg, true);
        assert!(!d.facts && d.recap);
        let big = Turn { line: 9, role: Role::Assistant, text: "x".repeat(3000), tools: vec![] };
        assert!(decide("Stop", &[big], 1, &cfg, false).facts);
        let three: Vec<Turn> = (0..3).map(|i| Turn { line: i, role: Role::User, text: "a".into(), tools: vec![] }).collect();
        assert!(decide("Stop", &three, 3, &cfg, false).facts);
    }

    #[test]
    fn project_detection() {
        let d = tempfile::tempdir_in(std::env::current_dir().unwrap()).unwrap();
        let repo = d.path().join("mon-depot");
        let sub = repo.join("src/deep");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        assert_eq!(project_of(sub.to_str().unwrap()), "mon-depot");
        assert_eq!(project_of(repo.to_str().unwrap()), "mon-depot");
        // aucun `.git` parmi les ancêtres : dernier segment du cwd
        assert_eq!(project_of("/zz-inexistant/sans-git"), "sans-git");
        assert_eq!(project_of(""), "");
        assert_eq!(project_of("/home/u/scratch-workspaces/x"), "");
        assert_eq!(project_of("/tmp/abc"), "");
    }

    #[test]
    fn parse_transcript_detailed_detects_claude_code_format() {
        let parsed = parse_transcript_detailed(&fixture());
        assert_eq!(parsed.format, TranscriptFormat::ClaudeCode);
        assert_eq!(parsed.turns.len(), 4);
        assert_eq!(parsed.non_empty_lines, 8);
        assert_eq!(parsed.recognized_records, 6);
    }

    #[test]
    fn parse_transcript_detailed_parses_codex_rollout_and_function_calls() {
        let codex_jsonl = [
            serde_json::json!({"type": "session_meta", "payload": {"id": "sess-1", "cwd": "/repo"}}).to_string(),
            serde_json::json!({
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": "developer",
                    "content": [{"type": "input_text", "text": "consignes système"}]
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": "user",
                    "content": [{"type": "input_text", "text": "Ajoute la prise en charge Codex"}]
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "response_item",
                "payload": {
                    "type": "function_call",
                    "name": "exec_command",
                    "arguments": "{\"cmd\":\"cargo test -p sy-ingest\"}"
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "response_item",
                "payload": {
                    "type": "function_call",
                    "name": "apply_patch",
                    "arguments": "{}"
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "response_item",
                "payload": {
                    "type": "message",
                    "role": "assistant",
                    "content": [
                        {"type": "output_text", "text": "C'est implémenté."},
                        {"type": "text", "text": "Tous les tests passent."}
                    ]
                }
            })
            .to_string(),
        ]
        .join("\n");

        let parsed = parse_transcript_detailed(&codex_jsonl);
        assert_eq!(parsed.format, TranscriptFormat::CodexRollout);
        assert_eq!(parsed.non_empty_lines, 6);
        assert_eq!(parsed.recognized_records, 6);
        assert_eq!(parsed.turns.len(), 4);

        assert_eq!(parsed.turns[0].line, 2);
        assert_eq!(parsed.turns[0].role, Role::User);
        assert_eq!(parsed.turns[0].text, "Ajoute la prise en charge Codex");

        assert_eq!(parsed.turns[1].line, 3);
        assert_eq!(parsed.turns[1].role, Role::Assistant);
        assert_eq!(parsed.turns[1].tools, vec!["exec_command cargo test -p sy-ingest"]);

        assert_eq!(parsed.turns[2].line, 4);
        assert_eq!(parsed.turns[2].role, Role::Assistant);
        assert_eq!(parsed.turns[2].tools, vec!["apply_patch"]);

        assert_eq!(parsed.turns[3].line, 5);
        assert_eq!(parsed.turns[3].role, Role::Assistant);
        assert_eq!(parsed.turns[3].text, "C'est implémenté.\nTous les tests passent.");

        // L'API historique parse_transcript délègue à parse_transcript_detailed.
        assert_eq!(parse_transcript(&codex_jsonl), parsed.turns);
    }

    #[test]
    fn parse_transcript_detailed_reports_unknown_format() {
        let raw = "{\"event\":\"boot\"}\n{\"kind\":\"custom\",\"value\":42}\nnot-json\n\n";
        let parsed = parse_transcript_detailed(raw);
        assert_eq!(parsed.format, TranscriptFormat::Unknown);
        assert_eq!(parsed.recognized_records, 0);
        assert_eq!(parsed.non_empty_lines, 3);
        assert!(parsed.turns.is_empty());
    }

    #[test]
    fn render_session_recap_preserves_opening_and_closing_within_budget() {
        let turns: Vec<Turn> = (0..10)
            .map(|i| Turn {
                line: i,
                role: if i % 2 == 0 { Role::User } else { Role::Assistant },
                text: format!("TOUR-{i:02} {}", "contenu-".repeat(12)),
                tools: vec![],
            })
            .collect();

        // Si tout tient, rien n'est tronqué.
        let full = render_session_recap(&turns, 10_000);
        assert!(full.contains("TOUR-00"));
        assert!(full.contains("TOUR-05"));
        assert!(full.contains("TOUR-09"));
        assert!(!full.contains("milieu de session tronqué"));

        // Sous contrainte, le début et la fin sont conservés avec marqueur au milieu.
        let bounded = render_session_recap(&turns, 450);
        assert!(bounded.chars().count() <= 450, "len={}", bounded.chars().count());
        assert!(bounded.contains("TOUR-00"), "début perdu : {bounded}");
        assert!(bounded.contains("TOUR-09"), "fin perdue : {bounded}");
        assert!(bounded.contains("milieu de session tronqué"), "marqueur absent : {bounded}");
        assert!(!bounded.contains("TOUR-05"), "le milieu aurait dû être omis : {bounded}");

        // Cas limites : vide, budget nul, budget minuscule.
        assert_eq!(render_session_recap(&[], 100), "");
        assert_eq!(render_session_recap(&turns, 0), "");
        let tiny = render_session_recap(&turns, 20);
        assert!(tiny.chars().count() <= 20);
        assert!(tiny.contains('…'));
    }

    #[test]
    fn parse_transcript_detailed_supports_gemini_cli_session_json_and_jsonl() {
        let session_json = serde_json::json!({
            "sessionId": "gem-sess-1",
            "projectHash": "abc123",
            "messages": [
                {"id": "0", "type": "info", "content": "Session démarrée"},
                {"id": "1", "type": "user", "content": "Explique le verrou SQLite de Synapse."},
                {
                    "id": "2",
                    "type": "gemini",
                    "content": "Le journal WAL assure les lectures concurrentes.",
                    "thoughts": [{"subject": "SQLite", "description": "Raisonnement interne"}],
                    "toolCalls": [{"name": "read_file", "args": {"file_path": "crates/sy-queue/src/lib.rs"}}]
                }
            ]
        })
        .to_string();

        assert!(is_whole_json_transcript(&session_json));
        let parsed = parse_transcript_detailed(&session_json);
        assert_eq!(parsed.format, TranscriptFormat::GeminiCli);
        assert_eq!(parsed.recognized_records, 3);
        assert_eq!(parsed.turns.len(), 2);
        assert_eq!(parsed.turns[0].role, Role::User);
        assert_eq!(parsed.turns[0].line, 0);
        assert_eq!(parsed.turns[0].text, "Explique le verrou SQLite de Synapse.");
        assert_eq!(parsed.turns[1].role, Role::Assistant);
        assert_eq!(parsed.turns[1].line, 1);
        assert_eq!(parsed.turns[1].text, "Le journal WAL assure les lectures concurrentes.");
        assert_eq!(parsed.turns[1].tools, vec!["read_file crates/sy-queue/src/lib.rs"]);

        let gemini_jsonl = [
            serde_json::json!({"role": "user", "parts": [{"text": "Lance la suite de tests."}]}).to_string(),
            serde_json::json!({
                "role": "model",
                "parts": [
                    {"thought": true, "text": "PENSEE_INTERNE_IGNOREE"},
                    {"text": "Exécution terminée avec succès."},
                    {"functionCall": {"name": "run_shell", "args": {"command": "cargo test"}}}
                ]
            })
            .to_string(),
        ]
        .join("\n");

        assert!(!is_whole_json_transcript(&gemini_jsonl));
        let parsed_jsonl = parse_transcript_detailed(&gemini_jsonl);
        assert_eq!(parsed_jsonl.format, TranscriptFormat::GeminiCli);
        assert_eq!(parsed_jsonl.turns.len(), 2);
        assert!(!parsed_jsonl.turns[1].text.contains("PENSEE_INTERNE_IGNOREE"));
        assert_eq!(parsed_jsonl.turns[1].text, "Exécution terminée avec succès.");
        assert_eq!(parsed_jsonl.turns[1].tools, vec!["run_shell cargo test"]);
    }

    #[test]
    fn parse_transcript_detailed_supports_generic_jsonl() {
        let generic_jsonl = [
            serde_json::json!({"role": "system", "content": "Ignoré car rôle système"}).to_string(),
            serde_json::json!({"role": "user", "content": "Quel port utilise le proxy ?"}).to_string(),
            serde_json::json!({"role": "assistant", "content": "Aucun port local requis en CLI."}).to_string(),
            serde_json::json!({"prompt": "Et les secrets ?", "response": "Stockés uniquement dans le trousseau."}).to_string(),
        ]
        .join("\n");

        assert!(!is_whole_json_transcript(&generic_jsonl));
        let parsed = parse_transcript_detailed(&generic_jsonl);
        assert_eq!(parsed.format, TranscriptFormat::GenericJsonl);
        assert_eq!(parsed.recognized_records, 3);
        assert_eq!(parsed.turns.len(), 4);
        assert_eq!((parsed.turns[0].role, parsed.turns[0].text.as_str()), (Role::User, "Quel port utilise le proxy ?"));
        assert_eq!((parsed.turns[1].role, parsed.turns[1].text.as_str()), (Role::Assistant, "Aucun port local requis en CLI."));
        assert_eq!((parsed.turns[2].role, parsed.turns[2].text.as_str()), (Role::User, "Et les secrets ?"));
        assert_eq!((parsed.turns[3].role, parsed.turns[3].text.as_str()), (Role::Assistant, "Stockés uniquement dans le trousseau."));
        assert_eq!(parse_transcript(&generic_jsonl), parsed.turns);
    }
}
