//! MCP server: lets an AI assistant (Claude, or any MCP client) *prepare* material in the library.
//!
//! Strictly preparation. The tools create and edit The Word (sermons), prayers, slides and
//! announcements, adapt lower-third templates to the church's style and look up scripture text. Nothing
//! here can reach Live, Preview or the schedule: live control stays on the Autopilot link
//! (autopilot.rs), where Altar Studio enforces the operator's safety rules.
//!
//! Transport: MCP "Streamable HTTP" in its plain form (one JSON-RPC message per POST, answered with
//! one JSON body). Off by default. When on, it listens on 127.0.0.1 only, requires a bearer token
//! (kept in this computer's app data, readable by this user only) and rejects requests whose Host or
//! Origin is not local, so a web page cannot talk to it (DNS rebinding).
//!
//! Nothing is overwritten silently: new material is added as new library items, an edit to an
//! existing presentation must name the revision it was based on, and restyled lower thirds are
//! always saved as copies.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::AppState;
use crate::db::now_ms;
use crate::error::{AppError, AppResult};
use crate::library::{self, Resource};

pub const DEFAULT_PORT: u16 = 47821;
const MAX_BODY: usize = 2 * 1024 * 1024;
const PROTOCOLS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];

/* ---------------- Settings and state ---------------- */

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Config {
    enabled: bool,
    port: u16,
    token: String,
}

#[derive(Default)]
pub struct McpState {
    inner: Mutex<Inner>,
}

#[derive(Default)]
struct Inner {
    running: Option<Running>,
    error: Option<String>,
}

struct Running {
    port: u16,
    accept: tauri::async_runtime::JoinHandle<()>,
}

/// What Settings shows.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub enabled: bool,
    pub running: bool,
    pub port: u16,
    pub url: String,
    pub token: String,
    pub error: Option<String>,
    /// This program, for assistants that start a program instead of connecting to an address.
    pub exe: String,
}

fn dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_local_data_dir()?.join("mcp");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn new_token() -> String {
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

fn load_config(app: &AppHandle) -> Config {
    let loaded = dir(app).ok().and_then(|d| fs::read_to_string(d.join("config.json")).ok()).and_then(|t| serde_json::from_str::<Config>(&t).ok());
    loaded.unwrap_or_else(|| Config { enabled: false, port: DEFAULT_PORT, token: new_token() })
}

fn save_config(app: &AppHandle, config: &Config) -> AppResult<()> {
    let path = dir(app)?.join("config.json");
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, serde_json::to_string_pretty(config)?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
    }
    fs::rename(&tmp, &path)?;
    Ok(())
}

fn status(app: &AppHandle) -> McpStatus {
    let config = load_config(app);
    let state = app.state::<McpState>();
    let inner = state.inner.lock().unwrap();
    let port = inner.running.as_ref().map(|r| r.port).unwrap_or(config.port);
    McpStatus {
        enabled: config.enabled,
        running: inner.running.is_some(),
        port,
        url: format!("http://127.0.0.1:{port}/mcp"),
        token: config.token,
        error: inner.error.clone(),
        exe: std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(),
    }
}

/// Start the server if it is switched on (called once at startup).
pub fn autostart(app: &AppHandle) {
    if load_config(app).enabled {
        let _ = start(app);
    }
}

fn start(app: &AppHandle) -> AppResult<()> {
    let config = load_config(app);
    let state = app.state::<McpState>();
    if state.inner.lock().unwrap().running.is_some() {
        return Ok(());
    }
    // Bind here so a taken port is reported at once; the next ports are tried before giving up.
    let mut bound = None;
    for port in config.port..config.port.saturating_add(10) {
        if let Ok(l) = std::net::TcpListener::bind(("127.0.0.1", port)) {
            bound = Some((l, port));
            break;
        }
    }
    let Some((listener, port)) = bound else {
        let msg = format!("Ports {}–{} are all in use", config.port, config.port.saturating_add(9));
        state.inner.lock().unwrap().error = Some(msg.clone());
        return Err(AppError::invalid(msg));
    };
    listener.set_nonblocking(true)?;
    let app2 = app.clone();
    let token = config.token.clone();
    let accept = tauri::async_runtime::spawn(async move {
        let Ok(listener) = TcpListener::from_std(listener) else { return };
        loop {
            let Ok((stream, _)) = listener.accept().await else { continue };
            let app = app2.clone();
            let token = token.clone();
            tauri::async_runtime::spawn(async move {
                let _ = serve(stream, app, port, token).await;
            });
        }
    });
    let mut inner = state.inner.lock().unwrap();
    inner.running = Some(Running { port, accept });
    inner.error = None;
    Ok(())
}

fn stop(app: &AppHandle) {
    let state = app.state::<McpState>();
    let mut inner = state.inner.lock().unwrap();
    if let Some(r) = inner.running.take() {
        r.accept.abort();
    }
}

#[tauri::command]
pub fn mcp_status(app: AppHandle) -> McpStatus {
    status(&app)
}

#[tauri::command]
pub fn mcp_set(app: AppHandle, enabled: bool) -> AppResult<McpStatus> {
    let mut config = load_config(&app);
    config.enabled = enabled;
    save_config(&app, &config)?;
    if enabled {
        let _ = start(&app);
    } else {
        stop(&app);
        app.state::<McpState>().inner.lock().unwrap().error = None;
    }
    Ok(status(&app))
}

/// A new token: every assistant that had the old one is locked out until it is given the new one.
#[tauri::command]
pub fn mcp_new_token(app: AppHandle) -> AppResult<McpStatus> {
    let mut config = load_config(&app);
    config.token = new_token();
    save_config(&app, &config)?;
    if config.enabled {
        stop(&app);
        let _ = start(&app);
    }
    Ok(status(&app))
}

/* ---------------- HTTP ---------------- */

struct Request {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

impl Request {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k.eq_ignore_ascii_case(name)).map(|(_, v)| v.as_str())
    }
}

async fn read_request(stream: &mut TcpStream) -> std::io::Result<Option<Request>> {
    let mut buf = Vec::with_capacity(4096);
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i;
        }
        if buf.len() > 32 * 1024 {
            return Ok(None);
        }
        let mut chunk = [0u8; 4096];
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            return Ok(None);
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let mut first = lines.next().unwrap_or("").split(' ');
    let method = first.next().unwrap_or("").to_string();
    let path = first.next().unwrap_or("").to_string();
    let headers: Vec<(String, String)> =
        lines.filter_map(|l| l.split_once(':').map(|(k, v)| (k.trim().to_string(), v.trim().to_string()))).collect();
    let mut req = Request { method, path, headers, body: Vec::new() };
    let len: usize = req.header("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len > MAX_BODY {
        return Ok(None);
    }
    let mut body = buf[head_end + 4..].to_vec();
    while body.len() < len {
        let mut chunk = [0u8; 8192];
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            return Ok(None);
        }
        body.extend_from_slice(&chunk[..n]);
    }
    body.truncate(len);
    req.body = body;
    Ok(Some(req))
}

