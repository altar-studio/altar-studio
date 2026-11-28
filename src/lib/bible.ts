/* Canonical book list, aliases and the smart scripture reference parser (REF01–REF06). */
import type { BiblePack } from "./types";

export interface BookDef {
  id: string; // USFM code — stable key, never the display spelling
  name: string;
  aliases: string[];
}

export const BOOKS: BookDef[] = [
  { id: "GEN", name: "Genesis", aliases: ["gen", "ge", "gn"] },
  { id: "EXO", name: "Exodus", aliases: ["exo", "ex", "exod"] },
  { id: "LEV", name: "Leviticus", aliases: ["lev", "le", "lv"] },
  { id: "NUM", name: "Numbers", aliases: ["num", "nu", "nm", "nb"] },
  { id: "DEU", name: "Deuteronomy", aliases: ["deut", "deu", "dt"] },
  { id: "JOS", name: "Joshua", aliases: ["josh", "jos", "jsh"] },
  { id: "JDG", name: "Judges", aliases: ["judg", "jdg", "jg", "jdgs"] },
  { id: "RUT", name: "Ruth", aliases: ["rth", "ru", "rut"] },
  { id: "1SA", name: "1 Samuel", aliases: ["1sam", "1sa", "1 sam", "1s", "i samuel", "1st samuel", "first samuel"] },
  { id: "2SA", name: "2 Samuel", aliases: ["2sam", "2sa", "2 sam", "2s", "ii samuel", "2nd samuel", "second samuel"] },
  { id: "1KI", name: "1 Kings", aliases: ["1kgs", "1ki", "1 kgs", "1k", "i kings", "1st kings", "first kings"] },
  { id: "2KI", name: "2 Kings", aliases: ["2kgs", "2ki", "2 kgs", "2k", "ii kings", "2nd kings", "second kings"] },
  { id: "1CH", name: "1 Chronicles", aliases: ["1chr", "1ch", "1 chron", "1 chr", "i chronicles", "first chronicles"] },
  { id: "2CH", name: "2 Chronicles", aliases: ["2chr", "2ch", "2 chron", "2 chr", "ii chronicles", "second chronicles"] },
  { id: "EZR", name: "Ezra", aliases: ["ezr", "ez"] },
  { id: "NEH", name: "Nehemiah", aliases: ["neh", "ne"] },
  { id: "EST", name: "Esther", aliases: ["est", "esth", "es"] },
  { id: "JOB", name: "Job", aliases: ["jb"] },
  { id: "PSA", name: "Psalms", aliases: ["ps", "psa", "psalm", "pslm", "psm", "pss"] },
  { id: "PRO", name: "Proverbs", aliases: ["prov", "pro", "prv", "pr"] },
  { id: "ECC", name: "Ecclesiastes", aliases: ["eccl", "ecc", "ec", "qoh"] },
  { id: "SNG", name: "Song of Solomon", aliases: ["song", "sos", "song of songs", "sng", "canticles", "ss"] },
  { id: "ISA", name: "Isaiah", aliases: ["isa", "is"] },
  { id: "JER", name: "Jeremiah", aliases: ["jer", "je", "jr"] },
  { id: "LAM", name: "Lamentations", aliases: ["lam", "la"] },
  { id: "EZK", name: "Ezekiel", aliases: ["ezek", "eze", "ezk"] },
  { id: "DAN", name: "Daniel", aliases: ["dan", "da", "dn"] },
  { id: "HOS", name: "Hosea", aliases: ["hos", "ho"] },
  { id: "JOL", name: "Joel", aliases: ["joel", "jl"] },
  { id: "AMO", name: "Amos", aliases: ["am", "amo"] },
  { id: "OBA", name: "Obadiah", aliases: ["obad", "ob", "oba"] },
  { id: "JON", name: "Jonah", aliases: ["jnh", "jon"] },
  { id: "MIC", name: "Micah", aliases: ["mic", "mc"] },
  { id: "NAM", name: "Nahum", aliases: ["nah", "na", "nam"] },
  { id: "HAB", name: "Habakkuk", aliases: ["hab", "hb"] },
  { id: "ZEP", name: "Zephaniah", aliases: ["zeph", "zep", "zp"] },
  { id: "HAG", name: "Haggai", aliases: ["hag", "hg"] },
  { id: "ZEC", name: "Zechariah", aliases: ["zech", "zec", "zc"] },
  { id: "MAL", name: "Malachi", aliases: ["mal", "ml"] },
  { id: "MAT", name: "Matthew", aliases: ["matt", "mat", "mt"] },
  { id: "MRK", name: "Mark", aliases: ["mrk", "mar", "mk", "mr", "mak"] },
  { id: "LUK", name: "Luke", aliases: ["luk", "lk"] },
  { id: "JHN", name: "John", aliases: ["jhn", "jn", "joh"] },
  { id: "ACT", name: "Acts", aliases: ["act", "ac"] },
  { id: "ROM", name: "Romans", aliases: ["rom", "ro", "rm"] },
  { id: "1CO", name: "1 Corinthians", aliases: ["1cor", "1co", "1 cor", "i corinthians", "first corinthians"] },
  { id: "2CO", name: "2 Corinthians", aliases: ["2cor", "2co", "2 cor", "ii corinthians", "second corinthians"] },
  { id: "GAL", name: "Galatians", aliases: ["gal", "ga"] },
  { id: "EPH", name: "Ephesians", aliases: ["eph", "ephes"] },
  { id: "PHP", name: "Philippians", aliases: ["phil", "php", "pp"] },
  { id: "COL", name: "Colossians", aliases: ["col", "co"] },
  { id: "1TH", name: "1 Thessalonians", aliases: ["1thess", "1th", "1 thess", "1 thes", "i thessalonians", "first thessalonians"] },
  { id: "2TH", name: "2 Thessalonians", aliases: ["2thess", "2th", "2 thess", "2 thes", "ii thessalonians", "second thessalonians"] },
  { id: "1TI", name: "1 Timothy", aliases: ["1tim", "1ti", "1 tim", "i timothy", "first timothy"] },
  { id: "2TI", name: "2 Timothy", aliases: ["2tim", "2ti", "2 tim", "ii timothy", "second timothy"] },
  { id: "TIT", name: "Titus", aliases: ["tit", "ti"] },
  { id: "PHM", name: "Philemon", aliases: ["philem", "phm", "pm"] },
  { id: "HEB", name: "Hebrews", aliases: ["heb"] },
  { id: "JAS", name: "James", aliases: ["jas", "jm"] },
  { id: "1PE", name: "1 Peter", aliases: ["1pet", "1pe", "1 pet", "1pt", "i peter", "first peter"] },
  { id: "2PE", name: "2 Peter", aliases: ["2pet", "2pe", "2 pet", "2pt", "ii peter", "second peter"] },
  { id: "1JN", name: "1 John", aliases: ["1jn", "1jhn", "1 jn", "1jo", "i john", "first john"] },
  { id: "2JN", name: "2 John", aliases: ["2jn", "2jhn", "2 jn", "2jo", "ii john", "second john"] },
  { id: "3JN", name: "3 John", aliases: ["3jn", "3jhn", "3 jn", "3jo", "iii john", "third john"] },
  { id: "JUD", name: "Jude", aliases: ["jud", "jd"] },
  { id: "REV", name: "Revelation", aliases: ["rev", "re", "rv", "revelations", "apocalypse"] },
];

