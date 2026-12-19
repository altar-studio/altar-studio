//! Theme kits (`.altartheme`): one matching look for a whole service, installed in one step.
//!
//! A kit is a ZIP built on the service package's layout and checks (see `package.rs`):
//!
//! ```text
//! manifest.json          { format: "altar-theme/1", id, name, version, author, description, license,
//!                          entries: [{path, size, sha256}], checksumsAlgorithm, ... }  unknown fields ignored
//! kit.json               { defaults: { song, scripture, presentation, announcement }: theme ids,
//!                          breakers: { <role>: breaker id }: logo, welcome, stand, offering, … }
//! resources.json         [ themes and breakers ], every id "kit:<manifest id>:<rest>"
//! assets.json            [ { hash, name, ext, kind } ]
//! assets/<sha256>.<ext>  images and video loops
//! lowerthirds.altarlt    optional lower-third pack, installed with the kit by the control window
//! sample/service.json    optional sample service
//! credits.json           optional [ { file, photographer, photographerUrl, photoUrl, source, changes, … } ]
//! preview/<name>.jpg     optional pictures (the website's; the import dialog shows the first)
//! ```
//!
//! Every theme and breaker id is `kit:<kit id>:<key>`, so importing a newer version of a kit
//! updates its items in place instead of adding "(imported)" copies. A kit can only write ids
//! under its own prefix: it can never replace a church's own themes.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use tauri::State;

use crate::AppState;
use crate::db::{Workspace, now_ms};
use crate::error::{AppError, AppResult};
use crate::library::Resource;
use crate::package::{self, ArchiveSpec, PackageAsset, Verified};

pub const FORMAT: &str = "altar-theme/1";
const LOWER_THIRDS: &str = "lowerthirds.altarlt";
const SAMPLE: &str = "sample/service.json";
/// The import dialog's picture; larger previews are left out rather than sent to the window.
const MAX_PREVIEW_BYTES: usize = 4 * 1024 * 1024;
const KINDS: &[&str] = &["theme", "breaker"];
const DEFAULT_PARTS: &[&str] = &["song", "scripture", "presentation", "announcement"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeKitInspect {
    pub manifest: Value,
    /// kit.json, with every id checked against resources.json.
    pub kit: Value,
    /// Themes and breakers as they will be saved (each carrying `data.kit`).
    pub resources: Vec<Value>,
    pub assets: Vec<PackageAsset>,
    pub credits: Vec<Value>,
    pub has_lower_thirds: bool,
    /// The sample service's name, when the kit has one.
    pub sample: Option<String>,
    /// The first preview picture as a data URL.
    pub preview: Option<String>,
    /// The version of this kit already in the workspace, if any.
    pub installed_version: Option<String>,
    /// Items of this kit already in the workspace, by id.
    pub installed_ids: Vec<String>,
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeKitImport {
    #[serde(flatten)]
    pub inspect: ThemeKitInspect,
    pub added: usize,
    pub updated: usize,
    /// The sample service's id when the kit has one (added now or kept from an earlier install).
    pub sample_service_id: Option<String>,
    pub sample_added: bool,
}

fn spec() -> ArchiveSpec<'static> {
    ArchiveSpec {
        format: FORMAT,
        noun: "Theme kit",
        docs: &|n| {
            matches!(n, "kit.json" | "resources.json" | "assets.json" | "credits.json" | LOWER_THIRDS | SAMPLE)
                || preview_name(n)
        },
        dirs: &["sample/", "preview/"],
        required: &["kit.json", "resources.json"],
        allowed_archives: &[LOWER_THIRDS],
    }
}

fn preview_name(n: &str) -> bool {
    n.strip_prefix("preview/").is_some_and(|f| {
        !f.is_empty() && !f.contains(['/', '\\']) && matches!(f.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).as_deref(), Some("jpg" | "jpeg" | "png" | "webp"))
    })
}

