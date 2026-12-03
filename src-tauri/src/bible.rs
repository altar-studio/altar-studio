//! Local Bible packs (FR05–FR08).
//!
//! Pack file format `altar-bible/1` (JSON):
//! {
//!   "format": "altar-bible/1", "id": "kjv", "name": "King James Version", "abbreviation": "KJV",
//!   "language": "en", "version": "1.0",
//!   "rights": { "copyright": "...", "license": "...", "redistribution": "...", "attribution": "..." },
//!   "books": [ { "id": "GEN", "name": "Genesis", "chapters": [ ["In the beginning...", "..."], ... ] } ]
//! }

use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::AppState;
use crate::db::{Workspace, now_ms};
use crate::error::{AppError, AppResult};
use crate::library::fts_query;

#[derive(Deserialize)]
struct PackBook {
    id: String,
    name: String,
    chapters: Vec<Vec<String>>,
}

#[derive(Deserialize)]
struct PackFile {
    format: String,
    id: String,
    name: String,
    abbreviation: String,
    language: String,
    version: String,
    #[serde(default)]
    rights: Value,
    books: Vec<PackBook>,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct BiblePack {
    pub id: String,
    pub name: String,
    pub abbreviation: String,
    pub language: String,
    pub version: String,
    pub rights: Value,
    /// { books: [ { id, name, verses: [verseCountPerChapter...] } ] }
    pub structure: Value,
    pub installed_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VerseRow {
    pub book: String,
    pub chapter: i64,
    pub verse: i64,
    pub text: String,
}

pub fn install_pack_json(ws: &Workspace, json: &str) -> AppResult<BiblePack> {
    let pack: PackFile = serde_json::from_str(json).map_err(|e| AppError::invalid(format!("Not a valid Bible pack: {e}")))?;
    if pack.format != "altar-bible/1" {
        return Err(AppError::invalid(format!("Unsupported Bible pack format \"{}\"", pack.format)));
    }
    if pack.id.trim().is_empty() || pack.books.is_empty() {
        return Err(AppError::invalid("Bible pack has no id or books"));
    }
    let structure = serde_json::json!({
        "books": pack.books.iter().map(|b| serde_json::json!({
            "id": b.id.to_ascii_uppercase(),
            "name": b.name,
            "verses": b.chapters.iter().map(|c| c.len()).collect::<Vec<_>>(),
        })).collect::<Vec<_>>()
    });
    let installed = now_ms();
    ws.with(|c| {
        let tx = c.transaction()?;
        // Replace any previous version of the same translation.
        tx.execute("DELETE FROM verses_fts WHERE rowid IN (SELECT rowid FROM verses_fts_map WHERE translation_id = ?1)", params![pack.id])?;
        tx.execute("DELETE FROM verses_fts_map WHERE translation_id = ?1", params![pack.id])?;
        tx.execute("DELETE FROM bible_packs WHERE id = ?1", params![pack.id])?;
        tx.execute(
            "INSERT INTO bible_packs(id, name, abbreviation, language, version, rights, structure, installed_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
            params![pack.id, pack.name, pack.abbreviation, pack.language, pack.version, serde_json::to_string(&pack.rights)?, serde_json::to_string(&structure)?, installed],
        )?;
        {
            let mut ins = tx.prepare("INSERT INTO verses(translation_id, book, chapter, verse, text) VALUES(?1,?2,?3,?4,?5)")?;
            let mut map = tx.prepare("INSERT INTO verses_fts_map(translation_id, book, chapter, verse) VALUES(?1,?2,?3,?4)")?;
            let mut fts = tx.prepare("INSERT INTO verses_fts(rowid, text) VALUES(?1, ?2)")?;
            for b in &pack.books {
                let book = b.id.to_ascii_uppercase();
                for (ci, ch) in b.chapters.iter().enumerate() {
                    for (vi, text) in ch.iter().enumerate() {
                        ins.execute(params![pack.id, book, ci as i64 + 1, vi as i64 + 1, text])?;
                        map.execute(params![pack.id, book, ci as i64 + 1, vi as i64 + 1])?;
                        let rowid = tx.last_insert_rowid();
                        fts.execute(params![rowid, text])?;
                    }
                }
            }
        }
        tx.commit()?;
        Ok(())
    })?;
    Ok(BiblePack {
        id: pack.id,
        name: pack.name,
        abbreviation: pack.abbreviation,
        language: pack.language,
        version: pack.version,
        rights: pack.rights,
        structure,
        installed_at: installed,
    })
}

#[tauri::command]
pub async fn bible_install(state: State<'_, AppState>, path: String) -> AppResult<BiblePack> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || {
        let meta = std::fs::metadata(&path)?;
        if meta.len() > 64 * 1024 * 1024 {
            return Err(AppError::invalid("Bible pack exceeds 64 MB"));
        }
        let json = std::fs::read_to_string(&path)?;
        install_pack_json(&ws, &json)
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))?
}

