//! Immutable, hash-addressed media storage (FR26, BKG02).

use std::fs::File;
use std::io::{BufReader, Read, Write};
use std::path::{Path, PathBuf};

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::State;

use crate::AppState;
use crate::db::{Workspace, now_ms};
use crate::error::{AppError, AppResult};

pub const MAX_ASSET_BYTES: u64 = 8 * 1024 * 1024 * 1024; // 8 GB per file

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Asset {
    pub hash: String,
    pub name: String,
    pub ext: String,
    pub kind: String,
    pub mime: String,
    pub size: i64,
    pub path: String,
    pub meta: Value,
    pub archived: bool,
    pub created_at: i64,
}

pub fn classify(ext: &str) -> Option<(&'static str, &'static str)> {
    let e = ext.to_ascii_lowercase();
    Some(match e.as_str() {
        "png" => ("image", "image/png"),
        "jpg" | "jpeg" => ("image", "image/jpeg"),
        "gif" => ("image", "image/gif"),
        "webp" => ("image", "image/webp"),
        "bmp" => ("image", "image/bmp"),
        "mp4" | "m4v" => ("video", "video/mp4"),
        "mov" => ("video", "video/quicktime"),
        "webm" => ("video", "video/webm"),
        "mp3" => ("audio", "audio/mpeg"),
        "wav" => ("audio", "audio/wav"),
        "m4a" | "aac" => ("audio", "audio/mp4"),
        "ogg" => ("audio", "audio/ogg"),
        "docx" => ("document", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
        "pdf" => ("document", "application/pdf"),
        "txt" => ("document", "text/plain"),
        "pptx" => ("presentation", "application/vnd.openxmlformats-officedocument.presentationml.presentation"),
        "ppt" => ("presentation", "application/vnd.ms-powerpoint"),
        "ttf" | "otf" => ("font", "font/ttf"),
        _ => return None,
    })
}

fn row_to_asset(ws_root: &Path, r: &rusqlite::Row) -> rusqlite::Result<Asset> {
    let rel: String = r.get("rel_path")?;
    let meta: String = r.get("meta")?;
    Ok(Asset {
        hash: r.get("hash")?,
        name: r.get("name")?,
        ext: r.get("ext")?,
        kind: r.get("kind")?,
        mime: r.get("mime")?,
        size: r.get("size")?,
        path: ws_root.join(rel).to_string_lossy().into_owned(),
        meta: serde_json::from_str(&meta).unwrap_or(Value::Null),
        archived: r.get::<_, i64>("archived")? != 0,
        created_at: r.get("created_at")?,
    })
}

pub fn hash_file(path: &Path) -> AppResult<(String, u64)> {
    let f = File::open(path)?;
    let mut reader = BufReader::with_capacity(1 << 20, f);
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    loop {
        let n = reader.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        hasher.update(&buf[..n]);
    }
    Ok((hex::encode(hasher.finalize()), total))
}

fn rel_path_for(hash: &str, ext: &str) -> PathBuf {
    PathBuf::from("assets").join(&hash[..2]).join(format!("{hash}.{ext}"))
}

/// Copy a file into the store (if not already present) and register it.
pub fn import_path(ws: &Workspace, src: &Path, name_override: Option<&str>) -> AppResult<Asset> {
    let meta = std::fs::symlink_metadata(src)?;
    if meta.file_type().is_symlink() {
        return Err(AppError::invalid("Symbolic links cannot be imported"));
    }
    if !meta.is_file() {
        return Err(AppError::invalid(format!("{} is not a file", src.display())));
    }
    if meta.len() > MAX_ASSET_BYTES {
        return Err(AppError::invalid("File is larger than the 8 GB limit"));
    }
    let ext = src
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let (kind, mime) = classify(&ext).ok_or_else(|| AppError::invalid(format!("Unsupported file type: .{ext}")))?;
    let (hash, size) = hash_file(src)?;
    let name = name_override
        .map(|s| s.to_string())
        .unwrap_or_else(|| src.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| hash.clone()));
    let rel = rel_path_for(&hash, &ext);
    let dest = ws.root.join(&rel);
    if !dest.exists() {
        std::fs::create_dir_all(dest.parent().unwrap())?;
        let tmp = dest.with_extension("partial");
        std::fs::copy(src, &tmp)?;
        std::fs::rename(&tmp, &dest)?;
    }
    register(ws, &hash, &name, &ext, kind, mime, size as i64, &rel)
}

fn register(ws: &Workspace, hash: &str, name: &str, ext: &str, kind: &str, mime: &str, size: i64, rel: &Path) -> AppResult<Asset> {
    let root = ws.root.clone();
    ws.with(|c| {
        c.execute(
            "INSERT INTO assets(hash, name, ext, kind, mime, size, rel_path, created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
             ON CONFLICT(hash) DO UPDATE SET archived = 0, name = excluded.name",
            params![hash, name, ext, kind, mime, size, rel.to_string_lossy().replace('\\', "/"), now_ms()],
        )?;
        Ok(c.query_row("SELECT * FROM assets WHERE hash = ?1", params![hash], |r| row_to_asset(&root, r))?)
    })
}