async fn respond(stream: &mut TcpStream, status: &str, body: Option<&Value>, extra: &str) -> std::io::Result<()> {
    let text = body.map(|b| b.to_string()).unwrap_or_default();
    let ctype = if body.is_some() { "Content-Type: application/json\r\n" } else { "" };
    let head = format!("HTTP/1.1 {status}\r\n{ctype}{extra}Content-Length: {}\r\nConnection: close\r\n\r\n", text.len());
    stream.write_all(head.as_bytes()).await?;
    stream.write_all(text.as_bytes()).await?;
    stream.shutdown().await
}

/// A host that is this computer, with or without the port.
fn local_host(host: &str) -> bool {
    let h = host.rsplit_once(':').filter(|(_, p)| p.chars().all(|c| c.is_ascii_digit())).map(|(h, _)| h).unwrap_or(host);
    matches!(h, "127.0.0.1" | "localhost" | "[::1]")
}

async fn serve(mut stream: TcpStream, app: AppHandle, port: u16, token: String) -> std::io::Result<()> {
    let _ = port;
    let Some(req) = read_request(&mut stream).await? else {
        return respond(&mut stream, "400 Bad Request", None, "").await;
    };
    // A web page in the user's browser must not be able to use this (DNS rebinding, cross-site).
    if !req.header("host").map(local_host).unwrap_or(false) {
        return respond(&mut stream, "403 Forbidden", None, "").await;
    }
    if let Some(origin) = req.header("origin") {
        let host = origin.split("://").nth(1).unwrap_or("");
        if !local_host(host) {
            return respond(&mut stream, "403 Forbidden", None, "").await;
        }
    }
    let path = req.path.split('?').next().unwrap_or("");
    if path != "/mcp" {
        return respond(&mut stream, "404 Not Found", None, "").await;
    }
    let supplied = req.header("authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    if !constant_eq(supplied.as_bytes(), token.as_bytes()) {
        return respond(&mut stream, "401 Unauthorized", None, "WWW-Authenticate: Bearer\r\n").await;
    }
    match req.method.as_str() {
        // No server-initiated messages, and no sessions to end.
        "GET" | "DELETE" => respond(&mut stream, "405 Method Not Allowed", None, "Allow: POST\r\n").await,
        "POST" => {
            let Ok(message) = serde_json::from_slice::<Value>(&req.body) else {
                let err = rpc_error(Value::Null, -32700, "Parse error");
                return respond(&mut stream, "400 Bad Request", Some(&err), "").await;
            };
            let app2 = app.clone();
            let reply = tauri::async_runtime::spawn_blocking(move || handle_message(&app2, message)).await.unwrap_or(None);
            match reply {
                Some(v) => respond(&mut stream, "200 OK", Some(&v), "").await,
                None => respond(&mut stream, "202 Accepted", None, "").await,
            }
        }
        _ => respond(&mut stream, "405 Method Not Allowed", None, "Allow: POST\r\n").await,
    }
}

fn constant_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/* ---------------- JSON-RPC ---------------- */

fn rpc_error(id: Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

fn handle_message(app: &AppHandle, message: Value) -> Option<Value> {
    // Batches (an array) are answered as a batch.
    if let Value::Array(items) = message {
        let replies: Vec<Value> = items.into_iter().filter_map(|m| handle_one(app, m)).collect();
        return if replies.is_empty() { None } else { Some(Value::Array(replies)) };
    }
    handle_one(app, message)
}

fn handle_one(app: &AppHandle, message: Value) -> Option<Value> {
    let id = message.get("id").cloned();
    let method = message.get("method").and_then(|m| m.as_str()).unwrap_or("");
    let params = message.get("params").cloned().unwrap_or(Value::Null);
    // Notifications and responses carry no id (or no method): nothing to answer.
    let id = id?;
    if method.is_empty() {
        return None;
    }
    let result = match method {
        "initialize" => {
            let wanted = params.get("protocolVersion").and_then(|v| v.as_str()).unwrap_or("");
            let version = PROTOCOLS.iter().find(|p| **p == wanted).unwrap_or(&PROTOCOLS[0]);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": { "listChanged": false } },
                "serverInfo": { "name": "altar-studio", "title": "Altar Studio", "version": env!("CARGO_PKG_VERSION") },
                "instructions": INSTRUCTIONS,
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tool_definitions() })),
        "tools/call" => {
            let name = params.get("name").and_then(|n| n.as_str()).unwrap_or("").to_string();
            let args = params.get("arguments").cloned().unwrap_or(json!({}));
            // A failing tool is reported inside the result, so the assistant can read it and adjust.
            Ok(match call_tool(app, &name, args) {
                Ok(v) => json!({ "content": [{ "type": "text", "text": serde_json::to_string_pretty(&v).unwrap_or_default() }], "isError": false }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e.to_string() }], "isError": true }),
            })
        }
        _ => Err((-32601, "Method not found")),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err((code, msg)) => rpc_error(id, code, msg),
    })
}

const INSTRUCTIONS: &str = "Altar Studio prepares church services. These tools prepare material in the library: \
The Word (sermon slides), prayers, slides, announcements, songs and hymns, themes and lower-third designs. They cannot present anything: \
nothing here goes Live or changes the schedule; the operator does that. \
Look up scripture with bible_passage or search_bible and quote it exactly rather than from memory; for a scripture slide give a \"passage\" and the text is filled in from the Bible. \
Call church_style first to match the church's themes and name. New material is added beside what exists; \
to change a presentation you must give the revision you read it at.";

/* ---------------- Tools ---------------- */

