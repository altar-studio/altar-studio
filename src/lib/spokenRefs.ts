/* Scripture references in speech transcripts: "first Corinthians thirteen four", "John chapter 3
 * verse 16", "Romans 8:28 and 29", "the twenty-third Psalm", and "verse 17" after an earlier
 * reference. Offline speech-to-text writes numbers as words or digits, drops punctuation and adds
 * filler, so this reads tokens rather than the typed-reference grammar in bible.ts. */
import { BOOKS, formatReference, mergeRanges, type BookDef, type VerseRanges } from "./bible";

/** The book and chapter last spoken, so "verse 17" or "chapter 4" can be resolved. Pass the
 *  returned context into the next transcript chunk. */
export interface SpokenContext {
  book: BookDef;
  chapter: number;
}

export interface SpokenReference {
  book: BookDef;
  chapter: number;
  /** Sorted, merged verse ranges; empty when only a chapter was spoken ("turn to Romans 8"). */
  verses: VerseRanges;
  /** "John 3:16-18", or "Romans 8" for a chapter. validateReference accepts the verse form. */
  text: string;
  /** Character span in the transcript. */
  start: number;
  end: number;
  /** The book came from an earlier reference ("verse 17", "chapter 4"). */
  inferred: boolean;
  /** "low" for a bare "Book N" with no verse and no word "chapter": "John 3" is often just prose. */
  confidence: "high" | "low";
}

/* ---------------- Tokens ---------------- */

interface Tok {
  kind: "word" | "num" | "sep";
  /** Lowercased word, the separator character, or the number's digits. */
  text: string;
  start: number;
  end: number;
  /** Numbers only. */
  value: number;
  ordinal: boolean;
  /** Words only: written with a leading capital. */
  cap: boolean;
}