export const BOOK_BY_ID = new Map(BOOKS.map((b) => [b.id, b]));

const norm = (s: string) => s.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
const compact = (s: string) => norm(s).replace(/ /g, "");

export interface BookMatch {
  book: BookDef;
  score: number; // lower is better
  exact: boolean;
}

/** Ranked, case-insensitive book suggestions limited to books present in the pack. */
export function matchBooks(input: string, pack?: BiblePack | null): BookMatch[] {
  const q = norm(input);
  if (!q) return [];
  const qc = compact(input);
  const available = pack ? new Set(pack.structure.books.map((b) => b.id)) : null;
  const out: BookMatch[] = [];
  for (const book of BOOKS) {
    if (available && !available.has(book.id)) continue;
    const name = norm(book.name);
    const names = [name, ...book.aliases.map(norm)];
    let best = Infinity;
    let exact = false;
    for (const n of names) {
      const nc = n.replace(/ /g, "");
      if (n === q || nc === qc) {
        best = Math.min(best, n === name ? 0 : 1);
        exact = true;
      } else if (n.startsWith(q) || nc.startsWith(qc)) {
        best = Math.min(best, 2 + (n === name ? 0 : 1) + n.length / 100);
      }
    }
    if (best < Infinity) out.push({ book, score: best, exact });
  }
  out.sort((a, b) => a.score - b.score || BOOKS.indexOf(a.book) - BOOKS.indexOf(b.book));
  return out;
}