fn tool_definitions() -> Value {
    let slide = json!({
        "type": "object",
        "properties": {
            "kind": { "type": "string", "enum": ["title", "point", "prayer", "scripture", "free"], "description": "title: the sermon's title slide; point: a main point; scripture: a passage; prayer: a prayer line; free: anything else" },
            "heading": { "type": "string" },
            "body": { "type": "string", "description": "The text on the slide. Keep it short enough to read from the back of the room." },
            "reference": { "type": "string", "description": "A scripture reference such as \"John 3:16-17\"" },
            "scripture": { "type": "string", "description": "Passage text shown after the body" },
            "notes": { "type": "string", "description": "Private notes for the operator; never projected" },
            "passage": { "type": "object", "description": "A scripture slide filled from the Bible, word for word (use this instead of typing verses)", "properties": {
                "translation": { "type": "string" }, "book": { "type": "string", "description": "Book id, e.g. JHN" },
                "chapter": { "type": "integer" }, "start": { "type": "integer" }, "end": { "type": "integer" },
                "verseNumbers": { "type": "boolean", "description": "Put verse numbers in the text" }
            }, "required": ["book", "chapter", "start"] }
        }
    });
    let layout_mode = json!({ "type": "string", "enum": ["full", "lowerthird"], "description": "full: each slide fills the screen; lowerthird: its text in a band at the bottom" });
    json!([
        {
            "name": "church_style",
            "description": "The church's name and its themes (colours, fonts, what each applies to), the default translation and the number of items in the library. Call this first to match the church's style.",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "list_resources",
            "description": "List library items without their content: id, title, subtitle, revision. Kinds: song, presentation (The Word, prayers, slides, announcements), theme, lowerthird, breaker, deck.",
            "inputSchema": { "type": "object", "properties": {
                "kind": { "type": "string", "enum": ["song", "presentation", "theme", "lowerthird", "breaker", "deck"] },
                "query": { "type": "string", "description": "Search words" },
                "limit": { "type": "integer", "minimum": 1, "maximum": 200 }
            } }
        },
        {
            "name": "get_resource",
            "description": "One library item with its full content.",
            "inputSchema": { "type": "object", "properties": { "id": { "type": "string" } }, "required": ["id"] }
        },
        {
            "name": "list_bibles",
            "description": "Installed Bible translations and their book ids (three letters, e.g. JHN).",
            "inputSchema": { "type": "object", "properties": {} }
        },
        {
            "name": "bible_passage",
            "description": "The exact text of a passage from an installed translation. Use this to quote scripture.",
            "inputSchema": { "type": "object", "properties": {
                "translation": { "type": "string", "description": "A translation id from list_bibles; omit for the default" },
                "book": { "type": "string", "description": "Book id, e.g. JHN, PSA, 1CO (see list_bibles)" },
                "chapter": { "type": "integer", "minimum": 1 },
                "start": { "type": "integer", "minimum": 1 },
                "end": { "type": "integer", "minimum": 1 }
            }, "required": ["book", "chapter", "start", "end"] }
        },
        {
            "name": "create_presentation",
            "description": "Add a new presentation to the library. For a sermon use subtype \"sermon\" (it shows as The Word). Returns its id and revision. It is not added to any service.",
            "inputSchema": { "type": "object", "properties": {
                "subtype": { "type": "string", "enum": ["sermon", "prayer", "slides", "announcement"] },
                "title": { "type": "string" },
                "slides": { "type": "array", "items": slide, "minItems": 1 },
                "themeId": { "type": "string", "description": "A theme id from church_style; omit for the default" },
                "layoutMode": layout_mode.clone(),
                "notes": { "type": "string" }
            }, "required": ["subtype", "title", "slides"] }
        },
        {
            "name": "update_presentation",
            "description": "Change an existing presentation: its title and/or all of its slides (the slides you give replace the old ones; slides with the same id keep their formatting). Read it with get_resource first and pass its revision.",
            "inputSchema": { "type": "object", "properties": {
                "id": { "type": "string" },
                "expectedRevision": { "type": "integer", "description": "The revision you read; the change is refused if it has changed since" },
                "title": { "type": "string" },
                "themeId": { "type": "string" },
                "layoutMode": layout_mode,
                "slides": { "type": "array", "items": { "type": "object", "properties": {
                    "id": { "type": "string", "description": "An existing slide's id, to keep its formatting" },
                    "kind": slide["properties"]["kind"], "heading": { "type": "string" }, "body": { "type": "string" },
                    "reference": { "type": "string" }, "scripture": { "type": "string" }, "notes": { "type": "string" },
                    "passage": slide["properties"]["passage"]
                } } }
            }, "required": ["id", "expectedRevision"] }
        },
        {
            "name": "restyle_lower_third",
            "description": "Save a copy of a lower-third design in the church's style. The original is never changed. Replace colours (hex) everywhere they are used, set one font on all its text, and set its field values (names, titles).",
            "inputSchema": { "type": "object", "properties": {
                "sourceId": { "type": "string", "description": "A lowerthird id from list_resources" },
                "title": { "type": "string", "description": "Name of the copy" },
                "replaceColors": { "type": "array", "items": { "type": "object", "properties": {
                    "from": { "type": "string", "description": "Hex colour in the design, e.g. #1d4ed8" },
                    "to": { "type": "string", "description": "Hex colour to use instead" }
                }, "required": ["from", "to"] } },
                "fontFamily": { "type": "string" },
                "fields": { "type": "array", "items": { "type": "object", "properties": {
                    "key": { "type": "string" }, "value": { "type": "string" }
                }, "required": ["key", "value"] } }
            }, "required": ["sourceId", "title"] }
        },
        {
            "name": "search_bible",
            "description": "Find verses by words in an installed translation, for when you know what a verse says but not where it is.",
            "inputSchema": { "type": "object", "properties": {
                "translation": { "type": "string", "description": "A translation id from list_bibles; omit for the default" },
                "query": { "type": "string" },
                "limit": { "type": "integer", "minimum": 1, "maximum": 50 }
            }, "required": ["query"] }
        },
        {
            "name": "create_song",
            "description": "Add a song or hymn to the library. Give each section's lyrics as lines; a line of --- forces a slide break. The arrangement lists the sections in the order they are sung (by label such as \"Verse 1\" or \"Chorus\", repeats allowed); leave it out to sing them in the order given. Only enter lyrics you were given or that are public domain.",
            "inputSchema": song_schema(false)
        },
        {
            "name": "update_song",
            "description": "Change an existing song: any field you give replaces the old one (sections replace all sections). Read it with get_resource first and pass its revision.",
            "inputSchema": song_schema(true)
        },
        {
            "name": "restyle_theme",
            "description": "Save a copy of a theme in the church's colours and font. The original is never changed. Use the copy's id as themeId in create_presentation, update_presentation or create_song.",
            "inputSchema": { "type": "object", "properties": {
                "sourceId": { "type": "string", "description": "A theme id from church_style" },
                "title": { "type": "string" },
                "replaceColors": { "type": "array", "items": { "type": "object", "properties": {
                    "from": { "type": "string" }, "to": { "type": "string" }
                }, "required": ["from", "to"] } },
                "fontFamily": { "type": "string" }
            }, "required": ["sourceId", "title"] }
        },
        {
            "name": "duplicate_resource",
            "description": "Save a copy of a song, presentation, theme or lower third under a new title, to adapt it without touching the original.",
            "inputSchema": { "type": "object", "properties": {
                "id": { "type": "string" }, "title": { "type": "string" }
            }, "required": ["id", "title"] }
        }
    ])
}

fn arg_str<'a>(args: &'a Value, key: &str) -> Option<&'a str> {
    args.get(key).and_then(|v| v.as_str()).map(str::trim).filter(|s| !s.is_empty())
}

fn need_str<'a>(args: &'a Value, key: &str) -> AppResult<&'a str> {
    arg_str(args, key).ok_or_else(|| AppError::invalid(format!("\"{key}\" is required")))
}

fn changed(app: &AppHandle, kind: &str, id: &str) {
    let _ = app.emit("library:changed", json!({ "kind": kind, "id": id }));
}

fn summary(r: &Resource) -> Value {
    json!({ "id": r.id, "kind": r.kind, "title": r.title, "subtitle": r.subtitle, "revision": r.revision, "updatedAt": r.updated_at })
}

