/* Winner's Style: one parser for teaching outlines ("The Word") and prayer / exhortation lines.
 *
 * The Word — the prophetic theme and teaching series share the first slide; each section heading
 * ("WEEK 1: … – Part 1") gets a title slide; every point and sub point is its own slide. A slide
 * ends with its scripture(s) and never begins with one: references that open a paragraph belong to
 * the slide before.
 *
 * Prayer — each prayer slide carries only a header ("Prayer 1", or "Intercession 1" under an
 * intercession heading; no number when a section has a single prayer), the prayer itself, then its
 * scripture: the references, followed by the passage text when the document quotes it.
 *
 * Both ignore the church name and the document's date lines at the top, dates inside headings, and
 * lines of fewer than three words. */
import { referenceRuns, type ReferenceRun } from "../bible";
import type { EditableSlide, PresentationData } from "../types";
import { uid } from "../utils";
import type { BlockRole, Generated, ParserDef, ParserOptionValues, Provenance, ReviewBlock } from "./types";

export interface WinnersOptions {
  minWords: number;
  ignoreDates: boolean;
  sectionSlides: boolean;
  scriptureText: boolean;
  prayerLabel: "auto" | "prayer" | "intercession";
}

export const WINNERS_DEFAULTS: WinnersOptions = { minWords: 3, ignoreDates: true, sectionSlides: true, scriptureText: true, prayerLabel: "auto" };

const opt = (o: ParserOptionValues): WinnersOptions => ({ ...WINNERS_DEFAULTS, ...(o as Partial<WinnersOptions>) });

/* ---------------- Text helpers ---------------- */

const words = (t: string) => t.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const squash = (t: string) => t.replace(/[ \t ]+/g, " ").replace(/ *\n */g, "\n").trim();
const DASH = "[\u2013\u2014\u2212-]";
/** Separators a point's text may end with before its references ("… heard us —1Jhn.5:14-15"). */
const tidy = (t: string) =>
  squash(t)
    .replace(/^[\s|:;,.)–—−-]+/, "")
    .replace(/[\s|:;,(–—−-]+$/, "")
    .trim();
const tidyRefs = (t: string) =>
  squash(t)
    .replace(/\s*\/\s*/g, " / ")
    .replace(/[\s.;,]+$/, "")
    .trim();

const LETTERS = (t: string) => t.replace(/[^\p{L}]/gu, "");
const isAllCaps = (t: string) => {
  const l = LETTERS(t);
  return l.length >= 3 && l === l.toUpperCase() && l !== l.toLowerCase();
};

/* ---------------- Dates ---------------- */

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY = "(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const ORD = "\\d{1,2}(?:st|nd|rd|th)?(?![:\\d])";
const YEAR = "(?:\\s*,?\\s*\\d{4}\\b)?";
const DATE_PATTERNS = [
  // Mon. Nov. 16. 2026 · Nov 16, 2026
  `\\b(?:${WEEKDAY}\\.?,?\\s*)?${MONTH}\\.?\\s*${ORD}\\.?${YEAR}`,
  // Saturday 21st November 2026 · 7th of Nov.
  `\\b(?:${WEEKDAY}\\.?,?\\s*)?${ORD}\\s*(?:of\\s+)?${MONTH}\\b\\.?${YEAR}`,
  // Monday, 16th
  `\\b${WEEKDAY}\\.?,?\\s*${ORD}`,
  // NOVEMBER 2026
  `\\b${MONTH}\\.?,?\\s*\\d{4}\\b`,
  // 16/11/2026
  `\\b\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2,4}\\b`,
];
const DATE_RE = new RegExp(DATE_PATTERNS.join("|"), "gi");
const STARTS_WITH_DATE = new RegExp(`^\\s*(?:${DATE_PATTERNS.join("|")})`, "i");
const hasDate = (t: string) => new RegExp(DATE_PATTERNS.join("|"), "i").test(t);

/** Remove dates: whole parenthesised dates, then dates in the text, then the separators they leave. */
export function stripDates(t: string): string {
  let s = t.replace(/\(([^()]*)\)/g, (m, inner: string) => (hasDate(inner) ? "" : m));
  s = s.replace(DATE_RE, " ");
  // A weekday left on its own ("Saturday.") goes too.
  s = s.replace(new RegExp(`(^|[\\s(|])${WEEKDAY}\\.?(?=[\\s|,:.)-]|$)`, "gi"), "$1");
  s = s
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([:,.|])/g, "$1")
    .replace(/[ \t]+/g, " ");
  return tidy(s.replace(/^\s*[|:–—-]\s*/, ""));
}

