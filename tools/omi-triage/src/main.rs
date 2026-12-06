//! Durable, embeddings-backed triage for Omi.
//!
//! This is deliberately a host-side tool, not a Spore. It pulls raw Omi data,
//! writes an append-only queue, embeds every candidate, reconciles against
//! Gmail/Calendar through the local Workspace MCP, and projects a human
//! Yes/Defer/No inbox into Obsidian. The queue is the source of truth; the
//! markdown is a view, so a bad render never loses an idea.

#![allow(
    clippy::collapsible_if,
    clippy::cloned_ref_to_slice_refs,
    clippy::needless_question_mark
)]

use anyhow::{Context, Result, anyhow, bail};
use chrono::{Duration, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

const EMBED_MODEL: &str = "text-embedding-3-small";
const EMBED_BATCH: usize = 32;
const DUPLICATE_COSINE: f32 = 0.93;
const REALITY_COSINE: f32 = 0.62;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Evidence {
    kind: String,
    id: String,
    title: String,
    #[serde(default)]
    date: Option<String>,
    #[serde(default)]
    score: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Item {
    id: String,
    source: String,
    source_id: String,
    #[serde(default)]
    capture_id: Option<String>,
    kind: String,
    #[serde(default)]
    tags: Vec<String>,
    title: String,
    body: String,
    destination: String,
    decision: String,
    status: String,
    created_at: String,
    updated_at: String,
    #[serde(default)]
    source_date: Option<String>,
    #[serde(default)]
    due_at: Option<String>,
    #[serde(default)]
    embedding_model: String,
    #[serde(default)]
    embedding: Vec<f32>,
    #[serde(default)]
    embedding_status: String,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    evidence: Vec<Evidence>,
    #[serde(default)]
    reality: Vec<Evidence>,
    #[serde(default)]
    reality_state: String,
    #[serde(default)]
    note_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct Queue {
    version: u32,
    updated_at: String,
    items: Vec<Item>,
}

impl Default for Queue {
    fn default() -> Self {
        Self {
            version: 1,
            updated_at: now_iso(),
            items: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct RealityDoc {
    kind: String,
    id: String,
    title: String,
    text: String,
    date: Option<String>,
    embedding: Vec<f32>,
}

fn now_iso() -> String {
    Utc::now().to_rfc3339()
}
fn unix_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var_os("HOME").unwrap_or_default())
}

fn triage_home() -> PathBuf {
    std::env::var_os("TRIAGE_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join(".local/share/fungos/triage"))
}

fn queue_path() -> PathBuf {
    triage_home().join("queue.json")
}
fn events_path() -> PathBuf {
    triage_home().join("events.jsonl")
}

fn vault_path() -> PathBuf {
    std::env::var_os("TRIAGE_VAULT")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            home().join("Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian Vault")
        })
}

fn load_queue() -> Result<Queue> {
    let path = queue_path();
    if !path.is_file() {
        return Ok(Queue::default());
    }
    let text = fs::read_to_string(&path).with_context(|| format!("read {}", path.display()))?;
    serde_json::from_str(&text).with_context(|| format!("parse {}", path.display()))
}

fn save_queue(queue: &mut Queue) -> Result<()> {
    queue.updated_at = now_iso();
    let dir = triage_home();
    fs::create_dir_all(&dir)?;
    let path = queue_path();
    let tmp = dir.join(format!(".queue-{}.tmp", std::process::id()));
    fs::write(&tmp, serde_json::to_vec_pretty(queue)?)?;
    fs::rename(&tmp, &path)?;
    Ok(())
}

fn append_event(value: &Value) -> Result<()> {
    let dir = triage_home();
    fs::create_dir_all(&dir)?;
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(events_path())?;
    writeln!(file, "{}", serde_json::to_string(value)?)?;
    Ok(())
}

fn sha_short(text: &str) -> String {
    // Stable FNV-1a, used only for filenames and ids.
    let mut hash: u64 = 0xcbf29ce484222325;
    for byte in text.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn slug(text: &str, max: usize) -> String {
    let mut out = String::new();
    let mut dash = false;
    for ch in text.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
        if out.len() >= max {
            break;
        }
    }
    out.trim_matches('-').to_string()
}

fn item_slug(item: &Item) -> String {
    let base = slug(&item.title, 60);
    let base = if base.is_empty() {
        "untitled".to_string()
    } else {
        base
    };
    format!("{base}-{}", &sha_short(&item.id)[..8])
}

fn source_id(item: &Item) -> String {
    format!("{}:{}", item.source, item.source_id)
}

fn source_path(item: &Item) -> Option<String> {
    let cid = item
        .capture_id
        .as_deref()
        .or(Some(item.source_id.as_str()))?;
    let date = item.source_date.as_deref().unwrap_or("unknown");
    Some(format!("captures/omi-mcp/{date}/{cid}"))
}

fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.is_empty() || b.len() != a.len() {
        return 0.0;
    }
    let mut dot = 0.0;
    let mut an = 0.0;
    let mut bn = 0.0;
    for (x, y) in a.iter().zip(b) {
        dot += x * y;
        an += x * x;
        bn += y * y;
    }
    if an == 0.0 || bn == 0.0 {
        0.0
    } else {
        dot / (an.sqrt() * bn.sqrt())
    }
}

fn words(text: &str) -> BTreeSet<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.len() >= 4)
        .map(|word| word.trim_end_matches("'s").to_string())
        .collect()
}

fn lexical_overlap(a: &str, b: &str) -> f32 {
    let a = words(a);
    let b = words(b);
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let shared = a.intersection(&b).count() as f32;
    shared / (a.len().min(b.len()) as f32)
}

