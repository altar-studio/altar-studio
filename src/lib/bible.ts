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
  { id: "MRK", name: "Mark", aliases: ["mrk", "mar", "mk", "mr"] },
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

export interface ParsedRef {
  bookText: string;
  book: BookDef | null;
  chapter?: number;
  start?: number;
  end?: number;
  hasColon: boolean;
  hasHyphen: boolean;
  /** Which part the caret is logically in. */
  part: "book" | "chapter" | "start" | "end";
}

export type RefStatus =
  | { state: "empty" }
  | { state: "incomplete"; message: string; parsed: ParsedRef }
  | { state: "invalid"; message: string; parsed: ParsedRef }
  | { state: "complete"; parsed: ParsedRef; book: BookDef; chapter: number; start: number; end: number; canonical: string };

/**
 * Parse free text such as "Genesis 3: 4-5", "1 Samuel 2:1", "gen 3 4", "Jn 3:16-18".
 * Spaces around ':' and '-' are accepted. Numbered book names keep their spaces.
 */
export function parseReference(text: string): ParsedRef {
  const raw = text.replace(/\s+/g, " ").replace(/^\s+/, "");
  // A leading 1/2/3 belongs to the book name ("1 Samuel"); the book ends at the next digit.
  const head = raw.match(/^((?:[1-3]\s*)?[^\d]*)(.*)$/)!;
  const bookText = head[1].trim();
  const rest = head[2];
  const empty: ParsedRef = { bookText, book: resolveBook(bookText), hasColon: false, hasHyphen: false, part: "book" };
  if (!rest) return empty;
  const m = rest.match(/^(\d+)\s*(?:([:.])\s*(\d*)\s*(?:([-–])\s*(\d*))?)?\s*$/);
  if (!m) return { ...empty, chapter: NaN, part: "chapter" };
  const chapter = parseInt(m[1], 10);
  const hasColon = !!m[2];
  const start = m[3] ? parseInt(m[3], 10) : undefined;
  const hasHyphen = !!m[4];
  const end = m[5] ? parseInt(m[5], 10) : undefined;
  let part: ParsedRef["part"] = "chapter";
  if (hasColon) part = "start";
  if (hasHyphen) part = "end";
  return { bookText, book: empty.book, chapter, start, end, hasColon, hasHyphen, part };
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
  if (parsed.start === undefined) return { state: "incomplete", message: "Enter a verse", parsed };
  if (parsed.start < 1 || parsed.start > verseCount)
    return { state: "invalid", message: `${book.name} ${parsed.chapter} has ${verseCount} verses`, parsed };
  if (parsed.hasHyphen && parsed.end === undefined) return { state: "incomplete", message: "Enter the end verse", parsed };
  const end = parsed.end ?? parsed.start;
  if (end < parsed.start) return { state: "invalid", message: "End verse is before the start verse", parsed };
  if (end > verseCount) return { state: "invalid", message: `${book.name} ${parsed.chapter} has ${verseCount} verses`, parsed };
  return {
    state: "complete",
    parsed,
    book,
    chapter: parsed.chapter,
    start: parsed.start,
    end,
    canonical: formatReference(book.name, parsed.chapter, parsed.start, end),
  };
}

export function formatReference(bookName: string, chapter: number, start: number, end: number) {
  return `${bookName} ${chapter}:${start}${end !== start ? `-${end}` : ""}`;
}

/** Find scripture-like references in free text (document parsing, DOC03). */
export function findReferences(text: string): string[] {
  const names = BOOKS.flatMap((b) => [b.name, ...b.aliases.filter((a) => a.length > 2)])
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s?"))
    .sort((a, b) => b.length - a.length);
  const re = new RegExp(`\\b(${names.join("|")})\\.?\\s*(\\d{1,3})\\s*:\\s*(\\d{1,3})(?:\\s*[-–]\\s*(\\d{1,3}))?`, "gi");
  const found = new Set<string>();
  for (const m of text.matchAll(re)) found.add(m[0].replace(/\s+/g, " ").trim());
  return [...found];
}