const TOKEN_RE = /(\d+)(?:(st|nd|rd|th)(?![A-Za-z]))?|[A-Za-z]+(?:'[A-Za-z]+)?|[:.,;&\-–—]/g;

interface NumWord {
  value: number;
  kind: "unit" | "teen" | "tens";
  ordinal: boolean;
}

const NUM_WORDS = new Map<string, NumWord>();
{
  const units = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const unitOrd = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth"];
  const teens = ["ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
  const tens = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
  units.forEach((w, i) => NUM_WORDS.set(w, { value: i + 1, kind: "unit", ordinal: false }));
  unitOrd.forEach((w, i) => NUM_WORDS.set(w, { value: i + 1, kind: "unit", ordinal: true }));
  teens.forEach((w, i) => {
    NUM_WORDS.set(w, { value: i + 10, kind: "teen", ordinal: false });
    NUM_WORDS.set(w === "twelve" ? "twelfth" : `${w}th`, { value: i + 10, kind: "teen", ordinal: true });
  });
  tens.forEach((w, i) => {
    NUM_WORDS.set(w, { value: (i + 2) * 10, kind: "tens", ordinal: false });
    NUM_WORDS.set(`${w.slice(0, -1)}ieth`, { value: (i + 2) * 10, kind: "tens", ordinal: true });
  });
}

function tokenize(s: string): Tok[] {
  const raw: Tok[] = [];
  for (const m of s.matchAll(TOKEN_RE)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (m[1]) raw.push({ kind: "num", text: m[1], start, end, value: parseInt(m[1], 10), ordinal: !!m[2], cap: false });
    else if (/^[A-Za-z]/.test(m[0])) raw.push({ kind: "word", text: m[0].toLowerCase(), start, end, value: -1, ordinal: false, cap: /^[A-Z]/.test(m[0]) });
    else raw.push({ kind: "sep", text: m[0], start, end, value: -1, ordinal: false, cap: false });
  }
  // Fold number words into number tokens: "twenty-three", "a hundred and nineteen", "sixteenth".
  const out: Tok[] = [];
  for (let i = 0; i < raw.length; ) {
    const n = readNumberWords(raw, i);
    if (n) {
      out.push({ kind: "num", text: String(n.value), start: raw[i].start, end: raw[n.next - 1].end, value: n.value, ordinal: n.ordinal, cap: false });
      i = n.next;
    } else out.push(raw[i++]);
  }
  return out;
}

const wordAt = (t: Tok[], i: number) => (t[i]?.kind === "word" ? t[i].text : undefined);

/** "twenty three" -> 23, but "three sixteen" stays two numbers (John 3:16). */
function readSmall(t: Tok[], i: number): { value: number; ordinal: boolean; next: number } | null {
  const a = NUM_WORDS.get(wordAt(t, i) ?? "");
  if (!a) return null;
  if (a.kind === "tens" && !a.ordinal) {
    let j = i + 1;
    if (t[j]?.text === "-" && t[j].start === t[i].end) j++;
    const b = NUM_WORDS.get(wordAt(t, j) ?? "");
    if (b?.kind === "unit") return { value: a.value + b.value, ordinal: b.ordinal, next: j + 1 };
  }
  return { value: a.value, ordinal: a.ordinal, next: i + 1 };
}

/** Chapters and verses stop below 200, so only "one hundred …" / "a hundred and …" are needed. */
function readNumberWords(t: Tok[], i: number): { value: number; ordinal: boolean; next: number } | null {
  const w = wordAt(t, i);
  const h = wordAt(t, i + 1);
  if ((w === "a" || w === "one") && (h === "hundred" || h === "hundredth")) {
    if (h === "hundredth") return { value: 100, ordinal: true, next: i + 2 };
    const j = wordAt(t, i + 2) === "and" ? i + 3 : i + 2;
    const rest = readSmall(t, j);
    return rest ? { value: 100 + rest.value, ordinal: rest.ordinal, next: rest.next } : { value: 100, ordinal: false, next: i + 2 };
  }
  return readSmall(t, i);
}

/* ---------------- Book names ---------------- */

/** Spellings speech-to-text produces that the book list does not cover. */
const SPOKEN_NAMES: Record<string, string[]> = {
  PSA: ["psalm", "psalms"],
  SNG: ["song of songs", "songs of solomon"],
  ECC: ["ecclesiastics"],
  PHP: ["phillipians", "philipians"],
  HAB: ["habakuk", "habbakuk"],
  ZEC: ["zachariah"],
  LAM: ["lamentation"],
  PRO: ["proverb"],
  MAT: ["mathew"],
  ACT: ["acts of the apostles"],
  REV: ["revelations"],
};

/** Books whose names are everyday words ("numbers 1 through 10", "acts 2 of the play"). */
const COMMON_WORD_BOOKS = new Set(["NUM", "ACT", "JOB", "JDG", "MRK", "PRO", "LAM", "REV"]);

const PLAIN = new Map<string, { words: string[]; book: BookDef }[]>();
const NUMBERED = new Map<string, Map<number, BookDef>>();
for (const book of BOOKS) {
  const numbered = book.name.match(/^([1-3]) (.+)$/);
  if (numbered) {
    const base = numbered[2].toLowerCase();
    if (!NUMBERED.has(base)) NUMBERED.set(base, new Map());
    NUMBERED.get(base)!.set(Number(numbered[1]), book);
    continue;
  }
  for (const name of [book.name.toLowerCase(), ...(SPOKEN_NAMES[book.id] ?? [])]) {
    const words = name.split(" ");
    if (!PLAIN.has(words[0])) PLAIN.set(words[0], []);
    PLAIN.get(words[0])!.push({ words, book });
  }
}
for (const list of PLAIN.values()) list.sort((a, b) => b.words.length - a.words.length);

const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3 };
const PSA = BOOKS.find((b) => b.id === "PSA")!;

/** "1 Corinthians", "first Corinthians", "II Timothy", "Third John". */
function numberedAt(t: Tok[], i: number): { book: BookDef; next: number } | null {
  const p = t[i];
  if (!p) return null;
  const n = p.kind === "num" ? p.value : p.kind === "word" ? ROMAN[p.text] : undefined;
  const base = wordAt(t, i + 1);
  const book = n && base ? NUMBERED.get(base)?.get(n) : undefined;
  if (!book) return null;
  if (p.text === "i" && base === "john") return null; // "I John" is usually "I, John"
  return { book, next: i + 2 };
}

const isPrefixAt = (t: Tok[], i: number) => numberedAt(t, i) !== null;

function bookAt(t: Tok[], i: number, cased: boolean): { book: BookDef; next: number } | null {
  const numbered = numberedAt(t, i);
  if (numbered) return numbered;
  const first = t[i];
  if (first?.kind !== "word") return null;
  for (const e of PLAIN.get(first.text) ?? []) {
    if (!e.words.every((w, k) => wordAt(t, i + k) === w)) continue;
    // A cased transcript capitalises book names, so lowercase "acts" or "numbers" is a word.
    if (cased && COMMON_WORD_BOOKS.has(e.book.id) && !first.cap) return null;
    return { book: e.book, next: i + e.words.length };
  }
  return null;
}

/* ---------------- Chapters and verses ---------------- */

const VERSE_WORDS = new Set(["verse", "verses"]);
const RANGE_WORDS = new Set(["-", "–", "—", "to", "through", "thru", "till", "until"]);
const LIST_WORDS = new Set([",", "and", "&"]);
/** Allowed between a chapter and the word "verse": "chapter 3, and verse 16", "8 from verse 28". */
const FILLER = new Set([",", "and", "from", "at", "in", "beginning", "starting", "reading"]);
/** Allowed between two references of the same book: "Romans 8:28 and 12:1". */
const JOINERS = new Set([",", ";", "and", "&", "also"]);

const isNum = (t: Tok | undefined) => t?.kind === "num";

/** ":" in "3:16", or the "." speech-to-text writes in "3.16" (but not "3. 16", a sentence end). */
function chapterVerseSep(t: Tok[], k: number): boolean {
  const s = t[k];
  if (!s || !isNum(t[k - 1]) || !isNum(t[k + 1])) return false;
  return s.text === ":" || (s.text === "." && t[k - 1].end === s.start && s.end === t[k + 1].start);
}

function chapterAt(t: Tok[], k: number): number | null {
  const n = t[k];
  return isNum(n) && !n.ordinal && n.value >= 1 && n.value <= 150 && !isPrefixAt(t, k) ? n.value : null;
}

const verseAt = (t: Tok[], k: number) => isNum(t[k]) && t[k].value >= 1 && t[k].value <= 176 && !isPrefixAt(t, k) && !chapterVerseSep(t, k + 1);

/** "16", "16 to 18", "16, 17 and 18", "1 and verse 3". Later items must go up, so "Romans 8:28 and
 *  one more thing" stops at 28. */
function readVerses(t: Tok[], j: number): { ranges: VerseRanges; next: number } | null {
  if (!verseAt(t, j)) return null;
  const ranges: VerseRanges = [];
  let k = j; // the current item's first number
  let end = j; // the token after the last item kept
  let keyword = false; // the current item was introduced with "verse"
  for (;;) {
    const a = t[k].value;
    let b = a;
    let next = k + 1;
    if (RANGE_WORDS.has(t[next]?.text)) {
      let n = next + 1;
      if (VERSE_WORDS.has(t[n]?.text)) n++;
      if (verseAt(t, n) && t[n].value > a) {
        b = t[n].value;
        next = n + 1;
      }
    }
    // "John 3:16, and verse 24 of chapter 4": that verse belongs to the later chapter.
    if (keyword && wordAt(t, next) === "of") break;
    ranges.push([a, b]);
    end = next;
    if (!LIST_WORDS.has(t[end]?.text)) break;
    let n = end + 1;
    if (t[n]?.text === "and") n++;
    keyword = VERSE_WORDS.has(t[n]?.text);
    if (keyword) n++;
    if (!verseAt(t, n) || t[n].value <= b) break;
    k = n;
  }
  return { ranges: mergeRanges(ranges), next: end };
}

/** The verses after a chapter. `loose` also accepts "John 3, 16" and "John three sixteen". */
function versePart(t: Tok[], k: number, loose: boolean) {
  if (chapterVerseSep(t, k)) return readVerses(t, k + 1);
  let n = k;
  while (n < k + 3 && FILLER.has(t[n]?.text)) n++;
  if (VERSE_WORDS.has(t[n]?.text)) return readVerses(t, n + 1);
  if (!loose) return null;
  return readVerses(t, t[k]?.text === "," ? k + 1 : k);
}

/* ---------------- References ---------------- */

interface Match {
  book: BookDef;
  chapter: number;
  ranges: VerseRanges;
  start: number;
  next: number;
  inferred: boolean;
  high: boolean;
}

function withVerses(base: Omit<Match, "ranges" | "next">, v: { ranges: VerseRanges; next: number } | null, next: number): Match {
  return { ...base, ranges: v?.ranges ?? [], next: v?.next ?? next };
}

function readAt(t: Tok[], i: number, ctx: SpokenContext | null, cased: boolean, lastEnd: number): Match | null {
  const tok = t[i];

  // "1 Corinthians 13:4", "Romans 8 verse 28", "the Gospel of John chapter 3"
  const b = bookAt(t, i, cased);
  if (b) {
    let k = b.next;
    if (t[k]?.text === ",") k++;
    const saidChapter = t[k]?.text === "chapter";
    if (saidChapter) k++;
    const chapter = chapterAt(t, k);
    if (chapter === null) return null;
    const m = withVerses({ book: b.book, chapter, start: i, inferred: false, high: saidChapter }, versePart(t, k + 1, true), k + 1);
    m.high ||= m.ranges.length > 0;
    if (!m.high && !cased && COMMON_WORD_BOOKS.has(b.book.id)) return null;
    return m;
  }

  if (isNum(tok) && tok.ordinal && tok.value <= 150) {
    // "the twenty-third Psalm"
    if (wordAt(t, i + 1) === "psalm" || wordAt(t, i + 1) === "psalms")
      return withVerses({ book: PSA, chapter: tok.value, start: i, inferred: false, high: true }, versePart(t, i + 2, false), i + 2);
    // "the third chapter of John, verse sixteen"
    if (wordAt(t, i + 1) === "chapter" && wordAt(t, i + 2) === "of") {
      const of = bookAt(t, i + 3, cased);
      if (of) return withVerses({ book: of.book, chapter: tok.value, start: i, inferred: false, high: true }, versePart(t, of.next, false), of.next);
    }
    // "the sixteenth verse"
    if (ctx && wordAt(t, i + 1) === "verse" && tok.value <= 176)
      return { book: ctx.book, chapter: ctx.chapter, ranges: [[tok.value, tok.value]], start: i, next: i + 2, inferred: true, high: true };
  }

  // "chapter 4", "chapter 4 verse 2", "chapter 3 of John"
  if (tok.text === "chapter") {
    const chapter = chapterAt(t, i + 1);
    if (chapter === null) return null;
    let k = i + 2;
    let book = ctx?.book;
    let inferred = true;
    const of = wordAt(t, k) === "of" ? bookAt(t, k + 1, cased) : null;
    if (of) {
      book = of.book;
      inferred = false;
      k = of.next;
    }
    if (!book) return null;
    return withVerses({ book, chapter, start: i, inferred, high: true }, versePart(t, k, false), k);
  }

  if (VERSE_WORDS.has(tok.text)) {
    const v = readVerses(t, i + 1);
    if (!v) return null;
    // "verses 16 to 18 of John 3", "verse 24 of chapter 4"
    if (wordAt(t, v.next) === "of") {
      const of = bookAt(t, v.next + 1, cased);
      const k = of ? of.next : v.next + 1;
      const ofChapter = wordAt(t, k) === "chapter";
      const chapter = chapterAt(t, ofChapter ? k + 1 : k);
      const book = of?.book ?? (ofChapter ? ctx?.book : undefined);
      if (book && chapter !== null) return { book, chapter, ranges: v.ranges, start: i, next: ofChapter ? k + 2 : k + 1, inferred: !of, high: true };
    }
    // "verse 17", "verses 16 to 18": in the chapter last spoken
    if (ctx) return { book: ctx.book, chapter: ctx.chapter, ranges: v.ranges, start: i, next: v.next, inferred: true, high: true };
  }

  // "Romans 8:28 and 12:1": another chapter of the book just read
  if (ctx && lastEnd >= 0 && isNum(tok) && chapterVerseSep(t, i + 1) && t.slice(lastEnd, i).every((x) => JOINERS.has(x.text))) {
    const chapter = chapterAt(t, i);
    const v = chapter === null ? null : readVerses(t, i + 2);
    if (chapter !== null && v) return { book: ctx.book, chapter, ranges: v.ranges, start: i, next: v.next, inferred: false, high: true };
  }

  return null;
}

/**
 * Every scripture reference spoken in `transcript`, in order. `context` is the book and chapter
 * from the previous transcript chunk; the returned context carries into the next one. Chapter and
 * verse numbers are not checked against a Bible: run `text` through validateReference for that.
 */
export function findSpokenReferences(transcript: string, context: SpokenContext | null = null): { refs: SpokenReference[]; context: SpokenContext | null } {
  const t = tokenize(transcript);
  // Whisper-style transcripts are cased; all-lowercase (or all-caps) ones carry no capital signal.
  const cased = /[A-Z]/.test(transcript) && /[a-z]/.test(transcript);
  const refs: SpokenReference[] = [];
  let ctx = context;
  let lastEnd = -1;
  for (let i = 0; i < t.length; ) {
    const m = readAt(t, i, ctx, cased, lastEnd);
    if (!m) {
      i++;
      continue;
    }
    const { book, chapter, ranges } = m;
    refs.push({
      book,
      chapter,
      verses: ranges,
      text: ranges.length ? formatReference(book.name, chapter, ranges[0][0], ranges[ranges.length - 1][1], ranges) : `${book.name} ${chapter}`,
      start: t[m.start].start,
      end: t[m.next - 1].end,
      inferred: m.inferred,
      confidence: m.high ? "high" : "low",
    });
    ctx = { book, chapter };
    lastEnd = i = m.next;
  }
  return { refs, context: ctx };
}