fn distinctive_title_score(
    item_title: &str,
    doc_title: &str,
    df: &BTreeMap<String, usize>,
) -> (f32, usize) {
    const GENERIC: &[&str] = &[
        "about",
        "after",
        "again",
        "against",
        "another",
        "because",
        "before",
        "being",
        "between",
        "business",
        "could",
        "doing",
        "during",
        "every",
        "first",
        "found",
        "future",
        "going",
        "great",
        "heard",
        "their",
        "there",
        "these",
        "thing",
        "think",
        "those",
        "through",
        "today",
        "under",
        "using",
        "where",
        "which",
        "while",
        "would",
        "project",
        "strategy",
        "meeting",
        "people",
        "system",
        "company",
        "customer",
        "manufacturing",
        "artificial",
        "intelligence",
        "development",
        "product",
        "software",
        "platform",
        "agent",
        "agents",
        "conversation",
        "discussion",
        "update",
        "updates",
        "market",
        "sales",
        "revenue",
        "notes",
        "idea",
        "ideas",
        "design",
        "building",
        "working",
        "making",
        "getting",
        "looking",
        "trying",
        "started",
        "start",
        "today",
        "tomorrow",
        "week",
        "month",
        "year",
        "support",
        "holiday",
        "question",
        "calendar",
        "daily",
        "brief",
        "report",
        "summary",
        "email",
        "repair",
        "test",
        "coding",
        "lunch",
        "time",
        "schedule",
        "plan",
        "plans",
        "planning",
        "work",
        "workflow",
        "workflows",
        "data",
        "consulting",
        "hosting",
        "pricing",
        "offer",
        "service",
        "services",
        "avery",
        "heads",
        "head",
        "home",
        "feed",
        "meet",
        "cat",
        "down",
    ];
    let item = words(item_title);
    let doc = words(doc_title);
    let shared: Vec<&String> = item
        .intersection(&doc)
        .filter(|word| word.len() >= 4 && !GENERIC.contains(&word.as_str()))
        .collect();
    if shared.is_empty() {
        return (0.0, 0);
    }
    let weight: f32 = shared
        .iter()
        .map(|word| 1.0 / (1.0 + *df.get(*word).unwrap_or(&1) as f32))
        .sum();
    let score = (0.58 + weight * 0.45).min(0.92);
    (score, shared.len())
}

fn is_noise_doc(doc: &RealityDoc) -> bool {
    let title = doc.title.to_lowercase();
    const NOISE: &[&str] = &[
        "black friday",
        "sale",
        "daily brief",
        "weekly report",
        "transaction declined",
        "statement is ready",
        "mailbox verification",
        "autopay",
        "calendly",
        "training",
        "newsletter",
        "sign-in",
        "terms",
        "in stock",
        "make your move",
        "last chance",
        "webinar",
        "holiday closure",
        "spreadsheet shared",
        "delivery status notification",
        "your daily brief",
        "sign in",
    ];
    if NOISE.iter().any(|needle| title.contains(needle)) {
        return true;
    }
    if doc.kind == "calendar" {
        let lower = doc.title.trim().to_lowercase();
        if ["coding", "lunch", "focus time", "out of office", "holiday"].contains(&lower.as_str()) {
            return true;
        }
    }
    false
}

fn read_auth_key() -> Result<String> {
    if let Ok(key) = std::env::var("OPENCODE_API_KEY") {
        return Ok(key);
    }
    if let Ok(key) = std::env::var("SOIL_EMBEDDING_API_KEY") {
        return Ok(key);
    }
    let path = home().join(".pi/agent/auth.json");
    let text = fs::read_to_string(&path)
        .with_context(|| format!("read {} (set OPENCODE_API_KEY)", path.display()))?;
    let value: Value = serde_json::from_str(&text)?;
    for key in ["opencode-go", "opencode"] {
        if let Some(token) = value
            .get(key)
            .and_then(|v| v.get("key"))
            .and_then(Value::as_str)
        {
            return Ok(token.to_string());
        }
    }
    bail!(
        "no opencode-go key in {}; set OPENCODE_API_KEY",
        path.display()
    )
}

fn embedding_endpoint() -> String {
    std::env::var("SOIL_EMBEDDING_URL")
        .unwrap_or_else(|_| "https://opencode.ai/inference/go/openai/v1/embeddings".to_string())
}

fn curl_json(url: &str, auth: Option<&str>, body: &Value) -> Result<String> {
    let body_text = serde_json::to_string(body)?;
    let mut last_error = String::new();
    for attempt in 0..3 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_secs(2 * attempt as u64));
        }
        match curl_json_once(url, auth, &body_text) {
            Ok(value) => return Ok(value),
            Err(error) => last_error = format!("{error:#}"),
        }
    }
    bail!("curl {url} failed after 3 attempts: {last_error}")
}

fn curl_json_once(url: &str, auth: Option<&str>, body_text: &str) -> Result<String> {
    let mut command = Command::new("curl");
    command
        .arg("-sS")
        .arg("-m")
        .arg("45")
        .arg("-X")
        .arg("POST")
        .arg(url)
        .arg("-H")
        .arg("content-type: application/json")
        .arg("-H")
        .arg("accept: application/json, text/event-stream")
        .arg("-H")
        .arg("user-agent: omi-triage/0.1")
        .arg("--data-binary")
        .arg("@-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(auth) = auth {
        command.arg("-H").arg(format!("Authorization: {auth}"));
    }
    let mut child = command.spawn().context("spawn curl")?;
    child
        .stdin
        .as_mut()
        .context("curl stdin")?
        .write_all(body_text.as_bytes())?;
    let output = child.wait_with_output().context("wait for curl")?;
    if !output.status.success() {
        bail!(
            "curl {} failed: {}",
            url,
            String::from_utf8_lossy(&output.stderr)
        );
    }
    Ok(String::from_utf8(output.stdout).context("curl output is not UTF-8")?)
}

fn embed_texts(texts: &[String]) -> Result<Vec<Vec<f32>>> {
    if texts.is_empty() {
        return Ok(Vec::new());
    }
    let key = read_auth_key()?;
    let url = embedding_endpoint();
    let model = std::env::var("SOIL_EMBEDDING_MODEL").unwrap_or_else(|_| EMBED_MODEL.to_string());
    let mut out = Vec::with_capacity(texts.len());
    for chunk in texts.chunks(EMBED_BATCH) {
        let body = json!({"model": model, "input": chunk});
        let raw = curl_json(&url, Some(&format!("Bearer {key}")), &body)?;
        let value: Value = serde_json::from_str(&raw).context("parse embedding response")?;
        let data = value.get("data").and_then(Value::as_array).ok_or_else(|| {
            anyhow!(
                "embedding response has no data: {}",
                raw.chars().take(300).collect::<String>()
            )
        })?;
        let mut vectors = vec![Vec::new(); chunk.len()];
        for entry in data {
            let index = entry.get("index").and_then(Value::as_u64).unwrap_or(0) as usize;
            let vector = entry
                .get("embedding")
                .and_then(Value::as_array)
                .ok_or_else(|| anyhow!("embedding entry has no vector"))?;
            if index >= vectors.len() {
                bail!("embedding index {} out of range", index);
            }
            vectors[index] = vector
                .iter()
                .filter_map(Value::as_f64)
                .map(|v| v as f32)
                .collect();
        }
        if vectors.iter().any(Vec::is_empty) {
            bail!("embedding response omitted an input");
        }
        out.extend(vectors);
    }
    Ok(out)
}

