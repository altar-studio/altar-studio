//! Word (.docx) text extraction for the document importer.
//!
//! Only `word/document.xml` is read, as a stream, and only text is taken from it: embedded
//! objects, external links, field instructions and images are ignored, never opened or followed.

use std::fs::File;
use std::io::Read;
use std::path::Path;

use quick_xml::Reader;
use quick_xml::events::{BytesStart, Event};
use serde::Serialize;

use crate::error::{AppError, AppResult};

const MAX_FILE_BYTES: u64 = 50 * 1024 * 1024;
const MAX_DOCUMENT_XML_BYTES: u64 = 200 * 1024 * 1024;
const OLE_MAGIC: [u8; 8] = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocBlock {
    /// "heading" | "paragraph" | "list" | "table"
    pub kind: String,
    pub level: u32,
    pub text: String,
    /// Stable position reference ("p1", "p2", ...) counting emitted blocks.
    pub locator: String,
    pub style: Option<String>,
}

/// Heading level from a paragraph style id/name: "Title" → 1, "Heading1".."Heading9" or
/// "heading 1" (any case, spaces ignored) → that level.
fn heading_level(style: &str) -> Option<u32> {
    let s: String = style.chars().filter(|c| !c.is_whitespace()).collect::<String>().to_ascii_lowercase();
    if s == "title" {
        return Some(1);
    }
    let n: u32 = s.strip_prefix("heading")?.parse().ok()?;
    (1..=9).contains(&n).then_some(n)
}

fn attr_val(e: &BytesStart, local: &[u8]) -> Option<String> {
    e.attributes()
        .with_checks(false)
        .flatten()
        .find(|a| a.key.local_name().as_ref() == local)
        .and_then(|a| a.unescape_value().ok().map(|v| v.into_owned()))
}

#[derive(Default)]
struct Para {
    text: String,
    style: Option<String>,
    has_num: bool,
    num_id: Option<String>,
    ilvl: Option<u32>,
}

#[derive(Default)]
struct Parser {
    blocks: Vec<DocBlock>,
    /// Emit "empty" blocks for blank body paragraphs (stanza breaks in song lyrics).
    keep_empty: bool,
    /// Depth inside an ignored subtree (deleted revisions, compatibility fallbacks, ...).
    skip: usize,
    /// Nesting of w:p (text boxes put paragraphs inside paragraphs).
    p_depth: usize,
    para: Para,
    /// Depth of any w:pPr (tab stops inside it are not text).
    ppr_depth: usize,
    /// Inside the outermost paragraph's own w:pPr.
    main_ppr: bool,
    in_numpr: bool,
    run_depth: usize,
    in_t: bool,
    /// One flag per open w:tbl: true when it is a structural table (not inside a paragraph).
    tables: Vec<bool>,
    tbl_depth: usize,
    row: Option<Vec<String>>,
    cell: Option<String>,
}

impl Parser {
    fn push_block(&mut self, kind: &str, level: u32, text: String, style: Option<String>) {
        let locator = format!("p{}", self.blocks.len() + 1);
        self.blocks.push(DocBlock { kind: kind.into(), level, text, locator, style });
    }

    /// Only the outermost table's rows become blocks; nested tables fold into their cell.
    fn in_row_scope(&self) -> bool {
        self.p_depth == 0 && self.tbl_depth == 1
    }

    fn start(&mut self, e: &BytesStart) {
        if self.skip > 0 {
            self.skip += 1;
            return;
        }
        match e.local_name().as_ref() {
            // Deleted/moved-away revision text, change history and VML fallbacks (which duplicate
            // the modern DrawingML content) are not part of the visible document.
            b"Fallback" | b"del" | b"moveFrom" | b"pPrChange" | b"rPrChange" => self.skip = 1,
            b"tbl" => {
                let structural = self.p_depth == 0;
                self.tables.push(structural);
                if structural {
                    self.tbl_depth += 1;
                }
            }
            b"tr" if self.in_row_scope() => self.row = Some(Vec::new()),
            b"tc" if self.in_row_scope() => self.cell = Some(String::new()),
            b"p" => {
                self.p_depth += 1;
                if self.p_depth == 1 {
                    self.para = Para::default();
                } else if !self.para.text.is_empty() && !self.para.text.ends_with('\n') {
                    self.para.text.push('\n');
                }
            }
            b"pPr" => {
                self.ppr_depth += 1;
                if self.p_depth == 1 && self.run_depth == 0 {
                    self.main_ppr = true;
                }
            }
            b"pStyle" if self.main_ppr => self.para.style = attr_val(e, b"val"),
            b"numPr" if self.main_ppr => {
                self.in_numpr = true;
                self.para.has_num = true;
            }
            b"ilvl" if self.in_numpr => self.para.ilvl = attr_val(e, b"val").and_then(|v| v.parse().ok()),
            b"numId" if self.in_numpr => self.para.num_id = attr_val(e, b"val"),
            b"r" => self.run_depth += 1,
            b"t" if self.run_depth > 0 && self.p_depth > 0 => self.in_t = true,
            b"tab" if self.run_depth > 0 && self.p_depth > 0 && self.ppr_depth == 0 => self.para.text.push('\t'),
            b"br" | b"cr" if self.run_depth > 0 && self.p_depth > 0 => self.para.text.push('\n'),
            _ => {}
        }
    }