/** Resolve a book only when unambiguous: an exact name/alias, or a single prefix match. */
export function resolveBook(input: string, pack?: BiblePack | null): BookDef | null {
  const m = matchBooks(input, pack);
  if (!m.length) return null;
  const exact = m.filter((x) => x.exact);
  if (exact.length >= 1) return exact.sort((a, b) => a.score - b.score)[0].book;
  return m.length === 1 ? m[0].book : null;
}

/** One comma-separated part of the verse list: "4" or "1-2" (possibly still being typed). */
export interface VerseSegment {
  start?: number;
  end?: number;
  hyphen: boolean;
}

/** Inclusive verse ranges, sorted and merged: "1-2, 4, 6" -> [[1,2],[4,4],[6,6]]. */
export type VerseRanges = [number, number][];

export interface ParsedRef {
  bookText: string;
  book: BookDef | null;
  chapter?: number;
  /** start/end/hasHyphen describe the segment being typed (the last one). */
  start?: number;
  end?: number;
  hasColon: boolean;
  hasHyphen: boolean;
  /** Every comma-separated verse segment, in typed order. */
  segments: VerseSegment[];
  hasComma: boolean;
  /** Which part the caret is logically in. */
  part: "book" | "chapter" | "start" | "end";
}

export type RefStatus =
  | { state: "empty" }
  | { state: "incomplete"; message: string; parsed: ParsedRef }
  | { state: "invalid"; message: string; parsed: ParsedRef }
  | { state: "complete"; parsed: ParsedRef; book: BookDef; chapter: number; start: number; end: number; ranges: VerseRanges; canonical: string };

/**
 * Parse free text such as "Genesis 3: 4-5", "1 Samuel 2:1", "gen 3 4", "Jn 3:16-18",
 * "Psalm 23:1-2,4,6". Spaces around ':', '-' and ',' are accepted. Numbered book names keep
 * their spaces.
 */
export function parseReference(text: string): ParsedRef {
  const raw = text.replace(/\s+/g, " ").replace(/^\s+/, "");
  // A leading 1/2/3 belongs to the book name ("1 Samuel"); the book ends at the next digit.
  const head = raw.match(/^((?:[1-3]\s*)?[^\d]*)(.*)$/)!;
  const bookText = head[1].trim();
  const rest = head[2];
  const empty: ParsedRef = { bookText, book: resolveBook(bookText), hasColon: false, hasHyphen: false, segments: [], hasComma: false, part: "book" };
  if (!rest) return empty;
  const m = rest.match(/^(\d+)\s*(?:([:.])\s*([\d\s,\-–]*))?$/);
  if (!m) return { ...empty, chapter: NaN, part: "chapter" };
  const chapter = parseInt(m[1], 10);
  const hasColon = !!m[2];
  if (!hasColon) return { ...empty, chapter, part: "chapter" };
  const segments: VerseSegment[] = [];
  for (const raw of (m[3] ?? "").split(",")) {
    const sm = raw.trim().match(/^(\d*)\s*(?:([-–])\s*(\d*))?$/);
    if (!sm) return { ...empty, chapter: NaN, part: "chapter" };
    segments.push({ start: sm[1] ? parseInt(sm[1], 10) : undefined, end: sm[3] ? parseInt(sm[3], 10) : undefined, hyphen: !!sm[2] });
  }
  const cur = segments[segments.length - 1];
  return {
    bookText,
    book: empty.book,
    chapter,
    start: cur.start,
    end: cur.end,
    hasColon,
    hasHyphen: cur.hyphen,
    segments,
    hasComma: segments.length > 1,
    part: cur.hyphen ? "end" : "start",
  };
}

/** Sort and merge verse ranges ("4, 1-2, 2-3" -> 1-4). */
export function mergeRanges(ranges: VerseRanges): VerseRanges {
  const sorted = ranges.map(([a, b]) => [Math.min(a, b), Math.max(a, b)] as [number, number]).sort((x, y) => x[0] - y[0]);
  const out: VerseRanges = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1] + 1) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

export const inRanges = (verse: number, ranges: VerseRanges) => ranges.some(([a, b]) => verse >= a && verse <= b);