fn mcp_header(path: &Path) -> Result<String> {
    let text = fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    Ok(text.trim().to_string())
}

fn mcp_call(url: &str, auth: &str, tool: &str, args: Value) -> Result<Value> {
    let body = json!({
        "jsonrpc": "2.0",
        "id": unix_ms(),
        "method": "tools/call",
        "params": {"name": tool, "arguments": args}
    });
    let raw = curl_json(url, Some(auth), &body)?;
    let mut last: Option<Value> = None;
    for line in raw.lines() {
        if let Some(payload) = line.strip_prefix("data: ") {
            if let Ok(value) = serde_json::from_str::<Value>(payload) {
                last = Some(value);
            }
        }
    }
    let value = last
        .or_else(|| serde_json::from_str::<Value>(&raw).ok())
        .ok_or_else(|| {
            anyhow!(
                "MCP {} returned no JSON: {}",
                tool,
                raw.chars().take(300).collect::<String>()
            )
        })?;
    if let Some(error) = value.get("error") {
        bail!("MCP {} error: {}", tool, error);
    }
    let result = value
        .get("result")
        .ok_or_else(|| anyhow!("MCP {} has no result", tool))?;
    if result
        .get("isError")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        bail!("MCP {} failed: {}", tool, result);
    }
    if let Some(structured) = result.get("structuredContent") {
        return Ok(structured.clone());
    }
    let text = result
        .get("content")
        .and_then(Value::as_array)
        .and_then(|items| items.first())
        .and_then(|item| item.get("text"))
        .and_then(Value::as_str)
        .ok_or_else(|| anyhow!("MCP {} result has no content: {}", tool, result))?;
    serde_json::from_str(text).or_else(|_| Ok(json!({"text": text})))
}

fn omi_mcp() -> Result<(String, String)> {
    let url =
        std::env::var("OMI_MCP_URL").unwrap_or_else(|_| "https://api.omi.me/v1/mcp".to_string());
    let auth = mcp_header(&home().join(".config/omi/omi-mcp-header"))?;
    Ok((url, auth))
}

fn gws_mcp() -> Result<(String, String)> {
    let url =
        std::env::var("GWS_MCP_URL").unwrap_or_else(|_| "http://127.0.0.1:18808/mcp".to_string());
    let auth = mcp_header(&home().join(".config/google-workspace-mcp/auth-header"))?;
    Ok((url, auth))
}

fn classify(category: &str, title: &str, body: &str) -> (String, Vec<String>) {
    let hay = format!("{} {}", title, body).to_lowercase();
    let meeting_words = [
        "call",
        "meeting",
        "demo",
        "prospect",
        "customer",
        "sync",
        "interview",
        "discovery",
        "catch-up",
        "catch up",
    ];
    let is_meeting = meeting_words.iter().any(|word| hay.contains(word));
    let mut tags = vec![category.to_string()];
    if is_meeting {
        tags.push("meeting".to_string());
    }
    let kind = match category {
        "weather" | "news" | "entertainment" | "music" => "ambient",
        "business" | "technology" | "entrepreneurship" | "science" | "education" | "legal"
        | "politics" => {
            if is_meeting {
                "meeting"
            } else {
                "idea"
            }
        }
        "personal" | "family" | "social" | "health" | "romantic" => {
            if is_meeting {
                "meeting"
            } else {
                "note"
            }
        }
        "other" => "note",
        _ => {
            if is_meeting {
                "meeting"
            } else {
                "note"
            }
        }
    };
    if kind == "idea" {
        tags.push("idea".to_string());
    }
    if kind == "meeting" {
        tags.push("meeting".to_string());
    }
    (kind.to_string(), tags)
}

fn destination(kind: &str) -> &'static str {
    match kind {
        "idea" => "notes",
        "meeting" => "calendar",
        "task" => "tasks",
        "memory" => "notes",
        "ambient" => "none",
        _ => "notes",
    }
}

fn item_id(source: &str, source_id: &str) -> String {
    format!("triage/{source}:{source_id}")
}

fn title_from_memory(content: &str) -> String {
    let line = content
        .lines()
        .find(|line| !line.trim().is_empty())
        .unwrap_or("Memory");
    let mut title: String = line.chars().take(80).collect();
    if title.len() < line.len() {
        title.push('…');
    }
    title
}

fn card_items(card: &Value) -> Vec<Item> {
    let id = card
        .get("id")
        .or_else(|| card.get("conversation_id"))
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let structured = card.get("structured").cloned().unwrap_or_else(|| json!({}));
    let category = structured
        .get("category")
        .and_then(Value::as_str)
        .unwrap_or("other");
    let title = structured
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Untitled conversation");
    let body = structured
        .get("overview")
        .and_then(Value::as_str)
        .unwrap_or("");
    let (kind, tags) = classify(category, title, body);
    let date = card
        .get("started_at")
        .or_else(|| card.get("created_at"))
        .and_then(Value::as_str)
        .map(|s| s.chars().take(10).collect::<String>());
    let source_id = id.to_string();
    let item = Item {
        id: item_id("omi-mcp", &source_id),
        source: "omi-mcp".into(),
        source_id: source_id.clone(),
        capture_id: Some(source_id.clone()),
        kind,
        tags,
        title: title.to_string(),
        body: body.to_string(),
        destination: destination("idea").into(),
        decision: "undecided".into(),
        status: "inbox".into(),
        created_at: now_iso(),
        updated_at: now_iso(),
        source_date: date.clone(),
        due_at: None,
        embedding_model: EMBED_MODEL.into(),
        embedding: Vec::new(),
        embedding_status: "pending".into(),
        aliases: Vec::new(),
        evidence: vec![Evidence {
            kind: "omi-conversation".into(),
            id: source_id,
            title: title.to_string(),
            date: date.clone(),
            score: 1.0,
        }],
        reality: Vec::new(),
        reality_state: "unknown".into(),
        note_path: None,
    };
    // destination() above is fixed for idea; set from kind.
    vec![Item {
        destination: destination(&item.kind).into(),
        ..item
    }]
}