/* ---------------- Classification ---------------- */

const LABEL = /^(prophetic\s+theme|theme|teaching\s+series|series|topic|sermon\s+title|text|focus|title)\s*:/i;
const CHURCH = /\b(church|ministr(?:y|ies)|chapel|cathedral|tabernacle|parish|diocese|worldwide|inc\.?)(?![\p{L}])/iu;
const SECTION_NUMBERED = /^(week|day|part|session|section|lesson|module|chapter|night|segment|unit)\s*\d+\b/i;
const VERSE_LABEL = /^(?:vs|vv|verses?|v)\s*\.?\s*:?\s*\d{1,3}(?:\s*[-–,]\s*\d{1,3})*\s*$/i;
/** Translation names and editorial notes that may sit beside a passage reference. */
const REF_NOISE = /\[[^\]]*\]|\((?:[^)]*)\)|\b(?:kjv|nkjv|niv|amp|ampc|nlt|esv|msg|nasb|rsv|asv|abridged)\b/gi;

function withoutRuns(text: string, runs: ReferenceRun[]) {
  let out = "";
  let pos = 0;
  for (const r of runs) {
    out += text.slice(pos, r.start) + " ";
    pos = r.end;
  }
  return out + text.slice(pos);
}

/** A line that is only a passage reference ("1 John 5:14-15", "2 Chron 20:14-20 [ABRIDGED]", "VS: 22-24"). */
function isPassageLine(text: string, runs: ReferenceRun[]) {
  if (VERSE_LABEL.test(text.trim())) return true;
  if (!runs.length) return false;
  return words(withoutRuns(text, runs).replace(REF_NOISE, " ").replace(/[^\p{L}\s]/gu, " ")) === 0;
}

function isSectionHeading(b: ReviewBlock, text: string, runs: ReferenceRun[]) {
  if (b.kind === "heading") return true;
  if (STARTS_WITH_DATE.test(text)) return true;
  if (b.kind === "list") return false;
  const w = words(text);
  if (SECTION_NUMBERED.test(text)) return true;
  if (/:\s*$/.test(text) && w <= 8 && !runs.length) return true;
  if (isAllCaps(withoutRuns(text, runs)) && w <= 12) return true;
  // A closing line ("Jesus is Lord!").
  if (/!\s*$/.test(text) && w <= 5 && !runs.length) return true;
  return false;
}

/** "Mon. Nov. 16. 2026 | Taking Advantage …" opens a section even at the top; "NOVEMBER 2026 SATURDAY
 *  WSF TEACHING GUIDE" is the document's own header line. */
function isDatedSection(text: string, opts: WinnersOptions) {
  if (!STARTS_WITH_DATE.test(text) || CHURCH.test(text)) return false;
  const rest = stripDates(text);
  return words(rest) >= opts.minWords && !isAllCaps(rest);
}

/** Lines at the top before the content (church name, programme name, dates). */
function isPreambleLine(b: ReviewBlock, text: string) {
  if (b.kind === "list") return false;
  if (CHURCH.test(text) || hasDate(text) || isAllCaps(text)) return true;
  return b.kind === "heading" && words(text) <= 10;
}

