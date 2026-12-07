//! Local Bible packs (FR05–FR08).
//!
//! Pack file format `altar-bible/1` (JSON):
//! {
//!   "format": "altar-bible/1", "id": "kjv", "name": "King James Version", "abbreviation": "KJV",
//!   "language": "en", "version": "1.0",
//!   "rights": { "copyright": "...", "license": "...", "redistribution": "...", "attribution": "..." },
//!   "books": [ { "id": "GEN", "name": "Genesis", "chapters": [ ["In the beginning...", "..."], ... ] } ]
//! }
//!
//! Installing also accepts a Bible SuperSearch JSON export
//! (`{ "metadata": {...}, "verses": [ { "book": 1, "chapter": 1, "verse": 1, "text": "..." } ] }`),
//! which is converted to a pack on the way in (see [`convert_supersearch`]).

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

/// USFM ids of the 66 books, in Protestant canon order (Bible SuperSearch numbers them 1–66).
const BOOK_IDS: [&str; 66] = [
    "GEN", "EXO", "LEV", "NUM", "DEU", "JOS", "JDG", "RUT", "1SA", "2SA", "1KI", "2KI", "1CH", "2CH", "EZR", "NEH", "EST",
    "JOB", "PSA", "PRO", "ECC", "SNG", "ISA", "JER", "LAM", "EZK", "DAN", "HOS", "JOL", "AMO", "OBA", "JON", "MIC", "NAM",
    "HAB", "ZEP", "HAG", "ZEC", "MAL", "MAT", "MRK", "LUK", "JHN", "ACT", "ROM", "1CO", "2CO", "GAL", "EPH", "PHP", "COL",
    "1TH", "2TH", "1TI", "2TI", "TIT", "PHM", "HEB", "JAS", "1PE", "2PE", "1JN", "2JN", "3JN", "JUD", "REV",
];

/// Removes paragraph marks (¶), HTML tags, braces, original-language verse numbers such as
/// "(H13-1)", and the spaces some sources put between Chinese characters; collapses whitespace.
fn clean_verse_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_tag = false;
    for ch in text.chars() {
        match ch {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                out.push(' ');
            }
            _ if in_tag => {}
            '¶' => out.push(' '),
            '{' | '}' => {}
            _ => out.push(ch),
        }
    }
    let words: Vec<&str> = out.split_whitespace().filter(|w| !is_verse_marker(w)).collect();
    let mut joined = String::with_capacity(out.len());
    for (i, w) in words.iter().enumerate() {
        if i > 0 {
            let prev = words[i - 1].chars().last().unwrap_or(' ');
            let next = w.chars().next().unwrap_or(' ');
            if !(is_cjk(prev) && is_cjk(next)) {
                joined.push(' ');
            }
        }
        joined.push_str(w);
    }
    joined
}

/// "(H13-1)", "(H13:1)", "(G13-12)": the verse's number in the Hebrew or Greek text.
fn is_verse_marker(word: &str) -> bool {
    let Some(inner) = word.strip_prefix("(H").or_else(|| word.strip_prefix("(G")).and_then(|w| w.strip_suffix(')')) else {
        return false;
    };
    let mut parts = inner.splitn(2, ['-', ':']);
    let num = |s: Option<&str>| s.is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()));
    num(parts.next()) && num(parts.next())
}

fn is_cjk(c: char) -> bool {
    matches!(c, '\u{3000}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{f900}'..='\u{faff}' | '\u{ff00}'..='\u{ffef}')
}

fn meta_str<'a>(meta: &'a Value, key: &str) -> &'a str {
    meta.get(key).and_then(Value::as_str).map(str::trim).unwrap_or("")
}

/// Converts a Bible SuperSearch JSON export to a pack. Verses are placed by number; a verse
/// missing from the source is left empty and a repeated verse number keeps its first text.
/// Books outside the 66-book canon are skipped.
fn convert_supersearch(root: &Value) -> AppResult<PackFile> {
    let meta = root.get("metadata").cloned().unwrap_or(Value::Null);
    let verses = root.get("verses").and_then(Value::as_array).ok_or_else(|| AppError::invalid("Bible file has no verses"))?;
    // book index → (name, chapters[chapter] → verses[verse])
    let mut books: Vec<Option<(String, Vec<Vec<Option<String>>>)>> = vec![None; 66];
    for v in verses {
        let num = |k: &str| v.get(k).and_then(|x| x.as_u64().or_else(|| x.as_str().and_then(|s| s.trim().parse().ok())));
        let (Some(b), Some(c), Some(n)) = (num("book"), num("chapter"), num("verse")) else { continue };
        if !(1..=66).contains(&b) || c == 0 || n == 0 || c > 200 || n > 300 {
            continue;
        }
        let text = clean_verse_text(v.get("text").and_then(Value::as_str).unwrap_or(""));
        let (_, chapters) = books[b as usize - 1].get_or_insert_with(|| {
            let name = v.get("book_name").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
            (name.unwrap_or(BOOK_IDS[b as usize - 1]).to_string(), Vec::new())
        });
        if chapters.len() < c as usize {
            chapters.resize(c as usize, Vec::new());
        }
        let ch = &mut chapters[c as usize - 1];
        if ch.len() < n as usize {
            ch.resize(n as usize, None);
        }
        if ch[n as usize - 1].is_none() {
            ch[n as usize - 1] = Some(text);
        }
    }
    let books: Vec<PackBook> = books
        .into_iter()
        .enumerate()
        .filter_map(|(i, b)| b.map(|(name, chapters)| (i, name, chapters)))
        .map(|(i, name, chapters)| PackBook {
            id: BOOK_IDS[i].to_string(),
            name,
            chapters: chapters.into_iter().map(|c| c.into_iter().map(Option::unwrap_or_default).collect()).collect(),
        })
        .collect();

    let module = meta_str(&meta, "module");
    let name = meta_str(&meta, "name");
    let short = meta_str(&meta, "shortname");
    let id: String = if module.is_empty() { short } else { module }
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let abbreviation = if !short.is_empty() && short.chars().count() <= 12 { short.to_string() } else { id.to_ascii_uppercase() };
    let year = meta_str(&meta, "year");
    let statement = meta_str(&meta, "copyright_statement");
    let non_commercial = statement.to_ascii_lowercase().contains("non-commercial");
    let mut rights = serde_json::json!({
        "copyright": if statement.is_empty() { "See the source of this Bible for its copyright terms." } else { statement },
        "attribution": abbreviation,
    });
    if non_commercial {
        rights["note"] = Value::String("Licensed for non-commercial use only.".into());
    }
    Ok(PackFile {
        format: "altar-bible/1".into(),
        id,
        name: if name.is_empty() { short.to_string() } else { name.to_string() },
        abbreviation,
        language: meta_str(&meta, "lang_short").to_string(),
        version: if year.is_empty() { meta_str(&meta, "module_version").to_string() } else { year.to_string() },
        rights,
        books,
    })
}