#[tauri::command]
pub async fn bible_install_json(state: State<'_, AppState>, json: String) -> AppResult<BiblePack> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || install_pack_json(&ws, &json))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
}

#[tauri::command(async)]
pub fn bible_list(state: State<AppState>) -> AppResult<Vec<BiblePack>> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let mut stmt = c.prepare("SELECT id, name, abbreviation, language, version, rights, structure, installed_at FROM bible_packs ORDER BY name")?;
        let rows = stmt.query_map([], |r| {
            let rights: String = r.get(5)?;
            let structure: String = r.get(6)?;
            Ok(BiblePack {
                id: r.get(0)?,
                name: r.get(1)?,
                abbreviation: r.get(2)?,
                language: r.get(3)?,
                version: r.get(4)?,
                rights: serde_json::from_str(&rights).unwrap_or(Value::Null),
                structure: serde_json::from_str(&structure).unwrap_or(Value::Null),
                installed_at: r.get(7)?,
            })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}

#[tauri::command(async)]
pub fn bible_remove(state: State<AppState>, id: String) -> AppResult<()> {
    let ws = state.workspace()?;
    ws.with(|c| {
        let tx = c.transaction()?;
        tx.execute("DELETE FROM verses_fts WHERE rowid IN (SELECT rowid FROM verses_fts_map WHERE translation_id = ?1)", params![id])?;
        tx.execute("DELETE FROM verses_fts_map WHERE translation_id = ?1", params![id])?;
        tx.execute("DELETE FROM verses WHERE translation_id = ?1", params![id])?;
        tx.execute("DELETE FROM bible_packs WHERE id = ?1", params![id])?;
        tx.commit()?;
        Ok(())
    })
}

#[tauri::command(async)]
pub fn bible_passage(
    state: State<AppState>,
    translation: String,
    book: String,
    chapter: i64,
    start: i64,
    end: i64,
) -> AppResult<Vec<VerseRow>> {
    if end < start {
        return Err(AppError::invalid("End verse is before start verse"));
    }
    let ws = state.workspace()?;
    let rows = ws.with(|c| {
        let mut stmt = c.prepare(
            "SELECT book, chapter, verse, text FROM verses WHERE translation_id = ?1 AND book = ?2 AND chapter = ?3 AND verse BETWEEN ?4 AND ?5 ORDER BY verse",
        )?;
        let rows = stmt.query_map(params![translation, book.to_ascii_uppercase(), chapter, start, end], |r| {
            Ok(VerseRow { book: r.get(0)?, chapter: r.get(1)?, verse: r.get(2)?, text: r.get(3)? })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })?;
    // Every requested verse must exist (FR07: validate before replacing Preview).
    if rows.len() as i64 != end - start + 1 {
        return Err(AppError::invalid(format!(
            "{} {}:{}-{} is not fully available in {}",
            book, chapter, start, end, translation
        )));
    }
    Ok(rows)
}

#[tauri::command(async)]
pub fn bible_search(state: State<AppState>, translation: String, query: String, limit: Option<i64>) -> AppResult<Vec<VerseRow>> {
    let Some(q) = fts_query(&query) else { return Ok(vec![]) };
    let ws = state.workspace()?;
    ws.with(|c| {
        let mut stmt = c.prepare(
            "SELECT m.book, m.chapter, m.verse, v.text FROM verses_fts f
             JOIN verses_fts_map m ON m.rowid = f.rowid
             JOIN verses v ON v.translation_id = m.translation_id AND v.book = m.book AND v.chapter = m.chapter AND v.verse = m.verse
             WHERE verses_fts MATCH ?1 AND m.translation_id = ?2
             ORDER BY bm25(verses_fts) LIMIT ?3",
        )?;
        let rows = stmt.query_map(params![q, translation, limit.unwrap_or(100)], |r| {
            Ok(VerseRow { book: r.get(0)?, chapter: r.get(1)?, verse: r.get(2)?, text: r.get(3)? })
        })?;
        Ok(rows.collect::<Result<Vec<_>, _>>()?)
    })
}