fn action_items(action: &Value) -> Vec<Item> {
    let id = action
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let title = action
        .get("description")
        .and_then(Value::as_str)
        .unwrap_or("Untitled task");
    let due = action
        .get("due_at")
        .and_then(Value::as_str)
        .map(str::to_string);
    let date = action
        .get("created_at")
        .and_then(Value::as_str)
        .map(|s| s.chars().take(10).collect::<String>());
    let item = Item {
        id: item_id("omi-mcp-action", id),
        source: "omi-mcp-action".into(),
        source_id: id.to_string(),
        capture_id: action
            .get("conversation_id")
            .and_then(Value::as_str)
            .map(str::to_string),
        kind: "task".into(),
        tags: vec!["task".into(), "omi-action".into()],
        title: title.to_string(),
        body: String::new(),
        destination: "tasks".into(),
        decision: "undecided".into(),
        status: "inbox".into(),
        created_at: now_iso(),
        updated_at: now_iso(),
        source_date: date,
        due_at: due,
        embedding_model: EMBED_MODEL.into(),
        embedding: Vec::new(),
        embedding_status: "pending".into(),
        aliases: Vec::new(),
        evidence: vec![Evidence {
            kind: "omi-action".into(),
            id: id.into(),
            title: title.into(),
            date: None,
            score: 1.0,
        }],
        reality: Vec::new(),
        reality_state: "unknown".into(),
        note_path: None,
    };
    vec![item]
}

fn memory_items(memory: &Value) -> Vec<Item> {
    let id = memory
        .get("id")
        .and_then(Value::as_str)
        .unwrap_or("unknown");
    let content = memory.get("content").and_then(Value::as_str).unwrap_or("");
    let category = memory
        .get("category")
        .and_then(Value::as_str)
        .unwrap_or("memory");
    let date = memory
        .get("created_at")
        .and_then(Value::as_str)
        .map(|s| s.chars().take(10).collect::<String>());
    let item = Item {
        id: item_id("omi-mcp-memory", id),
        source: "omi-mcp-memory".into(),
        source_id: id.to_string(),
        capture_id: memory
            .get("conversation_id")
            .and_then(Value::as_str)
            .map(str::to_string),
        kind: "memory".into(),
        tags: vec!["memory".into(), category.into()],
        title: title_from_memory(content),
        body: content.to_string(),
        destination: "notes".into(),
        decision: "undecided".into(),
        status: "inbox".into(),
        created_at: now_iso(),
        updated_at: now_iso(),
        source_date: date,
        due_at: None,
        embedding_model: EMBED_MODEL.into(),
        embedding: Vec::new(),
        embedding_status: "pending".into(),
        aliases: Vec::new(),
        evidence: vec![Evidence {
            kind: "omi-memory".into(),
            id: id.into(),
            title: title_from_memory(content),
            date: None,
            score: 1.0,
        }],
        reality: Vec::new(),
        reality_state: "unknown".into(),
        note_path: None,
    };
    vec![item]
}

fn embed_item(item: &mut Item) -> Result<()> {
    let text = format!("{}\n\n{}", item.title, item.body);
    let vector = embed_texts(&[text])?.pop().unwrap_or_default();
    item.embedding = vector;
    item.embedding_model =
        std::env::var("SOIL_EMBEDDING_MODEL").unwrap_or_else(|_| EMBED_MODEL.into());
    item.embedding_status = "ready".into();
    Ok(())
}

fn add_item(queue: &mut Queue, mut item: Item, embed: bool) -> Result<String> {
    if let Some(existing) = queue
        .items
        .iter_mut()
        .find(|existing| existing.id == item.id)
    {
        // Exact source identity: refresh content, keep the human decision.
        existing.title = item.title;
        existing.body = item.body;
        existing.updated_at = now_iso();
        if existing.embedding_status != "ready" && embed {
            embed_item(existing)?;
        }
        return Ok("updated".into());
    }
    if embed {
        if let Err(error) = embed_item(&mut item) {
            eprintln!("embedding pending for {}: {error:#}", item.id);
            item.embedding_status = "pending".into();
        }
    }
    let mut duplicate: Option<usize> = None;
    if !item.embedding.is_empty() {
        let mut best = (0.0_f32, None);
        for (index, existing) in queue.items.iter().enumerate() {
            if existing.kind != item.kind || existing.embedding.is_empty() {
                continue;
            }
            let score = cosine(&item.embedding, &existing.embedding);
            if score > best.0 {
                best = (score, Some(index));
            }
        }
        if best.0 >= DUPLICATE_COSINE {
            duplicate = best.1;
        }
    }
    if let Some(index) = duplicate {
        let existing = &mut queue.items[index];
        existing.aliases.push(source_id(&item));
        existing.updated_at = now_iso();
        append_event(
            &json!({"event":"duplicate","of":existing.id,"source":source_id(&item),"score":DUPLICATE_COSINE}),
        )?;
        return Ok(format!("duplicate:{}", existing.id));
    }
    let id = item.id.clone();
    queue.items.push(item);
    Ok(id)
}