fn parse_pack(json: &str) -> AppResult<PackFile> {
    let root: Value = serde_json::from_str(json).map_err(|e| AppError::invalid(format!("Not a valid Bible file: {e}")))?;
    if root.get("format").is_none() && root.get("verses").is_some() {
        return convert_supersearch(&root);
    }
    serde_json::from_value(root).map_err(|e| AppError::invalid(format!("Not a valid Bible pack: {e}")))
}

pub fn install_pack_json(ws: &Workspace, json: &str) -> AppResult<BiblePack> {
    let pack = parse_pack(json)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_supersearch_export() {
        let json = r#"{"metadata":{"name":"Louis Segond 1910","shortname":"Segond 1910","module":"segond_1910","year":"1910","lang_short":"fr","copyright_statement":"This Bible is in the Public Domain."},
          "verses":[
            {"book_name":"Genèse","book":1,"chapter":1,"verse":1,"text":"¶ Au commencement, Dieu créa les cieux et la terre."},
            {"book_name":"Genèse","book":1,"chapter":1,"verse":3,"text":"Dieu dit:<br wp=\"br1\">Que la lumière soit!"},
            {"book_name":"Genèse","book":1,"chapter":1,"verse":3,"text":"duplicate"},
            {"book_name":"Jean","book":43,"chapter":3,"verse":16,"text":"(H3-16) 神 爱 世 人 ， 甚 至{} 将 Jesus Christ 赐 给"},
            {"book_name":"Apocalypse ","book":66,"chapter":22,"verse":21,"text":"Amen."},
            {"book_name":"Extra","book":70,"chapter":1,"verse":1,"text":"skipped"}]}"#;
        let pack = parse_pack(json).unwrap();
        assert_eq!(pack.id, "segond_1910");
        assert_eq!(pack.abbreviation, "Segond 1910");
        assert_eq!(pack.language, "fr");
        assert_eq!(pack.version, "1910");
        assert_eq!(pack.books.len(), 3);
        assert_eq!(pack.books[1].chapters[2][15], "神爱世人，甚至将 Jesus Christ 赐给");
        assert_eq!(pack.books[0].id, "GEN");
        assert_eq!(pack.books[0].chapters[0], vec!["Au commencement, Dieu créa les cieux et la terre.", "", "Dieu dit: Que la lumière soit!"]);
        assert_eq!(pack.books[2].id, "REV");
        assert_eq!(pack.books[2].name, "Apocalypse");
        assert_eq!(pack.books[2].chapters.len(), 22);
        assert!(pack.rights.get("note").is_none());
    }

    #[test]
    fn still_reads_native_packs() {
        let json = r#"{"format":"altar-bible/1","id":"x","name":"X","abbreviation":"X","language":"en","version":"1","books":[{"id":"gen","name":"Genesis","chapters":[["a"]]}]}"#;
        assert_eq!(parse_pack(json).unwrap().id, "x");
    }
}

#[cfg(test)]
mod install_check {
    use super::*;

    /// Installs the bundled packs (and optionally SuperSearch exports listed in BIBLE_CHECK_FILES)
    /// into a throwaway workspace. Run with `cargo test --lib install_check -- --ignored`.
    #[test]
    #[ignore]
    fn installs_bundled_and_listed_files() {
        let dir = std::env::temp_dir().join(format!("altar-bible-check-{}", std::process::id()));
        let ws = Workspace::open(&dir).unwrap();
        let assets = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../src/assets/bible");
        let mut files: Vec<_> = std::fs::read_dir(&assets).unwrap().map(|e| e.unwrap().path()).collect();
        if let Ok(extra) = std::env::var("BIBLE_CHECK_FILES") {
            files.extend(extra.split(':').map(std::path::PathBuf::from));
        }
        for f in files {
            let pack = install_pack_json(&ws, &std::fs::read_to_string(&f).unwrap()).unwrap();
            let verses: i64 = ws.with(|c| Ok(c.query_row("SELECT count(*) FROM verses WHERE translation_id = ?1", params![pack.id], |r| r.get(0))?)).unwrap();
            let jn: String = ws
                .with(|c| Ok(c.query_row("SELECT text FROM verses WHERE translation_id = ?1 AND book IN ('JHN','GEN') AND chapter IN (1,3) AND verse IN (1,16) ORDER BY book DESC LIMIT 1", params![pack.id], |r| r.get(0))?))
                .unwrap();
            println!("{} [{}] {} verses | JHN 3:16 or GEN 1:1 {}", pack.id, pack.abbreviation, verses, jn);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