export function proposeWinners(blocks: ReviewBlock[], target: "word" | "prayer", o: ParserOptionValues): ReviewBlock[] {
  const opts = opt(o);
  let preamble = true;
  let prev: BlockRole | null = null;
  const out = blocks.map((b) => {
    const text = squash(b.text);
    const runs = referenceRuns(text);
    const refs = runs.flatMap((r) => r.refs);
    let role: BlockRole;
    if (isPassageLine(text, runs)) role = "scripture";
    else if (b.kind !== "list" && (prev === "scripture" || (prev === "verse" && /^\d{1,3}\s+\S/.test(text)))) role = "verse";
    else if (LABEL.test(text)) role = "title";
    else if (preamble && isPreambleLine(b, text) && !isDatedSection(text, opts) && !SECTION_NUMBERED.test(text)) role = "ignore";
    else if (preamble && words(text) < opts.minWords && !/:\s*$/.test(text)) role = "ignore";
    else if (isSectionHeading(b, text, runs)) role = "heading";
    else if (words(text) < opts.minWords) role = "ignore";
    else role = "point";
    if (role !== "ignore") preamble = false;
    if (role !== "ignore") prev = role;
    return { ...b, role, refs };
  });
  // An outline without "Theme:" / "Series:" lines opens with the programme name from the top lines.
  if (target === "word" && !out.some((b) => b.role === "title")) {
    const i = out.findIndex((b, j) => b.role === "ignore" && out.slice(0, j).every((x) => x.role === "ignore") && isTitleCandidate(b.text, opts));
    if (i >= 0) out[i] = { ...out[i], role: "title" };
  }
  return out;
}

function isTitleCandidate(text: string, opts: WinnersOptions) {
  const t = squash(text);
  return !CHURCH.test(t) && words(opts.ignoreDates ? stripDates(t) : t) >= opts.minWords;
}

/* ---------------- Segmenting a point ---------------- */

export interface Segment {
  text: string;
  /** The references as written ("Gal. 3:29 / Isa. 51:1-3"), or "" */
  scripture: string;
  refs: string[];
}

/** Split a point into slides at its references: each slide's text is followed by the references
 *  that end it. References inside a sentence ("as John 3:16 says, …") stay in the text. */
export function segmentPoint(text: string): Segment[] {
  const t = squash(text).replace(/\n/g, " ");
  const runs = referenceRuns(t);
  const out: Segment[] = [];
  let pos = 0;
  for (const r of runs) {
    const before = t.slice(pos, r.start);
    let end = r.end;
    const after = t.slice(end);
    const close = /^\s*\)/.exec(after);
    const leadingParen = /\(\s*$/.test(before);
    const tailOnly = /^[\s.;,)!]*$/.test(after);
    const dashBefore = new RegExp(`(?:${DASH}|[|:])\\s*$`).test(before);
    const atStart = !tidy(before);
    const newSentence = /^\s*\)?\s*[.;]?\s*(?:[A-Z]|$)/.test(after);
    const terminal = atStart || dashBefore || tailOnly || (leadingParen && newSentence);
    if (!terminal) continue;
    if (leadingParen && close) end += close[0].length;
    out.push({ text: tidy(before.replace(/\(\s*$/, "")), scripture: tidyRefs(t.slice(r.start, r.end)), refs: r.refs });
    pos = end;
  }
  const tail = tidy(t.slice(pos));
  if (tail && /[\p{L}\p{N}]/u.test(tail)) out.push({ text: tail, scripture: "", refs: [] });
  return out;
}

/** Sub points typed inside one paragraph ("a) …", "• …" on their own lines) become separate units. */
const SUB_MARK = /^\s*(?:\(?(?:[a-z]|[ivx]{1,4}|\d{1,2})[.)]|[•●▪◦‣*–-])\s+/i;
function units(text: string) {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    if (!out.length || SUB_MARK.test(line)) out.push(line);
    else out[out.length - 1] += ` ${line}`;
  }
  return out;
}

/* ---------------- Generation ---------------- */

interface Draft {
  slide: EditableSlide;
  inline: string[];
  passages: { ref: string; text: string }[];
  closed: boolean;
  section: number;
  prayer: boolean;
}

