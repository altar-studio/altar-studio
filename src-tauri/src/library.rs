//! Library resources (songs, presentations, themes, breakers, lower thirds, feeds),
//! services, settings and presentation history.

use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::AppState;
use crate::db::now_ms;
use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Resource {
    pub id: String,
    pub kind: String,
    pub title: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub search_text: String,
    #[serde(default)]
    pub data: Value,
    #[serde(default)]
    pub revision: i64,
    #[serde(default)]
    pub archived: bool,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

fn row_to_resource(r: &rusqlite::Row, with_data: bool) -> rusqlite::Result<Resource> {
    let data: String = if with_data { r.get("data")? } else { "null".into() };
    Ok(Resource {
        id: r.get("id")?,
        kind: r.get("kind")?,
        title: r.get("title")?,
        subtitle: r.get("subtitle")?,
        search_text: if with_data { r.get("search_text")? } else { String::new() },
        data: serde_json::from_str(&data).unwrap_or(Value::Null),
        revision: r.get("revision")?,
        archived: r.get::<_, i64>("archived")? != 0,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
    })
}

/// Turn free text into a safe FTS5 prefix query: every token must match.
pub fn fts_query(q: &str) -> Option<String> {
    let tokens: Vec<String> = q
        .split(|c: char| !c.is_alphanumeric() && c != '\'')
        .map(|t| t.trim_matches('\''))
        .filter(|t| !t.is_empty())
        .map(|t| format!("\"{}\"*", t.replace('"', "")))
        .collect();
    if tokens.is_empty() { None } else { Some(tokens.join(" ")) }
}

#[tauri::command(async)]
pub fn library_list(
    state: State<AppState>,
    kind: Option<String>,
    query: Option<String>,
    include_archived: Option<bool>,
    with_data: Option<bool>,
    limit: Option<i64>,
) -> AppResult<Vec<Resource>> {
    let ws = state.workspace()?;
    let with_data = with_data.unwrap_or(false);
    let include_archived = include_archived.unwrap_or(false);
    let limit = limit.unwrap_or(5000).clamp(1, 20000);
    ws.with(|c| {
        let mut out = Vec::new();
        let fts = query.as_deref().and_then(fts_query);
        if let Some(fts) = fts {
            let mut stmt = c.prepare(
                "SELECT r.* FROM resources_fts f JOIN resources r ON r.rowid = f.rowid
                 WHERE resources_fts MATCH ?1 AND (?2 IS NULL OR r.kind = ?2) AND (?3 OR r.archived = 0)
                 ORDER BY bm25(resources_fts, 10.0, 1.0) LIMIT ?4",
            )?;
            let rows = stmt.query_map(params![fts, kind, include_archived, limit], |r| row_to_resource(r, with_data))?;
            for r in rows {
                out.push(r?);
            }
        } else {
            let mut stmt = c.prepare(
                "SELECT * FROM resources WHERE (?1 IS NULL OR kind = ?1) AND (?2 OR archived = 0)
                 ORDER BY title COLLATE NOCASE LIMIT ?3",
            )?;
            let rows = stmt.query_map(params![kind, include_archived, limit], |r| row_to_resource(r, with_data))?;
            for r in rows {
                out.push(r?);
            }
        }
        Ok(out)
    })
}

#[tauri::command(async)]
pub fn library_get(state: State<AppState>, id: String) -> AppResult<Resource> {
    let ws = state.workspace()?;
    ws.with(|c| {
        c.query_row("SELECT * FROM resources WHERE id = ?1", params![id], |r| row_to_resource(r, true))
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("resource {id}")))
    })
}

#[tauri::command(async)]
pub fn library_get_many(state: State<AppState>, ids: Vec<String>) -> AppResult<Vec<Resource>> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let mut stmt = c.prepare("SELECT * FROM resources WHERE id = ?1")?;
        let mut out = Vec::new();
        for id in ids {
            if let Some(r) = stmt.query_row(params![id], |r| row_to_resource(r, true)).optional()? {
                out.push(r);
            }
        }
        Ok(out)
    })
}