fn call_tool(app: &AppHandle, name: &str, args: Value) -> AppResult<Value> {
    let state: State<AppState> = app.state();
    match name {
        "church_style" => {
            let settings = state.workspace()?.get_setting("app")?.unwrap_or(Value::Null);
            let themes = library::library_list(app.state(), Some("theme".into()), None, None, Some(true), None)?;
            let count = library::library_counts(app.state())?;
            Ok(json!({
                "churchName": settings.pointer("/church/name"),
                "defaultTranslation": settings.get("defaultTranslation"),
                "defaultThemes": settings.get("defaultThemes"),
                "themes": themes.iter().map(|t| json!({ "id": t.id, "title": t.title, "appliesTo": t.data.get("appliesTo"), "data": t.data })).collect::<Vec<_>>(),
                "library": count,
            }))
        }
        "list_resources" => {
            let kind = arg_str(&args, "kind").map(String::from);
            let query = arg_str(&args, "query").map(String::from);
            let limit = args.get("limit").and_then(|v| v.as_i64()).unwrap_or(50).clamp(1, 200);
            let list = library::library_list(app.state(), kind, query, None, Some(false), Some(limit))?;
            Ok(json!(list.iter().map(summary).collect::<Vec<_>>()))
        }
        "get_resource" => {
            let r = library::library_get(app.state(), need_str(&args, "id")?.to_string())?;
            Ok(serde_json::to_value(r)?)
        }
        "list_bibles" => {
            let packs = crate::bible::bible_list(app.state())?;
            Ok(json!(packs.iter().map(|p| json!({
                "id": p.id, "name": p.name, "abbreviation": p.abbreviation, "language": p.language,
                "books": p.structure.get("books").and_then(|b| b.as_array()).map(|b| b.iter().map(|x| json!({
                    "id": x.get("id"), "name": x.get("name"), "chapters": x.get("verses").and_then(|v| v.as_array()).map(|v| v.len())
                })).collect::<Vec<_>>()),
            })).collect::<Vec<_>>()))
        }
        "bible_passage" => {
            let translation = match arg_str(&args, "translation") {
                Some(t) => t.to_string(),
                None => state
                    .workspace()?
                    .get_setting("app")?
                    .and_then(|s| s.get("defaultTranslation").and_then(|t| t.as_str()).map(String::from))
                    .ok_or_else(|| AppError::invalid("No default translation is set; pass \"translation\" (see list_bibles)"))?,
            };
            let int = |k: &str| args.get(k).and_then(|v| v.as_i64()).ok_or_else(|| AppError::invalid(format!("\"{k}\" is required")));
            let rows = crate::bible::bible_passage(app.state(), translation.clone(), need_str(&args, "book")?.to_string(), int("chapter")?, int("start")?, int("end")?)?;
            Ok(json!({ "translation": translation, "verses": rows }))
        }
        "create_presentation" => create_presentation(app, &args),
        "update_presentation" => update_presentation(app, &args),
        "restyle_lower_third" => restyle_lower_third(app, &args),
        "search_bible" => search_bible(app, &args),
        "create_song" => save_song(app, &args, None),
        "update_song" => save_song(app, &args, Some(())),
        "restyle_theme" => restyle_theme(app, &args),
        "duplicate_resource" => duplicate_resource(app, &args),
        other => Err(AppError::invalid(format!("Unknown tool \"{other}\""))),
    }
}