    fn end(&mut self, local: &[u8]) {
        if self.skip > 0 {
            self.skip -= 1;
            return;
        }
        match local {
            b"tbl" => {
                if self.tables.pop() == Some(true) {
                    self.tbl_depth -= 1;
                }
            }
            b"tr" if self.in_row_scope() => {
                if let Some(cells) = self.row.take() {
                    if cells.iter().any(|c| !c.is_empty()) {
                        self.push_block("table", 0, cells.join(" | "), None);
                    }
                }
            }
            b"tc" if self.in_row_scope() => {
                if let (Some(cell), Some(row)) = (self.cell.take(), self.row.as_mut()) {
                    row.push(cell);
                }
            }
            b"p" if self.p_depth > 0 => {
                self.p_depth -= 1;
                if self.p_depth == 0 {
                    self.finish_paragraph();
                }
            }
            b"pPr" => {
                self.ppr_depth = self.ppr_depth.saturating_sub(1);
                if self.ppr_depth == 0 {
                    self.main_ppr = false;
                }
            }
            b"numPr" => self.in_numpr = false,
            b"r" => self.run_depth = self.run_depth.saturating_sub(1),
            b"t" => self.in_t = false,
            _ => {}
        }
    }

    fn text(&mut self, s: &str) {
        if self.skip == 0 && self.in_t {
            self.para.text.push_str(s);
        }
    }

    fn finish_paragraph(&mut self) {
        let para = std::mem::take(&mut self.para);
        let text = para.text.trim().to_string();
        if self.tbl_depth > 0 {
            if let Some(cell) = self.cell.as_mut() {
                if !text.is_empty() {
                    if !cell.is_empty() {
                        cell.push(' ');
                    }
                    cell.push_str(&text);
                }
                return;
            }
        }
        if text.is_empty() {
            if self.keep_empty && self.tbl_depth == 0 {
                self.push_block("empty", 0, String::new(), None);
            }
            return;
        }
        if let Some(level) = para.style.as_deref().and_then(heading_level) {
            self.push_block("heading", level, text, para.style);
        } else if para.has_num && para.num_id.as_deref() != Some("0") {
            // numId 0 explicitly removes numbering inherited from the style.
            let level = para.ilvl.unwrap_or(0).min(8) + 1;
            self.push_block("list", level, text, para.style);
        } else {
            self.push_block("paragraph", 0, text, para.style);
        }
    }
}

fn parse_document(xml: &[u8]) -> AppResult<Vec<DocBlock>> {
    parse_document_with(xml, false)
}

fn parse_document_with(xml: &[u8], keep_empty: bool) -> AppResult<Vec<DocBlock>> {
    let mut reader = Reader::from_reader(xml);
    // Turn <w:tab/> into Start+End so every element goes through the same balanced path.
    reader.config_mut().expand_empty_elements = true;
    let mut parser = Parser { keep_empty, ..Parser::default() };
    let mut buf = Vec::new();
    let malformed = |e: quick_xml::Error| AppError::invalid(format!("The document text could not be read (malformed XML: {e})"));
    loop {
        match reader.read_event_into(&mut buf).map_err(malformed)? {
            Event::Start(e) => parser.start(&e),
            Event::End(e) => parser.end(e.local_name().as_ref()),
            Event::Text(t) => {
                if parser.in_t {
                    let s = t.unescape().map_err(malformed)?;
                    parser.text(&s);
                }
            }
            Event::CData(c) => {
                if parser.in_t {
                    parser.text(&String::from_utf8_lossy(&c));
                }
            }
            Event::Eof => break,
            // Declarations, DOCTYPE (never resolved), comments and processing instructions.
            _ => {}
        }
        buf.clear();
    }
    Ok(parser.blocks)
}