pub fn import_bytes(ws: &Workspace, name: &str, bytes: &[u8]) -> AppResult<Asset> {
    let ext = Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let (kind, mime) = classify(&ext).ok_or_else(|| AppError::invalid(format!("Unsupported file type: .{ext}")))?;
    let hash = hex::encode(Sha256::digest(bytes));
    let rel = rel_path_for(&hash, &ext);
    let dest = ws.root.join(&rel);
    if !dest.exists() {
        std::fs::create_dir_all(dest.parent().unwrap())?;
        let tmp = dest.with_extension("partial");
        let mut f = File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        drop(f);
        std::fs::rename(&tmp, &dest)?;
    }
    register(ws, &hash, name, &ext, kind, mime, bytes.len() as i64, &rel)
}

pub fn get_asset(ws: &Workspace, hash: &str) -> AppResult<Option<Asset>> {
    let root = ws.root.clone();
    ws.with(|c| Ok(c.query_row("SELECT * FROM assets WHERE hash = ?1", params![hash], |r| row_to_asset(&root, r)).optional()?))
}

#[tauri::command]
pub async fn asset_import(state: State<'_, AppState>, paths: Vec<String>) -> AppResult<Vec<Value>> {
    let ws = state.workspace()?;
    // Per-file results: one failure does not abort the others.
    let results = tauri::async_runtime::spawn_blocking(move || {
        paths
            .into_iter()
            .map(|p| match import_path(&ws, Path::new(&p), None) {
                Ok(a) => serde_json::json!({ "ok": true, "path": p, "asset": a }),
                Err(e) => serde_json::json!({ "ok": false, "path": p, "error": e.to_string() }),
            })
            .collect::<Vec<_>>()
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))?;
    Ok(results)
}

/// Raw-bytes import (generated thumbnails, images extracted from documents).
/// The file name is passed in the `x-name` header.
#[tauri::command(async)]
pub fn asset_import_bytes(state: State<AppState>, request: tauri::ipc::Request) -> AppResult<Asset> {
    let ws = state.workspace()?;
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string())
        .ok_or_else(|| AppError::invalid("Missing x-name header"))?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::invalid("Expected raw bytes"));
    };
    import_bytes(&ws, &name, bytes)
}