fn ingest_file(queue: &mut Queue, path: &Path, kind: &str, embed: bool) -> Result<usize> {
    let text = fs::read_to_string(path).with_context(|| format!("read {}", path.display()))?;
    let value: Value =
        serde_json::from_str(&text).with_context(|| format!("parse {}", path.display()))?;
    let values: Vec<Value> = match kind {
        "cards" => value
            .as_array()
            .cloned()
            .or_else(|| {
                value
                    .get("conversations")
                    .and_then(Value::as_array)
                    .cloned()
            })
            .unwrap_or_default(),
        "actions" => value
            .get("action_items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        "memories" => value
            .get("memories")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default(),
        _ => Vec::new(),
    };
    let mut changed = 0;
    for value in values {
        let items = match kind {
            "cards" => card_items(&value),
            "actions" => action_items(&value),
            "memories" => memory_items(&value),
            _ => Vec::new(),
        };
        for item in items {
            let id = item.id.clone();
            match add_item(queue, item, embed) {
                Ok(outcome) => {
                    if outcome != "updated" {
                        append_event(
                            &json!({"event":"ingest","kind":kind,"id":id,"outcome":outcome}),
                        )?;
                        changed += 1;
                    }
                }
                Err(error) => eprintln!("ingest {}: {error:#}", id),
            }
        }
    }
    Ok(changed)
}

fn fetch_omi(queue: &mut Queue) -> Result<()> {
    let (url, auth) = omi_mcp()?;
    let mut cards = Vec::new();
    let mut offset = 0u64;
    loop {
        let page = mcp_call(
            &url,
            &auth,
            "get_conversations",
            json!({"limit":100,"offset":offset,"timezone":"America/Los_Angeles"}),
        )?;
        let values = page
            .get("conversations")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let count = values.len();
        cards.extend(values);
        if count < 100 || cards.len() >= 2000 {
            break;
        }
        offset += count as u64;
    }
    let mut changed = 0;
    for card in &cards {
        for item in card_items(card) {
            changed += usize::from(add_item(queue, item, true)?.as_str() != "updated");
        }
    }
    let actions = mcp_call(&url, &auth, "get_action_items", json!({"limit":500}))?;
    for action in actions
        .get("action_items")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default()
    {
        for item in action_items(&action) {
            changed += usize::from(add_item(queue, item, true)?.as_str() != "updated");
        }
    }
    let mut mem_offset = 0u64;
    loop {
        let page = mcp_call(
            &url,
            &auth,
            "get_memories",
            json!({"limit":100,"offset":mem_offset}),
        )?;
        let values = page
            .get("memories")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        let count = values.len();
        for memory in &values {
            for item in memory_items(memory) {
                changed += usize::from(add_item(queue, item, true)?.as_str() != "updated");
            }
        }
        if count < 100
            || !page
                .get("has_more")
                .and_then(Value::as_bool)
                .unwrap_or(false)
        {
            break;
        }
        mem_offset += count as u64;
    }
    eprintln!(
        "fetched {} conversations, {} new queue outcomes",
        cards.len(),
        changed
    );
    Ok(())
}

fn fetch_reality(days: i64) -> Result<Vec<RealityDoc>> {
    let (url, auth) = gws_mcp()?;
    let now = Utc::now();
    let mut docs = Vec::new();

    let search = mcp_call(
        &url,
        &auth,
        "gmail.search",
        json!({
            "query": format!("newer_than:{}d", days),
            "maxResults": 40
        }),
    )?;
    let messages = search
        .get("messages")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    eprintln!("reconcile: {} gmail messages", messages.len());
    for message in messages.iter().take(40) {
        let Some(id) = message.get("id").and_then(Value::as_str) else {
            continue;
        };
        let Ok(value) = mcp_call(
            &url,
            &auth,
            "gmail.get",
            json!({"messageId":id,"format":"metadata"}),
        ) else {
            continue;
        };
        let subject = value.get("subject").and_then(Value::as_str).unwrap_or("");
        let from = value.get("from").and_then(Value::as_str).unwrap_or("");
        let to = value.get("to").and_then(Value::as_str).unwrap_or("");
        let date = value
            .get("date")
            .and_then(Value::as_str)
            .map(str::to_string);
        let snippet = value.get("snippet").and_then(Value::as_str).unwrap_or("");
        let body = value.get("body").and_then(Value::as_str).unwrap_or("");
        docs.push(RealityDoc {
            kind: "email".into(),
            id: id.into(),
            title: subject.into(),
            text: format!(
                "{subject}\n{from}\n{to}\n{snippet}\n{}",
                body.chars().take(1200).collect::<String>()
            ),
            date,
            embedding: Vec::new(),
        });
    }

    let calendars = mcp_call(&url, &auth, "calendar.list", json!({}))?;
    let calendars = calendars.as_array().cloned().unwrap_or_default();
    let time_min = (now - Duration::days(days)).to_rfc3339();
    let time_max = (now + Duration::days(90)).to_rfc3339();
    for calendar in calendars {
        let Some(calendar_id) = calendar.get("id").and_then(Value::as_str) else {
            continue;
        };
        let Ok(events) = mcp_call(
            &url,
            &auth,
            "calendar.listEvents",
            json!({
                "calendarId": calendar_id,
                "timeMin": time_min,
                "timeMax": time_max,
                "maxResults": 250
            }),
        ) else {
            continue;
        };
        let values = events
            .as_array()
            .cloned()
            .or_else(|| events.get("events").and_then(Value::as_array).cloned())
            .unwrap_or_default();
        for event in values {
            let id = event.get("id").and_then(Value::as_str).unwrap_or("unknown");
            let summary = event
                .get("summary")
                .and_then(Value::as_str)
                .unwrap_or("(untitled event)");
            let description = event
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            let start = event
                .get("start")
                .and_then(|v| v.get("dateTime").or_else(|| v.get("date")))
                .and_then(Value::as_str)
                .unwrap_or("");
            docs.push(RealityDoc {
                kind: "calendar".into(),
                id: id.into(),
                title: summary.into(),
                text: format!("{summary}\n{description}\n{start}"),
                date: Some(start.into()),
                embedding: Vec::new(),
            });
        }
    }
    eprintln!(
        "reconcile: {} calendar events",
        docs.iter().filter(|d| d.kind == "calendar").count()
    );

    let cache_path = triage_home().join("reality.json");
    let cached: BTreeMap<(String, String), RealityDoc> = fs::read_to_string(&cache_path)
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<RealityDoc>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .map(|doc| ((doc.kind.clone(), doc.id.clone()), doc))
        .collect();
    for doc in docs.iter_mut() {
        if let Some(old) = cached.get(&(doc.kind.clone(), doc.id.clone())) {
            if old.text == doc.text {
                doc.embedding = old.embedding.clone();
            }
        }
    }
    let missing: Vec<usize> = docs
        .iter()
        .enumerate()
        .filter(|(_, doc)| doc.embedding.is_empty())
        .map(|(index, _)| index)
        .collect();
    if !missing.is_empty() {
        let texts: Vec<String> = missing
            .iter()
            .map(|index| format!("{}\n\n{}", docs[*index].title, docs[*index].text))
            .collect();
        match embed_texts(&texts) {
            Ok(vectors) => {
                for (index, vector) in missing.into_iter().zip(vectors) {
                    docs[index].embedding = vector;
                }
            }
            Err(error) => {
                eprintln!("reality embeddings unavailable; using lexical/title evidence: {error:#}")
            }
        }
    }
    fs::create_dir_all(triage_home())?;
    fs::write(
        triage_home().join("reality.json"),
        serde_json::to_vec(&docs)?,
    )?;
    Ok(docs)
}

fn reconcile(queue: &mut Queue, docs: &[RealityDoc]) -> Result<usize> {
    let now = Utc::now();
    let mut touched = 0;
    let mut df: BTreeMap<String, usize> = BTreeMap::new();
    for doc in docs {
        for token in words(&doc.title) {
            *df.entry(token).or_default() += 1;
        }
    }
    for item in &mut queue.items {
        if item.embedding.is_empty() {
            continue;
        }
        let mut matches: Vec<Evidence> = Vec::new();
        for doc in docs {
            if doc.embedding.is_empty() || is_noise_doc(doc) {
                continue;
            }
            let semantic = cosine(&item.embedding, &doc.embedding);
            let lexical = lexical_overlap(
                &format!("{} {}", item.title, item.body),
                &format!("{} {}", doc.title, doc.text),
            );
            let (title_score, shared) = distinctive_title_score(&item.title, &doc.title, &df);
            let score = semantic.max(lexical).max(title_score);
            let email_ok = doc.kind != "email" || shared >= 2;
            let strong_title = title_score >= 0.65 && shared >= 1 && email_ok;
            let strong_semantic = semantic >= 0.68 && lexical >= 0.15 && email_ok;
            let strict_secondary = !matches!(item.kind.as_str(), "idea" | "note" | "memory")
                || shared >= 2
                || semantic >= 0.72;
            if (strong_title || strong_semantic) && strict_secondary && score >= REALITY_COSINE {
                matches.push(Evidence {
                    kind: doc.kind.clone(),
                    id: doc.id.clone(),
                    title: doc.title.clone(),
                    date: doc.date.clone(),
                    score,
                });
            }
        }
        matches.sort_by(|a, b| {
            b.score
                .partial_cmp(&a.score)
                .unwrap_or(std::cmp::Ordering::Equal)
        });
        matches.truncate(5);
        item.reality = matches;
        item.reality_state = if item.reality.is_empty() {
            "unknown".into()
        } else if item.reality.iter().any(|m| {
            m.kind == "calendar"
                && m.date
                    .as_deref()
                    .is_some_and(|d| d > now.to_rfc3339().as_str())
        }) {
            "scheduled".into()
        } else if item.reality.iter().any(|m| m.kind == "calendar") {
            "past".into()
        } else {
            "seen".into()
        };
        item.updated_at = now_iso();
        touched += 1;
    }
    Ok(touched)
}

fn item_markdown(item: &Item) -> String {
    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("id: {}\n", item.id));
    out.push_str(&format!("source: {}\n", item.source));
    out.push_str(&format!("source_id: {}\n", item.source_id));
    out.push_str(&format!("kind: {}\n", item.kind));
    out.push_str(&format!("destination: {}\n", item.destination));
    out.push_str(&format!("decision: {}\n", item.decision));
    out.push_str(&format!("status: {}\n", item.status));
    out.push_str(&format!("reality_state: {}\n", item.reality_state));
    out.push_str(&format!("created_at: {}\n", item.created_at));
    out.push_str(&format!("updated_at: {}\n", item.updated_at));
    if let Some(date) = &item.source_date {
        out.push_str(&format!("source_date: {}\n", date));
    }
    if let Some(due) = &item.due_at {
        out.push_str(&format!("due_at: {}\n", due));
    }
    if !item.tags.is_empty() {
        out.push_str(&format!("tags: [{}]\n", item.tags.join(", ")));
    }
    out.push_str("---\n\n");
    out.push_str(&format!("# {}\n\n", item.title));
    if let Some(path) = source_path(item) {
        out.push_str(&format!("Source: `{}`\n\n", path));
    }
    if !item.body.trim().is_empty() {
        out.push_str(item.body.trim());
        out.push_str("\n\n");
    }
    out.push_str("## Decision\n\n");
    for choice in ["yes", "defer", "no"] {
        let mark = if item.decision == choice { "x" } else { " " };
        out.push_str(&format!("- [{}] {}\n", mark, choice));
    }
    out.push_str(
        "\nSet the frontmatter `decision:` field or run `omi-triage decide <id> yes|defer|no`.\n\n",
    );
    if !item.reality.is_empty() {
        out.push_str("## Reality check\n\n");
        for reality in &item.reality {
            out.push_str(&format!(
                "- **{}** {} — {} ({:.2})\n",
                reality.kind,
                reality.title,
                reality.date.as_deref().unwrap_or("unknown date"),
                reality.score
            ));
        }
        out.push('\n');
    }
    if item.aliases.len() > 1 {
        out.push_str("## Also captured from\n\n");
        for alias in item.aliases.iter().skip(1) {
            out.push_str(&format!("- `{}`\n", alias));
        }
        out.push('\n');
    }
    out
}