fn clean(s: Option<&str>) -> Option<String> {
    s.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

/// A slide as the editor stores it (types.ts: EditableSlide). `old` carries over formatting.
fn build_slide(input: &Value, old: Option<&Value>) -> AppResult<Value> {
    let kind = input.get("kind").and_then(|k| k.as_str()).unwrap_or("point");
    if !["title", "point", "prayer", "scripture", "free"].contains(&kind) {
        return Err(AppError::invalid(format!("Unknown slide kind \"{kind}\"")));
    }
    let mut slide = old.cloned().unwrap_or_else(|| json!({ "id": uuid::Uuid::new_v4().to_string() }));
    let obj = slide.as_object_mut().unwrap();
    obj.insert("kind".into(), json!(kind));
    for key in ["heading", "body", "reference", "scripture", "notes"] {
        match clean(input.get(key).and_then(|v| v.as_str())) {
            Some(v) => obj.insert(key.into(), json!(v)),
            None => obj.remove(key),
        };
    }
    Ok(slide)
}

fn slides_text(slides: &[Value]) -> String {
    slides
        .iter()
        .flat_map(|s| ["heading", "body", "reference", "scripture"].into_iter().filter_map(|k| s.get(k).and_then(|v| v.as_str())))
        .collect::<Vec<_>>()
        .join(" ")
}

fn subtitle_for(subtype: &str, count: usize) -> String {
    let label = match subtype {
        "sermon" => "The Word",
        "prayer" => "Prayer",
        "announcement" => "Announcements",
        _ => "Slides",
    };
    format!("{label} · {count} slide{}", if count == 1 { "" } else { "s" })
}

fn create_presentation(app: &AppHandle, args: &Value) -> AppResult<Value> {
    let subtype = need_str(args, "subtype")?;
    if !["sermon", "prayer", "slides", "announcement"].contains(&subtype) {
        return Err(AppError::invalid("subtype must be sermon, prayer, slides or announcement"));
    }
    let title = need_str(args, "title")?;
    let input = args.get("slides").and_then(|s| s.as_array()).filter(|s| !s.is_empty()).ok_or_else(|| AppError::invalid("\"slides\" needs at least one slide"))?;
    let mut default_tr = None;
    let slides = input.iter().map(|s| build_slide(&resolve_passages(app, s, &mut default_tr)?, None)).collect::<AppResult<Vec<_>>>()?;
    let mut data = json!({ "subtype": subtype, "slides": slides });
    set_layout_mode(&mut data, args)?;
    if let Some(theme) = arg_str(args, "themeId") {
        let t = library::library_get(app.state(), theme.to_string())?;
        if t.kind != "theme" {
            return Err(AppError::invalid("themeId is not a theme"));
        }
        data["themeId"] = json!(theme);
    }
    if let Some(n) = clean(args.get("notes").and_then(|v| v.as_str())) {
        data["notes"] = json!(n);
    }
    let search = format!("{title} {}", slides_text(data["slides"].as_array().unwrap()));
    let saved = library::library_save(
        app.state(),
        Resource {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "presentation".into(),
            title: title.to_string(),
            subtitle: subtitle_for(subtype, slides.len()),
            search_text: search,
            data,
            revision: 0,
            archived: false,
            created_at: 0,
            updated_at: 0,
        },
        None,
    )?;
    changed(app, "presentation", &saved.id);
    Ok(summary(&saved))
}

fn update_presentation(app: &AppHandle, args: &Value) -> AppResult<Value> {
    let id = need_str(args, "id")?;
    let expected = args.get("expectedRevision").and_then(|v| v.as_i64()).ok_or_else(|| AppError::invalid("\"expectedRevision\" is required"))?;
    let mut r = library::library_get(app.state(), id.to_string())?;
    if r.kind != "presentation" {
        return Err(AppError::invalid("That item is not a presentation"));
    }
    if r.revision != expected {
        return Err(AppError::invalid(format!(
            "\"{}\" is at revision {} now, not {expected}: someone changed it. Read it again with get_resource and redo the edit.",
            r.title, r.revision
        )));
    }
    if let Some(t) = arg_str(args, "title") {
        r.title = t.to_string();
    }
    if let Some(input) = args.get("slides").and_then(|s| s.as_array()) {
        if input.is_empty() {
            return Err(AppError::invalid("\"slides\" cannot be empty"));
        }
        let old: Vec<Value> = r.data.get("slides").and_then(|s| s.as_array()).cloned().unwrap_or_default();
        let mut default_tr = None;
        let slides = input
            .iter()
            .map(|s| {
                let s = &resolve_passages(app, s, &mut default_tr)?;
                let prior = s.get("id").and_then(|i| i.as_str()).and_then(|i| old.iter().find(|o| o.get("id").and_then(|x| x.as_str()) == Some(i)));
                build_slide(s, prior)
            })
            .collect::<AppResult<Vec<_>>>()?;
        r.data["slides"] = json!(slides);
    }
    if let Some(t) = arg_str(args, "themeId") {
        check_theme(app, t)?;
        r.data["themeId"] = json!(t);
    }
    set_layout_mode(&mut r.data, args)?;
    let subtype = r.data.get("subtype").and_then(|s| s.as_str()).unwrap_or("slides").to_string();
    let slides = r.data.get("slides").and_then(|s| s.as_array()).cloned().unwrap_or_default();
    r.subtitle = subtitle_for(&subtype, slides.len());
    r.search_text = format!("{} {}", r.title, slides_text(&slides));
    let saved = library::library_save(app.state(), r, Some(expected))?;
    changed(app, "presentation", &saved.id);
    Ok(summary(&saved))
}

/// "full" fills the screen with each slide; "lowerthird" shows its text in a band at the bottom.
fn set_layout_mode(data: &mut Value, args: &Value) -> AppResult<()> {
    if let Some(m) = arg_str(args, "layoutMode") {
        if m != "full" && m != "lowerthird" {
            return Err(AppError::invalid("layoutMode must be full or lowerthird"));
        }
        if !data.get("layout").map(|l| l.is_object()).unwrap_or(false) {
            data["layout"] = json!({});
        }
        data["layout"]["mode"] = json!(m);
    }
    Ok(())
}

fn normalize_hex(s: &str) -> Option<String> {
    let h = s.trim().trim_start_matches('#').to_ascii_lowercase();
    match h.len() {
        3 if h.chars().all(|c| c.is_ascii_hexdigit()) => Some(h.chars().flat_map(|c| [c, c]).collect()),
        6 | 8 if h.chars().all(|c| c.is_ascii_hexdigit()) => Some(h),
        _ => None,
    }
}

/// Walk a design's JSON and swap colours: every string that is exactly one of the `from` colours
/// (compared as hex, so #FFF and #ffffff match); an alpha suffix on the original is kept.
fn swap_colors(v: &mut Value, map: &[(String, String)]) -> usize {
    match v {
        Value::String(s) => {
            if let Some(h) = normalize_hex(s) {
                if let Some((_, to)) = map.iter().find(|(from, _)| from.len() == 6 && h.starts_with(from.as_str()) && (h.len() == 6 || h.len() == 8)) {
                    let alpha = if h.len() == 8 { &h[6..] } else { "" };
                    *s = format!("#{to}{alpha}");
                    return 1;
                }
            }
            0
        }
        Value::Array(a) => a.iter_mut().map(|x| swap_colors(x, map)).sum(),
        Value::Object(o) => o.values_mut().map(|x| swap_colors(x, map)).sum(),
        _ => 0,
    }
}

fn set_font(v: &mut Value, family: &str) -> usize {
    let mut n = 0;
    match v {
        Value::Object(o) => {
            if o.get("type").and_then(|t| t.as_str()) == Some("text") {
                let style = o.entry("style").or_insert_with(|| json!({}));
                if let Some(st) = style.as_object_mut() {
                    st.insert("fontFamily".into(), json!(family));
                    n += 1;
                }
            }
            for x in o.values_mut() {
                n += set_font(x, family);
            }
        }
        Value::Array(a) => {
            for x in a {
                n += set_font(x, family);
            }
        }
        _ => {}
    }
    n
}

fn restyle_lower_third(app: &AppHandle, args: &Value) -> AppResult<Value> {
    let source = library::library_get(app.state(), need_str(args, "sourceId")?.to_string())?;
    if source.kind != "lowerthird" {
        return Err(AppError::invalid("That item is not a lower third"));
    }
    let title = need_str(args, "title")?;
    let mut data = source.data.clone();
    let mut map = Vec::new();
    for pair in args.get("replaceColors").and_then(|c| c.as_array()).into_iter().flatten() {
        let from = pair.get("from").and_then(|v| v.as_str()).and_then(normalize_hex).filter(|h| h.len() == 6);
        let to = pair.get("to").and_then(|v| v.as_str()).and_then(normalize_hex).filter(|h| h.len() == 6);
        match (from, to) {
            (Some(f), Some(t)) => map.push((f, t)),
            _ => return Err(AppError::invalid("replaceColors needs 6-digit hex colours such as #1d4ed8")),
        }
    }
    let recoloured = if map.is_empty() { 0 } else { swap_colors(&mut data["elements"], &map) };
    let restyled_text = match arg_str(args, "fontFamily") {
        Some(f) => set_font(&mut data["elements"], f),
        None => 0,
    };
    let mut fields_set = 0;
    let mut unknown = Vec::new();
    for f in args.get("fields").and_then(|f| f.as_array()).into_iter().flatten() {
        let key = f.get("key").and_then(|v| v.as_str()).unwrap_or("");
        let value = f.get("value").and_then(|v| v.as_str()).unwrap_or("");
        let fields = data.get_mut("fields").and_then(|f| f.as_array_mut());
        match fields.and_then(|fs| fs.iter_mut().find(|x| x.get("key").and_then(|k| k.as_str()) == Some(key))) {
            Some(field) => {
                field["value"] = json!(value);
                fields_set += 1;
            }
            None => unknown.push(key.to_string()),
        }
    }
    if !unknown.is_empty() {
        let known: Vec<&str> = source.data.get("fields").and_then(|f| f.as_array()).into_iter().flatten().filter_map(|f| f.get("key").and_then(|k| k.as_str())).collect();
        return Err(AppError::invalid(format!("No such field: {}. This design's fields are: {}", unknown.join(", "), known.join(", "))));
    }
    // It is no longer the pack's own design, so a pack update must not replace it.
    if let Some(o) = data.as_object_mut() {
        o.remove("pack");
    }
    let saved = library::library_save(
        app.state(),
        Resource {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "lowerthird".into(),
            title: title.to_string(),
            subtitle: source.subtitle.clone(),
            search_text: format!("{title} {}", source.search_text),
            data,
            revision: 0,
            archived: false,
            created_at: now_ms(),
            updated_at: 0,
        },
        None,
    )?;
    changed(app, "lowerthird", &saved.id);
    let mut out = summary(&saved);
    out["coloursReplaced"] = json!(recoloured);
    out["textElementsRestyled"] = json!(restyled_text);
    out["fieldsSet"] = json!(fields_set);
    Ok(out)
}

fn song_schema(update: bool) -> Value {
    let mut props = json!({
        "title": { "type": "string" },
        "contentType": { "type": "string", "enum": ["song", "hymn"] },
        "authors": { "type": "array", "items": { "type": "string" } },
        "hymnal": { "type": "string" },
        "hymnNumber": { "type": "string" },
        "ccli": { "type": "string" },
        "copyright": { "type": "string" },
        "tags": { "type": "array", "items": { "type": "string" } },
        "linesPerSlide": { "type": "integer", "enum": [0, 1, 2, 4], "description": "0: a whole section per slide (or manual breaks)" },
        "themeId": { "type": "string" },
        "sections": { "type": "array", "minItems": 1, "items": { "type": "object", "properties": {
            "type": { "type": "string", "enum": ["verse", "chorus", "prechorus", "bridge", "refrain", "tag", "intro", "ending", "custom"] },
            "label": { "type": "string", "description": "e.g. \"Verse 1\"; numbered automatically when omitted" },
            "text": { "type": "string", "description": "The lyrics, one line per line" }
        }, "required": ["type", "text"] } },
        "arrangement": { "type": "array", "items": { "type": "string" }, "description": "Section labels in the order sung" }
    });
    let mut required = json!(["title", "sections"]);
    if update {
        props["id"] = json!({ "type": "string" });
        props["expectedRevision"] = json!({ "type": "integer", "description": "The revision you read" });
        required = json!(["id", "expectedRevision"]);
    }
    json!({ "type": "object", "properties": props, "required": required })
}

fn default_translation(app: &AppHandle, args: &Value) -> AppResult<String> {
    match arg_str(args, "translation") {
        Some(t) => Ok(t.to_string()),
        None => app
            .state::<AppState>()
            .workspace()?
            .get_setting("app")?
            .and_then(|s| s.get("defaultTranslation").and_then(|t| t.as_str()).map(String::from))
            .ok_or_else(|| AppError::invalid("No default translation is set; pass \"translation\" (see list_bibles)")),
    }
}

fn search_bible(app: &AppHandle, args: &Value) -> AppResult<Value> {
    let translation = default_translation(app, args)?;
    let limit = args.get("limit").and_then(|v| v.as_i64()).unwrap_or(10).clamp(1, 50);
    let rows = crate::bible::bible_search(app.state(), translation.clone(), need_str(args, "query")?.to_string(), Some(limit))?;
    Ok(json!({ "translation": translation, "verses": rows }))
}

/// Section type -> (label, short code).
fn section_kind(t: &str) -> AppResult<(&'static str, &'static str)> {
    Ok(match t {
        "verse" => ("Verse", "V"),
        "chorus" => ("Chorus", "C"),
        "prechorus" => ("Pre-Chorus", "PC"),
        "bridge" => ("Bridge", "B"),
        "refrain" => ("Refrain", "R"),
        "tag" => ("Tag", "T"),
        "intro" => ("Intro", "I"),
        "ending" => ("Ending", "E"),
        "custom" => ("Section", "S"),
        other => return Err(AppError::invalid(format!("Unknown section type \"{other}\""))),
    })
}

/// The editor's own sections (types.ts: SongSection); a type used more than once is numbered.
fn build_sections(input: &[Value]) -> AppResult<Vec<Value>> {
    let mut totals = std::collections::HashMap::new();
    for s in input {
        *totals.entry(s.get("type").and_then(|t| t.as_str()).unwrap_or("").to_string()).or_insert(0) += 1;
    }
    let mut seen = std::collections::HashMap::new();
    let mut out = Vec::new();
    for s in input {
        let t = s.get("type").and_then(|t| t.as_str()).unwrap_or("");
        let (label, short) = section_kind(t)?;
        let text = s.get("text").and_then(|x| x.as_str()).unwrap_or("").replace("\r\n", "\n");
        let text = text.trim();
        if text.is_empty() {
            return Err(AppError::invalid("Every section needs lyrics in \"text\""));
        }
        let n = seen.entry(t.to_string()).or_insert(0);
        *n += 1;
        let numbered = totals[t] > 1;
        let (label, short) = match clean(s.get("label").and_then(|l| l.as_str())) {
            Some(l) => (l, if numbered { format!("{short}{n}") } else { short.to_string() }),
            None if numbered => (format!("{label} {n}"), format!("{short}{n}")),
            None => (label.to_string(), short.to_string()),
        };
        out.push(json!({ "id": uuid::Uuid::new_v4().to_string(), "type": t, "label": label, "short": short, "text": text }));
    }
    Ok(out)
}

fn arrangement_ids(sections: &[Value], wanted: Option<&Vec<Value>>) -> AppResult<Vec<Value>> {
    let Some(wanted) = wanted else { return Ok(sections.iter().map(|s| s["id"].clone()).collect()) };
    wanted
        .iter()
        .map(|w| {
            let w = w.as_str().unwrap_or("").trim().to_ascii_lowercase();
            sections
                .iter()
                .find(|s| s["label"].as_str().map(|l| l.to_ascii_lowercase()) == Some(w.clone()) || s["short"].as_str().map(|l| l.to_ascii_lowercase()) == Some(w.clone()))
                .map(|s| s["id"].clone())
                .ok_or_else(|| AppError::invalid(format!("The arrangement names \"{w}\", which is not a section label or code")))
        })
        .collect()
}

fn song_texts(title: &str, d: &Value) -> (String, String) {
    let list = |k: &str| d.get(k).and_then(|a| a.as_array()).map(|a| a.iter().filter_map(|x| x.as_str()).collect::<Vec<_>>()).unwrap_or_default();
    let get = |k: &str| d.get(k).and_then(|x| x.as_str()).unwrap_or("");
    let sections = d.get("sections").and_then(|s| s.as_array()).cloned().unwrap_or_default();
    let lyrics: Vec<String> = sections.iter().map(|s| s["text"].as_str().unwrap_or("").lines().filter(|l| l.trim() != "---").collect::<Vec<_>>().join("\n")).collect();
    let first = sections
        .iter()
        .flat_map(|s| s["text"].as_str().unwrap_or("").lines().map(str::trim).filter(|l| !l.is_empty() && *l != "---").take(1).collect::<Vec<_>>())
        .next()
        .unwrap_or("");
    let hymn = get("contentType") == "hymn";
    let number = get("hymnNumber");
    let mut parts = vec![list("authors").join(", ")];
    if hymn {
        parts.push(if number.is_empty() { "Hymn".to_string() } else if get("hymnal").is_empty() { format!("Hymn #{number}") } else { format!("Hymn #{number} ({})", get("hymnal")) });
    }
    parts.push(first.to_string());
    let subtitle = parts.into_iter().filter(|p| !p.is_empty()).collect::<Vec<_>>().join(" · ");
    let hymn_search = if number.is_empty() { String::new() } else { format!("#{number} hymn{number} {number}") };
    let search = [title.to_string(), list("authors").join(" "), list("tags").join(" "), hymn_search, get("hymnal").to_string(), get("ccli").to_string(), get("contentType").to_string(), lyrics.join("\n")].join("\n");
    (subtitle, search)
}

fn check_theme(app: &AppHandle, id: &str) -> AppResult<()> {
    let t = library::library_get(app.state(), id.to_string())?;
    if t.kind != "theme" {
        return Err(AppError::invalid("themeId is not a theme"));
    }
    Ok(())
}

fn save_song(app: &AppHandle, args: &Value, update: Option<()>) -> AppResult<Value> {
    let mut base = if update.is_some() {
        let id = need_str(args, "id")?;
        let expected = args.get("expectedRevision").and_then(|v| v.as_i64()).ok_or_else(|| AppError::invalid("\"expectedRevision\" is required"))?;
        let r = library::library_get(app.state(), id.to_string())?;
        if r.kind != "song" {
            return Err(AppError::invalid("That item is not a song"));
        }
        if r.revision != expected {
            return Err(AppError::invalid(format!("\"{}\" is at revision {} now, not {expected}: someone changed it. Read it again with get_resource and redo the edit.", r.title, r.revision)));
        }
        r
    } else {
        Resource {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "song".into(),
            title: need_str(args, "title")?.to_string(),
            subtitle: String::new(),
            search_text: String::new(),
            data: json!({ "contentType": "song", "authors": [], "tags": [], "sections": [], "arrangement": [], "linesPerSlide": 2 }),
            revision: 0,
            archived: false,
            created_at: 0,
            updated_at: 0,
        }
    };
    if let Some(t) = arg_str(args, "title") {
        base.title = t.to_string();
    }
    let d = &mut base.data;
    if let Some(c) = arg_str(args, "contentType") {
        if c != "song" && c != "hymn" {
            return Err(AppError::invalid("contentType must be song or hymn"));
        }
        d["contentType"] = json!(c);
    }
    for key in ["authors", "tags"] {
        if let Some(a) = args.get(key).and_then(|a| a.as_array()) {
            d[key] = json!(a.iter().filter_map(|x| x.as_str()).map(str::trim).filter(|x| !x.is_empty()).collect::<Vec<_>>());
        }
    }
    for key in ["hymnal", "hymnNumber", "ccli", "copyright"] {
        if args.get(key).is_some() {
            match clean(args.get(key).and_then(|v| v.as_str())) {
                Some(v) => d[key] = json!(v),
                None => {
                    d.as_object_mut().map(|o| o.remove(key));
                }
            }
        }
    }
    if let Some(n) = args.get("linesPerSlide").and_then(|v| v.as_i64()) {
        if ![0, 1, 2, 4].contains(&n) {
            return Err(AppError::invalid("linesPerSlide must be 0, 1, 2 or 4"));
        }
        d["linesPerSlide"] = json!(n);
    }
    if let Some(t) = arg_str(args, "themeId") {
        check_theme(app, t)?;
        d["themeId"] = json!(t);
    }
    if let Some(input) = args.get("sections").and_then(|s| s.as_array()) {
        if input.is_empty() {
            return Err(AppError::invalid("\"sections\" needs at least one section"));
        }
        let sections = build_sections(input)?;
        d["arrangement"] = json!(arrangement_ids(&sections, args.get("arrangement").and_then(|a| a.as_array()))?);
        d["sections"] = json!(sections);
    } else if let Some(wanted) = args.get("arrangement").and_then(|a| a.as_array()) {
        let sections = d.get("sections").and_then(|s| s.as_array()).cloned().unwrap_or_default();
        d["arrangement"] = json!(arrangement_ids(&sections, Some(wanted))?);
    }
    if d.get("sections").and_then(|s| s.as_array()).map(|s| s.is_empty()).unwrap_or(true) {
        return Err(AppError::invalid("A song needs at least one section"));
    }
    let (subtitle, search) = song_texts(&base.title, &base.data);
    base.subtitle = subtitle;
    base.search_text = search;
    let expected = update.map(|_| base.revision);
    let saved = library::library_save(app.state(), base, expected)?;
    changed(app, "song", &saved.id);
    Ok(summary(&saved))
}

fn restyle_theme(app: &AppHandle, args: &Value) -> AppResult<Value> {
    let source = library::library_get(app.state(), need_str(args, "sourceId")?.to_string())?;
    if source.kind != "theme" {
        return Err(AppError::invalid("That item is not a theme"));
    }
    let title = need_str(args, "title")?;
    let mut data = source.data.clone();
    let mut map = Vec::new();
    for pair in args.get("replaceColors").and_then(|c| c.as_array()).into_iter().flatten() {
        let from = pair.get("from").and_then(|v| v.as_str()).and_then(normalize_hex).filter(|h| h.len() == 6);
        let to = pair.get("to").and_then(|v| v.as_str()).and_then(normalize_hex).filter(|h| h.len() == 6);
        match (from, to) {
            (Some(f), Some(t)) => map.push((f, t)),
            _ => return Err(AppError::invalid("replaceColors needs 6-digit hex colours such as #1d4ed8")),
        }
    }
    let recoloured = if map.is_empty() { 0 } else { swap_colors(&mut data, &map) };
    let font = arg_str(args, "fontFamily");
    let fonts = font.map(|f| set_font_keys(&mut data, f)).unwrap_or(0);
    let saved = library::library_save(
        app.state(),
        Resource {
            id: uuid::Uuid::new_v4().to_string(),
            kind: "theme".into(),
            title: title.to_string(),
            subtitle: source.subtitle.clone(),
            search_text: format!("{title} {}", source.search_text),
            data,
            revision: 0,
            archived: false,
            created_at: 0,
            updated_at: 0,
        },
        None,
    )?;
    changed(app, "theme", &saved.id);
    let mut out = summary(&saved);
    out["coloursReplaced"] = json!(recoloured);
    out["fontsSet"] = json!(fonts);
    Ok(out)
}

/// Set every `fontFamily` value in a theme (its text and heading styles, footer, backgrounds).
fn set_font_keys(v: &mut Value, family: &str) -> usize {
    match v {
        Value::Object(o) => {
            let mut n = 0;
            if o.contains_key("fontFamily") {
                o.insert("fontFamily".into(), json!(family));
                n += 1;
            }
            for x in o.values_mut() {
                n += set_font_keys(x, family);
            }
            n
        }
        Value::Array(a) => a.iter_mut().map(|x| set_font_keys(x, family)).sum(),
        _ => 0,
    }
}

fn duplicate_resource(app: &AppHandle, args: &Value) -> AppResult<Value> {
    let source = library::library_get(app.state(), need_str(args, "id")?.to_string())?;
    if !["song", "presentation", "theme", "lowerthird"].contains(&source.kind.as_str()) {
        return Err(AppError::invalid("Only songs, presentations, themes and lower thirds can be duplicated"));
    }
    let title = need_str(args, "title")?;
    let mut data = source.data.clone();
    if let Some(o) = data.as_object_mut() {
        // A copy is no longer the pack's own design or the imported file.
        o.remove("pack");
        o.remove("source");
    }
    let saved = library::library_save(
        app.state(),
        Resource {
            id: uuid::Uuid::new_v4().to_string(),
            kind: source.kind.clone(),
            title: title.to_string(),
            subtitle: source.subtitle.clone(),
            search_text: source.search_text.replacen(&source.title, title, 1),
            data,
            revision: 0,
            archived: false,
            created_at: 0,
            updated_at: 0,
        },
        None,
    )?;
    changed(app, &saved.kind, &saved.id);
    Ok(summary(&saved))
}

/// Slides given as a passage ({ "passage": { book, chapter, start, end } }) get the verse text and
/// the reference from the Bible itself, so scripture on a slide is never retyped.
fn resolve_passages(app: &AppHandle, input: &Value, default: &mut Option<String>) -> AppResult<Value> {
    let mut slide = input.clone();
    let Some(p) = input.get("passage").filter(|p| p.is_object()) else { return Ok(slide) };
    let translation = match arg_str(p, "translation") {
        Some(t) => t.to_string(),
        None => {
            if default.is_none() {
                *default = Some(default_translation(app, &json!({}))?);
            }
            default.clone().unwrap()
        }
    };
    let int = |k: &str| p.get(k).and_then(|v| v.as_i64()).ok_or_else(|| AppError::invalid(format!("passage needs \"{k}\"")));
    let (book, chapter, start, end) = (need_str(p, "book")?.to_string(), int("chapter")?, int("start")?, int("end").unwrap_or(int("start")?));
    let rows = crate::bible::bible_passage(app.state(), translation.clone(), book.clone(), chapter, start, end)?;
    let numbers = p.get("verseNumbers").and_then(|v| v.as_bool()).unwrap_or(false);
    let text = rows.iter().map(|r| if numbers { format!("{} {}", r.verse, r.text) } else { r.text.clone() }).collect::<Vec<_>>().join(" ");
    let name = crate::bible::bible_list(app.state())?
        .into_iter()
        .find(|b| b.id == translation)
        .and_then(|b| b.structure.get("books").and_then(|bs| bs.as_array()).cloned())
        .and_then(|bs| bs.into_iter().find(|b| b.get("id").and_then(|i| i.as_str()).map(|i| i.eq_ignore_ascii_case(&book)).unwrap_or(false)))
        .and_then(|b| b.get("name").and_then(|n| n.as_str()).map(String::from))
        .unwrap_or(book);
    let reference = if end > start { format!("{name} {chapter}:{start}-{end}") } else { format!("{name} {chapter}:{start}") };
    let o = slide.as_object_mut().unwrap();
    o.remove("passage");
    o.insert("kind".into(), json!("scripture"));
    o.insert("body".into(), json!(text));
    o.insert("reference".into(), json!(reference));
    Ok(slide)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_this_computer_is_a_local_host() {
        for h in ["127.0.0.1:47821", "localhost", "localhost:3000", "[::1]:47821"] {
            assert!(local_host(h), "{h}");
        }
        for h in ["evil.example", "127.0.0.1.evil.example:47821", "192.168.1.5:47821", "localhost.evil.com"] {
            assert!(!local_host(h), "{h}");
        }
    }

    #[test]
    fn swaps_colours_whatever_the_spelling_and_keeps_alpha() {
        let mut v = json!([{ "fill": "#1D4ED8", "gradient": { "stops": [{ "color": "#1d4ed8", "at": 0 }, { "color": "#fff", "at": 100 }] }, "shadow": { "color": "#1d4ed880" }, "name": "1d4ed8 bar" }]);
        let map = vec![("1d4ed8".to_string(), "7a1f2b".to_string())];
        assert_eq!(swap_colors(&mut v, &map), 3);
        assert_eq!(v[0]["fill"], "#7a1f2b");
        assert_eq!(v[0]["gradient"]["stops"][0]["color"], "#7a1f2b");
        assert_eq!(v[0]["gradient"]["stops"][1]["color"], "#fff");
        assert_eq!(v[0]["shadow"]["color"], "#7a1f2b80");
        assert_eq!(v[0]["name"], "1d4ed8 bar");
    }

    #[test]
    fn font_is_set_on_text_elements_only() {
        let mut v = json!([{ "type": "text", "style": { "fontSize": 40 } }, { "type": "rect" }, { "type": "text" }]);
        assert_eq!(set_font(&mut v, "Lora"), 2);
        assert_eq!(v[0]["style"]["fontFamily"], "Lora");
        assert_eq!(v[0]["style"]["fontSize"], 40);
        assert_eq!(v[2]["style"]["fontFamily"], "Lora");
        assert!(v[1].get("style").is_none());
    }

    #[test]
    fn slides_keep_their_formatting_when_edited() {
        let old = json!({ "id": "s1", "kind": "point", "heading": "Old", "style": { "fontSize": 90 }, "notes": "keep?" });
        let s = build_slide(&json!({ "kind": "point", "heading": "New", "body": " text " }), Some(&old)).unwrap();
        assert_eq!(s["id"], "s1");
        assert_eq!(s["style"]["fontSize"], 90);
        assert_eq!(s["heading"], "New");
        assert_eq!(s["body"], "text");
        assert!(s.get("notes").is_none(), "a field left out is cleared");
        assert!(build_slide(&json!({ "kind": "bogus" }), None).is_err());
    }

    #[test]
    fn sections_are_numbered_only_when_repeated_and_the_arrangement_finds_them() {
        let input = vec![
            json!({ "type": "verse", "text": "A\nB" }),
            json!({ "type": "chorus", "text": "C" }),
            json!({ "type": "verse", "text": "D", "label": "Verse two" }),
        ];
        let s = build_sections(&input).unwrap();
        assert_eq!(s[0]["label"], "Verse 1");
        assert_eq!(s[0]["short"], "V1");
        assert_eq!(s[1]["label"], "Chorus");
        assert_eq!(s[1]["short"], "C");
        assert_eq!(s[2]["label"], "Verse two");
        assert_eq!(s[2]["short"], "V2");
        let order = arrangement_ids(&s, Some(&vec![json!("verse 1"), json!("C"), json!("Verse two"), json!("c")])).unwrap();
        assert_eq!(order, vec![s[0]["id"].clone(), s[1]["id"].clone(), s[2]["id"].clone(), s[1]["id"].clone()]);
        assert!(arrangement_ids(&s, Some(&vec![json!("Bridge")])).is_err());
        assert!(build_sections(&[json!({ "type": "verse", "text": " " })]).is_err());
        assert!(build_sections(&[json!({ "type": "nope", "text": "x" })]).is_err());
        assert_eq!(arrangement_ids(&s, None).unwrap().len(), 3);
    }

    #[test]
    fn a_hymn_gets_the_subtitle_and_search_words_the_editor_gives() {
        let d = json!({ "contentType": "hymn", "authors": ["J. Newton"], "tags": ["grace"], "hymnal": "Redemption", "hymnNumber": "12",
            "sections": [{ "text": "---\nAmazing grace\nhow sweet" }] });
        let (sub, search) = song_texts("Amazing Grace", &d);
        assert_eq!(sub, "J. Newton · Hymn #12 (Redemption) · Amazing grace");
        assert!(search.contains("#12 hymn12 12"));
        assert!(search.contains("Amazing grace\nhow sweet"));
        assert!(!search.contains("---"));
    }

    #[test]
    fn layout_mode_is_checked_and_kept_beside_other_layout_settings() {
        let mut d = json!({ "layout": { "align": "left" } });
        set_layout_mode(&mut d, &json!({ "layoutMode": "lowerthird" })).unwrap();
        assert_eq!(d["layout"], json!({ "align": "left", "mode": "lowerthird" }));
        assert!(set_layout_mode(&mut d, &json!({ "layoutMode": "side" })).is_err());
        let mut e = json!({});
        set_layout_mode(&mut e, &json!({})).unwrap();
        assert!(e.get("layout").is_none());
    }

    #[test]
    fn theme_fonts_are_set_wherever_a_style_has_one() {
        let mut t = json!({ "text": { "fontFamily": "A", "fontSize": 40 }, "heading": { "fontFamily": "B" }, "footer": { "show": true } });
        assert_eq!(set_font_keys(&mut t, "Lora"), 2);
        assert_eq!(t["text"]["fontFamily"], "Lora");
        assert_eq!(t["heading"]["fontFamily"], "Lora");
        assert!(t["footer"].get("fontFamily").is_none());
    }

    #[test]
    fn tokens_compare_without_length_leaks_or_false_matches() {
        assert!(constant_eq(b"abc", b"abc"));
        assert!(!constant_eq(b"abc", b"abd"));
        assert!(!constant_eq(b"abc", b"abcd"));
    }
}
