//! Backups and restore (NFR02, NFR03).

use std::path::PathBuf;

use rusqlite::{Connection, OpenFlags, params};
use serde::Serialize;
use tauri::State;

use crate::AppState;
use crate::db::Workspace;
use crate::error::{AppError, AppResult};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    pub size: u64,
    pub modified: i64,
    pub kind: String,
}

fn backups_dir(ws: &Workspace) -> PathBuf {
    ws.root.join("backups")
}

/// Consistent snapshot of the database via `VACUUM INTO`, plus a manifest of referenced assets.
pub fn create_backup(ws: &Workspace, file_name: &str) -> AppResult<PathBuf> {
    let dir = backups_dir(ws);
    std::fs::create_dir_all(&dir)?;
    let target = dir.join(file_name);
    if target.exists() {
        std::fs::remove_file(&target)?;
    }
    ws.with(|c| {
        c.execute("VACUUM INTO ?1", params![target.to_string_lossy()])?;
        let mut stmt = c.prepare("SELECT hash, rel_path, size FROM assets")?;
        let assets: Vec<serde_json::Value> = stmt
            .query_map([], |r| {
                Ok(serde_json::json!({ "hash": r.get::<_, String>(0)?, "path": r.get::<_, String>(1)?, "size": r.get::<_, i64>(2)? }))
            })?
            .collect::<Result<_, _>>()?;
        let manifest = serde_json::json!({ "createdAt": chrono::Utc::now().to_rfc3339(), "assets": assets });
        std::fs::write(target.with_extension("manifest.json"), serde_json::to_vec_pretty(&manifest)?)?;
        Ok(())
    })?;
    Ok(target)
}

fn prune(ws: &Workspace, prefix: &str, keep: usize) {
    let Ok(rd) = std::fs::read_dir(backups_dir(ws)) else { return };
    let mut files: Vec<_> = rd
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|n| n.starts_with(prefix) && n.ends_with(".db"))
        .collect();
    files.sort();
    while files.len() > keep {
        let f = files.remove(0);
        let p = backups_dir(ws).join(&f);
        let _ = std::fs::remove_file(&p);
        let _ = std::fs::remove_file(p.with_extension("manifest.json"));
    }
}

/// Daily backup after the first change of the day; the first daily backup of each ISO week also
/// makes that week's weekly backup. Retain 7 daily and 4 weekly.
pub fn maybe_daily_backup(ws: &Workspace) {
    let today = chrono::Local::now();
    let daily = format!("daily-{}.db", today.format("%Y%m%d"));
    if backups_dir(ws).join(&daily).exists() {
        return;
    }
    if create_backup(ws, &daily).is_ok() {
        prune(ws, "daily-", 7);
        let week = format!("weekly-{}.db", today.format("%G-W%V"));
        if !backups_dir(ws).join(&week).exists() {
            let _ = create_backup(ws, &week);
            prune(ws, "weekly-", 4);
        }
    }
}

#[tauri::command(async)]
pub fn backup_create(state: State<AppState>) -> AppResult<String> {
    let ws = state.workspace()?;
    let name = format!("manual-{}.db", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    create_backup(&ws, &name)?;
    Ok(name)
}

#[tauri::command(async)]
pub fn backup_list(state: State<AppState>) -> AppResult<Vec<BackupInfo>> {
    let ws = state.workspace()?;
    let mut out = Vec::new();
    if let Ok(rd) = std::fs::read_dir(backups_dir(&ws)) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if !name.ends_with(".db") {
                continue;
            }
            let md = e.metadata()?;
            let modified = md
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let kind = name.split('-').next().unwrap_or("manual").to_string();
            out.push(BackupInfo { name, size: md.len(), modified, kind });
        }
    }
    out.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(out)
}

/// Validate a backup, keep a pre-restore copy, then swap the database in.
#[tauri::command(async)]
pub fn backup_restore(state: State<AppState>, name: String) -> AppResult<()> {
    if name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err(AppError::invalid("Invalid backup name"));
    }
    let ws = state.workspace()?;
    let src = backups_dir(&ws).join(&name);
    if !src.exists() {
        return Err(AppError::NotFound(name));
    }
    // Validate into staging first.
    let staging = ws.root.join("restore-staging.db");
    std::fs::copy(&src, &staging)?;
    {
        let check = Connection::open_with_flags(&staging, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
        let ok: String = check.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
        if ok != "ok" {
            let _ = std::fs::remove_file(&staging);
            return Err(AppError::invalid("Backup failed its integrity check; nothing was changed"));
        }
    }
    let pre = format!("pre-restore-{}.db", chrono::Local::now().format("%Y%m%d-%H%M%S"));
    create_backup(&ws, &pre)?;

    let db_path = ws.root.join("altar.db");
    let mut guard = ws.conn.lock().map_err(|_| AppError::invalid("Workspace lock poisoned"))?;
    // Close the live connection by swapping in a temporary one.
    let old = std::mem::replace(&mut *guard, Connection::open_in_memory()?);
    drop(old);
    for suffix in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(ws.root.join(format!("altar.db{suffix}")));
    }
    std::fs::rename(&staging, &db_path)?;
    let conn = Connection::open(&db_path)?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    *guard = conn;
    Ok(())
}
