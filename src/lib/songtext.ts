/* Plain-text song format (FR03). Documented format:
 *
 *   Title: Amazing Grace
 *   Author: John Newton            (several authors separated by ";" or ",")
 *   Type: hymn                     (song | hymn)
 *   Hymnal: Sample Hymnal
 *   Number: 1
 *   CCLI: 1234567
 *   Copyright: Public domain
 *   Tags: grace, classic
 *   Order: V1 C V2 C B C           (optional arrangement using section short names)
 *
 *   [Verse 1]
 *   Amazing grace! how sweet the sound
 *   ---                            (explicit slide break)
 *   ...
 *
 *   [Chorus]
 *   ...
 *
 * Section headers may also be written without brackets ("Chorus", "Verse 2:", "V1:", "Refrain").
 * Hymn verses may start with a number ("1. Amazing grace…"). Without any headers, blank lines
 * separate verses. Nothing is invented: missing metadata stays empty. */
import type { SectionType, SongData, SongSection } from "./types";
import { uid } from "./utils";

export interface ParsedSong {
  title: string;
  data: SongData;
  errors: string[];
  warnings: string[];
}

const HEADER_RE =
  /^\s*\[?\s*(verse|v|chorus|c|refrain|r|pre-?chorus|pc|bridge|b|tag|t|intro|i|ending|outro|e|o)\s*(\d+)?\s*[\]:]?\s*$/i;

const TYPE_MAP: Record<string, { type: SectionType; label: string; short: string }> = {
  verse: { type: "verse", label: "Verse", short: "V" },
  v: { type: "verse", label: "Verse", short: "V" },
  chorus: { type: "chorus", label: "Chorus", short: "C" },
  c: { type: "chorus", label: "Chorus", short: "C" },
  refrain: { type: "refrain", label: "Refrain", short: "R" },
  r: { type: "refrain", label: "Refrain", short: "R" },
  prechorus: { type: "prechorus", label: "Pre-Chorus", short: "PC" },
  "pre-chorus": { type: "prechorus", label: "Pre-Chorus", short: "PC" },
  pc: { type: "prechorus", label: "Pre-Chorus", short: "PC" },
  bridge: { type: "bridge", label: "Bridge", short: "B" },
  b: { type: "bridge", label: "Bridge", short: "B" },
  tag: { type: "tag", label: "Tag", short: "T" },
  t: { type: "tag", label: "Tag", short: "T" },
  intro: { type: "intro", label: "Intro", short: "I" },
  i: { type: "intro", label: "Intro", short: "I" },
  ending: { type: "ending", label: "Ending", short: "E" },
  outro: { type: "ending", label: "Ending", short: "E" },
  e: { type: "ending", label: "Ending", short: "E" },
  o: { type: "ending", label: "Ending", short: "E" },
};

const META_RE = /^\s*(title|author|authors|type|hymnal|number|hymn|ccli|copyright|tags|order|language)\s*:\s*(.*)$/i;

