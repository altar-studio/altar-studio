//! Portable service packages (`.altar`).
//!
//! A package is a ZIP archive with a fixed, flat layout:
//!
//! ```text
//! manifest.json          { format: "altar-package/1", entries: [{path, size, sha256}], checksumsAlgorithm, missingAssets, ... }
//! service.json           the service (as the control window serialises it)
//! resources.json         [ library resources referenced by the service ]
//! assets.json            [ { hash, name, ext, kind } ]
//! assets/<sha256>.<ext>  media files, named by the SHA-256 of their bytes
//! ```
//!
//! Packages come from other machines, so nothing inside one is trusted until it has been
//! validated: entry names, sizes, compression ratios and every checksum are checked before any
//! byte is written to the workspace.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, Write};
use std::path::{Path, PathBuf};

use rusqlite::{OptionalExtension, params};
use serde::Serialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::State;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::AppState;
use crate::assets;
use crate::db::{Workspace, now_ms};
use crate::error::{AppError, AppResult};
use crate::library::{Resource, Service};

const FORMAT: &str = "altar-package/1";
const MAX_ENTRIES: usize = 10_000;
const MAX_TOTAL_UNCOMPRESSED: u64 = 20 * 1024 * 1024 * 1024;
const MAX_RATIO: u64 = 100;
/// Compression ratios are only meaningful for entries large enough to matter: a few kilobytes of
/// repetitive JSON can legitimately deflate better than 100:1 but can never be a zip bomb.
const RATIO_EXEMPT_BYTES: u64 = 1024 * 1024;
/// Upper bound for the JSON documents (manifest, service, resources, asset list).
const MAX_JSON_BYTES: u64 = 256 * 1024 * 1024;
/// Assets up to this size are imported from memory; larger ones are streamed through a
/// temporary file so a multi-gigabyte video never has to fit in RAM.
const IN_MEMORY_ASSET_LIMIT: u64 = 256 * 1024 * 1024;

