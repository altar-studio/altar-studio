/* Local document parsing into reviewable blocks and proposed resources (DOC01–DOC06).
 * No upload, no model subscription; human review is mandatory before anything is created. */
import { api, type DocBlock } from "./api";
import { findReferences } from "./bible";
import { parserById } from "./parsers";
import type { Generated, ImportTarget, ParserDef, ParserOptionValues, Provenance, ReviewBlock } from "./parsers/types";
import { parseSongText } from "./songtext";
import { uid } from "./utils";

export type { BlockRole, Generated, ImportTarget, ReviewBlock } from "./parsers/types";

export interface Extracted {
  filename: string;
  hash: string;
  blocks: ReviewBlock[];
  warnings: string[];
}

const MAX_BYTES = 50 * 1024 * 1024;
const MAX_PDF_PAGES = 500;

async function sha256(bytes: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function extractDocument(path: string, signal: { cancelled: boolean }, onProgress?: (p: number) => void, opts: { lyrics?: boolean } = {}): Promise<Extracted> {
  const filename = path.split(/[\\/]/).pop() ?? path;
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "doc") throw new Error("Legacy .doc files are not supported. Open it in a word processor and save as .docx.");
  if (ext === "docm" || ext === "dotm") throw new Error("Macro-enabled documents are not imported. Save a copy as .docx.");
  if (!["docx", "pdf", "txt"].includes(ext ?? "")) throw new Error("Choose a DOCX, PDF or TXT file. Images and scanned documents need OCR, which is not included.");
  const warnings: string[] = [];
  let raw: DocBlock[] = [];
  let hash = "";
  if (ext === "docx") {
    raw = await api.docxExtract(path, !!opts.lyrics);
    hash = await sha256(new TextEncoder().encode(raw.map((b) => b.text).join("\n")));
    // Lyrics are typed one line per paragraph with blank paragraphs between stanzas: rebuild the
    // stanzas so each becomes one block (one verse) instead of one block per line.
    if (opts.lyrics) raw = stanzaBlocks(raw);
    if (raw.some((b) => b.kind === "table")) warnings.push("The document contains tables; rows were imported as single lines — check their order.");
  } else if (ext === "txt") {
    const text = await api.readTextFile(path);
    hash = await sha256(new TextEncoder().encode(text));
    raw = textToBlocks(text);
  } else {
    const bytes = await api.readBinaryFile(path);
    if (bytes.length > MAX_BYTES) throw new Error("The PDF is larger than the 50 MB limit.");
    hash = await sha256(bytes);
    const r = await pdfToBlocks(bytes, signal, onProgress);
    raw = r.blocks;
    warnings.push(...r.warnings);
  }
  if (signal.cancelled) throw new Error("Import cancelled");
  if (!raw.length) throw new Error("No text could be extracted. Scanned or image-only documents need OCR, which is not included in this release.");
  const blocks: ReviewBlock[] = raw.map((b) => ({ id: uid(), text: b.text, role: "body", level: b.level, locator: b.locator, kind: b.kind, refs: findReferences(b.text) }));
  return { filename, hash, blocks, warnings };
}

export function stanzaBlocks(raw: DocBlock[]): DocBlock[] {
  const out: DocBlock[] = [];
  let cur: DocBlock | null = null;
  for (const b of raw) {
    if (b.kind === "empty" || b.kind === "heading") {
      cur = null;
      if (b.kind === "heading") out.push(b);
      continue;
    }
    if (cur) {
      cur.text += `\n${b.text}`;
      cur.locator = `${cur.locator.split("–")[0]}–${b.locator}`;
    } else out.push((cur = { ...b, kind: "paragraph", level: 0 }));
  }
  return out;
}