/** "1-2, 4, 6" */
export function formatVerseList(ranges: VerseRanges): string {
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(", ");
}

export function validateReference(text: string, pack: BiblePack | null): RefStatus {
  if (!text.trim()) return { state: "empty" };
  const parsed = parseReference(text);
  if (!pack) return { state: "invalid", message: "Install a Bible pack to look up scripture", parsed };
  const book = parsed.bookText ? resolveBook(parsed.bookText, pack) : null;
  parsed.book = book;
  if (!book) {
    const sugg = matchBooks(parsed.bookText, pack);
    if (!sugg.length) return { state: "invalid", message: `No book matches “${parsed.bookText}”`, parsed };
    return { state: "incomplete", message: "Choose a book", parsed };
  }
  const structure = pack.structure.books.find((b) => b.id === book.id);
  if (!structure) return { state: "invalid", message: `${book.name} is not in ${pack.abbreviation}`, parsed };
  if (parsed.chapter === undefined) return { state: "incomplete", message: "Enter a chapter", parsed };
  if (Number.isNaN(parsed.chapter)) return { state: "invalid", message: "Use the form Book Chapter:Verse-Verse", parsed };
  if (parsed.chapter < 1 || parsed.chapter > structure.verses.length)
    return { state: "invalid", message: `${book.name} has ${structure.verses.length} chapters`, parsed };
  if (parsed.start === undefined && !parsed.hasColon)
    return { state: "incomplete", message: "Type : then the verse", parsed };
  const verseCount = structure.verses[parsed.chapter - 1];
  if (!verseCount) return { state: "invalid", message: `${book.name} ${parsed.chapter} is not included in ${pack.abbreviation}`, parsed };
  const ranges: VerseRanges = [];
  for (let i = 0; i < parsed.segments.length; i++) {
    const seg = parsed.segments[i];
    const last = i === parsed.segments.length - 1;
    if (seg.start === undefined) {
      if (!last) return { state: "invalid", message: "Remove the extra comma", parsed };
      return { state: "incomplete", message: i > 0 ? "Enter a verse after the comma" : "Enter a verse", parsed };
    }
    if (seg.start < 1 || seg.start > verseCount)
      return { state: "invalid", message: `${book.name} ${parsed.chapter} has ${verseCount} verses`, parsed };
    if (seg.hyphen && seg.end === undefined) {
      if (!last) return { state: "invalid", message: "Finish the range before the comma", parsed };
      return { state: "incomplete", message: "Enter the end verse", parsed };
    }
    const end = seg.end ?? seg.start;
    if (end < seg.start) return { state: "invalid", message: "End verse is before the start verse", parsed };
    if (end > verseCount) return { state: "invalid", message: `${book.name} ${parsed.chapter} has ${verseCount} verses`, parsed };
    ranges.push([seg.start, end]);
  }
  const merged = mergeRanges(ranges);
  const start = merged[0][0];
  const end = merged[merged.length - 1][1];
  return {
    state: "complete",
    parsed,
    book,
    chapter: parsed.chapter,
    start,
    end,
    ranges: merged,
    canonical: formatReference(book.name, parsed.chapter, start, end, merged),
  };
}

/** "John 3:16-18", or with several ranges "Psalm 23:1-2, 4, 6". */
export function formatReference(bookName: string, chapter: number, start: number, end: number, ranges?: VerseRanges) {
  if (ranges && ranges.length > 1) return `${bookName} ${chapter}:${formatVerseList(ranges)}`;
  return `${bookName} ${chapter}:${start}${end !== start ? `-${end}` : ""}`;
}

/** Ranges for a passage: its list when it has one, else start-end. */
export const passageRanges = (p: { start: number; end: number; ranges?: VerseRanges }): VerseRanges =>
  p.ranges && p.ranges.length ? p.ranges : [[p.start, p.end]];

/** Stable identity of a passage, used for Main View staging and Live markers. */
export function passageId(translation: string, book: string, chapter: number, ranges: VerseRanges) {
  return `scripture:${translation}:${book}:${chapter}:${ranges.map(([a, b]) => `${a}-${b}`).join(",")}`;
}