fn render(queue: &Queue) -> Result<()> {
    let root = vault_path().join("Triage");
    let items_dir = root.join("Items");
    fs::create_dir_all(&items_dir)?;
    let mut index = String::new();
    index.push_str("# Triage Inbox\n\n");
    index.push_str(&format!(
        "Generated: {}  \nQueue: `{}`\n\n",
        now_iso(),
        queue_path().display()
    ));
    index.push_str("Mark a note `decision: yes`, `defer`, or `no`. The queue is authoritative; this page is a projection.\n\n");
    let sections = [
        ("idea", "Ideas"),
        ("meeting", "Meetings"),
        ("task", "Tasks"),
        ("note", "Notes"),
        ("memory", "Memories"),
    ];
    for (kind, label) in sections {
        let mut items: Vec<&Item> = queue
            .items
            .iter()
            .filter(|item| item.kind == kind && item.decision == "undecided")
            .collect();
        items.sort_by(|a, b| {
            b.source_date
                .cmp(&a.source_date)
                .then_with(|| a.title.cmp(&b.title))
        });
        index.push_str(&format!("## {}\n\n", label));
        if items.is_empty() {
            index.push_str("_Nothing undecided._\n\n");
            continue;
        }
        for item in items {
            let file = format!("Triage/Items/{}.md", item_slug(item));
            let reality = if item.reality_state == "unknown" {
                String::new()
            } else {
                format!(" · {}", item.reality_state)
            };
            index.push_str(&format!(
                "- [ ] [[{}|{}]] — {}{}\n",
                file,
                item.title,
                item.source_date.as_deref().unwrap_or("undated"),
                reality
            ));
        }
        index.push('\n');
    }
    let decided = queue
        .items
        .iter()
        .filter(|item| item.decision != "undecided")
        .count();
    index.push_str(&format!(
        "---\n\n{} undecided · {} decided · {} total\n",
        queue
            .items
            .iter()
            .filter(|i| i.decision == "undecided")
            .count(),
        decided,
        queue.items.len()
    ));
    fs::write(root.join("Inbox.md"), index)?;
    for item in &queue.items {
        fs::write(
            items_dir.join(format!("{}.md", item_slug(item))),
            item_markdown(item),
        )?;
    }
    Ok(())
}

