//! Workspace storage: one SQLite database plus immutable hash-addressed asset files.
//!
//! Spec "Storage rules": SQLite transactions, foreign keys, versioned migrations and indexed
//! Unicode search. Only one app instance writes a workspace (enforced by the single-instance plugin).

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use rusqlite::{Connection, OptionalExtension, params};

use crate::error::{AppError, AppResult};

pub struct Workspace {
    pub root: PathBuf,
    pub conn: Mutex<Connection>,
}

pub fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

const MIGRATIONS: &[&str] = &[
    // v1 — initial schema
    r#"
    CREATE TABLE resources (
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        subtitle TEXT NOT NULL DEFAULT '',
        search_text TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );
    CREATE INDEX resources_kind ON resources(kind, archived, title COLLATE NOCASE);
    CREATE VIRTUAL TABLE resources_fts USING fts5(
        title, search_text, content='resources', content_rowid='rowid',
        tokenize='unicode61 remove_diacritics 2', prefix='2 3'
    );
    CREATE TRIGGER resources_ai AFTER INSERT ON resources BEGIN
        INSERT INTO resources_fts(rowid, title, search_text) VALUES (new.rowid, new.title, new.search_text);
    END;
    CREATE TRIGGER resources_ad AFTER DELETE ON resources BEGIN
        INSERT INTO resources_fts(resources_fts, rowid, title, search_text) VALUES('delete', old.rowid, old.title, old.search_text);
    END;
    CREATE TRIGGER resources_au AFTER UPDATE ON resources BEGIN
        INSERT INTO resources_fts(resources_fts, rowid, title, search_text) VALUES('delete', old.rowid, old.title, old.search_text);
        INSERT INTO resources_fts(rowid, title, search_text) VALUES (new.rowid, new.title, new.search_text);
    END;

    CREATE TABLE services (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        service_date TEXT,
        notes TEXT NOT NULL DEFAULT '',
        data TEXT NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
    );

    CREATE TABLE assets (
        hash TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        ext TEXT NOT NULL,
        kind TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        rel_path TEXT NOT NULL,
        meta TEXT NOT NULL DEFAULT '{}',
        archived INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
    );

    CREATE TABLE bible_packs (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        abbreviation TEXT NOT NULL,
        language TEXT NOT NULL,
        version TEXT NOT NULL,
        rights TEXT NOT NULL DEFAULT '{}',
        structure TEXT NOT NULL,
        installed_at INTEGER NOT NULL
    );
    CREATE TABLE verses (
        translation_id TEXT NOT NULL REFERENCES bible_packs(id) ON DELETE CASCADE,
        book TEXT NOT NULL,
        chapter INTEGER NOT NULL,
        verse INTEGER NOT NULL,
        text TEXT NOT NULL,
        PRIMARY KEY (translation_id, book, chapter, verse)
    ) WITHOUT ROWID;
    CREATE TABLE verses_fts_map (
        rowid INTEGER PRIMARY KEY,
        translation_id TEXT NOT NULL,
        book TEXT NOT NULL,
        chapter INTEGER NOT NULL,
        verse INTEGER NOT NULL
    );
    CREATE INDEX verses_fts_map_tr ON verses_fts_map(translation_id);
    CREATE VIRTUAL TABLE verses_fts USING fts5(text, tokenize='unicode61 remove_diacritics 2');

    CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
    );

    CREATE TABLE history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        at INTEGER NOT NULL,
        service_id TEXT,
        command TEXT NOT NULL,
        scene_revision INTEGER NOT NULL,
        result TEXT NOT NULL
    );
    "#,
];

impl Workspace {
    pub fn open(root: &Path) -> AppResult<Self> {
        std::fs::create_dir_all(root)?;
        std::fs::create_dir_all(root.join("assets"))?;
        std::fs::create_dir_all(root.join("backups"))?;
        let db_path = root.join("altar.db");
        let existed = db_path.exists();
        let mut conn = Connection::open(&db_path)?;
        conn.pragma_update(None, "journal_mode", "WAL")?;
        conn.pragma_update(None, "foreign_keys", "ON")?;
        conn.pragma_update(None, "synchronous", "NORMAL")?;

        let version: i64 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if (version as usize) < MIGRATIONS.len() {
            // Backup before schema migration (NFR02).
            if existed && version > 0 {
                let name = format!("pre-migration-v{}-{}.db", version, chrono::Utc::now().format("%Y%m%d-%H%M%S"));
                let target = root.join("backups").join(name);
                conn.execute("VACUUM INTO ?1", params![target.to_string_lossy()])?;
            }
            let tx = conn.transaction()?;
            for (i, sql) in MIGRATIONS.iter().enumerate().skip(version as usize) {
                tx.execute_batch(sql)?;
                tx.pragma_update(None, "user_version", (i + 1) as i64)?;
            }
            tx.commit()?;
        }

        Ok(Workspace { root: root.to_path_buf(), conn: Mutex::new(conn) })
    }

    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> AppResult<T>) -> AppResult<T> {
        let mut guard = self.conn.lock().map_err(|_| AppError::invalid("Workspace lock poisoned"))?;
        f(&mut guard)
    }

    pub fn get_setting(&self, key: &str) -> AppResult<Option<serde_json::Value>> {
        self.with(|c| {
            let v: Option<String> = c
                .query_row("SELECT value FROM settings WHERE key = ?1", params![key], |r| r.get(0))
                .optional()?;
            Ok(match v {
                Some(s) => Some(serde_json::from_str(&s)?),
                None => None,
            })
        })
    }

    pub fn set_setting(&self, key: &str, value: &serde_json::Value) -> AppResult<()> {
        self.with(|c| {
            c.execute(
                "INSERT INTO settings(key, value) VALUES(?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                params![key, serde_json::to_string(value)?],
            )?;
            Ok(())
        })
    }
}