export function findReferences(text: string): string[] {
  const names = BOOKS.flatMap((b) => [b.name, ...b.aliases.filter((a) => a.length > 2)])
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s?"))
    .sort((a, b) => b.length - a.length);
  // A comma list continues ("Psalm 23:1-2, 4, 6") unless the number starts a numbered book ("..., 2 Peter 1:3").
  const numbered = "(?:Samuel|Sam|Kings|Kgs|Chronicles|Chron|Chr|Corinthians|Cor|Thessalonians|Thess|Timothy|Tim|Peter|Pet|Pt|John|Jn|Jhn)\\b";
  const verse = "\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?";
  const re = new RegExp(`\\b(${names.join("|")})\\.?\\s*(\\d{1,3})\\s*:\\s*${verse}(?:\\s*,\\s*(?!\\d{1,3}\\s*${numbered})${verse}(?![\\d:]))*`, "gi");
  const found = new Set<string>();
  for (const m of text.matchAll(re)) found.add(m[0].replace(/\s+/g, " ").trim());
  return [...found];
}

/* ---------------- Reference spans (document parsers) ---------------- */

/** A run of adjacent references in a text ("Gal. 3:29/ Isa. 51:1-3", "Phil.4:6; Matt.6:9-13"), with
 *  its position and one reference per passage ("Isa. 38:1-5/ 19-20" → "Isa 38:1-5", "Isa 38:19-20"). */
export interface ReferenceRun {
  start: number;
  end: number;
  text: string;
  refs: string[];
}

let spanRe: RegExp | null = null;
function spanRegex() {
  if (spanRe) return spanRe;
  // Unlike findReferences, two-letter abbreviations count ("Jn 3:8", "Ps 65:11"): a chapter:verse
  // must follow, and a match must start with a capital (see below), so prose rarely matches.
  const names = [...new Set(BOOKS.flatMap((b) => [b.name, ...b.aliases]))]
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s?"))
    .sort((a, b) => b.length - a.length);
  const numbered = "(?:Samuel|Sam|Sa|Kings|Kgs|Ki|Chronicles|Chron|Chr|Ch|Corinthians|Cor|Co|Thessalonians|Thess|Thes|Th|Timothy|Tim|Ti|Peter|Pet|Pe|Pt|John|Jhn|Jn|Jo)\\b";
  const verse = "\\d{1,3}(?:\\s*[-–]\\s*\\d{1,3})?";
  // "Isa. 38:1-5/ 19-20", "Jer. 32:17, 27", "Gen 1:1, 2:3" — but "…, 2 Peter 1:3" starts a new reference.
  const more = `(?:\\s*[,/]\\s*(?!\\d{1,3}\\s*\\.?\\s*${numbered})(?:\\d{1,3}\\s*:\\s*)?${verse}(?![\\d:]))*`;
  spanRe = new RegExp(`\\b(${names.join("|")})\\.?\\s*,?\\s*(\\d{1,3})\\s*:\\s*(${verse}${more})`, "gi");
  return spanRe;
}

/** Every reference run in `text`, in order. */
export function referenceRuns(text: string): ReferenceRun[] {
  const re = spanRegex();
  const spans: ReferenceRun[] = [];
  for (const m of text.matchAll(re)) {
    // "is 5:00" is prose, "Is 5:1" is Isaiah: the book must be capitalised (digits may lead).
    const first = m[1].match(/[a-z]/i)?.[0];
    if (first && first !== first.toUpperCase()) continue;
    const book = m[1].replace(/\s+/g, " ").trim();
    const chapter = m[2];
    const refs: string[] = [];
    let ch = chapter;
    for (const part of m[3].split("/")) {
      const p = part.trim().replace(/\s+/g, " ");
      if (!p) continue;
      const cm = p.match(/^(\d{1,3})\s*:\s*(.+)$/);
      if (cm) ch = cm[1];
      refs.push(`${book} ${ch}:${(cm ? cm[2] : p).replace(/\s*([-–,])\s*/g, (_x, s) => (s === "," ? ", " : "-"))}`);
    }
    spans.push({ start: m.index!, end: m.index! + m[0].length, text: m[0], refs });
  }
  // Join references separated only by ";", ",", "/", "&" or "and".
  const runs: ReferenceRun[] = [];
  for (const s of spans) {
    const last = runs[runs.length - 1];
    if (last && /^[\s,;/&]*(?:and)?[\s,;/&]*$/i.test(text.slice(last.end, s.start))) {
      last.end = s.end;
      last.text = text.slice(last.start, s.end);
      last.refs.push(...s.refs);
    } else runs.push({ ...s, refs: [...s.refs] });
  }
  return runs;
}