export function parseSongText(text: string, filename = ""): ParsedSong {
  const errors: string[] = [];
  const warnings: string[] = [];
  const lines = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "").split("\n");
  const meta: Record<string, string> = {};
  let i = 0;
  // Metadata block at the top.
  for (; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) {
      if (Object.keys(meta).length) {
        i++;
        break;
      }
      continue;
    }
    const m = l.match(META_RE);
    if (!m) break;
    meta[m[1].toLowerCase()] = m[2].trim();
  }

  const sections: SongSection[] = [];
  let cur: { type: SectionType; label: string; short: string; lines: string[] } | null = null;
  const counts: Record<string, number> = {};
  const pushCur = () => {
    if (cur && cur.lines.some((l) => l.trim())) {
      while (cur.lines.length && !cur.lines[cur.lines.length - 1].trim()) cur.lines.pop();
      while (cur.lines.length && !cur.lines[0].trim()) cur.lines.shift();
      sections.push({ id: uid(), type: cur.type, label: cur.label, short: cur.short, text: cur.lines.join("\n") });
    }
    cur = null;
  };
  const newSection = (key: string, num?: number) => {
    pushCur();
    const t = TYPE_MAP[key.toLowerCase().replace(/\s+/g, "")] ?? TYPE_MAP.verse;
    counts[t.type] = (counts[t.type] ?? 0) + 1;
    const n = num ?? (t.type === "verse" ? counts[t.type] : undefined);
    cur = { type: t.type, label: n ? `${t.label} ${n}` : t.label, short: n ? `${t.short}${n}` : t.short, lines: [] };
  };

  const body = lines.slice(i);
  // Abbreviations (V1, C, B…) only count as headers with brackets or a colon, so a lyric line
  // that happens to be a single letter is never swallowed.
  const headerOf = (l: string) => {
    const h = l.match(HEADER_RE);
    if (!h) return null;
    const marked = /[[\]:]/.test(l);
    return h[1].length <= 2 && !marked ? null : h;
  };
  const hasHeaders = body.some((l) => headerOf(l));
  const numberedVerse = /^\s*(\d{1,2})[.)]\s+(.*)$/;
  let prevBlank = true;
  for (const raw of body) {
    const l = raw.replace(/\s+$/, "");
    const h = headerOf(l);
    if (h) {
      newSection(h[1], h[2] ? Number(h[2]) : undefined);
      prevBlank = false;
      continue;
    }
    // "1. First line" after a blank line starts verse 1 (hymn numbering), with or without labels.
    const nv = prevBlank ? l.match(numberedVerse) : null;
    prevBlank = !l.trim();
    if (nv) {
      newSection("verse", Number(nv[1]));
      cur!.lines.push(nv[2]);
      continue;
    }
    if (!hasHeaders && !l.trim()) {
      // Blank line separates verses when there are no explicit headers.
      if (cur && (cur as { lines: string[] }).lines.some((x) => x.trim())) pushCur();
      continue;
    }
    if (!cur) newSection("verse");
    cur!.lines.push(l);
  }
  pushCur();

  if (!sections.length) errors.push("No lyrics were found");
  const title = meta.title || filename.replace(/\.[^.]+$/, "") || "";
  if (!title) errors.push("Missing title");
  if (!meta.title) warnings.push("No “Title:” line — using the file name");

  // Arrangement from Order: line, else natural order; a lone chorus repeats after each verse.
  let arrangement: string[] = [];
  if (meta.order) {
    const byShort = new Map(sections.map((s) => [s.short.toUpperCase(), s.id]));
    for (const tok of meta.order.split(/[\s,]+/).filter(Boolean)) {
      const id = byShort.get(tok.toUpperCase());
      if (id) arrangement.push(id);
      else errors.push(`Order refers to unknown section “${tok}”`);
    }
  } else {
    const choruses = sections.filter((s) => s.type === "chorus" || s.type === "refrain");
    const verses = sections.filter((s) => s.type === "verse");
    if (choruses.length === 1 && verses.length > 1) {
      for (const s of sections) {
        if (s === choruses[0]) continue;
        arrangement.push(s.id);
        if (s.type === "verse") arrangement.push(choruses[0].id);
      }
      warnings.push(`Suggested arrangement repeats “${choruses[0].label}” after each verse — review before saving`);
    } else arrangement = sections.map((s) => s.id);
  }

  const contentType = (meta.type ?? "").toLowerCase() === "hymn" || meta.number || meta.hymn || meta.hymnal ? "hymn" : "song";
  const data: SongData = {
    contentType,
    authors: (meta.author ?? meta.authors ?? "").split(/[;,]/).map((s) => s.trim()).filter(Boolean),
    ccli: meta.ccli || undefined,
    copyright: meta.copyright || undefined,
    language: meta.language || undefined,
    hymnal: meta.hymnal || undefined,
    hymnNumber: meta.number || meta.hymn || undefined,
    tags: (meta.tags ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    sections,
    arrangement,
    linesPerSlide: 2,
    source: filename ? { filename, importedAt: Date.now() } : undefined,
  };
  return { title, data, errors, warnings };
}