#[tauri::command(async)]
pub fn asset_list(state: State<AppState>, kind: Option<String>, include_archived: Option<bool>) -> AppResult<Vec<Asset>> {
    let ws = state.workspace()?;
    let root = ws.root.clone();
    ws.with(|c| {
        let mut stmt = c.prepare(
            "SELECT * FROM assets WHERE (?1 IS NULL OR kind = ?1) AND (?2 OR archived = 0) ORDER BY created_at DESC",
        )?;
        let rows = stmt.query_map(params![kind, include_archived.unwrap_or(false)], |r| row_to_asset(&root, r))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}

#[tauri::command(async)]
pub fn asset_get(state: State<AppState>, hash: String) -> AppResult<Option<Asset>> {
    let ws = state.workspace()?;
    get_asset(&ws, &hash)
}

#[tauri::command(async)]
pub fn asset_update(state: State<AppState>, hash: String, name: Option<String>, meta: Option<Value>) -> AppResult<()> {
    let ws = state.workspace()?;
    ws.with(|c| {
        if let Some(n) = name {
            c.execute("UPDATE assets SET name = ?2 WHERE hash = ?1", params![hash, n])?;
        }
        if let Some(m) = meta {
            // Merge meta objects.
            let cur: String = c.query_row("SELECT meta FROM assets WHERE hash = ?1", params![hash], |r| r.get(0))?;
            let mut cur: Value = serde_json::from_str(&cur).unwrap_or(Value::Object(Default::default()));
            if let (Some(obj), Some(new)) = (cur.as_object_mut(), m.as_object()) {
                for (k, v) in new {
                    obj.insert(k.clone(), v.clone());
                }
            }
            c.execute("UPDATE assets SET meta = ?2 WHERE hash = ?1", params![hash, serde_json::to_string(&cur)?])?;
        }
        Ok(())
    })
}

/// Archive (soft-delete). Files remain while snapshots may reference them; garbage collection
/// is an explicit, previewed operation.
#[tauri::command(async)]
pub fn asset_archive(state: State<AppState>, hash: String, archived: bool) -> AppResult<()> {
    let ws = state.workspace()?;
    ws.with(|c| {
        c.execute("UPDATE assets SET archived = ?2 WHERE hash = ?1", params![hash, archived as i64])?;
        Ok(())
    })
}

/// Remove an asset from the library and its file from the store, with its generated poster.
/// A file that is still open elsewhere (Windows) is left behind; the library entry still goes.
fn delete_asset(ws: &Workspace, hash: &str) -> AppResult<()> {
    let Some(asset) = get_asset(ws, hash)? else { return Ok(()) };
    ws.with(|c| {
        c.execute("DELETE FROM assets WHERE hash = ?1", params![hash])?;
        Ok(())
    })?;
    let _ = std::fs::remove_file(&asset.path);
    if let Some(thumb) = asset.meta.get("thumb").and_then(|v| v.as_str()) {
        // Posters are content-addressed, so another file could share one.
        let shared: i64 = ws.with(|c| {
            Ok(c.query_row("SELECT COUNT(*) FROM assets WHERE instr(meta, ?1) > 0", params![thumb], |r| r.get(0))?)
        })?;
        if shared == 0 && thumb != hash {
            delete_asset(ws, thumb)?;
        }
    }
    Ok(())
}

/// Delete media from the workspace (files included). Anything that still uses it shows it as missing.
#[tauri::command(async)]
pub fn asset_delete(state: State<AppState>, hashes: Vec<String>) -> AppResult<()> {
    let ws = state.workspace()?;
    for h in hashes {
        delete_asset(&ws, &h)?;
    }
    Ok(())
}

/// A newly imported file takes the place of an older one: every library item and service that used
/// the old file now uses the new one, and the old file is deleted. Hashes are 64 hex characters,
/// so a plain text replace in the stored JSON only ever matches asset references.
#[tauri::command(async)]
pub fn asset_replace(state: State<AppState>, old: String, new: String) -> AppResult<()> {
    let ws = state.workspace()?;
    let is_hash = |h: &str| h.len() == 64 && h.bytes().all(|b| b.is_ascii_hexdigit());
    if !is_hash(&old) || !is_hash(&new) {
        return Err(AppError::invalid("Not an asset hash"));
    }
    if old == new {
        return Ok(());
    }
    ws.with(|c| {
        let tx = c.transaction()?;
        tx.execute(
            "UPDATE resources SET data = replace(data, ?1, ?2), updated_at = ?3 WHERE instr(data, ?1) > 0",
            params![old, new, now_ms()],
        )?;
        tx.execute(
            "UPDATE services SET data = replace(data, ?1, ?2) WHERE instr(data, ?1) > 0",
            params![old, new],
        )?;
        tx.commit()?;
        Ok(())
    })?;
    delete_asset(&ws, &old)
}

/// Check which of the given asset hashes are missing from disk (preflight).
#[tauri::command(async)]
pub fn asset_check(state: State<AppState>, hashes: Vec<String>) -> AppResult<Vec<String>> {
    let ws = state.workspace()?;
    let mut missing = Vec::new();
    for h in hashes {
        match get_asset(&ws, &h)? {
            Some(a) if Path::new(&a.path).exists() => {}
            _ => missing.push(h),
        }
    }
    Ok(missing)
}

#[tauri::command(async)]
pub fn read_text_file(path: String) -> AppResult<String> {
    let meta = std::fs::metadata(&path)?;
    if meta.len() > 50 * 1024 * 1024 {
        return Err(AppError::invalid("File exceeds the 50 MB limit"));
    }
    let bytes = std::fs::read(&path)?;
    // Strip UTF-8 BOM; reject invalid UTF-8 with a clear message (FR03).
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    String::from_utf8(bytes.to_vec()).map_err(|_| AppError::invalid("File is not valid UTF-8 text"))
}

#[tauri::command(async)]
pub fn read_binary_file(path: String) -> AppResult<tauri::ipc::Response> {
    let meta = std::fs::metadata(&path)?;
    if meta.len() > 50 * 1024 * 1024 {
        return Err(AppError::invalid("File exceeds the 50 MB limit"));
    }
    Ok(tauri::ipc::Response::new(std::fs::read(&path)?))
}

/// Write an exported lower-third pack to a path chosen in the native save dialog.
/// Raw bytes in the body; the target path in the `x-path` header (percent-encoded UTF-8).
#[tauri::command(async)]
pub fn write_pack_file(request: tauri::ipc::Request) -> AppResult<()> {
    let raw = request
        .headers()
        .get("x-path")
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| AppError::invalid("Missing x-path header"))?;
    let path = percent_decode(raw).ok_or_else(|| AppError::invalid("Invalid path"))?;
    let p = Path::new(&path);
    let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if ext != "altarlt" {
        return Err(AppError::invalid("Only .altarlt packs can be written"));
    }
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(AppError::invalid("Expected raw bytes"));
    };
    if bytes.len() > 200 * 1024 * 1024 {
        return Err(AppError::invalid("Pack is too large"));
    }
    std::fs::write(p, bytes)?;
    Ok(())
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = std::str::from_utf8(b.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Write a user-reviewed text export (diagnostics) to a path chosen in the native save dialog.
#[tauri::command(async)]
pub fn write_text_file(path: String, contents: String) -> AppResult<()> {
    let p = Path::new(&path);
    let ext = p.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    if !matches!(ext.as_str(), "json" | "txt") {
        return Err(AppError::invalid("Only .json or .txt exports are allowed"));
    }
    if contents.len() > 20 * 1024 * 1024 {
        return Err(AppError::invalid("Export is too large"));
    }
    std::fs::write(p, contents)?;
    Ok(())
}
