/* Build the lyrics library (lyrics library plan, phase 1) from songs/<collection>/*.txt.
 *
 *   node scripts/build-song-library.ts [outDir] [--draft]
 *
 * outDir defaults to ../landing/public/downloads/songs. For each collection it writes
 * <collection>/<song>.txt (the song text format Songs & Hymns → Import reads) and <song>.docx (a
 * Word document the same Import reads, metadata included), the whole collection as
 * <collection>-<version>-txt.zip and -docx.zip with LICENCE.txt, and index.json, the
 * altar-song-library/1 catalog the website's Songs page lists.
 *
 * Source files are the song text format plus library-only keys (Rights, Year, Source, Died,
 * Translator, Tune, Meter, Checked by/on, Granted by/on) that stay out of the downloads; see
 * songs/README.md. The build fails on any song without a complete rights record, or whose
 * public-domain claim the dates do not support as of today. Without --draft it also fails on any
 * song nobody has proofread (Checked by / Checked on); with it, the catalog says it is a draft and
 * the website shows the songs as a preview. Output is deterministic, so unchanged songs produce
 * byte-identical files. */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";

export const SONG_LIBRARY_FORMAT = "altar-song-library/1";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "songs");
const args = process.argv.slice(2);
const draft = args.includes("--draft");
const OUT = resolve(args.find((a) => !a.startsWith("--")) ?? join(ROOT, "../landing/public/downloads/songs"));

/** Keys the app's song text format reads, in the order the downloads write them. */
const APP_KEYS = ["title", "author", "type", "hymnal", "number", "ccli", "copyright", "tags", "order", "language"] as const;
/** Keys only the library uses: the rights record and search data. */
const LIB_KEYS = ["rights", "year", "source", "died", "translator", "tune", "meter", "checked by", "checked on", "granted by", "granted on"] as const;
const KNOWN = new Set<string>([...APP_KEYS, ...LIB_KEYS]);

/** Section labels the app understands, with their short names for Order. */
const SECTION_RE = /^(verse|chorus|refrain|pre-chorus|bridge|tag|intro|ending)(?:\s+(\d+))?$/i;
const SHORT: Record<string, string> = { verse: "V", chorus: "C", refrain: "R", "pre-chorus": "PC", bridge: "B", tag: "T", intro: "I", ending: "E" };

// Public domain as of the day the build runs: published at least 96 years ago (US: works from
// 1931 enter the public domain on 1 January 2027) and every writer dead more than 70 years
// (life + 70, counted to the end of the year of death).
const THIS_YEAR = new Date().getFullYear();
const LAST_PD_PUBLICATION = THIS_YEAR - 96;
const LAST_PD_DEATH = THIS_YEAR - 71;

/** Fixed zip entry date, so unchanged files build to identical bytes. */
const ZIP_DATE = new Date(2000, 0, 1);
/** Entry options: no folder entries, which JSZip would otherwise stamp with the current time. */
const ZIP_ENTRY = { date: ZIP_DATE, createFolders: false };

interface Section {
  label: string;
  short: string;
  lines: string[];
}

interface Song {
  id: string;
  file: string;
  meta: Record<string, string>;
  sections: Section[];
}

interface Collection {
  id: string;
  name: string;
  language: string;
  languageName: string;
  version: string;
  description: string;
}

const problems: string[] = [];

function parseSong(id: string, file: string, text: string): Song {
  const lines = text.replace(/\r\n?/g, "\n").replace(/^﻿/, "").split("\n");
  const meta: Record<string, string> = {};
  let i = 0;
  for (; i < lines.length && lines[i].trim(); i++) {
    const m = lines[i].match(/^\s*([A-Za-z][A-Za-z ]*?)\s*:\s*(.*)$/);
    const key = m?.[1].toLowerCase();
    if (!m || !key || !KNOWN.has(key)) {
      problems.push(`${file}: unknown header line “${lines[i]}”`);
      continue;
    }
    meta[key] = m[2].trim();
  }
  const sections: Section[] = [];
  for (const raw of lines.slice(i)) {
    const l = raw.replace(/\s+$/, "");
    const h = l.match(/^\[(.+)\]$/);
    if (h) {
      const s = h[1].trim().match(SECTION_RE);
      if (!s) problems.push(`${file}: unknown section “${h[1]}”`);
      const kind = (s?.[1] ?? "verse").toLowerCase();
      const label = kind.replace(/(^|-)\w/g, (c) => c.toUpperCase()) + (s?.[2] ? ` ${s[2]}` : "");
      sections.push({ label, short: SHORT[kind] + (s?.[2] ?? ""), lines: [] });
      continue;
    }
    if (!l.trim() && !sections.at(-1)?.lines.length) continue;
    if (!sections.length) {
      problems.push(`${file}: lyrics before the first [Section] header`);
      sections.push({ label: "Verse 1", short: "V1", lines: [] });
    }
    sections.at(-1)!.lines.push(l);
  }
  for (const s of sections) {
    while (s.lines.length && !s.lines.at(-1)!.trim()) s.lines.pop();
    if (!s.lines.length) problems.push(`${file}: [${s.label}] is empty`);
    if (s.lines.some((l) => !l.trim())) problems.push(`${file}: [${s.label}] has a blank line inside it; use --- for a slide break`);
  }
  const shorts = new Set(sections.map((s) => s.short));
  if (shorts.size !== sections.length) problems.push(`${file}: two sections share a label`);
  for (const tok of (meta.order ?? "").split(/\s+/).filter(Boolean))
    if (!shorts.has(tok)) problems.push(`${file}: Order names “${tok}”, which is not a section`);
  if (!meta.title) problems.push(`${file}: no Title`);
  if (!sections.length) problems.push(`${file}: no lyrics`);
  return { id, file, meta, sections };
}

