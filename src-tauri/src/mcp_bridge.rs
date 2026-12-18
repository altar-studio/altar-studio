//! stdio bridge for MCP clients that start a program instead of connecting to an address
//! (Claude Desktop). `altar-studio --mcp-stdio` reads one JSON-RPC message per line on stdin, sends
//! each to the running Altar Studio's MCP server (mcp.rs) and writes the answer as one line on
//! stdout. It holds no data of its own and never starts the app: when Altar Studio is not running,
//! or the AI assistant switch is off, every request is answered with an error that says so.
//!
//! The port and key come from the same file Settings writes (`mcp/config.json` in the app's local
//! data folder), read on every request, so "New key" and a changed port need no reconfiguration.

use std::io::{BufRead, Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::time::Duration;

use serde_json::{Value, json};

const IDENTIFIER: &str = "com.milton-black.altar-studio";

/// The app's local data folder, as Tauri computes it (`ALTAR_STUDIO_IDENTIFIER` is for testing a
/// dev build that runs under another identifier).
fn data_dir() -> Option<PathBuf> {
    let id = std::env::var("ALTAR_STUDIO_IDENTIFIER").unwrap_or_else(|_| IDENTIFIER.to_string());
    #[cfg(target_os = "macos")]
    let base = PathBuf::from(std::env::var_os("HOME")?).join("Library/Application Support");
    #[cfg(windows)]
    let base = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    #[cfg(not(any(target_os = "macos", windows)))]
    let base = match std::env::var_os("XDG_DATA_HOME") {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => PathBuf::from(std::env::var_os("HOME")?).join(".local/share"),
    };
    Some(base.join(id))
}

struct Target {
    port: u16,
    token: String,
}

fn read_target() -> Result<Target, String> {
    let path = data_dir().ok_or("Cannot find Altar Studio's data folder")?.join("mcp").join("config.json");
    let text = std::fs::read_to_string(&path).map_err(|_| "Altar Studio has not been set up for assistants yet. Open Altar Studio, go to Settings → AI assistant and switch it on.".to_string())?;
    let v: Value = serde_json::from_str(&text).map_err(|_| "Altar Studio's assistant settings are unreadable".to_string())?;
    if v.get("enabled") != Some(&Value::Bool(true)) {
        return Err("The AI assistant switch is off. Open Altar Studio, go to Settings → AI assistant and switch it on.".into());
    }
    Ok(Target {
        port: v.get("port").and_then(|p| p.as_u64()).unwrap_or(super::mcp::DEFAULT_PORT as u64) as u16,
        token: v.get("token").and_then(|t| t.as_str()).unwrap_or("").to_string(),
    })
}

/// One POST. The server may have moved to a later port when the first was taken, so the ten ports it
/// tries are tried here, and the first that answers is used.
fn post(target: &Target, body: &str) -> Result<(u16, String), String> {
    let mut last = String::from("Altar Studio is not running. Start it, then try again.");
    for port in target.port..target.port.saturating_add(10) {
        let Ok(mut s) = TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(500)) else { continue };
        let _ = s.set_read_timeout(Some(Duration::from_secs(60)));
        let req = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {}\r\nContent-Type: application/json\r\nAccept: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            target.token,
            body.len()
        );
        if s.write_all(req.as_bytes()).is_err() {
            continue;
        }
        let mut raw = Vec::new();
        if let Err(e) = s.read_to_end(&mut raw) {
            last = format!("Altar Studio did not answer: {e}");
            continue;
        }
        let text = String::from_utf8_lossy(&raw).to_string();
        let (head, payload) = text.split_once("\r\n\r\n").unwrap_or((&text, ""));
        let status: u16 = head.split(' ').nth(1).and_then(|c| c.parse().ok()).unwrap_or(0);
        // Something else on a nearby port, not Altar Studio's server: keep looking.
        if status == 404 || status == 0 {
            continue;
        }
        return Ok((status, payload.to_string()));
    }
    Err(last)
}

fn error_line(id: &Value, message: &str) -> String {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": -32000, "message": message } }).to_string()
}

/// The answer line for one message, or None when none is due (a notification).
fn forward(line: &str) -> Option<String> {
    let id = serde_json::from_str::<Value>(line).ok().and_then(|m| m.get("id").cloned());
    let outcome = read_target().and_then(|t| post(&t, line));
    match outcome {
        Ok((200, body)) => Some(body.trim().to_string()),
        Ok((202, _)) => None,
        Ok((401, _)) => id.map(|id| error_line(&id, "Altar Studio refused the key. Open Settings → AI assistant to check that it is switched on.")),
        Ok((code, _)) => id.map(|id| error_line(&id, &format!("Altar Studio answered with status {code}"))),
        // A notification that cannot be delivered is dropped; a request gets the reason.
        Err(reason) => id.map(|id| error_line(&id, &reason)),
    }
}

pub fn run() {
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        if let Some(reply) = forward(&line) {
            // One message per line: the answer must not contain a raw newline.
            let reply = serde_json::from_str::<Value>(&reply).map(|v| v.to_string()).unwrap_or(reply);
            if writeln!(out, "{reply}").and_then(|_| out.flush()).is_err() {
                break;
            }
        }
    }
}