/// Kit ids are reverse-domain style slugs: "altar.kit.sunday-clean".
fn valid_kit_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(b, b'.' | b'-' | b'_'))
        && id.as_bytes()[0].is_ascii_alphanumeric()
}

fn text(v: &Value, k: &str) -> Option<String> {
    v.get(k).and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string)
}

fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            if i <= c.len() {
                out.push(T[(n >> (18 - 6 * i) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Validate a kit completely and return what it contains. Nothing is written anywhere.
fn validate(path: &Path) -> AppResult<(ThemeKitInspect, Verified)> {
    let mut v = package::verify_archive(path, &spec())?;
    let manifest = v.manifest.clone();
    let id = text(&manifest, "id").unwrap_or_default();
    if !valid_kit_id(&id) {
        return Err(AppError::invalid("The theme kit has no valid id in its manifest"));
    }
    let name = text(&manifest, "name").unwrap_or_else(|| id.clone());
    let version = text(&manifest, "version").unwrap_or_else(|| "1.0.0".into());
    let prefix = format!("kit:{id}:");

    let mut resources = package::json_list(&v, "resources.json")?;
    let mut seen = HashSet::new();
    for r in resources.iter_mut() {
        let rid = text(r, "id").unwrap_or_default();
        let kind = text(r, "kind").unwrap_or_default();
        let key = rid.strip_prefix(&prefix).unwrap_or("");
        if key.is_empty() || !r.is_object() {
            return Err(AppError::invalid(format!("The theme kit has an item \"{rid}\" outside its own id ({prefix}…)")));
        }
        if !KINDS.contains(&kind.as_str()) {
            return Err(AppError::invalid(format!("The theme kit has an item \"{rid}\" of kind \"{kind}\"; kits carry themes and breakers")));
        }
        if !seen.insert(rid.clone()) {
            return Err(AppError::invalid(format!("The theme kit lists \"{rid}\" more than once")));
        }
        let data = r.get_mut("data").and_then(Value::as_object_mut).ok_or_else(|| AppError::invalid(format!("The theme kit item \"{rid}\" has no data")))?;
        // Where the item came from, for Kits filters and updates; stamped here so it always matches the id.
        data.insert("kit".into(), json!({ "id": id, "name": name, "version": version, "key": key }));
    }

    let kit = match v.docs.get("kit.json") {
        Some(b) => package::parse_json("kit.json", b)?,
        None => Value::Null,
    };
    if !kit.is_object() {
        return Err(AppError::invalid("kit.json in the theme kit must be an object"));
    }
    let kind_of: HashMap<String, String> = resources.iter().map(|r| (text(r, "id").unwrap_or_default(), text(r, "kind").unwrap_or_default())).collect();
    for (part, rid) in kit.get("defaults").and_then(Value::as_object).into_iter().flatten() {
        if !DEFAULT_PARTS.contains(&part.as_str()) {
            continue;
        }
        let rid = rid.as_str().unwrap_or("");
        if kind_of.get(rid).map(String::as_str) != Some("theme") {
            return Err(AppError::invalid(format!("kit.json names \"{rid}\" as the {part} theme, but the kit has no such theme")));
        }
    }
    for (role, rid) in kit.get("breakers").and_then(Value::as_object).into_iter().flatten() {
        let rid = rid.as_str().unwrap_or("");
        if kind_of.get(rid).map(String::as_str) != Some("breaker") {
            return Err(AppError::invalid(format!("kit.json names \"{rid}\" as the {role} breaker, but the kit has no such breaker")));
        }
    }

    let asset_list = package::json_list(&v, "assets.json")?;
    let assets = package::name_assets(&asset_list, &mut v.assets, &manifest);
    let credits = package::json_list(&v, "credits.json")?;
    let sample = match v.docs.get(SAMPLE) {
        Some(b) => {
            let s = package::parse_json(SAMPLE, b)?;
            if !s.is_object() {
                return Err(AppError::invalid("The theme kit's sample service must be an object"));
            }
            Some(text(&s, "name").unwrap_or_else(|| format!("{name} · Sample service")))
        }
        None => None,
    };
    let mut previews: Vec<&String> = v.docs.keys().filter(|n| preview_name(n)).collect();
    previews.sort();
    let preview = previews.first().and_then(|n| {
        let bytes = &v.docs[*n];
        let mime = match n.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).as_deref() {
            Some("png") => "image/png",
            Some("webp") => "image/webp",
            _ => "image/jpeg",
        };
        (bytes.len() <= MAX_PREVIEW_BYTES).then(|| format!("data:{mime};base64,{}", base64(bytes)))
    });

    let mut warnings = Vec::new();
    let missing = assets.iter().filter(|a| !a.present).count();
    if missing > 0 {
        warnings.push(format!("{missing} media file{} missing from this kit", if missing == 1 { " is" } else { "s are" }));
    }
    let has_lower_thirds = v.docs.contains_key(LOWER_THIRDS);
    Ok((
        ThemeKitInspect {
            manifest,
            kit,
            resources,
            assets,
            credits,
            has_lower_thirds,
            sample,
            preview,
            installed_version: None,
            installed_ids: Vec::new(),
            warnings,
        },
        v,
    ))
}

fn sample_service_id(kit_id: &str) -> String {
    format!("kit:{kit_id}:sample")
}

/// Which of the kit's items the workspace already has, and the version they came from.
fn installed(ws: &Workspace, inspect: &mut ThemeKitInspect) -> AppResult<()> {
    let ids: Vec<String> = inspect.resources.iter().filter_map(|r| text(r, "id")).collect();
    let (found, version) = ws.with(|c| {
        let mut found = Vec::new();
        let mut version = None;
        for id in &ids {
            let data: Option<String> = c.query_row("SELECT data FROM resources WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
            if let Some(d) = data {
                found.push(id.clone());
                if version.is_none() {
                    let d: Value = serde_json::from_str(&d).unwrap_or(Value::Null);
                    version = d.pointer("/kit/version").and_then(Value::as_str).map(str::to_string);
                }
            }
        }
        Ok((found, version))
    })?;
    inspect.installed_version = if found.is_empty() { None } else { version.or_else(|| Some("an earlier version".into())) };
    inspect.installed_ids = found;
    Ok(())
}

fn import_kit(ws: &Workspace, path: &Path) -> AppResult<ThemeKitImport> {
    let (mut inspect, verified) = validate(path)?;
    installed(ws, &mut inspect)?;

    // Assets are content-addressed and idempotent, so they are stored before the database
    // transaction: a later failure leaves only unreferenced files behind.
    let mut zip = package::open_archive(path)?;
    for a in &verified.assets {
        package::import_asset(ws, &mut zip, a)?;
    }

    let mut parsed = Vec::with_capacity(inspect.resources.len());
    for r in &inspect.resources {
        let res: Resource = serde_json::from_value(r.clone()).map_err(|e| AppError::invalid(format!("A theme kit item is malformed: {e}")))?;
        parsed.push(res);
    }
    let kit_id = text(&inspect.manifest, "id").unwrap_or_default();
    let sample = match verified.docs.get(SAMPLE) {
        Some(b) => Some(package::parse_json(SAMPLE, b)?),
        None => None,
    };
    let sample_name = inspect.sample.clone();

    let (added, updated, sample_id, sample_added) = ws.with(|c| {
        let tx = c.transaction()?;
        let now = now_ms();
        let (mut added, mut updated) = (0usize, 0usize);
        for res in &parsed {
            let data = serde_json::to_string(&res.data)?;
            let n = tx.execute(
                "UPDATE resources SET kind = ?2, title = ?3, subtitle = ?4, search_text = ?5, data = ?6,
                     revision = revision + 1, archived = 0, updated_at = ?7
                 WHERE id = ?1",
                params![res.id, res.kind, res.title, res.subtitle, res.search_text, data, now],
            )?;
            if n > 0 {
                updated += 1;
            } else {
                tx.execute(
                    "INSERT INTO resources(id, kind, title, subtitle, search_text, data, revision, archived, created_at, updated_at)
                     VALUES(?1, ?2, ?3, ?4, ?5, ?6, 1, 0, ?7, ?7)",
                    params![res.id, res.kind, res.title, res.subtitle, res.search_text, data, now],
                )?;
                added += 1;
            }
        }
        // The sample service is added once; a later version leaves the church's copy alone.
        let (mut sample_id, mut sample_added) = (None, false);
        if let Some(s) = &sample {
            let id = sample_service_id(&kit_id);
            let exists: Option<String> = tx.query_row("SELECT id FROM services WHERE id = ?1", params![id], |r| r.get(0)).optional()?;
            if exists.is_none() {
                tx.execute(
                    "INSERT INTO services(id, name, service_date, notes, data, revision, created_at, updated_at)
                     VALUES(?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
                    params![
                        id,
                        sample_name.clone().unwrap_or_default(),
                        text(s, "serviceDate"),
                        text(s, "notes").unwrap_or_default(),
                        serde_json::to_string(&s.get("data").cloned().unwrap_or(Value::Null))?,
                        now
                    ],
                )?;
                sample_added = true;
            }
            sample_id = Some(id);
        }
        tx.commit()?;
        Ok((added, updated, sample_id, sample_added))
    })?;
    crate::backup::maybe_daily_backup(ws);
    Ok(ThemeKitImport { inspect, added, updated, sample_service_id: sample_id, sample_added })
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub async fn theme_kit_inspect(state: State<'_, AppState>, path: String) -> AppResult<ThemeKitInspect> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || {
        let (mut inspect, _) = validate(Path::new(&path))?;
        installed(&ws, &mut inspect)?;
        Ok(inspect)
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))?
}

#[tauri::command]
pub async fn theme_kit_import(state: State<'_, AppState>, path: String) -> AppResult<ThemeKitImport> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || import_kit(&ws, Path::new(&path)))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
}

/// The kit's verified lower-third pack, for the control window's pack installer.
#[tauri::command]
pub async fn theme_kit_lower_thirds(path: String) -> AppResult<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        let (_, mut v) = validate(Path::new(&path))?;
        let bytes = v.docs.remove(LOWER_THIRDS).ok_or_else(|| AppError::invalid("This theme kit has no lower-third pack"))?;
        Ok(tauri::ipc::Response::new(bytes))
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn write_kit(path: &Path, files: &[(&str, Vec<u8>)], manifest_extra: Value) {
        let mut zip = zip::ZipWriter::new(std::fs::File::create(path).unwrap());
        let mut entries = Vec::new();
        for (name, bytes) in files {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(bytes).unwrap();
            entries.push(json!({ "path": name, "size": bytes.len(), "sha256": package::sha256_hex(bytes) }));
        }
        let mut manifest = json!({ "format": FORMAT, "id": "test.kit", "name": "Test Kit", "version": "1.0.0", "entries": entries, "licensedTo": "Grace Church" });
        for (k, v) in manifest_extra.as_object().unwrap() {
            manifest[k] = v.clone();
        }
        zip.start_file("manifest.json", SimpleFileOptions::default()).unwrap();
        zip.write_all(&serde_json::to_vec(&manifest).unwrap()).unwrap();
        zip.finish().unwrap();
    }

    fn theme(id: &str, title: &str, color: &str) -> Value {
        json!({ "id": id, "kind": "theme", "title": title, "subtitle": "", "searchText": "", "data": { "appliesTo": ["song"], "background": { "type": "color", "color": color } } })
    }

    fn kit_files(_color: &str, resources: Value, kit: Value) -> Vec<(&'static str, Vec<u8>)> {
        let photo = b"\xff\xd8\xff not really a jpeg".to_vec();
        let hash = package::sha256_hex(&photo);
        vec![
            ("kit.json", serde_json::to_vec(&kit).unwrap()),
            ("resources.json", serde_json::to_vec(&resources).unwrap()),
            ("assets.json", serde_json::to_vec(&json!([{ "hash": hash, "name": "sky - Photo by A on Unsplash.jpg", "ext": "jpg", "kind": "image" }])).unwrap()),
            (Box::leak(format!("assets/{hash}.jpg").into_boxed_str()), photo),
            ("credits.json", serde_json::to_vec(&json!([{ "file": "sky.jpg", "photographer": "A" }])).unwrap()),
            ("sample/service.json", serde_json::to_vec(&json!({ "name": "Test Kit · Sample service", "data": { "items": [] } })).unwrap()),
            ("preview/cover.jpg", b"\xff\xd8\xff".to_vec()),
        ]
    }

    fn temp(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("altar-kit-{}-{name}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn imports_and_updates_in_place() {
        let ws_root = temp("ws");
        let ws = Workspace::open(&ws_root).unwrap();
        let kit = json!({ "defaults": { "song": "kit:test.kit:theme:song" }, "breakers": { "logo": "kit:test.kit:breaker:logo" } });
        let breaker = json!({ "id": "kit:test.kit:breaker:logo", "kind": "breaker", "title": "Logo", "data": { "mode": "held", "background": { "type": "color", "color": "#000" }, "isLogo": true } });

        let v1 = temp("v1.altartheme");
        write_kit(&v1, &kit_files("#111", json!([theme("kit:test.kit:theme:song", "Songs", "#111"), breaker]), kit.clone()), json!({}));
        let inspect = theme_kit_inspect_blocking(&ws, &v1);
        assert_eq!(inspect.resources.len(), 2);
        assert!(inspect.preview.as_deref().is_some_and(|p| p.starts_with("data:image/jpeg;base64,")));
        assert_eq!(inspect.installed_version, None);
        assert_eq!(inspect.resources[0]["data"]["kit"]["key"], "theme:song");

        let first = import_kit(&ws, &v1).unwrap();
        assert_eq!((first.added, first.updated, first.sample_added), (2, 0, true));

        let v2 = temp("v2.altartheme");
        write_kit(&v2, &kit_files("#222", json!([theme("kit:test.kit:theme:song", "Songs", "#222"), breaker]), kit), json!({ "version": "1.1.0" }));
        assert_eq!(theme_kit_inspect_blocking(&ws, &v2).installed_version.as_deref(), Some("1.0.0"));
        let second = import_kit(&ws, &v2).unwrap();
        assert_eq!((second.added, second.updated, second.sample_added), (0, 2, false));
        assert_eq!(second.sample_service_id.as_deref(), Some("kit:test.kit:sample"));

        let count: i64 = ws.with(|c| Ok(c.query_row("SELECT COUNT(*) FROM resources", [], |r| r.get(0))?)).unwrap();
        assert_eq!(count, 2, "no copies");
        let data: String = ws
            .with(|c| Ok(c.query_row("SELECT data FROM resources WHERE id = 'kit:test.kit:theme:song'", [], |r| r.get(0))?))
            .unwrap();
        let data: Value = serde_json::from_str(&data).unwrap();
        assert_eq!(data["background"]["color"], "#222");
        assert_eq!(data["kit"]["version"], "1.1.0");
        let services: i64 = ws.with(|c| Ok(c.query_row("SELECT COUNT(*) FROM services", [], |r| r.get(0))?)).unwrap();
        assert_eq!(services, 1);
        for p in [v1, v2] {
            let _ = std::fs::remove_file(p);
        }
        let _ = std::fs::remove_dir_all(&ws_root);
    }

    fn theme_kit_inspect_blocking(ws: &Workspace, path: &Path) -> ThemeKitInspect {
        let (mut inspect, _) = validate(path).unwrap();
        installed(ws, &mut inspect).unwrap();
        inspect
    }

    #[test]
    fn rejects_items_outside_the_kit() {
        let kit = json!({ "defaults": {} });
        let p = temp("evil.altartheme");
        write_kit(&p, &kit_files("#000", json!([theme("church-theme-1", "Our theme", "#000")]), kit.clone()), json!({}));
        assert!(validate(&p).err().unwrap().to_string().contains("outside its own id"));

        write_kit(&p, &kit_files("#000", json!([theme("kit:other.kit:theme:song", "Songs", "#000")]), kit.clone()), json!({}));
        assert!(validate(&p).is_err());

        let song = json!({ "id": "kit:test.kit:song", "kind": "song", "title": "Song", "data": {} });
        write_kit(&p, &kit_files("#000", json!([song]), kit), json!({}));
        assert!(validate(&p).err().unwrap().to_string().contains("kind \"song\""));

        write_kit(&p, &kit_files("#000", json!([theme("kit:test.kit:theme:song", "Songs", "#000")]), json!({ "defaults": { "song": "kit:test.kit:theme:nope" } })), json!({}));
        assert!(validate(&p).err().unwrap().to_string().contains("no such theme"));
        let _ = std::fs::remove_file(p);
    }

    #[test]
    fn rejects_tampered_and_unexpected_entries() {
        let kit = json!({});
        let p = temp("bad.altartheme");
        let mut files = kit_files("#000", json!([theme("kit:test.kit:theme:song", "Songs", "#000")]), kit.clone());
        files.push(("extra/notes.txt", b"hi".to_vec()));
        write_kit(&p, &files, json!({}));
        assert!(validate(&p).err().unwrap().to_string().contains("unexpected file"));

        let mut files = kit_files("#000", json!([theme("kit:test.kit:theme:song", "Songs", "#000")]), kit.clone());
        files.push(("preview/inner.altar", b"PK".to_vec()));
        write_kit(&p, &files, json!({}));
        assert!(validate(&p).err().unwrap().to_string().contains("nested archive"));

        write_kit(&p, &kit_files("#000", json!([]), kit), json!({ "format": "altar-package/1" }));
        assert!(validate(&p).err().unwrap().to_string().contains("Unsupported format"));
        let _ = std::fs::remove_file(p);
    }

    /// Point ALTAR_THEME_DIR at a folder of built .altartheme files (scripts/build-theme-kits.ts) to
    /// check each validates, imports with every photo and its sample service, and imports again in
    /// place. Skipped when unset.
    #[test]
    fn built_kits_import_and_reinstall_in_place() {
        let Ok(dir) = std::env::var("ALTAR_THEME_DIR") else { return };
        let mut kits: Vec<std::path::PathBuf> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|e| e == "altartheme"))
            .collect();
        kits.sort();
        assert!(!kits.is_empty(), "no .altartheme files in {dir}");
        let root = temp("built");
        let ws = Workspace::open(&root).unwrap();
        for kit in &kits {
            let (inspect, v) = validate(kit).unwrap_or_else(|e| panic!("{}: {e}", kit.display()));
            assert!(inspect.warnings.is_empty(), "{}: {:?}", kit.display(), inspect.warnings);
            assert!(inspect.has_lower_thirds && inspect.sample.is_some(), "{}", kit.display());
            assert_eq!(inspect.credits.len(), v.assets.len(), "{}: a credit per photo", kit.display());
            let first = import_kit(&ws, kit).unwrap();
            assert!(first.sample_added && first.updated == 0, "{}", kit.display());
            for a in &v.assets {
                assert!(crate::assets::get_asset(&ws, &a.hash).unwrap().is_some(), "{}: photo not imported", kit.display());
            }
            let again = import_kit(&ws, kit).unwrap();
            assert_eq!((again.added, again.updated, again.sample_added), (0, first.added, false), "{}", kit.display());
            println!("{}: {} items, {} photos, preview {}", kit.file_name().unwrap().to_string_lossy(), first.added, v.assets.len(), inspect.preview.is_some());
        }
        let items: i64 = ws.with(|c| Ok(c.query_row("SELECT COUNT(*) FROM resources WHERE title LIKE '%(imported)'", [], |r| r.get(0))?)).unwrap();
        assert_eq!(items, 0);
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn base64_matches_known_values() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }
}