/// Insert or update a resource. When `expected_revision` is provided and does not match the stored
/// revision, the save is rejected so concurrent edits are never silently overwritten.
#[tauri::command(async)]
pub fn library_save(state: State<AppState>, resource: Resource, expected_revision: Option<i64>) -> AppResult<Resource> {
    if resource.id.trim().is_empty() || resource.kind.trim().is_empty() {
        return Err(AppError::invalid("Resource id and kind are required"));
    }
    let ws = state.workspace()?;
    let saved = ws.with(|c| {
        let tx = c.transaction()?;
        let existing: Option<(i64, i64)> = tx
            .query_row("SELECT revision, created_at FROM resources WHERE id = ?1", params![resource.id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let now = now_ms();
        let mut res = resource.clone();
        match existing {
            Some((rev, created)) => {
                if let Some(exp) = expected_revision {
                    if exp != rev {
                        return Err(AppError::invalid(format!(
                            "\"{}\" was changed elsewhere (revision {rev}); reload before saving",
                            res.title
                        )));
                    }
                }
                res.revision = rev + 1;
                res.created_at = created;
                res.updated_at = now;
                tx.execute(
                    "UPDATE resources SET kind=?2, title=?3, subtitle=?4, search_text=?5, data=?6, revision=?7, archived=?8, updated_at=?9 WHERE id=?1",
                    params![res.id, res.kind, res.title, res.subtitle, res.search_text, serde_json::to_string(&res.data)?, res.revision, res.archived as i64, now],
                )?;
            }
            None => {
                res.revision = 1;
                res.created_at = now;
                res.updated_at = now;
                tx.execute(
                    "INSERT INTO resources(id, kind, title, subtitle, search_text, data, revision, archived, created_at, updated_at)
                     VALUES(?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?8, ?8)",
                    params![res.id, res.kind, res.title, res.subtitle, res.search_text, serde_json::to_string(&res.data)?, res.archived as i64, now],
                )?;
            }
        }
        tx.commit()?;
        Ok(res)
    })?;
    crate::backup::maybe_daily_backup(&ws);
    Ok(saved)
}

/// Save several resources atomically (document import batches, package import).
#[tauri::command(async)]
pub fn library_save_batch(state: State<AppState>, resources: Vec<Resource>) -> AppResult<Vec<Resource>> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let tx = c.transaction()?;
        let now = now_ms();
        let mut out = Vec::new();
        for mut res in resources {
            if res.id.trim().is_empty() {
                return Err(AppError::invalid("Resource id is required"));
            }
            let rev: Option<i64> = tx
                .query_row("SELECT revision FROM resources WHERE id = ?1", params![res.id], |r| r.get(0))
                .optional()?;
            res.revision = rev.map(|r| r + 1).unwrap_or(1);
            res.updated_at = now;
            if res.created_at == 0 {
                res.created_at = now;
            }
            tx.execute(
                "INSERT INTO resources(id, kind, title, subtitle, search_text, data, revision, archived, created_at, updated_at)
                 VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(id) DO UPDATE SET kind=excluded.kind, title=excluded.title, subtitle=excluded.subtitle,
                   search_text=excluded.search_text, data=excluded.data, revision=excluded.revision,
                   archived=excluded.archived, updated_at=excluded.updated_at",
                params![res.id, res.kind, res.title, res.subtitle, res.search_text, serde_json::to_string(&res.data)?, res.revision, res.archived as i64, res.created_at, now],
            )?;
            out.push(res);
        }
        tx.commit()?;
        Ok(out)
    })
}

#[tauri::command(async)]
pub fn library_delete(state: State<AppState>, ids: Vec<String>, permanent: Option<bool>) -> AppResult<()> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let tx = c.transaction()?;
        for id in ids {
            if permanent.unwrap_or(false) {
                tx.execute("DELETE FROM resources WHERE id = ?1", params![id])?;
            } else {
                tx.execute(
                    "UPDATE resources SET archived = 1, updated_at = ?2 WHERE id = ?1",
                    params![id, now_ms()],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    })
}

#[tauri::command(async)]
pub fn library_restore(state: State<AppState>, id: String) -> AppResult<()> {
    let ws = state.workspace()?;
    ws.with(|c| {
        c.execute("UPDATE resources SET archived = 0, updated_at = ?2 WHERE id = ?1", params![id, now_ms()])?;
        Ok(())
    })
}

#[tauri::command(async)]
pub fn library_counts(state: State<AppState>) -> AppResult<Value> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let mut stmt = c.prepare("SELECT kind, COUNT(*) FROM resources WHERE archived = 0 GROUP BY kind")?;
        let mut map = serde_json::Map::new();
        let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
        for row in rows {
            let (k, n) = row?;
            map.insert(k, Value::from(n));
        }
        Ok(Value::Object(map))
    })
}

/* ------------------------------------------------------------------ */
/* Services                                                            */
/* ------------------------------------------------------------------ */

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Service {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub service_date: Option<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub data: Value,
    #[serde(default)]
    pub revision: i64,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
}