export function songToText(title: string, d: SongData): string {
  const head = [
    `Title: ${title}`,
    d.authors.length ? `Author: ${d.authors.join("; ")}` : "",
    `Type: ${d.contentType}`,
    d.hymnal ? `Hymnal: ${d.hymnal}` : "",
    d.hymnNumber ? `Number: ${d.hymnNumber}` : "",
    d.ccli ? `CCLI: ${d.ccli}` : "",
    d.copyright ? `Copyright: ${d.copyright}` : "",
    d.tags.length ? `Tags: ${d.tags.join(", ")}` : "",
    d.arrangement.length ? `Order: ${d.arrangement.map((id) => d.sections.find((s) => s.id === id)?.short).filter(Boolean).join(" ")}` : "",
  ].filter(Boolean);
  return [...head, "", ...d.sections.map((s) => `[${s.label}]\n${s.text}\n`)].join("\n");
}

/** Paragraph blocks extracted from a Word document (see `docx_extract` with keepEmpty). */
export interface SongDocBlock {
  kind: "heading" | "paragraph" | "list" | "table" | "empty";
  text: string;
}

/**
 * Turn Word paragraphs into the song text format, so DOCX lyrics import exactly like .txt.
 *  - Blank paragraphs separate stanzas (the usual way lyrics are typed in Word).
 *  - Without blank paragraphs, a paragraph holding several lines (Shift+Enter breaks) is a stanza.
 *  - A leading Title/Heading-styled paragraph that is not a section label becomes the title.
 *  - Heading-styled section labels ("Verse 1", "Chorus") become [Section] headers.
 */
export function songTextFromDocBlocks(blocks: SongDocBlock[]): { text: string; warnings: string[] } {
  const warnings: string[] = [];
  const bs = [...blocks];
  while (bs.length && bs[0].kind === "empty") bs.shift();
  while (bs.length && bs[bs.length - 1].kind === "empty") bs.pop();
  const isSectionLabel = (t: string) => HEADER_RE.test(t.trim());
  const hasMeta = bs.length > 0 && META_RE.test(bs[0].text.split("\n")[0]);
  let title: string | undefined;
  if (!hasMeta && bs[0]?.kind === "heading" && !isSectionLabel(bs[0].text)) {
    title = bs.shift()!.text.replace(/\s+/g, " ").trim();
  } else if (!hasMeta && bs.length > 2 && bs[1]?.kind === "empty" && !bs[0].text.includes("\n") && bs[0].text.length <= 60 && !isSectionLabel(bs[0].text) && !/^\s*\d{1,2}[.)]\s/.test(bs[0].text) && !/[,;]$/.test(bs[0].text.trim())) {
    // A short single line set apart by a blank paragraph at the top reads as the title.
    title = bs.shift()!.text.trim();
    warnings.push(`Used “${title}” (the first line) as the title — check it`);
  }
  const hasEmpty = bs.some((b) => b.kind === "empty");
  const multiLine = bs.some((b) => b.kind !== "empty" && b.text.includes("\n"));
  const lines: string[] = [];
  for (const b of bs) {
    if (b.kind === "empty") {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      continue;
    }
    const text = b.text.replace(/\t/g, " ").replace(/[  ]+$/gm, "");
    if (b.kind === "heading" && isSectionLabel(text)) {
      if (lines.length && lines[lines.length - 1] !== "") lines.push("");
      lines.push(`[${text.trim().replace(/^\[|\]$|:$/g, "")}]`);
      continue;
    }
    lines.push(...text.split("\n"));
    if (!hasEmpty && multiLine) lines.push("");
  }
  const sectionsMarked = lines.some((l) => HEADER_RE.test(l));
  if (!hasEmpty && !multiLine && !sectionsMarked && lines.length > 6)
    warnings.push("No blank lines between stanzas were found, so the lyrics came in as one section — split them in the editor");
  const text = `${title ? `Title: ${title}\n\n` : ""}${lines.join("\n").replace(/\n{3,}/g, "\n\n")}`;
  return { text, warnings };
}