const list = (s: string | undefined) => (s ?? "").split(";").map((x) => x.trim()).filter(Boolean);

/** Check the rights record; returns whether the song has been proofread. */
function checkRights(song: Song): boolean {
  const { meta: m, file } = song;
  const need = (...keys: string[]) => keys.filter((k) => !m[k]).forEach((k) => problems.push(`${file}: Rights ${m.rights} needs “${k.replace(/^\w/, (c) => c.toUpperCase())}:”`));
  switch (m.rights) {
    case "public-domain": {
      need("year", "source", "died", "copyright");
      if (m.copyright && m.copyright !== "Public domain") problems.push(`${file}: a public-domain song's Copyright line must read “Public domain”`);
      const year = Number(m.year);
      if (m.year && !(year > 0 && year <= LAST_PD_PUBLICATION)) problems.push(`${file}: first published in ${m.year}, after ${LAST_PD_PUBLICATION}, so not public domain in the US yet`);
      const died = list(m.died);
      for (const d of died) {
        if (/^anonymous$/i.test(d)) continue;
        const dm = d.match(/^(.+?)\s+(\d{4})$/);
        if (!dm) problems.push(`${file}: Died entry “${d}” should be “Name YEAR” or “Anonymous”`);
        else if (Number(dm[2]) > LAST_PD_DEATH) problems.push(`${file}: ${dm[1]} died in ${dm[2]}, less than 70 years ago`);
      }
      // Every named writer needs a death year, so no one is overlooked.
      const named = [...list(m.author), ...list(m.translator)].filter((n) => !/^anonymous$/i.test(n));
      for (const n of named) if (!died.some((d) => d.startsWith(n + " "))) problems.push(`${file}: no death year for ${n} in Died`);
      break;
    }
    case "permission":
      need("copyright", "granted by", "granted on");
      break;
    case "original":
      need("copyright");
      break;
    default:
      problems.push(`${file}: Rights must be public-domain, permission or original (found “${m.rights ?? ""}”)`);
  }
  return !!(m["checked by"] && m["checked on"]);
}

/** Authors as the app shows them: translators follow, marked. */
const creditedAuthors = (m: Record<string, string>) => [...list(m.author), ...list(m.translator).map((t) => `${t} (translator)`)];

function songText(song: Song): string {
  const m = song.meta;
  const value: Record<string, string | undefined> = { ...m, author: creditedAuthors(m).join("; ") || undefined };
  const head = APP_KEYS.filter((k) => value[k]).map((k) => `${k === "ccli" ? "CCLI" : k[0].toUpperCase() + k.slice(1)}: ${value[k]}`);
  return [...head, "", ...song.sections.map((s) => `[${s.label}]\n${s.lines.join("\n")}\n`)].join("\n");
}

// ---- Word document. Built so the app's Word import (docx_extract + songTextFromDocBlocks) reads it
// back to the same song: metadata paragraphs first, a blank paragraph, then each section as a
// Heading 2 label and one paragraph whose lines are line breaks, with blank paragraphs between.

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const run = (text: string, rPr = "") => `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const para = (style: string | null, body: string) => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${body}</w:p>`;
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

function songDocx(song: Song, language: string): Promise<Buffer> {
  const label = '<w:color w:val="808080"/><w:b w:val="0"/><w:sz w:val="18"/><w:szCs w:val="18"/>';
  const text = songText(song).split("\n");
  const metaLines = text.slice(0, text.indexOf(""));
  const body: string[] = metaLines.map((l, i) => {
    const [, key, value] = l.match(/^([^:]+:\s)(.*)$/)!;
    return para(i === 0 ? "SongTitle" : "SongMeta", run(key, label) + run(value));
  });
  for (const s of song.sections) {
    body.push("<w:p/>");
    body.push(para("Heading2", run(s.label)));
    body.push(para(null, s.lines.map((l, i) => (i ? "<w:r><w:br/></w:r>" : "") + run(l)).join("")));
  }
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document ${W}><w:body>${body.join("")}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="${xml(language)}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="SongTitle"><w:name w:val="Song Title"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="36"/><w:szCs w:val="36"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="SongMeta"><w:name w:val="Song Details"/><w:basedOn w:val="Normal"/><w:qFormat/><w:rPr><w:color w:val="404040"/><w:sz w:val="18"/><w:szCs w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="40"/><w:outlineLvl w:val="1"/></w:pPr><w:rPr><w:b/><w:color w:val="2F5597"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:style>
</w:styles>`;
  const zip = new JSZip();
  const add = (path: string, data: string) => zip.file(path, data, ZIP_ENTRY);
  add(
    "[Content_Types].xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  add(
    "_rels/.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  add(
    "docProps/core.xml",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(song.meta.title)}</dc:title><dc:creator>${xml(creditedAuthors(song.meta).join("; "))}</dc:creator><dc:language>${xml(language)}</dc:language></cp:coreProperties>`,
  );
  add(
    "word/_rels/document.xml.rels",
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
  );
  add("word/document.xml", document);
  add("word/styles.xml", styles);
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } });
}

