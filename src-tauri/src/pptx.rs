//! PowerPoint (.pptx) import: slide order, text boxes, pictures, backgrounds, media and notes.
//!
//! The package is read part by part through its relationship files. External relationships
//! (linked pictures, linked media, hyperlinks) are recorded but never followed, and every part
//! read from the archive is size-bounded.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{BufReader, Read, Seek};
use std::path::Path;

use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};
use serde::Serialize;
use tauri::State;
use zip::ZipArchive;

use crate::AppState;
use crate::assets;
use crate::db::Workspace;
use crate::error::{AppError, AppResult};

const MAX_FILE_BYTES: u64 = 500 * 1024 * 1024;
/// Media and pictures inside the package.
const MAX_ENTRY_BYTES: u64 = 1024 * 1024 * 1024;
/// XML parts are parsed into memory; real slides are a few hundred kilobytes at most.
const MAX_XML_BYTES: u64 = 64 * 1024 * 1024;
const MAX_XML_DEPTH: usize = 256;
const EMU_PER_PX: f64 = 9525.0;
const OLE_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideText {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub text: String,
    /// Points.
    pub size: Option<f64>,
    pub bold: Option<bool>,
    /// "#RRGGBB"
    pub color: Option<String>,
    /// "left" | "center" | "right"
    pub align: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlidePicture {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
    pub asset_hash: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideMedia {
    pub asset_hash: Option<String>,
    pub name: String,
    pub embedded: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckSlide {
    /// 1-based position in the original presentation.
    pub index: u32,
    pub hidden: bool,
    pub include: bool,
    pub image_hash: Option<String>,
    pub texts: Vec<SlideText>,
    pub pictures: Vec<SlidePicture>,
    pub background: Option<String>,
    pub has_animation: bool,
    pub has_transition: bool,
    pub media: Vec<SlideMedia>,
    pub notes: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PptxImport {
    pub source_hash: String,
    pub filename: String,
    pub width: f64,
    pub height: f64,
    pub slides: Vec<DeckSlide>,
    pub fonts: Vec<String>,
    pub warnings: Vec<String>,
}

/* ------------------------------------------------------------------ */
/* Minimal XML tree                                                    */
/* ------------------------------------------------------------------ */

/// A small element tree. Slide parts are small, and a tree makes the nested DrawingML far easier
/// to read correctly than a streaming state machine. DTDs/entities are never resolved.
#[derive(Debug, Default)]
struct Node {
    /// Qualified name as written, e.g. "p:sp".
    name: String,
    attrs: Vec<(String, String)>,
    children: Vec<Node>,
    text: String,
}

fn local_of(q: &str) -> &str {
    q.rsplit_once(':').map(|(_, l)| l).unwrap_or(q)
}

impl Node {
    fn from_start(e: &BytesStart) -> Node {
        let attrs = e
            .attributes()
            .with_checks(false)
            .flatten()
            .map(|a| {
                let key = String::from_utf8_lossy(a.key.as_ref()).into_owned();
                let val = a
                    .unescape_value()
                    .map(|v| v.into_owned())
                    .unwrap_or_else(|_| String::from_utf8_lossy(&a.value).into_owned());
                (key, val)
            })
            .collect();
        Node { name: String::from_utf8_lossy(e.name().as_ref()).into_owned(), attrs, ..Default::default() }
    }

    fn local(&self) -> &str {
        local_of(&self.name)
    }

    /// Attribute by qualified name. For a prefixed name such as "r:id", any prefixed attribute
    /// with the same local part also matches, so documents using another prefix still work.
    fn attr(&self, qname: &str) -> Option<&str> {
        if let Some((_, v)) = self.attrs.iter().find(|(k, _)| k == qname) {
            return Some(v);
        }
        let (_, local) = qname.split_once(':')?;
        self.attrs.iter().find(|(k, _)| k.contains(':') && local_of(k) == local).map(|(_, v)| v.as_str())
    }

    fn child(&self, local: &str) -> Option<&Node> {
        self.children.iter().find(|c| c.local() == local)
    }

    fn children_named<'a>(&'a self, local: &'a str) -> impl Iterator<Item = &'a Node> + 'a {
        self.children.iter().filter(move |c| c.local() == local)
    }

    fn path(&self, locals: &[&str]) -> Option<&Node> {
        locals.iter().try_fold(self, |n, l| n.child(l))
    }

    fn find(&self, pred: &dyn Fn(&Node) -> bool) -> Option<&Node> {
        if pred(self) {
            return Some(self);
        }
        self.children.iter().find_map(|c| c.find(pred))
    }

    fn for_each(&self, f: &mut dyn FnMut(&Node)) {
        f(self);
        for c in &self.children {
            c.for_each(f);
        }
    }
}

fn parse_xml(bytes: &[u8], part: &str) -> AppResult<Node> {
    let malformed = |e: quick_xml::Error| AppError::invalid(format!("{part} is not valid XML: {e}"));
    let mut reader = Reader::from_reader(bytes);
    reader.config_mut().expand_empty_elements = true;
    let mut stack: Vec<Node> = vec![Node::default()];
    let mut buf = Vec::new();
    loop {
        match reader.read_event_into(&mut buf).map_err(malformed)? {
            Event::Start(e) => {
                if stack.len() > MAX_XML_DEPTH {
                    return Err(AppError::invalid(format!("{part} is nested too deeply")));
                }
                stack.push(Node::from_start(&e));
            }
            Event::End(_) => {
                let node = stack.pop().ok_or_else(|| AppError::invalid(format!("{part} is not valid XML")))?;
                stack
                    .last_mut()
                    .ok_or_else(|| AppError::invalid(format!("{part} is not valid XML")))?
                    .children
                    .push(node);
            }
            Event::Text(t) => {
                let s = t.unescape().map_err(malformed)?;
                if let Some(top) = stack.last_mut() {
                    // Only leaf text (a:t) is ever read; skip pure formatting whitespace elsewhere.
                    if !s.trim().is_empty() || top.local() == "t" {
                        top.text.push_str(&s);
                    }
                }
            }
            Event::CData(c) => {
                if let Some(top) = stack.last_mut() {
                    top.text.push_str(&String::from_utf8_lossy(&c));
                }
            }
            Event::Eof => break,
            _ => {}
        }
        buf.clear();
    }
    if stack.len() != 1 {
        return Err(AppError::invalid(format!("{part} is not valid XML")));
    }
    let doc = stack.pop().unwrap_or_default();
    doc.children.into_iter().next().ok_or_else(|| AppError::invalid(format!("{part} is empty")))
}

/* ------------------------------------------------------------------ */
/* Package parts and relationships                                     */
/* ------------------------------------------------------------------ */

struct Rel {
    kind: String,
    target: String,
    external: bool,
}

/// Read one archive entry, bounded by `limit`. Missing entries yield `None`.
fn read_part<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str, limit: u64) -> AppResult<Option<Vec<u8>>> {
    let mut f = match zip.by_name(name) {
        Ok(f) => f,
        Err(zip::result::ZipError::FileNotFound) => return Ok(None),
        Err(e) => return Err(e.into()),
    };
    if f.size() > limit {
        return Err(AppError::invalid(format!("{name} inside the presentation is too large to import")));
    }
    let mut buf = Vec::with_capacity(f.size().min(16 << 20) as usize);
    (&mut f).take(limit + 1).read_to_end(&mut buf)?;
    if buf.len() as u64 > limit {
        return Err(AppError::invalid(format!("{name} inside the presentation is too large to import")));
    }
    Ok(Some(buf))
}

fn read_xml<R: Read + Seek>(zip: &mut ZipArchive<R>, name: &str) -> AppResult<Option<Node>> {
    match read_part(zip, name, MAX_XML_BYTES)? {
        Some(bytes) => Ok(Some(parse_xml(&bytes, name)?)),
        None => Ok(None),
    }
}

fn dir_of(part: &str) -> &str {
    part.rsplit_once('/').map(|(d, _)| d).unwrap_or("")
}

fn file_name_of(part: &str) -> &str {
    part.rsplit('/').next().unwrap_or(part)
}

fn rels_path_for(part: &str) -> String {
    let dir = dir_of(part);
    let file = file_name_of(part);
    if dir.is_empty() { format!("_rels/{file}.rels") } else { format!("{dir}/_rels/{file}.rels") }
}

/// Resolve a relationship target against the directory of its source part. Returns `None` for
/// anything that is not an in-package path (URLs, drive letters, escapes above the root).
fn resolve_part(base_dir: &str, target: &str) -> Option<String> {
    let target = target.replace('\\', "/");
    if target.contains(':') {
        return None;
    }
    let (mut parts, rest): (Vec<&str>, &str) = match target.strip_prefix('/') {
        Some(abs) => (Vec::new(), abs),
        None => (base_dir.split('/').filter(|s| !s.is_empty()).collect(), target.as_str()),
    };
    for seg in rest.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            s => parts.push(s),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn read_rels<R: Read + Seek>(zip: &mut ZipArchive<R>, part: &str) -> AppResult<BTreeMap<String, Rel>> {
    let mut out = BTreeMap::new();
    let Some(root) = read_xml(zip, &rels_path_for(part))? else { return Ok(out) };
    for r in root.children_named("Relationship") {
        let (Some(id), Some(target)) = (r.attr("Id"), r.attr("Target")) else { continue };
        out.insert(
            id.to_string(),
            Rel {
                kind: r.attr("Type").unwrap_or("").to_string(),
                target: target.to_string(),
                external: r.attr("TargetMode").map(|m| m.eq_ignore_ascii_case("External")).unwrap_or(false),
            },
        );
    }
    Ok(out)
}

/* ------------------------------------------------------------------ */
/* Slide content                                                       */
/* ------------------------------------------------------------------ */

fn emu(n: &Node, attr: &str) -> Option<f64> {
    n.attr(attr)?.trim().parse::<f64>().ok().map(|v| v / EMU_PER_PX)
}

/// Position from `<a:xfrm><a:off x y/><a:ext cx cy/></a:xfrm>`, in pixels.
fn xfrm_box(sppr: Option<&Node>) -> Option<(f64, f64, f64, f64)> {
    let xfrm = sppr?.child("xfrm")?;
    let off = xfrm.child("off")?;
    let ext = xfrm.child("ext")?;
    Some((emu(off, "x")?, emu(off, "y")?, emu(ext, "cx")?, emu(ext, "cy")?))
}

/// "#RRGGBB" from a node holding `<a:solidFill><a:srgbClr val=.../></a:solidFill>`.
fn solid_rgb(parent: &Node) -> Option<String> {
    let val = parent.path(&["solidFill", "srgbClr"])?.attr("val")?;
    (val.len() == 6 && val.bytes().all(|b| b.is_ascii_hexdigit())).then(|| format!("#{}", val.to_ascii_uppercase()))
}

struct TextStyle {
    size: Option<f64>,
    bold: Option<bool>,
    color: Option<String>,
    align: Option<String>,
}

/// Paragraph text joined by "\n" plus the first explicit run formatting found.
fn read_text_body(tx: &Node) -> (String, TextStyle) {
    let mut style = TextStyle { size: None, bold: None, color: None, align: None };
    let mut lines = Vec::new();
    for p in tx.children_named("p") {
        let mut line = String::new();
        for c in &p.children {
            match c.local() {
                "r" | "fld" => {
                    if let Some(t) = c.child("t") {
                        line.push_str(&t.text);
                    }
                    if let Some(rpr) = c.child("rPr") {
                        if style.size.is_none() {
                            style.size = rpr.attr("sz").and_then(|s| s.parse::<f64>().ok()).map(|s| s / 100.0);
                        }
                        if style.bold.is_none() {
                            style.bold = rpr.attr("b").map(|b| b == "1" || b.eq_ignore_ascii_case("true"));
                        }
                        if style.color.is_none() {
                            style.color = solid_rgb(rpr);
                        }
                    }
                }
                "br" => line.push('\n'),
                _ => {}
            }
        }
        if style.align.is_none() && !line.trim().is_empty() {
            style.align = p.child("pPr").and_then(|ppr| ppr.attr("algn")).map(|a| {
                match a {
                    "ctr" => "center",
                    "r" => "right",
                    _ => "left",
                }
                .to_string()
            });
        }
        lines.push(line);
    }
    (lines.join("\n"), style)
}

/// Per-import state shared across slides.
struct Ctx<'a, R: Read + Seek> {
    ws: &'a Workspace,
    zip: &'a mut ZipArchive<R>,
    width: f64,
    height: f64,
    /// part path → imported asset hash (None when it could not be imported).
    imported: HashMap<String, Option<String>>,
    warnings: Vec<String>,
    group_slides: Vec<u32>,
}

impl<R: Read + Seek> Ctx<'_, R> {
    /// Import an in-package part as an asset, once. Unsupported formats yield `Ok(None)`.
    fn import_part(&mut self, part: &str) -> AppResult<Option<String>> {
        if let Some(hit) = self.imported.get(part) {
            return Ok(hit.clone());
        }
        let name = file_name_of(part).to_string();
        let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
        let hash = if assets::classify(&ext).is_some() {
            match read_part(self.zip, part, MAX_ENTRY_BYTES)? {
                Some(bytes) => Some(assets::import_bytes(self.ws, &name, &bytes)?.hash),
                None => None,
            }
        } else {
            None
        };
        self.imported.insert(part.to_string(), hash.clone());
        Ok(hash)
    }
}

#[derive(Default)]
struct SlideFlags {
    fallback_text: bool,
    grouped: bool,
    frames: bool,
    linked_pictures: bool,
    picture_failures: Vec<String>,
}

fn walk_shapes<R: Read + Seek>(
    ctx: &mut Ctx<'_, R>,
    tree: &Node,
    slide_dir: &str,
    rels: &BTreeMap<String, Rel>,
    slide: &mut DeckSlide,
    flags: &mut SlideFlags,
) -> AppResult<()> {
    for node in &tree.children {
        match node.local() {
            "sp" => {
                let Some(tx) = node.child("txBody") else { continue };
                let (text, style) = read_text_body(tx);
                if text.trim().is_empty() {
                    continue;
                }
                let (x, y, w, h) = xfrm_box(node.child("spPr")).unwrap_or_else(|| {
                    // Placeholder positioned by its layout: use a generous default area.
                    flags.fallback_text = true;
                    (ctx.width * 0.08, ctx.height * 0.1, ctx.width * 0.84, ctx.height * 0.8)
                });
                slide.texts.push(SlideText {
                    x,
                    y,
                    w,
                    h,
                    text,
                    size: style.size,
                    bold: style.bold,
                    color: style.color,
                    align: style.align,
                });
            }
            "pic" => {
                let Some(blip) = node.path(&["blipFill", "blip"]) else { continue };
                let Some(rid) = blip.attr("r:embed") else {
                    if blip.attr("r:link").is_some() {
                        flags.linked_pictures = true;
                    }
                    continue;
                };
                let Some(rel) = rels.get(rid) else { continue };
                if rel.external {
                    flags.linked_pictures = true;
                    continue;
                }
                let Some(part) = resolve_part(slide_dir, &rel.target) else { continue };
                match ctx.import_part(&part)? {
                    Some(asset_hash) => {
                        let (x, y, w, h) = xfrm_box(node.child("spPr")).unwrap_or((0.0, 0.0, ctx.width, ctx.height));
                        slide.pictures.push(SlidePicture { x, y, w, h, asset_hash });
                    }
                    None => flags.picture_failures.push(file_name_of(&part).to_string()),
                }
            }
            "grpSp" => {
                // Group transforms (child offsets/scaling) are ignored: children keep their own
                // coordinates, which is exact for unscaled groups and close for most others.
                flags.grouped = true;
                walk_shapes(ctx, node, slide_dir, rels, slide, flags)?;
            }
            "graphicFrame" => flags.frames = true,
            "AlternateContent" => {
                // Prefer the fallback representation (plain shapes/pictures) over extensions.
                if let Some(branch) = node.child("Fallback").or_else(|| node.child("Choice")) {
                    walk_shapes(ctx, branch, slide_dir, rels, slide, flags)?;
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/// Speaker notes: text of the notes body placeholder and any free text boxes.
fn notes_text(notes: &Node) -> Option<String> {
    let tree = notes.path(&["cSld", "spTree"])?;
    let mut parts = Vec::new();
    tree.for_each(&mut |n| {
        if n.local() != "sp" {
            return;
        }
        let ph = n.path(&["nvSpPr", "nvPr", "ph"]);
        let is_body = match ph {
            None => true,
            Some(ph) => ph.attr("type") == Some("body"),
        };
        if let (true, Some(tx)) = (is_body, n.child("txBody")) {
            let (text, _) = read_text_body(tx);
            if !text.trim().is_empty() {
                parts.push(text.trim().to_string());
            }
        }
    });
    (!parts.is_empty()).then(|| parts.join("\n\n"))
}

fn is_media_rel(kind: &str) -> bool {
    kind.ends_with("/video") || kind.ends_with("/audio") || kind.ends_with("/media")
}

fn read_slide<R: Read + Seek>(
    ctx: &mut Ctx<'_, R>,
    index: u32,
    part: &str,
    fonts: &mut Vec<String>,
) -> AppResult<Option<DeckSlide>> {
    let Some(root) = read_xml(ctx.zip, part)? else { return Ok(None) };
    let rels = read_rels(ctx.zip, part)?;
    let slide_dir = dir_of(part).to_string();
    let hidden = root.attr("show") == Some("0");

    let has_transition = root.find(&|n| n.local() == "transition").is_some();
    let has_animation = root.child("timing").is_some_and(|t| {
        t.find(&|n| matches!(n.local(), "par" | "anim" | "animEffect" | "animMotion" | "animClr" | "animScale" | "animRot" | "set"))
            .is_some()
    });
    let background = root.path(&["cSld", "bg", "bgPr"]).and_then(solid_rgb);

    let mut slide = DeckSlide {
        index,
        hidden,
        include: !hidden,
        image_hash: None,
        texts: Vec::new(),
        pictures: Vec::new(),
        background,
        has_animation,
        has_transition,
        media: Vec::new(),
        notes: None,
    };

    let mut flags = SlideFlags::default();
    if let Some(tree) = root.path(&["cSld", "spTree"]) {
        walk_shapes(ctx, tree, &slide_dir, &rels, &mut slide, &mut flags)?;
    }

    root.for_each(&mut |n| {
        if n.local() == "latin" {
            if let Some(face) = n.attr("typeface") {
                let face = face.trim();
                if !face.is_empty() && !face.starts_with('+') && !fonts.iter().any(|f| f == face) {
                    fonts.push(face.to_string());
                }
            }
        }
    });

    // Media relationships. A video usually has both a /video and a /media relationship to the
    // same target, so de-duplicate by target.
    let mut seen_targets = Vec::new();
    for rel in rels.values().filter(|r| is_media_rel(&r.kind)) {
        if seen_targets.contains(&rel.target) {
            continue;
        }
        seen_targets.push(rel.target.clone());
        let resolved = if rel.external { None } else { resolve_part(&slide_dir, &rel.target) };
        let Some(media_part) = resolved else {
            let name = file_name_of(&rel.target.replace('\\', "/")).to_string();
            ctx.warnings.push(format!("Slide {index}: linked media \"{name}\" is not embedded in the file; relink it after import"));
            slide.media.push(SlideMedia { asset_hash: None, name, embedded: false });
            continue;
        };
        let name = file_name_of(&media_part).to_string();
        let asset_hash = ctx.import_part(&media_part)?;
        if asset_hash.is_none() {
            let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
            ctx.warnings.push(format!("Slide {index}: unsupported embedded media format (.{ext}) for \"{name}\""));
        }
        slide.media.push(SlideMedia { asset_hash, name, embedded: true });
    }

    if let Some(notes_part) = rels
        .values()
        .find(|r| !r.external && r.kind.ends_with("/notesSlide"))
        .and_then(|r| resolve_part(&slide_dir, &r.target))
    {
        // Notes are a convenience: an unreadable notes page should not fail the slide.
        match read_xml(ctx.zip, &notes_part) {
            Ok(Some(notes)) => slide.notes = notes_text(&notes),
            Ok(None) => {}
            Err(_) => ctx.warnings.push(format!("Slide {index}: speaker notes could not be read")),
        }
    }

    if has_animation {
        ctx.warnings.push(format!(
            "Slide {index}: animations are listed but play as static slides until the presentation engine is installed"
        ));
    }
    if flags.fallback_text {
        ctx.warnings.push(format!(
            "Slide {index}: some text inherits its position from the slide layout and was placed in a default area"
        ));
    }
    if flags.frames {
        ctx.warnings.push(format!("Slide {index}: tables, charts or diagrams were not imported"));
    }
    if flags.linked_pictures {
        ctx.warnings.push(format!("Slide {index}: linked pictures are not embedded in the file and were skipped"));
    }
    if !flags.picture_failures.is_empty() {
        ctx.warnings.push(format!(
            "Slide {index}: unsupported picture format skipped ({})",
            flags.picture_failures.join(", ")
        ));
    }
    if flags.grouped {
        ctx.group_slides.push(index);
    }
    Ok(Some(slide))
}

/* ------------------------------------------------------------------ */
/* Import                                                              */
/* ------------------------------------------------------------------ */

fn check_source(path: &Path) -> AppResult<()> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "pptx" => {}
        "ppt" => return Err(AppError::invalid("Legacy .ppt files need conversion: open in a presentation app and save as .pptx.")),
        "pptm" => return Err(AppError::invalid("Macro-enabled presentations are not imported. Save a copy as .pptx.")),
        _ => return Err(AppError::invalid("Only .pptx presentations can be imported")),
    }
    let meta = std::fs::metadata(path)?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(AppError::invalid("Presentation exceeds the 500 MB limit"));
    }
    let mut magic = [0u8; 8];
    let n = File::open(path)?.read(&mut magic)?;
    if n == magic.len() && magic == OLE_MAGIC {
        return Err(AppError::invalid(
            "This presentation is encrypted or in a legacy format. Remove the password or save it as .pptx, then import again.",
        ));
    }
    Ok(())
}

pub fn import(ws: &Workspace, path: &Path) -> AppResult<PptxImport> {
    check_source(path)?;
    let mut zip = ZipArchive::new(BufReader::new(File::open(path)?))
        .map_err(|_| AppError::invalid("This file is not a valid .pptx presentation"))?;
    let presentation = read_xml(&mut zip, "ppt/presentation.xml")?
        .ok_or_else(|| AppError::invalid("This file is not a PowerPoint presentation (ppt/presentation.xml is missing)"))?;

    // Validated; keep the original alongside the extracted content.
    let source = assets::import_path(ws, path, None)?;
    let filename = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| source.name.clone());

    let mut warnings = Vec::new();
    let size = presentation.child("sldSz");
    let width = size.and_then(|s| emu(s, "cx")).filter(|w| *w > 0.0);
    let height = size.and_then(|s| emu(s, "cy")).filter(|h| *h > 0.0);
    let (width, height) = match (width, height) {
        (Some(w), Some(h)) => (w, h),
        _ => {
            warnings.push("The slide size is missing; 1280×720 was assumed".to_string());
            (1280.0, 720.0)
        }
    };

    let pres_rels = read_rels(&mut zip, "ppt/presentation.xml")?;
    let slide_parts: Vec<Option<String>> = presentation
        .child("sldIdLst")
        .map(|l| {
            l.children_named("sldId")
                .map(|s| {
                    let rel = s.attr("r:id").and_then(|id| pres_rels.get(id)).filter(|r| !r.external)?;
                    resolve_part("ppt", &rel.target)
                })
                .collect()
        })
        .unwrap_or_default();
    if slide_parts.is_empty() {
        warnings.push("This presentation has no slides".to_string());
    }

    let mut ctx = Ctx { ws, zip: &mut zip, width, height, imported: HashMap::new(), warnings, group_slides: Vec::new() };
    let mut slides = Vec::new();
    let mut fonts = Vec::new();
    for (i, part) in slide_parts.iter().enumerate() {
        let index = i as u32 + 1;
        let Some(part) = part else {
            ctx.warnings.push(format!("Slide {index} could not be found in the file and was skipped"));
            continue;
        };
        match read_slide(&mut ctx, index, part, &mut fonts) {
            Ok(Some(slide)) => slides.push(slide),
            Ok(None) => ctx.warnings.push(format!("Slide {index} could not be found in the file and was skipped")),
            Err(e) => ctx.warnings.push(format!("Slide {index} could not be read and was skipped: {e}")),
        }
    }

    let mut warnings = std::mem::take(&mut ctx.warnings);
    if !ctx.group_slides.is_empty() {
        let list = ctx.group_slides.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(", ");
        warnings.push(format!(
            "Grouped shapes were flattened and group scaling was ignored (slide{} {list})",
            if ctx.group_slides.len() == 1 { "" } else { "s" }
        ));
    }

    Ok(PptxImport { source_hash: source.hash, filename, width, height, slides, fonts, warnings })
}

#[tauri::command]
pub async fn pptx_import(state: State<'_, AppState>, path: String) -> AppResult<PptxImport> {
    let ws = state.workspace()?;
    tauri::async_runtime::spawn_blocking(move || import(&ws, Path::new(&path)))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_relative_targets() {
        assert_eq!(resolve_part("ppt/slides", "../media/image1.png").as_deref(), Some("ppt/media/image1.png"));
        assert_eq!(resolve_part("ppt", "slides/slide1.xml").as_deref(), Some("ppt/slides/slide1.xml"));
        assert_eq!(resolve_part("ppt/slides", "/ppt/media/a.mp4").as_deref(), Some("ppt/media/a.mp4"));
        assert_eq!(resolve_part("ppt", "../../etc/passwd"), None);
        assert_eq!(resolve_part("ppt", "https://example.com/a.png"), None);
    }

    #[test]
    fn reads_text_shape() {
        let xml = br#"<p:sp xmlns:p="p" xmlns:a="a"><p:spPr><a:xfrm><a:off x="952500" y="0"/><a:ext cx="9525" cy="19050"/></a:xfrm></p:spPr>
<p:txBody><a:p><a:pPr algn="ctr"/><a:r><a:rPr sz="4400" b="1"><a:solidFill><a:srgbClr val="ff0000"/></a:solidFill><a:latin typeface="Arial"/></a:rPr><a:t>Amazing &amp; Grace</a:t></a:r></a:p><a:p><a:r><a:t>line 2</a:t></a:r></a:p></p:txBody></p:sp>"#;
        let sp = parse_xml(xml, "test").unwrap();
        assert_eq!(xfrm_box(sp.child("spPr")), Some((100.0, 0.0, 1.0, 2.0)));
        let (text, style) = read_text_body(sp.child("txBody").unwrap());
        assert_eq!(text, "Amazing & Grace\nline 2");
        assert_eq!(style.size, Some(44.0));
        assert_eq!(style.bold, Some(true));
        assert_eq!(style.color.as_deref(), Some("#FF0000"));
        assert_eq!(style.align.as_deref(), Some("center"));
    }
}