fn row_to_service(r: &rusqlite::Row, with_data: bool) -> rusqlite::Result<Service> {
    let data: String = if with_data { r.get("data")? } else { "null".into() };
    Ok(Service {
        id: r.get("id")?,
        name: r.get("name")?,
        service_date: r.get("service_date")?,
        notes: r.get("notes")?,
        data: serde_json::from_str(&data).unwrap_or(Value::Null),
        revision: r.get("revision")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
    })
}

#[tauri::command(async)]
pub fn service_list(state: State<AppState>) -> AppResult<Vec<Service>> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let mut stmt = c.prepare("SELECT * FROM services ORDER BY COALESCE(service_date, '') DESC, updated_at DESC")?;
        let rows = stmt.query_map([], |r| row_to_service(r, false))?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}

#[tauri::command(async)]
pub fn service_get(state: State<AppState>, id: String) -> AppResult<Service> {
    let ws = state.workspace()?;
    ws.with(|c| {
        c.query_row("SELECT * FROM services WHERE id = ?1", params![id], |r| row_to_service(r, true))
            .optional()?
            .ok_or_else(|| AppError::NotFound(format!("service {id}")))
    })
}

#[tauri::command(async)]
pub fn service_save(state: State<AppState>, service: Service) -> AppResult<Service> {
    if service.name.trim().is_empty() {
        return Err(AppError::invalid("A service needs a name"));
    }
    let ws = state.workspace()?;
    let saved = ws.with(|c| {
        let tx = c.transaction()?;
        let now = now_ms();
        let mut s = service.clone();
        let existing: Option<(i64, i64)> = tx
            .query_row("SELECT revision, created_at FROM services WHERE id = ?1", params![s.id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        s.revision = existing.map(|e| e.0 + 1).unwrap_or(1);
        s.created_at = existing.map(|e| e.1).unwrap_or(now);
        s.updated_at = now;
        tx.execute(
            "INSERT INTO services(id, name, service_date, notes, data, revision, created_at, updated_at)
             VALUES(?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name, service_date=excluded.service_date, notes=excluded.notes,
               data=excluded.data, revision=excluded.revision, updated_at=excluded.updated_at",
            params![s.id, s.name, s.service_date, s.notes, serde_json::to_string(&s.data)?, s.revision, s.created_at, now],
        )?;
        tx.commit()?;
        Ok(s)
    })?;
    crate::backup::maybe_daily_backup(&ws);
    Ok(saved)
}

#[tauri::command(async)]
pub fn service_delete(state: State<AppState>, id: String) -> AppResult<()> {
    let ws = state.workspace()?;
    ws.with(|c| {
        c.execute("DELETE FROM services WHERE id = ?1", params![id])?;
        Ok(())
    })
}

/* ------------------------------------------------------------------ */
/* Settings and history                                                */
/* ------------------------------------------------------------------ */

#[tauri::command(async)]
pub fn settings_get(state: State<AppState>, key: String) -> AppResult<Option<Value>> {
    state.workspace()?.get_setting(&key)
}

#[tauri::command(async)]
pub fn settings_set(state: State<AppState>, key: String, value: Value) -> AppResult<()> {
    state.workspace()?.set_setting(&key, &value)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: i64,
    pub at: i64,
    pub service_id: Option<String>,
    pub command: String,
    pub scene_revision: i64,
    pub result: String,
}

pub fn history_add(state: &AppState, service_id: Option<&str>, command: &str, revision: u64, result: &str) {
    if let Ok(ws) = state.workspace() {
        let _ = ws.with(|c| {
            c.execute(
                "INSERT INTO history(at, service_id, command, scene_revision, result) VALUES(?1, ?2, ?3, ?4, ?5)",
                params![now_ms(), service_id, command, revision as i64, result],
            )?;
            // Keep history bounded.
            c.execute("DELETE FROM history WHERE id <= (SELECT MAX(id) - 20000 FROM history)", [])?;
            Ok(())
        });
    }
}

#[tauri::command(async)]
pub fn history_list(state: State<AppState>, limit: Option<i64>) -> AppResult<Vec<HistoryEntry>> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let mut stmt = c.prepare("SELECT id, at, service_id, command, scene_revision, result FROM history ORDER BY id DESC LIMIT ?1")?;
        let rows = stmt.query_map(params![limit.unwrap_or(200)], |r| {
            Ok(HistoryEntry {
                id: r.get(0)?,
                at: r.get(1)?,
                service_id: r.get(2)?,
                command: r.get(3)?,
                scene_revision: r.get(4)?,
                result: r.get(5)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}