// ---- Build.

const licence = readFileSync(join(SRC, "LICENCE.txt"), "utf8");
const collections = readdirSync(SRC, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(SRC, d.name, "collection.json")))
  .map((d) => d.name)
  .sort();

const built: { info: Collection; songs: Song[]; unchecked: number }[] = [];
for (const dir of collections) {
  const info = JSON.parse(readFileSync(join(SRC, dir, "collection.json"), "utf8")) as Collection;
  for (const k of ["id", "name", "language", "languageName", "version", "description"] as const)
    if (!info[k]) problems.push(`${dir}/collection.json: no ${k}`);
  if (info.id !== dir) problems.push(`${dir}/collection.json: id “${info.id}” must match its folder`);
  const songs = readdirSync(join(SRC, dir))
    .filter((f) => f.endsWith(".txt"))
    .sort()
    .map((f) => {
      const id = f.slice(0, -4);
      if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) problems.push(`${dir}/${f}: file names are the song id: lowercase letters, digits and hyphens`);
      return parseSong(id, `${dir}/${f}`, readFileSync(join(SRC, dir, f), "utf8"));
    });
  let unchecked = 0;
  for (const s of songs) {
    if (!checkRights(s)) unchecked++;
    if (s.meta.language && s.meta.language !== info.language) problems.push(`${s.file}: Language ${s.meta.language} differs from the collection's ${info.language}`);
  }
  if (unchecked && !draft) problems.push(`${dir}: ${unchecked} of ${songs.length} songs have not been proofread (Checked by / Checked on); build with --draft for a preview`);
  if (songs.length) built.push({ info, songs, unchecked });
}

if (problems.length) {
  console.error(`The song library has ${problems.length} problem${problems.length === 1 ? "" : "s"}:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const zipped = (z: JSZip) => z.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 9 } });

const catalog = {
  format: SONG_LIBRARY_FORMAT,
  draft,
  collections: [] as unknown[],
};
for (const { info, songs } of built) {
  mkdirSync(join(OUT, info.id), { recursive: true });
  const txtZip = new JSZip();
  const docxZip = new JSZip();
  const zipName = `${info.name} ${info.version}`;
  const entries = [];
  for (const s of songs) {
    const txt = songText(s);
    const docx = await songDocx(s, info.language);
    writeFileSync(join(OUT, info.id, `${s.id}.txt`), txt);
    writeFileSync(join(OUT, info.id, `${s.id}.docx`), docx);
    txtZip.file(`${zipName}/${s.id}.txt`, txt, ZIP_ENTRY);
    docxZip.file(`${zipName}/${s.id}.docx`, docx, ZIP_ENTRY);
    const m = s.meta;
    entries.push({
      id: s.id,
      title: m.title,
      authors: list(m.author),
      translators: list(m.translator),
      firstLine: s.sections[0].lines[0].replace(/[,;:.!]+$/, ""),
      type: m.type === "hymn" ? "hymn" : "song",
      tags: (m.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean),
      year: m.year ? Number(m.year) : undefined,
      tune: m.tune || undefined,
      meter: m.meter || undefined,
      copyright: m.copyright,
      rights: { status: m.rights, source: m.source || undefined, grantedBy: m["granted by"] || undefined, checkedOn: m["checked on"] || undefined },
      txt: `${info.id}/${s.id}.txt`,
      docx: `${info.id}/${s.id}.docx`,
    });
  }
  for (const z of [txtZip, docxZip]) z.file(`${zipName}/LICENCE.txt`, licence, ZIP_ENTRY);
  const files = { txt: `${info.id}-${info.version}-txt.zip`, docx: `${info.id}-${info.version}-docx.zip` };
  const txtBytes = await zipped(txtZip);
  const docxBytes = await zipped(docxZip);
  writeFileSync(join(OUT, files.txt), txtBytes);
  writeFileSync(join(OUT, files.docx), docxBytes);
  catalog.collections.push({
    ...info,
    zips: { txt: { file: files.txt, bytes: txtBytes.length }, docx: { file: files.docx, bytes: docxBytes.length } },
    songs: entries,
  });
  console.log(`${info.name}: ${songs.length} songs`);
}
writeFileSync(join(OUT, "index.json"), JSON.stringify(catalog, null, 1) + "\n");
console.log(`${draft ? "Draft catalog" : "Catalog"} in ${join(OUT, "index.json")}`);