function textToBlocks(text: string): DocBlock[] {
  const out: DocBlock[] = [];
  const paras = text.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  paras.forEach((p, i) => {
    const t = p.trim();
    if (!t) return;
    const lines = t.split("\n");
    const looksHeading = lines.length === 1 && t.length < 70 && !/[.,;:]$/.test(t) && (t === t.toUpperCase() || /^#+\s/.test(t));
    out.push({ kind: looksHeading ? "heading" : "paragraph", level: looksHeading ? (t.match(/^#+/)?.[0].length ?? 1) : 0, text: t.replace(/^#+\s*/, ""), locator: `p${i + 1}` });
  });
  return out;
}

async function pdfToBlocks(bytes: Uint8Array, signal: { cancelled: boolean }, onProgress?: (p: number) => void) {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const warnings: string[] = [];
  let doc;
  try {
    // Never execute scripts or follow links embedded in the PDF.
    doc = await pdfjs.getDocument({ data: bytes, enableXfa: false, stopAtErrors: false }).promise;
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (name === "PasswordException") throw new Error("This PDF is encrypted. Password-protected PDFs are not supported yet.");
    throw new Error("The PDF could not be read.");
  }
  if (doc.numPages > MAX_PDF_PAGES) throw new Error(`The PDF has ${doc.numPages} pages; the limit is ${MAX_PDF_PAGES}.`);
  const blocks: DocBlock[] = [];
  let emptyPages = 0;
  let multiColumn = 0;
  const sizes: number[] = [];
  const pages: { items: { str: string; x: number; y: number; h: number }[]; width: number }[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    if (signal.cancelled) throw new Error("Import cancelled");
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const items = (tc.items as { str: string; transform: number[]; height: number }[])
      .filter((it) => "str" in it && it.str.trim())
      .map((it) => ({ str: it.str, x: it.transform[4], y: it.transform[5], h: it.height || Math.abs(it.transform[3]) }));
    items.forEach((i) => sizes.push(i.h));
    pages.push({ items, width: page.getViewport({ scale: 1 }).width });
    if (!items.length) emptyPages++;
    onProgress?.(Math.round((p / doc.numPages) * 100));
  }
  const body = median(sizes) || 10;
  pages.forEach((pg, pi) => {
    // Detect likely multi-column layout: many lines starting in the right half.
    const rightStarts = pg.items.filter((i) => i.x > pg.width * 0.45).length;
    if (pg.items.length > 20 && rightStarts / pg.items.length > 0.3) multiColumn++;
    // Group items into lines by y, then lines into paragraphs by gaps.
    const lines: { y: number; h: number; text: string }[] = [];
    for (const it of pg.items.sort((a, b) => b.y - a.y || a.x - b.x)) {
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) < it.h * 0.5) last.text += (last.text.endsWith(" ") || it.str.startsWith(" ") ? "" : " ") + it.str;
      else lines.push({ y: it.y, h: it.h, text: it.str });
    }
    let para: string[] = [];
    let paraH = body;
    let prevY: number | null = null;
    let n = 0;
    const flush = () => {
      if (!para.length) return;
      const text = para.join("\n").trim();
      const heading = paraH > body * 1.25 && text.length < 90;
      blocks.push({ kind: heading ? "heading" : "paragraph", level: heading ? (paraH > body * 1.6 ? 1 : 2) : 0, text, locator: `page ${pi + 1}, block ${++n}` });
      para = [];
    };
    for (const l of lines) {
      const gap = prevY === null ? 0 : prevY - l.y;
      if (prevY !== null && (gap > l.h * 1.8 || Math.abs(l.h - paraH) > body * 0.2)) flush();
      if (!para.length) paraH = l.h;
      para.push(l.text.trim());
      prevY = l.y;
    }
    flush();
  });
  if (emptyPages === pages.length) throw new Error("This PDF has no extractable text (it may be scanned). OCR is not included in this release.");
  if (emptyPages) warnings.push(`${emptyPages} page(s) had no text — they may be scanned images and were skipped.`);
  if (multiColumn) warnings.push(`${multiColumn} page(s) look like multi-column layouts; reading order may be wrong — review carefully.`);
  return { blocks, warnings };
}

function median(a: number[]) {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
}

/* ---------------- Role proposal ---------------- */

/** The parser and its options for sermons and prayers (Winner's Style with defaults when omitted). */
export interface ParserChoice {
  parser?: ParserDef;
  options?: ParserOptionValues;
}

const choose = (c?: ParserChoice) => {
  const parser = c?.parser ?? parserById(undefined);
  const options: ParserOptionValues = {};
  for (const o of parser.options) options[o.key] = o.default;
  return { parser, options: { ...options, ...(c?.options ?? {}) } };
};

export function proposeRoles(blocks: ReviewBlock[], target: ImportTarget, choice?: ParserChoice): ReviewBlock[] {
  if (target === "song" || target === "hymn") return blocks.map((b) => ({ ...b, role: b.kind === "heading" && b === blocks[0] ? "title" : "lyrics" }));
  const { parser, options } = choose(choice);
  if (target === "mixed") {
    // Each document heading starts a resource; the parser classifies the lines inside it.
    return parser.proposeRoles(blocks, "word", options).map((b) => (b.kind === "heading" ? { ...b, role: "heading" } : b));
  }
  return parser.proposeRoles(blocks, target, options);
}

/* ---------------- Generation ---------------- */

export function generate(blocks: ReviewBlock[], target: ImportTarget, provenance: Provenance, choice?: ParserChoice): Generated[] {
  const active = blocks.filter((b) => b.role !== "ignore");
  if (target === "song" || target === "hymn") return [genSong(active, target, provenance)];
  const { parser, options } = choose(choice);
  if (target === "word" || target === "prayer") return [parser.generate(blocks, target, provenance, options)];
  // Mixed service: each document heading starts a resource; type guessed from its words.
  const groups: ReviewBlock[][] = [];
  for (const b of active) {
    if ((b.kind === "heading" && (b.role === "title" || b.role === "heading")) || !groups.length) groups.push([]);
    groups[groups.length - 1].push(b);
  }
  return groups
    .filter((g) => g.some((b) => b.role !== "title" && b.role !== "heading"))
    .map((g) => {
      const head = (g[0].role === "title" || g[0].role === "heading" ? g[0].text : "").toLowerCase();
      if (/\b(hymn|song|chorus|worship)\b/.test(head)) return genSong(g, /hymn/.test(head) ? "hymn" : "song", provenance);
      const prayer = /\b(prayer|intercession|exhortation|call to worship|confession|benediction|litany)\b/.test(head);
      const out = parser.generate(g, prayer ? "prayer" : "word", provenance, options);
      return g[0].role === "heading" || g[0].role === "title" ? { ...out, title: g[0].text.trim() || out.title } : out;
    });
}

function genSong(blocks: ReviewBlock[], target: "song" | "hymn", prov: Provenance): Generated {
  const head = blocks[0]?.role === "title" || blocks[0]?.role === "heading" ? blocks[0] : null;
  const body = blocks.filter((b) => b !== head);
  const hymnNo = head?.text.match(/(?:hymn|no\.?|#)\s*(\d{1,4})/i)?.[1];
  const text = `${head ? `Title: ${head.text.replace(/^(hymn|song)\s*[:#-]?\s*(\d+)?\s*[:.-]?\s*/i, "").trim() || head.text}\n` : ""}${hymnNo ? `Number: ${hymnNo}\n` : ""}${target === "hymn" ? "Type: hymn\n" : ""}\n${body.map((b) => b.text).join("\n\n")}`;
  const parsed = parseSongText(text, prov.filename);
  // Never invent lyrics, authors or numbers: only what the text contains.
  parsed.data.source = { filename: prov.filename, hash: prov.hash, locator: blocks.map((b) => b.locator).join(", "), importedAt: Date.now() };
  if (target === "hymn") parsed.data.contentType = "hymn";
  return { key: uid(), kind: "song", title: parsed.title || "Imported song", data: parsed.data, blockIds: blocks.map((b) => b.id), warnings: [...parsed.errors, ...parsed.warnings], pendingRefs: [] };
}