pub fn extract(path: &Path, keep_empty: bool) -> AppResult<Vec<DocBlock>> {
    let ext = path.extension().map(|e| e.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "doc" => return Err(AppError::invalid("Legacy .doc files are not supported. Open it in a word processor and save as .docx.")),
        "docm" => return Err(AppError::invalid("Macro-enabled documents are not imported. Save a copy as .docx.")),
        _ => {}
    }
    let meta = std::fs::metadata(path)?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(AppError::invalid("Document exceeds the 50 MB limit"));
    }
    let mut file = File::open(path)?;
    let mut magic = [0u8; 8];
    let n = file.read(&mut magic)?;
    if n == magic.len() && magic == OLE_MAGIC {
        return Err(AppError::invalid(
            "This document is encrypted or in a legacy format. Remove the password or save it as .docx, then import again.",
        ));
    }
    let mut zip = zip::ZipArchive::new(File::open(path)?)
        .map_err(|_| AppError::invalid("This file is not a valid .docx document"))?;
    let mut entry = match zip.by_name("word/document.xml") {
        Ok(f) => f,
        Err(zip::result::ZipError::FileNotFound) => {
            return Err(AppError::invalid("This file has no Word document body (word/document.xml)"));
        }
        Err(e) => return Err(e.into()),
    };
    if entry.size() > MAX_DOCUMENT_XML_BYTES {
        return Err(AppError::invalid("The document body is too large to import"));
    }
    let mut xml = Vec::with_capacity(entry.size() as usize);
    (&mut entry).take(MAX_DOCUMENT_XML_BYTES + 1).read_to_end(&mut xml)?;
    if xml.len() as u64 > MAX_DOCUMENT_XML_BYTES {
        return Err(AppError::invalid("The document body is too large to import"));
    }
    parse_document_with(&xml, keep_empty)
}

#[tauri::command]
pub async fn docx_extract(path: String, keep_empty: Option<bool>) -> AppResult<Vec<DocBlock>> {
    tauri::async_runtime::spawn_blocking(move || extract(Path::new(&path), keep_empty.unwrap_or(false)))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_headings_lists_tables_and_revisions() {
        let xml = br#"<?xml version="1.0"?>
<w:document xmlns:w="w"><w:body>
<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Order</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading2"/><w:tabs><w:tab w:val="left"/></w:tabs></w:pPr><w:r><w:t>Songs</w:t></w:r></w:p>
<w:p><w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr></w:pPr><w:r><w:t>Item</w:t><w:tab/><w:t>A</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">Kept </w:t></w:r><w:del><w:r><w:delText>gone</w:delText><w:t>gone</w:t></w:r></w:del><w:ins><w:r><w:t>new</w:t></w:r></w:ins><w:r><w:br/><w:t>line2 &amp; more</w:t></w:r></w:p>
<w:p></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>"#;
        let b = parse_document(xml).unwrap();
        assert_eq!(b.len(), 5);
        assert_eq!((b[0].kind.as_str(), b[0].level, b[0].text.as_str()), ("heading", 1, "Order"));
        assert_eq!((b[1].kind.as_str(), b[1].level), ("heading", 2));
        assert_eq!((b[2].kind.as_str(), b[2].level, b[2].text.as_str()), ("list", 2, "Item\tA"));
        assert_eq!(b[3].text, "Kept new\nline2 & more");
        assert_eq!((b[4].kind.as_str(), b[4].text.as_str(), b[4].locator.as_str()), ("table", "a | b", "p5"));
    }

    #[test]
    fn keeps_blank_paragraphs_as_stanza_breaks() {
        let xml = br#"<w:document xmlns:w="w"><w:body>
<w:p><w:r><w:t>Line one</w:t></w:r></w:p>
<w:p><w:r><w:t>Line two</w:t></w:r></w:p>
<w:p></w:p>
<w:p><w:r><w:br/></w:r></w:p>
<w:p><w:r><w:t>Verse two</w:t></w:r></w:p>
</w:body></w:document>"#;
        let kinds: Vec<_> = parse_document_with(xml, true).unwrap().into_iter().map(|b| b.kind).collect();
        assert_eq!(kinds, ["paragraph", "paragraph", "empty", "empty", "paragraph"]);
        assert_eq!(parse_document(xml).unwrap().len(), 3);
    }

    #[test]
    fn heading_styles() {
        assert_eq!(heading_level("heading 3"), Some(3));
        assert_eq!(heading_level("HEADING9"), Some(9));
        assert_eq!(heading_level("Heading10"), None);
        assert_eq!(heading_level("Normal"), None);
    }
}