export function generateWinners(blocks: ReviewBlock[], target: "word" | "prayer", prov: Provenance, o: ParserOptionValues): Generated {
  const opts = opt(o);
  const drafts: Draft[] = [];
  const refs: string[] = [];
  const sectionLabels: string[] = [opts.prayerLabel === "intercession" ? "Intercession" : "Prayer"];
  let section = 0;
  let lastHeading = "";
  let cur: Draft | null = null;
  let prevRole: BlockRole | null = null;
  let series = "";
  let theme = "";

  const push = (slide: EditableSlide, prayer = false) => {
    const d: Draft = { slide, inline: [], passages: [], closed: false, section, prayer };
    drafts.push(d);
    return d;
  };
  const heading = (t: string) => {
    const s = opts.ignoreDates ? stripDates(t) : tidy(t);
    return s.replace(/:\s*$/, "").trim();
  };

  for (const b of blocks) {
    if (b.role === "ignore") continue;
    const text = squash(b.text);
    switch (b.role) {
      case "title": {
        const m = text.match(LABEL);
        if (m && /series/i.test(m[1])) series ||= tidy(text.slice(m[0].length));
        else if (m && /theme|title|topic/i.test(m[1])) theme ||= tidy(text.slice(m[0].length));
        if (prevRole === "title" && cur?.slide.kind === "title") cur.slide.body = `${cur.slide.body ?? ""}\n${text}`.trim();
        else cur = push({ id: uid(), kind: "title", body: text });
        refs.push(...referenceRuns(text).flatMap((r) => r.refs));
        break;
      }
      case "heading": {
        section++;
        const label = opts.prayerLabel === "intercession" ? "Intercession" : opts.prayerLabel === "prayer" ? "Prayer" : /intercess/i.test(text) ? "Intercession" : "Prayer";
        sectionLabels[section] = label;
        const h = heading(text);
        const seg = segmentPoint(h);
        const head = seg.length && seg[0].text ? seg[0].text : h;
        cur = null;
        if (opts.sectionSlides && words(head) >= opts.minWords && head.toLowerCase() !== lastHeading) {
          lastHeading = head.toLowerCase();
          const scripture = seg.map((s) => s.scripture).filter(Boolean).join(" / ");
          cur = push({ id: uid(), kind: "title", heading: head, reference: scripture || undefined });
          cur.closed = true;
          seg.forEach((s) => refs.push(...s.refs));
        }
        break;
      }
      case "point":
      case "body":
      case "lyrics":
        refs.push(...referenceRuns(text.replace(/\n/g, " ")).flatMap((r) => r.refs));
        for (const unit of units(text)) {
          for (const seg of segmentPoint(unit)) {
            if (!seg.text) {
              // A slide never begins with scripture: it closes the slide before.
              if (cur) {
                cur.inline.push(seg.scripture);
                cur.closed = true;
              }
              continue;
            }
            if (b.role !== "point" && cur && !cur.closed && cur.slide.kind !== "title" && (cur.slide.body ?? "").length + seg.text.length < 360) {
              cur.slide.body = `${cur.slide.body ?? ""} ${seg.text}`.trim();
            } else {
              const prayer = target === "prayer";
              cur = push({ id: uid(), kind: prayer ? "prayer" : "point", body: seg.text }, prayer);
            }
            if (seg.scripture) {
              cur.inline.push(seg.scripture);
              cur.closed = true;
            }
          }
        }
        break;
      case "scripture": {
        const host: Draft | null = cur ?? drafts[drafts.length - 1] ?? null;
        refs.push(...referenceRuns(text).flatMap((r) => r.refs));
        if (!host) break;
        host.passages.push({ ref: tidyRefs(text), text: "" });
        host.closed = true;
        cur = host;
        break;
      }
      case "verse": {
        const host: Draft | null = cur ?? drafts[drafts.length - 1] ?? null;
        if (!host) break;
        const last = host.passages[host.passages.length - 1];
        if (last) last.text = `${last.text} ${text}`.trim();
        else host.passages.push({ ref: "", text });
        break;
      }
      case "note":
        if (cur) cur.slide.notes = [cur.slide.notes, text].filter(Boolean).join("\n");
        break;
    }
    prevRole = b.role;
  }

  // Scripture, then prayer headers numbered within their section.
  for (const d of drafts) {
    const quoted = d.passages.filter((p) => p.text);
    const scripture =
      opts.scriptureText && quoted.length
        ? d.passages.map((p) => [p.ref, p.text].filter(Boolean).join("\n")).join("\n\n")
        : [...d.inline, ...(d.inline.length ? [] : d.passages.map((p) => p.ref))].filter(Boolean).join(" / ");
    if (scripture) {
      if (d.slide.kind === "title" && !quoted.length) d.slide.reference = [d.slide.reference, scripture].filter(Boolean).join(" / ");
      else d.slide.scripture = scripture;
    }
  }
  const bySection = new Map<number, Draft[]>();
  for (const d of drafts) if (d.prayer) bySection.set(d.section, [...(bySection.get(d.section) ?? []), d]);
  for (const [sec, list] of bySection) {
    const label = sectionLabels[sec] ?? sectionLabels[0];
    list.forEach((d, i) => (d.slide.heading = list.length > 1 ? `${label} ${i + 1}` : label));
  }

  const preambleTitle = (() => {
    for (const b of blocks) {
      if (b.role !== "ignore") break;
      if (isTitleCandidate(b.text, opts)) return heading(b.text);
    }
    return "";
  })();
  const firstHeading = drafts.find((d) => d.slide.kind === "title" && d.slide.heading)?.slide.heading ?? "";
  const title = (target === "word" ? series || theme || preambleTitle : preambleTitle || firstHeading) || prov.filename.replace(/\.[^.]+$/, "");
  const slides = drafts.map((d) => d.slide);
  const uniqueRefs = [...new Set(refs)];
  const data: PresentationData = {
    subtype: target === "prayer" ? "prayer" : "sermon",
    slides: slides.length ? slides : [{ id: uid(), kind: "title", heading: title }],
    references: uniqueRefs,
    source: { filename: prov.filename, hash: prov.hash, locator: blocks.map((b) => b.locator).join(", "), importedAt: Date.now() },
  };
  return { key: uid(), kind: "presentation", title, data, blockIds: blocks.map((b) => b.id), warnings: [], pendingRefs: uniqueRefs };
}