fn sync_decisions(queue: &mut Queue) -> Result<usize> {
    let root = vault_path().join("Triage/Items");
    if !root.is_dir() {
        return Ok(0);
    }
    let mut changed = 0;
    for entry in fs::read_dir(root)? {
        let path = entry?.path();
        if path.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let text = fs::read_to_string(&path)?;
        let Some(rest) = text.strip_prefix("---\n") else {
            continue;
        };
        let Some(end) = rest.find("\n---") else {
            continue;
        };
        let front = &rest[..end];
        let mut id = None;
        let mut decision = None;
        for line in front.lines() {
            if let Some(value) = line.strip_prefix("id: ") {
                id = Some(value.trim());
            }
            if let Some(value) = line.strip_prefix("decision: ") {
                decision = Some(value.trim());
            }
        }
        let (Some(id), Some(decision)) = (id, decision) else {
            continue;
        };
        if !["yes", "defer", "no", "undecided"].contains(&decision) {
            continue;
        }
        if let Some(item) = queue.items.iter_mut().find(|item| item.id == id) {
            if item.decision != decision {
                item.decision = decision.into();
                if decision == "no" {
                    item.status = "rejected".into();
                } else if decision == "yes" {
                    item.status = "accepted".into();
                } else if decision == "defer" {
                    item.status = "deferred".into();
                }
                item.updated_at = now_iso();
                changed += 1;
            }
        }
    }
    Ok(changed)
}

fn print_item(item: &Item) {
    println!(
        "{}\t{}\t{}\t{}\t{}",
        item.decision,
        item.kind,
        item.title,
        item.source_date.as_deref().unwrap_or(""),
        item.id
    );
}

fn cmd_ingest(args: &[String]) -> Result<()> {
    let mut queue = load_queue()?;
    let mut embed = true;
    let mut cards = None;
    let mut actions = None;
    let mut memories = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--cards" => {
                i += 1;
                cards = args.get(i).map(PathBuf::from);
            }
            "--actions" => {
                i += 1;
                actions = args.get(i).map(PathBuf::from);
            }
            "--memories" => {
                i += 1;
                memories = args.get(i).map(PathBuf::from);
            }
            "--no-embed" => embed = false,
            other => bail!("unknown ingest option {other}"),
        }
        i += 1;
    }
    let mut total = 0;
    for (path, kind) in [
        (cards, "cards"),
        (actions, "actions"),
        (memories, "memories"),
    ] {
        if let Some(path) = path {
            total += ingest_file(&mut queue, &path, kind, embed)?;
        }
    }
    save_queue(&mut queue)?;
    render(&queue)?;
    eprintln!("ingest: {total} new items, {} total", queue.items.len());
    Ok(())
}

fn cmd_fetch() -> Result<()> {
    let mut queue = load_queue()?;
    fetch_omi(&mut queue)?;
    save_queue(&mut queue)?;
    render(&queue)?;
    eprintln!("fetch: {} total items", queue.items.len());
    Ok(())
}

fn cmd_reindex() -> Result<()> {
    let mut queue = load_queue()?;
    let mut pending: Vec<usize> = queue
        .items
        .iter()
        .enumerate()
        .filter(|(_, item)| item.embedding_status != "ready" || item.embedding.is_empty())
        .map(|(index, _)| index)
        .collect();
    let mut done = 0;
    while !pending.is_empty() {
        let batch: Vec<usize> = pending.drain(..pending.len().min(EMBED_BATCH)).collect();
        let texts: Vec<String> = batch
            .iter()
            .map(|index| {
                format!(
                    "{}\n\n{}",
                    queue.items[*index].title, queue.items[*index].body
                )
            })
            .collect();
        match embed_texts(&texts) {
            Ok(vectors) => {
                for (index, vector) in batch.into_iter().zip(vectors) {
                    queue.items[index].embedding = vector;
                    queue.items[index].embedding_status = "ready".into();
                    queue.items[index].updated_at = now_iso();
                    done += 1;
                }
            }
            Err(error) => {
                eprintln!("reindex batch failed: {error:#}");
                break;
            }
        }
    }
    save_queue(&mut queue)?;
    eprintln!("reindex: {done} embedded, {} total", queue.items.len());
    Ok(())
}

fn gmail_targeted(queue: &mut Queue) -> Result<usize> {
    let (url, auth) = gws_mcp()?;
    let mut touched = 0;
    for item in queue
        .items
        .iter_mut()
        .filter(|item| matches!(item.kind.as_str(), "task" | "meeting"))
    {
        if !item.reality.is_empty() {
            continue;
        }
        let terms: Vec<String> = words(&item.title)
            .into_iter()
            .filter(|word| word.len() >= 5)
            .filter(|word| {
                ![
                    "prepare",
                    "remember",
                    "investigate",
                    "behavior",
                    "double",
                    "click",
                    "button",
                    "tuesday",
                    "article",
                    "demo",
                    "meeting",
                    "discussion",
                    "conversation",
                    "strategy",
                    "manufacturing",
                    "avery",
                    "heads",
                    "head",
                    "home",
                    "feed",
                    "meet",
                    "cat",
                ]
                .contains(&word.as_str())
            })
            .take(3)
            .collect();
        let mut query_terms = terms;
        if item.title.to_lowercase().contains("article") {
            query_terms.insert(0, "article".into());
        }
        if query_terms.is_empty() {
            continue;
        }
        let query = format!("{} newer_than:180d", query_terms.join(" "));
        let Ok(search) = mcp_call(
            &url,
            &auth,
            "gmail.search",
            json!({"query":query,"maxResults":3}),
        ) else {
            continue;
        };
        let ids = search
            .get("messages")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        for message in ids.iter().take(3) {
            let Some(id) = message.get("id").and_then(Value::as_str) else {
                continue;
            };
            let Ok(value) = mcp_call(
                &url,
                &auth,
                "gmail.get",
                json!({"messageId":id,"format":"metadata"}),
            ) else {
                continue;
            };
            let subject = value.get("subject").and_then(Value::as_str).unwrap_or("");
            let lower = subject.to_lowercase();
            if !query_terms.iter().any(|term| lower.contains(term.as_str())) {
                continue;
            }
            item.reality.push(Evidence {
                kind: "email".into(),
                id: id.into(),
                title: subject.into(),
                date: value
                    .get("date")
                    .and_then(Value::as_str)
                    .map(str::to_string),
                score: 0.82,
            });
            item.reality_state = "seen".into();
            item.updated_at = now_iso();
            touched += 1;
            break;
        }
    }
    Ok(touched)
}

fn cmd_reconcile(args: &[String]) -> Result<()> {
    let mut days = 45;
    let mut i = 0;
    while i < args.len() {
        if args[i] == "--days" {
            i += 1;
            days = args.get(i).and_then(|v| v.parse().ok()).unwrap_or(45);
        }
        i += 1;
    }
    let docs = fetch_reality(days)?;
    let mut queue = load_queue()?;
    let touched = reconcile(&mut queue, &docs)?;
    let targeted = gmail_targeted(&mut queue)?;
    save_queue(&mut queue)?;
    render(&queue)?;
    eprintln!(
        "reconcile: {touched} items checked against {} email/calendar records; {targeted} targeted matches",
        docs.len()
    );
    Ok(())
}