const BLOCKED_EXTENSIONS: &[&str] = &["exe", "dll", "bat", "cmd", "com", "sh", "ps1", "app", "msi", "scr", "js", "vbs", "jar"];
const ARCHIVE_EXTENSIONS: &[&str] = &["zip", "7z", "rar", "altar", "altarlt", "altartheme"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageExportResult {
    pub size: u64,
    pub entries: u32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageAsset {
    pub hash: String,
    pub name: String,
    /// True when the asset's bytes are included in the package.
    pub present: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageInspect {
    pub manifest: Value,
    pub service: Value,
    pub resources: Vec<Value>,
    pub assets: Vec<PackageAsset>,
    pub warnings: Vec<String>,
}

/// An asset entry that passed validation and can be imported.
pub(crate) struct AssetEntry {
    pub(crate) entry_name: String,
    pub(crate) hash: String,
    pub(crate) ext: String,
    pub(crate) name: String,
    pub(crate) size: u64,
}

pub(crate) fn is_sha256_hex(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

pub(crate) fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn extension_of(name: &str) -> Option<String> {
    let file = name.rsplit('/').next().unwrap_or(name);
    file.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase())
}

/// Keep only the final path component of a display name and make sure it carries `ext`,
/// because `assets::import_bytes` derives the stored extension from the name.
fn safe_asset_name(name: &str, hash: &str, ext: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
    let base = if base.is_empty() { hash } else { base };
    if extension_of(base).as_deref() == Some(ext) { base.to_string() } else { format!("{base}.{ext}") }
}

/* ------------------------------------------------------------------ */
/* Export                                                              */
/* ------------------------------------------------------------------ */

fn add_bytes<W: Write + Seek>(
    zip: &mut ZipWriter<W>,
    entries: &mut Vec<Value>,
    name: &str,
    bytes: &[u8],
) -> AppResult<()> {
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file(name, opts)?;
    zip.write_all(bytes)?;
    entries.push(json!({ "path": name, "size": bytes.len() as u64, "sha256": sha256_hex(bytes) }));
    Ok(())
}

/// Write an archive in the package layout: `docs` in order, then each asset under
/// `assets/<hash>.<ext>` with `assets.json`, then `manifest.json` carrying `format`, the
/// checksums of every entry and the hashes of assets the workspace no longer has. Returns the
/// number of entries.
pub(crate) fn write_archive(
    ws: &Workspace,
    target: &Path,
    mut manifest: Value,
    format: &str,
    docs: &[(String, Vec<u8>)],
    asset_hashes: &[String],
) -> AppResult<u32> {
    let file = File::create(target)?;
    let mut zip = ZipWriter::new(BufWriter::new(file));
    let mut entries: Vec<Value> = Vec::new();

    for (name, bytes) in docs {
        add_bytes(&mut zip, &mut entries, name, bytes)?;
    }

    let mut seen = HashSet::new();
    let mut listed = Vec::new();
    let mut missing = Vec::new();
    for hash in asset_hashes {
        let hash = hash.trim().to_ascii_lowercase();
        if !seen.insert(hash.clone()) {
            continue;
        }
        let asset = if is_sha256_hex(&hash) { assets::get_asset(ws, &hash)? } else { None };
        let Some(asset) = asset else {
            missing.push(hash);
            continue;
        };
        let Ok(mut src) = File::open(&asset.path) else {
            missing.push(hash);
            continue;
        };
        let len = src.metadata()?.len();
        // Media is already compressed; storing it avoids burning CPU for no gain.
        let opts = SimpleFileOptions::default()
            .compression_method(CompressionMethod::Stored)
            .large_file(len >= u32::MAX as u64);
        let entry_name = format!("assets/{}.{}", asset.hash, asset.ext);
        zip.start_file(entry_name.as_str(), opts)?;
        let mut hasher = Sha256::new();
        let mut buf = vec![0u8; 1 << 20];
        let mut size = 0u64;
        loop {
            let n = src.read(&mut buf)?;
            if n == 0 {
                break;
            }
            hasher.update(&buf[..n]);
            zip.write_all(&buf[..n])?;
            size += n as u64;
        }
        entries.push(json!({ "path": entry_name, "size": size, "sha256": hex::encode(hasher.finalize()) }));
        listed.push(json!({ "hash": asset.hash, "name": asset.name, "ext": asset.ext, "kind": asset.kind }));
    }
    add_bytes(&mut zip, &mut entries, "assets.json", &serde_json::to_vec_pretty(&listed)?)?;

    let obj = manifest
        .as_object_mut()
        .ok_or_else(|| AppError::invalid("The package manifest must be a JSON object"))?;
    obj.insert("format".into(), json!(format));
    obj.insert("checksumsAlgorithm".into(), json!("sha256"));
    obj.insert("missingAssets".into(), json!(missing));
    let entry_count = entries.len() as u32 + 1; // + manifest.json itself
    obj.insert("entries".into(), Value::Array(entries));
    let manifest_bytes = serde_json::to_vec_pretty(&manifest)?;
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    zip.start_file("manifest.json", opts)?;
    zip.write_all(&manifest_bytes)?;

    let writer = zip.finish()?;
    let file = writer.into_inner().map_err(|e| AppError::Io(e.into_error()))?;
    file.sync_all()?;
    Ok(entry_count)
}

/// Write to `<path>.partial`, then move it into place, so a failed or interrupted export never
/// leaves a broken file under the real name. `write` returns the entry count; `check` may reject
/// the finished file before it is moved.
pub(crate) fn save_atomically(
    path: &Path,
    ext: &str,
    noun: &str,
    write: impl FnOnce(&Path) -> AppResult<u32>,
    check: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<PackageExportResult> {
    let ok_ext = path.extension().map(|e| e.eq_ignore_ascii_case(ext)).unwrap_or(false);
    if !ok_ext {
        return Err(AppError::invalid(format!("{noun} must be saved with the .{ext} extension")));
    }
    let mut partial: OsString = path.as_os_str().to_os_string();
    partial.push(".partial");
    let partial = PathBuf::from(partial);
    let entries = match write(&partial).and_then(|n| check(&partial).map(|_| n)) {
        Ok(n) => n,
        Err(e) => {
            let _ = std::fs::remove_file(&partial);
            return Err(e);
        }
    };
    if let Err(e) = std::fs::rename(&partial, path) {
        let _ = std::fs::remove_file(&partial);
        return Err(e.into());
    }
    Ok(PackageExportResult { size: std::fs::metadata(path)?.len(), entries })
}

fn export_package(
    ws: &Workspace,
    path: &Path,
    manifest: Value,
    service: &Value,
    resources: &[Value],
    asset_hashes: &[String],
) -> AppResult<PackageExportResult> {
    let docs = [
        ("service.json".to_string(), serde_json::to_vec_pretty(service)?),
        ("resources.json".to_string(), serde_json::to_vec_pretty(resources)?),
    ];
    save_atomically(path, "altar", "Service packages", |p| write_archive(ws, p, manifest, FORMAT, &docs, asset_hashes), |_| Ok(()))
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

/// Generic safety rules for an entry name, independent of the archive layout. `noun` names the
/// archive in messages ("Package", "Theme kit"); `allowed_archives` are nested archives the layout
/// itself names (a kit's lowerthirds.altarlt).
fn check_entry_name(name: &str, noun: &str, allowed_archives: &[&str]) -> AppResult<()> {
    let bad = name.is_empty()
        || name.starts_with('/')
        || name.starts_with('\\')
        || name.contains(':')
        || name.contains("..")
        || name.contains('\0')
        || Path::new(name).is_absolute();
    if bad {
        return Err(AppError::invalid(format!("{noun} contains an unsafe file name \"{name}\"")));
    }
    if let Some(ext) = extension_of(name) {
        if BLOCKED_EXTENSIONS.contains(&ext.as_str()) {
            return Err(AppError::invalid(format!("{noun} contains a program or script file \"{name}\"; it was rejected")));
        }
        if ARCHIVE_EXTENSIONS.contains(&ext.as_str()) && !allowed_archives.contains(&name) {
            return Err(AppError::invalid(format!("{noun} contains a nested archive \"{name}\"; it was rejected")));
        }
    }
    Ok(())
}

/// `assets/<sha256>.<ext>` with a media extension the app imports.
fn asset_entry(name: &str) -> Option<(String, String)> {
    let rest = name.strip_prefix("assets/")?;
    let (hash, ext) = rest.split_once('.')?;
    if !is_sha256_hex(hash) || ext.contains(['.', '/', '\\']) || assets::classify(ext).is_none() {
        return None;
    }
    Some((hash.to_string(), ext.to_ascii_lowercase()))
}

pub(crate) fn open_archive(path: &Path) -> AppResult<ZipArchive<BufReader<File>>> {
    let file = File::open(path)?;
    ZipArchive::new(BufReader::new(file)).map_err(|_| AppError::invalid("This file is not a valid Altar Studio archive"))
}

/// Read an entry fully while hashing it. `keep` controls whether the bytes are returned
/// (JSON documents) or only hashed (assets). Reads are bounded by the declared size, so an entry
/// that inflates beyond its header is rejected instead of filling memory or disk.
fn read_entry_hashed<R: Read + Seek>(
    zip: &mut ZipArchive<R>,
    index: usize,
    keep: bool,
) -> AppResult<(String, u64, String, Option<Vec<u8>>)> {
    let mut f = zip.by_index(index)?;
    let name = f.name().to_string();
    let declared = f.size();
    if keep && declared > MAX_JSON_BYTES {
        return Err(AppError::invalid(format!("{name} is too large")));
    }
    let mut hasher = Sha256::new();
    let mut kept = if keep { Some(Vec::with_capacity(declared.min(16 << 20) as usize)) } else { None };
    let mut buf = vec![0u8; 1 << 20];
    let mut total = 0u64;
    let mut limited = (&mut f).take(declared + 1);
    loop {
        let n = limited.read(&mut buf)?;
        if n == 0 {
            break;
        }
        total += n as u64;
        if total > declared {
            return Err(AppError::invalid(format!("{name} is larger than its recorded size; the file is damaged")));
        }
        hasher.update(&buf[..n]);
        if let Some(k) = kept.as_mut() {
            k.extend_from_slice(&buf[..n]);
        }
    }
    if total != declared {
        return Err(AppError::invalid(format!("{name} is shorter than its recorded size; the file is damaged")));
    }
    Ok((name, total, hex::encode(hasher.finalize()), kept))
}

pub(crate) fn parse_json(name: &str, bytes: &[u8]) -> AppResult<Value> {
    serde_json::from_slice(bytes).map_err(|e| AppError::invalid(format!("{name} is not valid JSON: {e}")))
}

/// The layout of an archive kind built on the package's checks.
pub(crate) struct ArchiveSpec<'a> {
    /// Value of manifest.json's `format`.
    pub format: &'a str,
    /// What the archive is called in messages.
    pub noun: &'a str,
    /// Entries (besides manifest.json and assets/<sha256>.<ext>) whose bytes are kept in memory.
    pub docs: &'a dyn Fn(&str) -> bool,
    /// Directory entries the layout may contain, with their trailing slash.
    pub dirs: &'a [&'a str],
    pub required: &'a [&'a str],
    /// Nested archives the layout names.
    pub allowed_archives: &'a [&'a str],
}

/// A verified archive: every entry was listed in the manifest with a matching size and SHA-256.
pub(crate) struct Verified {
    pub manifest: Value,
    pub docs: HashMap<String, Vec<u8>>,
    pub assets: Vec<AssetEntry>,
}

enum Entry {
    Manifest,
    Doc,
    Asset { hash: String, ext: String },
}

/// Check an archive completely against `spec`. Nothing is written anywhere.
pub(crate) fn verify_archive(path: &Path, spec: &ArchiveSpec) -> AppResult<Verified> {
    let noun = spec.noun;
    let mut zip = open_archive(path)?;
    if zip.len() > MAX_ENTRIES {
        return Err(AppError::invalid(format!("{noun} has {} files; at most {MAX_ENTRIES} are allowed", zip.len())));
    }

    // Pass 1: names, types and sizes from the central directory, without decompressing.
    let mut names = HashSet::new();
    let mut kinds: Vec<Option<Entry>> = Vec::with_capacity(zip.len());
    let (mut total_size, mut total_compressed) = (0u64, 0u64);
    for i in 0..zip.len() {
        let f = zip.by_index_raw(i)?;
        let name = f.name().to_string();
        check_entry_name(&name, noun, spec.allowed_archives)?;
        if let Some(mode) = f.unix_mode() {
            if mode & 0o170000 == 0o120000 {
                return Err(AppError::invalid(format!("{noun} contains a symbolic link \"{name}\"; it was rejected")));
            }
        }
        let unexpected = || AppError::invalid(format!("{noun} contains an unexpected file \"{name}\""));
        let kind = if name == "assets/" || spec.dirs.contains(&name.as_str()) {
            if !f.is_dir() {
                return Err(unexpected());
            }
            None
        } else {
            if f.is_dir() {
                return Err(unexpected());
            }
            Some(if name == "manifest.json" {
                Entry::Manifest
            } else if let Some((hash, ext)) = asset_entry(&name) {
                Entry::Asset { hash, ext }
            } else if (spec.docs)(&name) {
                Entry::Doc
            } else {
                return Err(unexpected());
            })
        };
        if !names.insert(name.clone()) {
            return Err(AppError::invalid(format!("{noun} contains \"{name}\" more than once")));
        }
        let (size, compressed) = (f.size(), f.compressed_size());
        if size > RATIO_EXEMPT_BYTES && size / compressed.max(1) > MAX_RATIO {
            return Err(AppError::invalid(format!("\"{name}\" is compressed suspiciously well (over {MAX_RATIO}:1); the file was rejected")));
        }
        total_size = total_size.saturating_add(size);
        total_compressed = total_compressed.saturating_add(compressed);
        if total_size > MAX_TOTAL_UNCOMPRESSED {
            return Err(AppError::invalid(format!("{noun} contents exceed the 20 GB limit")));
        }
        kinds.push(kind);
    }
    if total_size > RATIO_EXEMPT_BYTES && total_size / total_compressed.max(1) > MAX_RATIO {
        return Err(AppError::invalid(format!("{noun} is compressed suspiciously well (over {MAX_RATIO}:1); it was rejected")));
    }
    for required in std::iter::once(&"manifest.json").chain(spec.required) {
        if !names.contains(*required) {
            return Err(AppError::invalid(format!("{noun} is incomplete: {required} is missing")));
        }
    }

    // Manifest first: it carries the checksums everything else is verified against.
    let manifest_index = kinds.iter().position(|k| matches!(k, Some(Entry::Manifest))).unwrap_or(0);
    let (_, _, _, bytes) = read_entry_hashed(&mut zip, manifest_index, true)?;
    let manifest = parse_json("manifest.json", &bytes.unwrap_or_default())?;
    let format = manifest.get("format").and_then(Value::as_str).unwrap_or("");
    if format != spec.format {
        return Err(AppError::invalid(format!(
            "Unsupported format \"{format}\"; this version of Altar Studio reads {}",
            spec.format
        )));
    }
    let mut declared: HashMap<String, (u64, String)> = HashMap::new();
    for e in manifest.get("entries").and_then(Value::as_array).into_iter().flatten() {
        let (Some(p), Some(size), Some(sha)) = (
            e.get("path").and_then(Value::as_str),
            e.get("size").and_then(Value::as_u64),
            e.get("sha256").and_then(Value::as_str),
        ) else {
            return Err(AppError::invalid(format!("The {} manifest has a malformed checksum entry", noun.to_lowercase())));
        };
        declared.insert(p.to_string(), (size, sha.to_ascii_lowercase()));
    }

    // Pass 2: decompress every entry and verify it against the manifest.
    let mut docs = HashMap::new();
    let mut asset_entries = Vec::new();
    let mut verified = HashSet::new();
    for (i, kind) in kinds.iter().enumerate() {
        let Some(kind) = kind else { continue };
        if matches!(kind, Entry::Manifest) {
            continue;
        }
        let keep = matches!(kind, Entry::Doc);
        let (name, size, sha, bytes) = read_entry_hashed(&mut zip, i, keep)?;
        let (exp_size, exp_sha) = declared
            .get(&name)
            .ok_or_else(|| AppError::invalid(format!("\"{name}\" is not listed in the {} manifest", noun.to_lowercase())))?;
        if *exp_size != size || *exp_sha != sha {
            return Err(AppError::invalid(format!("\"{name}\" failed its checksum; the file is damaged or was modified")));
        }
        verified.insert(name.clone());
        match kind {
            Entry::Doc => {
                docs.insert(name, bytes.unwrap_or_default());
            }
            Entry::Asset { hash, ext } => {
                if sha != *hash {
                    return Err(AppError::invalid(format!("\"{name}\" does not match its content hash; the file is damaged")));
                }
                asset_entries.push(AssetEntry { entry_name: name, hash: hash.clone(), ext: ext.clone(), name: String::new(), size });
            }
            Entry::Manifest => {}
        }
    }
    if let Some(p) = declared.keys().find(|p| !verified.contains(*p)) {
        return Err(AppError::invalid(format!("{noun} is incomplete: {p} is missing")));
    }
    Ok(Verified { manifest, docs, assets: asset_entries })
}

/// A JSON list document, or an empty list when the entry is absent.
pub(crate) fn json_list(v: &Verified, name: &str) -> AppResult<Vec<Value>> {
    match v.docs.get(name) {
        None => Ok(Vec::new()),
        Some(bytes) => match parse_json(name, bytes)? {
            Value::Array(items) => Ok(items),
            _ => Err(AppError::invalid(format!("{name} must be a list"))),
        },
    }
}

/// Name the verified assets from an assets.json list and report the ones the archive lacks.
pub(crate) fn name_assets(asset_list: &[Value], asset_entries: &mut [AssetEntry], manifest: &Value) -> Vec<PackageAsset> {
    let included: HashMap<String, usize> = asset_entries.iter().enumerate().map(|(i, a)| (a.hash.clone(), i)).collect();
    let mut overview: Vec<PackageAsset> = Vec::new();
    let mut seen = HashSet::new();
    for a in asset_list {
        let Some(hash) = a.get("hash").and_then(Value::as_str).map(str::to_ascii_lowercase) else { continue };
        if !is_sha256_hex(&hash) || !seen.insert(hash.clone()) {
            continue;
        }
        let raw_name = a.get("name").and_then(Value::as_str).unwrap_or("");
        let present = included.get(&hash).copied();
        let name = match present {
            Some(i) => {
                let n = safe_asset_name(raw_name, &hash, &asset_entries[i].ext);
                asset_entries[i].name = n.clone();
                n
            }
            None => raw_name.rsplit(['/', '\\']).next().unwrap_or("").to_string(),
        };
        overview.push(PackageAsset { hash, name, present: present.is_some() });
    }
    for a in asset_entries.iter_mut() {
        if a.name.is_empty() {
            a.name = format!("{}.{}", a.hash, a.ext);
            overview.push(PackageAsset { hash: a.hash.clone(), name: a.name.clone(), present: true });
            seen.insert(a.hash.clone());
        }
    }
    for h in manifest.get("missingAssets").and_then(Value::as_array).into_iter().flatten() {
        if let Some(h) = h.as_str().map(str::to_ascii_lowercase) {
            if seen.insert(h.clone()) {
                overview.push(PackageAsset { name: h.clone(), hash: h, present: false });
            }
        }
    }
    overview
}

/// Validate a package completely and return what it contains. Nothing is written anywhere.
fn validate(path: &Path) -> AppResult<(PackageInspect, Vec<AssetEntry>)> {
    let mut v = verify_archive(
        path,
        &ArchiveSpec {
            format: FORMAT,
            noun: "Package",
            docs: &|n| matches!(n, "service.json" | "resources.json" | "assets.json"),
            dirs: &[],
            required: &["service.json", "resources.json"],
            allowed_archives: &[],
        },
    )?;
    let service = parse_json("service.json", &v.docs["service.json"])?;
    let resources = json_list(&v, "resources.json")?;
    let asset_list = json_list(&v, "assets.json")?;
    if !service.is_object() {
        return Err(AppError::invalid("service.json in the package must be an object"));
    }
    if resources.iter().any(|r| !r.is_object()) {
        return Err(AppError::invalid("resources.json in the package contains an invalid item"));
    }
    let overview = name_assets(&asset_list, &mut v.assets, &v.manifest);

    let mut warnings = Vec::new();
    let missing = overview.iter().filter(|a| !a.present).count();
    if missing > 0 {
        warnings.push(format!(
            "{missing} media file{} not included in this package; relink {} after import",
            if missing == 1 { " is" } else { "s are" },
            if missing == 1 { "it" } else { "them" }
        ));
    }

    Ok((PackageInspect { manifest: v.manifest, service, resources, assets: overview, warnings }, v.assets))
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

pub(crate) fn import_asset<R: Read + Seek>(ws: &Workspace, zip: &mut ZipArchive<R>, a: &AssetEntry) -> AppResult<()> {
    let mut f = zip.by_name(&a.entry_name)?;
    if f.size() != a.size {
        return Err(AppError::invalid(format!("\"{}\" changed while importing", a.entry_name)));
    }
    let mut limited = (&mut f).take(a.size + 1);
    let asset = if a.size <= IN_MEMORY_ASSET_LIMIT {
        let mut bytes = Vec::with_capacity(a.size as usize);
        limited.read_to_end(&mut bytes)?;
        assets::import_bytes(ws, &a.name, &bytes)?
    } else {
        let tmp = ws.root.join("assets").join(format!(".import-{}.{}", uuid::Uuid::new_v4(), a.ext));
        let result = (|| {
            let mut out = BufWriter::new(File::create(&tmp)?);
            std::io::copy(&mut limited, &mut out)?;
            out.flush()?;
            drop(out);
            assets::import_path(ws, &tmp, Some(&a.name))
        })();
        let _ = std::fs::remove_file(&tmp);
        result?
    };
    // The archive was verified moments ago; re-check in case it changed on disk since.
    if asset.hash != a.hash {
        return Err(AppError::invalid(format!("\"{}\" changed while importing", a.entry_name)));
    }
    Ok(())
}

/// Replace every string value equal to a remapped resource id (object keys are left alone).
fn remap_ids(v: &mut Value, map: &HashMap<String, String>) {
    match v {
        Value::String(s) => {
            if let Some(new) = map.get(s.as_str()) {
                *s = new.clone();
            }
        }
        Value::Array(items) => items.iter_mut().for_each(|i| remap_ids(i, map)),
        Value::Object(obj) => obj.values_mut().for_each(|i| remap_ids(i, map)),
        _ => {}
    }
}

fn import_package(ws: &Workspace, path: &Path) -> AppResult<PackageInspect> {
    let (mut inspect, asset_entries) = validate(path)?;

    // Assets are content-addressed and idempotent, so they can be stored before the database
    // transaction: a later failure leaves only unreferenced (harmless) files behind.
    let mut zip = open_archive(path)?;
    for a in &asset_entries {
        import_asset(ws, &mut zip, a)?;
    }

    let mut parsed = Vec::with_capacity(inspect.resources.len());
    for r in &inspect.resources {
        let res: Resource = serde_json::from_value(r.clone())
            .map_err(|e| AppError::invalid(format!("A library item in the package is malformed: {e}")))?;
        if res.id.trim().is_empty() || res.kind.trim().is_empty() {
            return Err(AppError::invalid("A library item in the package has no id or kind"));
        }
        parsed.push(res);
    }

    let mut service_json = inspect.service.clone();
    let (saved_service, saved_resources, versioned, reused) = ws.with(|c| {
        let tx = c.transaction()?;
        let now = now_ms();
        let mut map: HashMap<String, String> = HashMap::new();
        let mut saved = Vec::with_capacity(parsed.len());
        let (mut versioned, mut reused) = (0usize, 0usize);
        for mut res in parsed {
            let existing: Option<String> = tx
                .query_row("SELECT data FROM resources WHERE id = ?1", params![res.id], |r| r.get(0))
                .optional()?;
            let insert = match existing {
                None => true,
                Some(data) => {
                    let current: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
                    if current == res.data {
                        reused += 1;
                        false
                    } else {
                        // Never overwrite local edits: keep both versions side by side.
                        let new_id = uuid::Uuid::new_v4().to_string();
                        map.insert(res.id.clone(), new_id.clone());
                        res.id = new_id;
                        res.title = format!("{} (imported)", res.title);
                        versioned += 1;
                        true
                    }
                }
            };
            if insert {
                res.revision = 1;
                res.archived = false;
                res.created_at = now;
                res.updated_at = now;
                tx.execute(
                    "INSERT INTO resources(id, kind, title, subtitle, search_text, data, revision, archived, created_at, updated_at)
                     VALUES(?1, ?2, ?3, ?4, ?5, ?6, 1, 0, ?7, ?7)",
                    params![res.id, res.kind, res.title, res.subtitle, res.search_text, serde_json::to_string(&res.data)?, now],
                )?;
            }
            saved.push(serde_json::to_value(&res)?);
        }

        remap_ids(&mut service_json, &map);
        let text = |k: &str| service_json.get(k).and_then(Value::as_str).map(str::to_string);
        let name = text("name").filter(|n| !n.trim().is_empty()).unwrap_or_else(|| "Imported service".into());
        let service = Service {
            id: uuid::Uuid::new_v4().to_string(),
            name,
            service_date: text("serviceDate"),
            notes: text("notes").unwrap_or_default(),
            data: service_json.get("data").cloned().unwrap_or(Value::Null),
            revision: 1,
            created_at: now,
            updated_at: now,
        };
        tx.execute(
            "INSERT INTO services(id, name, service_date, notes, data, revision, created_at, updated_at)
             VALUES(?1, ?2, ?3, ?4, ?5, 1, ?6, ?6)",
            params![service.id, service.name, service.service_date, service.notes, serde_json::to_string(&service.data)?, now],
        )?;
        tx.commit()?;
        Ok((service, saved, versioned, reused))
    })?;
    crate::backup::maybe_daily_backup(ws);

    if versioned > 0 {
        inspect.warnings.push(format!(
            "{versioned} library item{} imported as separate version{} because a different version already exists",
            if versioned == 1 { " was" } else { "s were" },
            if versioned == 1 { "" } else { "s" }
        ));
    }
    if reused > 0 {
        inspect.warnings.push(format!(
            "{reused} library item{} already in your library and {} reused",
            if reused == 1 { " was" } else { "s were" },
            if reused == 1 { "was" } else { "were" }
        ));
    }
    inspect.service = serde_json::to_value(&saved_service)?;
    inspect.resources = saved_resources;
    Ok(inspect)
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub async fn package_export(
    state: State<'_, AppState>,
    path: String,
    manifest: Value,
    service: Value,
    resources: Vec<Value>,
    asset_hashes: Vec<String>,
) -> AppResult<PackageExportResult> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || {
        export_package(&ws, Path::new(&path), manifest, &service, &resources, &asset_hashes)
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))?
}

#[tauri::command]
pub async fn package_inspect(path: String) -> AppResult<PackageInspect> {
    tauri::async_runtime::spawn_blocking(move || validate(Path::new(&path)).map(|(inspect, _)| inspect))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
}

#[tauri::command]
pub async fn package_import(state: State<'_, AppState>, path: String) -> AppResult<PackageInspect> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || import_package(&ws, Path::new(&path)))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Theme kits (scripts/build-theme-kits.ts) ship as service packages. Point ALTAR_KIT_DIR at a
    /// folder of extracted kit .altar files to check that each one validates, imports with every
    /// photo, and imports again as the same items (no "(imported)" copies). Skipped when unset.
    #[test]
    fn theme_kit_packages_import_cleanly_and_reinstall_in_place() {
        let Ok(dir) = std::env::var("ALTAR_KIT_DIR") else { return };
        let mut kits: Vec<PathBuf> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.extension().is_some_and(|e| e == "altar"))
            .collect();
        kits.sort();
        assert!(!kits.is_empty(), "no .altar files in {dir}");
        let root = std::env::temp_dir().join(format!("altar-kit-test-{}", uuid::Uuid::new_v4()));
        let ws = Workspace::open(&root).unwrap();
        for kit in &kits {
            let (inspect, assets) = validate(kit).unwrap_or_else(|e| panic!("{}: {e}", kit.display()));
            assert!(inspect.warnings.is_empty(), "{}: {:?}", kit.display(), inspect.warnings);
            let first = import_package(&ws, kit).unwrap();
            assert_eq!(first.resources.len(), inspect.resources.len());
            for a in &assets {
                assert!(assets::get_asset(&ws, &a.hash).unwrap().is_some(), "{}: photo {} not imported", kit.display(), a.hash);
            }
            let again = import_package(&ws, kit).unwrap();
            let titles: Vec<&str> = again.resources.iter().filter_map(|r| r.get("title").and_then(Value::as_str)).collect();
            assert!(titles.iter().all(|t| !t.ends_with("(imported)")), "{}: reinstall made copies: {titles:?}", kit.display());
            println!("{}: {} items, {} photos", kit.file_name().unwrap().to_string_lossy(), titles.len(), assets.len());
        }
        let _ = std::fs::remove_dir_all(&root);
    }
}