export const WINNERS: ParserDef = {
  id: "winners",
  name: "Winner's Style",
  description:
    "Teaching outlines: theme and series on the first slide, a title slide per section, one slide per point and sub point, each ending with its scriptures. Prayers: a header (Prayer 1, Intercession 1…), the prayer, then its scripture.",
  targets: ["word", "prayer"],
  options: [
    { key: "minWords", type: "number", label: "Ignore lines shorter than (words)", default: WINNERS_DEFAULTS.minWords, min: 1, max: 10 },
    { key: "ignoreDates", type: "boolean", label: "Ignore dates", hint: "Date lines are dropped and dates are removed from headings.", default: WINNERS_DEFAULTS.ignoreDates },
    { key: "sectionSlides", type: "boolean", label: "Title slide for each section heading", hint: "Repeated headings get one slide.", default: WINNERS_DEFAULTS.sectionSlides },
    { key: "scriptureText", type: "boolean", label: "Include quoted scripture text", hint: "When the document quotes the passage under a line, show it after the references.", default: WINNERS_DEFAULTS.scriptureText },
    {
      key: "prayerLabel",
      type: "select",
      label: "Prayer slide header",
      hint: "Automatic uses “Intercession” under a heading that mentions intercession, otherwise “Prayer”.",
      default: WINNERS_DEFAULTS.prayerLabel,
      options: [
        { value: "auto", label: "Automatic" },
        { value: "prayer", label: "Prayer 1, 2, 3…" },
        { value: "intercession", label: "Intercession 1, 2, 3…" },
      ],
    },
  ],
  proposeRoles: proposeWinners,
  generate: generateWinners,
};