fn cmd_list(args: &[String]) -> Result<()> {
    let queue = load_queue()?;
    let mut kind = None;
    let mut decision = None;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--kind" => {
                i += 1;
                kind = args.get(i).map(String::as_str);
            }
            "--decision" => {
                i += 1;
                decision = args.get(i).map(String::as_str);
            }
            _ => {}
        }
        i += 1;
    }
    for item in &queue.items {
        if kind.is_some_and(|k| item.kind != k) {
            continue;
        }
        if decision.is_some_and(|d| item.decision != d) {
            continue;
        }
        print_item(item);
    }
    Ok(())
}

fn cmd_decide(args: &[String]) -> Result<()> {
    let id = args.first().ok_or_else(|| anyhow!("decide needs an id"))?;
    let decision = args
        .get(1)
        .ok_or_else(|| anyhow!("decide needs yes|defer|no"))?;
    if !["yes", "defer", "no", "undecided"].contains(&decision.as_str()) {
        bail!("decision must be yes, defer, no, or undecided");
    }
    let mut queue = load_queue()?;
    let item = queue
        .items
        .iter_mut()
        .find(|item| &item.id == id)
        .ok_or_else(|| anyhow!("unknown item {id}"))?;
    item.decision = decision.clone();
    item.status = match decision.as_str() {
        "yes" => "accepted",
        "defer" => "deferred",
        "no" => "rejected",
        _ => "inbox",
    }
    .into();
    item.updated_at = now_iso();
    save_queue(&mut queue)?;
    render(&queue)?;
    println!("{} -> {}", id, decision);
    Ok(())
}

fn cmd_search(args: &[String]) -> Result<()> {
    let query = args.join(" ");
    if query.trim().is_empty() {
        bail!("search needs a query");
    }
    let query_vector = embed_texts(&[query.clone()])?.pop().unwrap_or_default();
    let queue = load_queue()?;
    let mut ranked: Vec<(f32, &Item)> = queue
        .items
        .iter()
        .filter(|item| !item.embedding.is_empty())
        .map(|item| (cosine(&query_vector, &item.embedding), item))
        .collect();
    ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    for (score, item) in ranked.into_iter().take(20) {
        println!(
            "{score:.3}\t{decision}\t{kind}\t{title}\t{date}\t{id}",
            decision = item.decision,
            kind = item.kind,
            title = item.title,
            date = item.source_date.as_deref().unwrap_or(""),
            id = item.id
        );
    }
    Ok(())
}

fn cmd_sync() -> Result<()> {
    let mut queue = load_queue()?;
    let changed = sync_decisions(&mut queue)?;
    save_queue(&mut queue)?;
    render(&queue)?;
    eprintln!("sync: {changed} decisions imported from Obsidian");
    Ok(())
}

fn cmd_all() -> Result<()> {
    let mut queue = load_queue()?;
    fetch_omi(&mut queue)?;
    let docs = fetch_reality(45)?;
    let touched = reconcile(&mut queue, &docs)?;
    let targeted = gmail_targeted(&mut queue)?;
    let decisions = sync_decisions(&mut queue)?;
    save_queue(&mut queue)?;
    render(&queue)?;
    eprintln!(
        "all: {} items, {touched} reconciliation checks, {targeted} targeted email matches, {decisions} Obsidian decisions",
        queue.items.len()
    );
    Ok(())
}

fn cmd_stats() -> Result<()> {
    let queue = load_queue()?;
    let mut by_kind: BTreeMap<String, usize> = BTreeMap::new();
    let mut by_decision: BTreeMap<String, usize> = BTreeMap::new();
    let mut by_reality: BTreeMap<String, usize> = BTreeMap::new();
    let mut pending = 0;
    for item in &queue.items {
        *by_kind.entry(item.kind.clone()).or_default() += 1;
        *by_decision.entry(item.decision.clone()).or_default() += 1;
        *by_reality.entry(item.reality_state.clone()).or_default() += 1;
        if item.embedding_status != "ready" {
            pending += 1;
        }
    }
    println!("items: {}", queue.items.len());
    println!("by kind: {}", serde_json::to_string(&by_kind)?);
    println!("by decision: {}", serde_json::to_string(&by_decision)?);
    println!("by reality: {}", serde_json::to_string(&by_reality)?);
    println!("embedding pending: {pending}");
    Ok(())
}

fn usage() {
    eprintln!(
        "omi-triage 0.1 — durable idea/task/meeting queue\n\n\
usage:\n\
  omi-triage all                           Fetch, reconcile, import decisions, render
  omi-triage fetch                         Pull Omi conversations/actions/memories\n\
  omi-triage ingest --cards F [--actions F] [--memories F] [--no-embed]\n\
  omi-triage reindex                       Embed any items that failed\n\
  omi-triage reconcile [--days N]          Match against Gmail + Calendar via MCP\n\
  omi-triage render                        Project queue into Obsidian\n\
  omi-triage sync                          Import decision: fields from Obsidian\n\
  omi-triage list [--kind K] [--decision D]\n\
  omi-triage decide ID yes|defer|no\n\
  omi-triage search QUERY\n\
  omi-triage stats\n\n\
env:\n\
  TRIAGE_HOME      default ~/.local/share/fungos/triage\n\
  TRIAGE_VAULT     default ~/Library/Mobile Documents/iCloud~md~obsidian/Documents/Obsidian Vault\n\
  OPENCODE_API_KEY embeddings key (or read from ~/.pi/agent/auth.json)\n\
  SOIL_EMBEDDING_URL / SOIL_EMBEDDING_MODEL\n\
  OMI_MCP_URL / GWS_MCP_URL"
    );
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.first().map(String::as_str) {
        Some("all") => cmd_all(),
        Some("fetch") => cmd_fetch(),
        Some("ingest") => cmd_ingest(&args[1..]),
        Some("reindex") => cmd_reindex(),
        Some("reconcile") => cmd_reconcile(&args[1..]),
        Some("render") => load_queue().and_then(|queue| render(&queue)),
        Some("sync") => cmd_sync(),
        Some("list") => cmd_list(&args[1..]),
        Some("decide") => cmd_decide(&args[1..]),
        Some("search") => cmd_search(&args[1..]),
        Some("stats") => cmd_stats(),
        Some("-h" | "--help" | "help") | None => {
            usage();
            return;
        }
        Some(other) => {
            usage();
            Err(anyhow!("unknown command {other}"))
        }
    };
    if let Err(error) = result {
        eprintln!("omi-triage: {error:#}");
        std::process::exit(1);
    }
}
