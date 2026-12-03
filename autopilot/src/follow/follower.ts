/* The follower: scriptures inside The Word (Phase 1), The Word's next point and songs (Phase 2).
 *
 * While a Word item is live it listens for announced references: a scripture planned in the Word
 * item (or one opened earlier and left unfinished) is opened Live, anything else goes to Preview.
 * While that passage is live it follows the reading word by word and steps to the next verse as the
 * reader starts it; speech that matches nothing (commentary on a verse) leaves the verse on screen.
 * It goes back to the Word slide the passage left (or the next one, only on a clear match) when the
 * reading is finished, when the speech matches The Word again, or on a cue ("as I was saying"). A
 * passage left unfinished is remembered at its next unread verse while that Word item stays live,
 * and resumes there when the reader reads on, says the verse, or says "let's continue reading".
 *
 * Phase 2 adds suggestions, always in Preview for the operator to take: The Word's next slide when
 * its point number ("secondly"), heading or text is heard, and the next lyric slide of a song. Songs
 * follow the research on sung lyrics (memory: sung-lyrics-recognition-research): match against the
 * song's own lines rather than trusting the transcript, follow line by line in the arrangement but
 * allow jumps to any section (a repeated chorus, the bridge) on stronger evidence, and suggest the
 * next slide as soon as the last line of the current one is being sung, so it is ready in time.
 * The line being sung is reported for highlighting. With lyric spotting on, the speech engine also
 * names lines of the live song it hears sung (heardLine); those go straight to that line, beside
 * the transcript, since the two miss different lines.
 *
 * Phase 4, Auto: where Altar Studio says a kind has earned moving Live (hymns, songs, The Word's
 * slides; `setAuto`), the next slide is moved Live instead of only suggested, one slide at a time:
 * The Word's next point as soon as it is heard; a song's next slide as the last line of the current
 * one ends (it is suggested in Preview as that line starts, so the operator sees it coming), or as
 * soon as the next slide's first line is heard. Jumps to other sections stay suggestions.
 *
 * It is pure: transcripts, Live changes and the time go in, the commands to send come out. Altar
 * Studio decides whether each is carried out. */
import { BOOK_BY_ID } from "@/lib/bible";
import { findSpokenReferences, type SpokenContext, type SpokenReference } from "@/lib/spokenRefs";
import type { AutoKinds, ItemText, LiveInfo, SlideText, Types } from "../api";
import { align, isStop, overlap, slideWords, words } from "./text";

export interface Passage {
  book: string;
  chapter: number;
  verses: [number, number][];
}

export interface Planned {
  passage: Passage;
  text: string;
}

export type Action =
  | { kind: "step"; why: string }
  | { kind: "goto"; index: number; why: string }
  | { kind: "openScripture"; passage: Passage; fromVerse: number | null; live: boolean; why: string }
  | { kind: "returnToWord"; itemId: string; index: number; why: string }
  | { kind: "suggest"; itemId: string; index: number; why: string };

/** The follower's timings and thresholds. Measuring recordings (Phase 3) tries other values. */
export interface FollowerSettings {
  /** Commentary on a verse longer than this puts the Word slide in Preview (a suggestion). */
  commentaryMs: number;
  /** The same passage is not opened twice within this time. */
  dedupeMs: number;
  /** After a command, wait this long (or for Live to change) before the next. */
  busyMs: number;
  /** Reading a passage: words heard in order, how many of them uncommon, and how closely packed. */
  readWords: number;
  readStrong: number;
  readDensity: number;
  /** Words of the next verse heard before stepping to it (one fewer for a short verse). */
  stepWords: number;
  /** Words of a later verse heard before jumping to it. */
  gotoWords: number;
  /** Uncommon words of The Word's next slide heard before suggesting it. */
  bodyStrong: number;
  /** Words of a song line heard in order (up to the line's length) to place the singer on it. */
  lineWords: number;
  /** A jump to another section of a song: uncommon words, and the share of the line heard. */
  jumpStrong: number;
  jumpCover: number;
  /** Auto (Phase 4): a song's last line counts as sung when this share of it was heard, up to its
   *  last word or this many words before it (the transcript trails the singer). */
  autoCover: number;
  autoEarlyWords: number;
}

export const DEFAULT_SETTINGS: FollowerSettings = {
  commentaryMs: 45_000,
  dedupeMs: 15_000,
  busyMs: 2_500,
  readWords: 3,
  readStrong: 2,
  readDensity: 0.4,
  stepWords: 3,
  gotoWords: 4,
  bodyStrong: 4,
  lineWords: 3,
  jumpStrong: 2,
  jumpCover: 0.6,
  autoCover: 0.6,
  autoEarlyWords: 1,
};

export interface FollowerView {
  /** idle: nothing to follow · word: The Word is live · reading / commenting / finished: a passage
   *  from it · song: following a song or hymn. */
  state: "idle" | "word" | "reading" | "commenting" | "finished" | "song";
  /** Where the speaker or singer is in the live item; `line` only for songs. */
  position: { itemId: string; slide: number; line: number | null } | null;
  passage: string | null;
  /** The verse being read. */
  verse: number | null;
  /** Unfinished passages of the live Word item, and where they resume. */
  remembered: { title: string; nextVerse: number }[];
  planned: string[];
  last: { text: string; at: number } | null;
}

/** A passage left unfinished, kept while its Word item is live. */
interface Remembered {
  key: string;
  passage: Passage;
  title: string;
  nextVerse: number;
  slides: SlideText[];
}

/** A lyric line of the live song. */
interface SongLine {
  slide: number;
  line: number;
  words: string[];
  strong: number;
}

/** Following a live song or hymn. */
interface Song {
  itemId: string;
  lines: SongLine[];
  /** For each slide, its lines (indexes into `lines`). */
  bySlide: number[][];
  /** The line being sung (-1: before the first line of the slide). */
  at: { slide: number; line: number };
}

/** Following a live passage. */
interface Reading {
  itemId: string;
  passage: Passage | null;
  title: string;
  words: string[];
  /** For each word, its slide. */
  slideOf: number[];
  /** For each slide, its first and last word. */
  starts: number[];
  ends: number[];
  /** The last word read (-1: none yet). */
  cursor: number;
  lastMatchAt: number;
  finished: boolean;
  finishedAt: number;
  suggested: boolean;
  commenting: boolean;
}

const CUE_RETURN =
  /\b(as i was saying|back to (our|the|my) (message|point|sermon|text|study|topic)|(let us|lets|let me) go back|going back to (our|the|my)|my (first|second|third|fourth|fifth|next|last|final) point|point number|secondly|thirdly|fourthly|in conclusion|to conclude)\b/;
const CUE_RESUME = /\b(continue reading|continue to read|continue our reading|read on|reading on|(let us|lets) continue|keep reading|read further)\b/;

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth"];

/** "Secondly", "my second point", "point number two", "point 2": a spoken cue for point `n`. */
export function pointCue(text: string, n: number): boolean {
  const word = NUMBER_WORDS[n];
  const ord = ORDINALS[n];
  if (!word || !ord) return false;
  return new RegExp(`\\b(${ord}ly|${ord} point|point (number )?(${word}|${n})|number (${word}|${n}) (is|says))\\b`).test(text);
}

const isSong = (kind: string | null) => kind === "song" || kind === "hymn";

export const passageKey = (p: Passage) => `${p.book} ${p.chapter}:${p.verses.map(([a, b]) => `${a}-${b}`).join(",")}`;

const overlaps = (a: Passage, b: Passage) =>
  a.book === b.book && a.chapter === b.chapter && (a.verses.length === 0 || b.verses.length === 0 || a.verses.some(([x, y]) => b.verses.some(([c, d]) => x <= d && c <= y)));

const contains = (p: Passage, verse: number) => p.verses.some(([a, b]) => verse >= a && verse <= b);

/** A passage item's id ("scripture:kjv:JHN:3:16-18,20-20") as a passage. */
export function passageFromId(id: string): Passage | null {
  const m = /^scripture:[^:]+:([A-Z0-9]+):(\d+):([\d,-]+)$/.exec(id);
  if (!m) return null;
  const verses = m[3].split(",").map((r) => r.split("-").map(Number) as [number, number]);
  return verses.every(([a, b]) => a > 0 && b >= a) ? { book: m[1], chapter: Number(m[2]), verses } : null;
}

export class Follower {
  private settings: FollowerSettings;
  private live: LiveInfo | null = null;
  private items = new Map<string, ItemText>();
  private planned = new Map<string, Planned[]>();
  private remembered = new Map<string, Remembered[]>();
  private types: Types = { word: "off", songs: "off" };
  private paused = false;
  private holdUntil = 0;
  private reading: Reading | null = null;
  private song: Song | null = null;
  /** Slides already suggested, or stepped to, in the live item, so each is done once. */
  private suggestedKeys = new Set<string>();
  private steppedKeys = new Set<string>();
  /** The kinds Altar Studio lets Autopilot move Live itself (Phase 4). */
  private auto: AutoKinds = { hymns: false, songs: false, word: false };
  private refContext: SpokenContext | null = null;
  private contextFor = new Map<number, SpokenContext | null>();
  private partialRefs = new Map<number, string>();
  private lastOpen = new Map<string, number>();
  private busyUntil = 0;
  /** Passages Autopilot asked to open, by key, so the live item can be matched to its passage. */
  private asked = new Map<string, Passage>();
  private last: { text: string; at: number } | null = null;
  /** The utterance heard last, and its words. */
  private heard: { utterance: number; words: string[] } | null = null;
  /** That utterance as it was when Live last moved onto or within a song: those words were sung
   *  for the slide before, and would otherwise read as a jump to a slide that repeats them. */
  private stale: { utterance: number; words: string[] } | null = null;
  /** The latest time given to us (the follower never reads the clock itself). */
  private now = 0;

  constructor(settings: Partial<FollowerSettings> = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
  }

  /* ---------------- What Altar Studio tells us ---------------- */

  setTypes(types: Types, paused: boolean) {
    this.types = types;
    this.paused = paused;
  }

  /** The kinds that have earned moving Live (Altar Studio's track record). */
  setAuto(auto: AutoKinds) {
    this.auto = auto;
  }

  /** The operator acted: Altar Studio refuses commands until then anyway. */
  setHold(until: number) {
    this.holdUntil = until;
  }

  setPlanned(itemId: string, scriptures: Planned[]) {
    this.planned.set(itemId, scriptures);
  }

  setItem(text: ItemText) {
    this.items.set(text.itemId, text);
    if (this.items.size > 40) this.items.delete(this.items.keys().next().value!);
    if (this.live?.itemId === text.itemId && this.live.kind === "scripture" && this.live.word && this.reading?.itemId !== text.itemId) this.startReading(this.live, this.now);
    if (this.live?.itemId === text.itemId && isSong(this.live.kind) && this.song?.itemId !== text.itemId) this.startSong(this.live);
  }

  setLive(info: LiveInfo | null, now: number) {
    this.now = now;
    const prev = this.live;
    this.live = info;
    if (!info || info.revision !== prev?.revision) this.busyUntil = 0;
    if (!info?.itemId) {
      this.reading = null;
      this.song = null;
      return;
    }
    const changedItem = info.itemId !== prev?.itemId;
    if (changedItem) {
      this.suggestedKeys.clear();
      this.steppedKeys.clear();
      this.song = null;
      if (isSong(info.kind)) {
        this.stale = this.heard;
        this.startSong(info);
      }
      // Leaving a passage for the Word slide it came from: remember it if it was not finished.
      if (this.reading && prev?.word && info.itemId === prev.word.itemId) this.rememberReading(prev.word.itemId);
      this.reading = null;
      if (info.kind === "scripture" && info.word) this.startReading(info, now);
      // Unfinished passages are kept only while their Word item (or scripture from it) is live.
      const wordId = info.kind === "sermon" ? info.itemId : info.word?.itemId;
      for (const id of [...this.remembered.keys()]) if (id !== wordId) this.remembered.delete(id);
    } else if (this.song && prev && info.index !== prev.index) {
      // The slide changed: the singer is at (or about to start) its first line.
      if (this.song.at.slide !== info.index) this.song.at = { slide: info.index, line: -1 };
      this.stale = this.heard;
    } else if (this.reading && prev && info.index !== prev.index) {
      // Moved within the passage (by Autopilot or the operator): follow from that slide.
      const start = this.reading.starts[info.index];
      if (start !== undefined && (this.reading.cursor < start - 1 || info.index < prev.index)) this.reading.cursor = start - 1;
    }
  }

  /* ---------------- What is heard ---------------- */

  hear(utterance: number, text: string, final: boolean, now: number): Action | null {
    this.now = now;
    const toks = words(text);
    // Partials repeat the utterance from its start. Another utterance, or text that no longer
    // starts the same way (the transcriber can start again under the same number when a stretch
    // decodes to nothing), is all new.
    const s = this.stale;
    if (s && (s.utterance !== utterance || toks[0] !== s.words[0] || toks.length < s.words.length / 2)) this.stale = null;
    this.heard = { utterance, words: toks };
    const live = this.live;
    if (!live?.itemId) return null;
    // A song follows only what was sung since Live moved (partials repeat the whole utterance).
    if (isSong(live.kind)) return this.types.songs === "off" ? null : this.onSong(live, this.stale ? toks.slice(this.stale.words.length) : toks, now);
    if (this.types.word === "off") return null;
    // Scripture references, read with the book and chapter spoken last ("verse 17").
    if (!this.contextFor.has(utterance)) this.contextFor.set(utterance, this.refContext);
    const { refs, context } = findSpokenReferences(text, this.contextFor.get(utterance) ?? null);
    if (final) {
      this.refContext = context ?? this.refContext;
      this.contextFor.delete(utterance);
      if (this.contextFor.size > 20) this.contextFor.clear();
    }
    const ref = this.stableRef(utterance, refs, final);

    if (live.kind === "sermon") return this.onWord(live, ref, toks, final, now);
    if (live.kind === "scripture" && live.word && this.reading) return this.onReading(live, ref, toks, final, now);
    return null;
  }

  /** Long commentary: suggest the Word slide (Preview only, once per passage). */
  tick(now: number): Action | null {
    this.now = now;
    const r = this.reading;
    const ctx = this.live?.word;
    if (!r || !ctx || r.suggested || r.finished || this.types.word === "off") return null;
    if (now - r.lastMatchAt < this.settings.commentaryMs) return null;
    r.suggested = true;
    return this.act({ kind: "suggest", itemId: ctx.itemId, index: ctx.index, why: `No reading for ${Math.round(this.settings.commentaryMs / 1000)} s: The Word in Preview` }, now);
  }

  /** A reference to act on: final text, or the same one in two partials of an utterance. */
  private stableRef(utterance: number, refs: SpokenReference[], final: boolean): SpokenReference | null {
    const ref = refs[refs.length - 1];
    if (!ref) return null;
    if (final) {
      this.partialRefs.delete(utterance);
      return ref;
    }
    const seen = this.partialRefs.get(utterance) === ref.text;
    this.partialRefs.set(utterance, ref.text);
    return seen && ref.confidence === "high" ? ref : null;
  }

  /* ---------------- The Word is live ---------------- */

  private onWord(live: LiveInfo, ref: SpokenReference | null, toks: string[], final: boolean, now: number): Action | null {
    const wordId = live.itemId!;
    if (ref) {
      const open = this.openFor(ref, wordId, now);
      if (open) return open;
    }
    // Resuming an unfinished passage: a cue, or the next unread verse read aloud.
    const memory = this.remembered.get(wordId) ?? [];
    const latest = memory[memory.length - 1];
    if (!latest) return this.wordNext(live, toks, now);
    const joined = toks.join(" ");
    if (final && CUE_RESUME.test(joined)) return this.open(latest.passage, latest.nextVerse, true, `“Continue reading”: ${latest.title} from verse ${latest.nextVerse}`, now);
    for (const m of memory) {
      const slide = m.slides.findIndex((s) => s.verse === m.nextVerse);
      if (slide < 0) continue;
      const verseWords = slideWords(m.slides[slide].text).slice(0, 12);
      const a = align(toks.slice(-14), verseWords);
      if (a.count >= 4 && a.strong >= 2) return this.open(m.passage, m.nextVerse, true, `Reading on: ${m.title} from verse ${m.nextVerse}`, now);
    }
    return this.wordNext(live, toks, now);
  }

  /** The Word's next slide is being reached: its point number, its heading, or its text heard. */
  private wordNext(live: LiveInfo, toks: string[], now: number): Action | null {
    const item = this.items.get(live.itemId!);
    const next = live.index + 1;
    if (!item || next >= item.slides.length) return null;
    const lines = item.slides[next].text.split("\n").filter((l) => l.trim());
    const heading = lines[0] ?? "";
    const joined = toks.join(" ");
    const number = /^\s*(?:point\s+)?(\d+)\s*[.):-]/i.exec(heading)?.[1];
    if (number && pointCue(joined, Number(number))) return this.nextSlide(live, next, `Heard point ${number}: “${heading}”`, now);
    // The heading's own words, in order (all of its uncommon ones, at least two), without its number.
    const hw = words(heading.replace(/^\s*(?:point\s+)?\d+\s*[.):-]\s*/i, ""));
    const strongHeading = hw.filter((w) => !isStop(w)).length;
    if (strongHeading >= 2) {
      const a = align(toks.slice(-14), hw);
      if (a.strong >= Math.min(strongHeading, 3)) return this.nextSlide(live, next, `Heard the next heading: “${heading}”`, now);
    }
    // Or a run of the slide's text.
    const body = words(lines.slice(1).join(" "));
    if (body.length >= 6 && align(toks.slice(-20), body).strong >= this.settings.bodyStrong) return this.nextSlide(live, next, `Heard the next slide's text: “${heading}”`, now);
    return null;
  }

  /** May Autopilot move this live item's slides itself? (Auto mode, and the kind has earned it.) */
  private moves(live: LiveInfo): boolean {
    const kind = live.kind;
    if (kind === "hymn") return this.types.songs === "auto" && this.auto.hymns;
    if (kind === "song") return this.types.songs === "auto" && this.auto.songs;
    if (kind === "sermon") return this.types.word === "auto" && this.auto.word;
    return false;
  }

  /** The next slide Live, where Autopilot may move it; otherwise suggested in Preview. */
  private nextSlide(live: LiveInfo, index: number, why: string, now: number): Action | null {
    if (!this.moves(live) || index !== live.index + 1) return this.suggestSlide(live, index, why, now);
    const key = `${live.itemId}:${index}`;
    if (this.steppedKeys.has(key)) return null;
    const action = this.act({ kind: "step", why }, now);
    if (action) this.steppedKeys.add(key);
    return action;
  }

  private suggestSlide(live: LiveInfo, index: number, why: string, now: number): Action | null {
    const key = `${live.itemId}:${index}`;
    if (this.suggestedKeys.has(key) || index === live.index) return null;
    const action = this.act({ kind: "suggest", itemId: live.itemId!, index, why }, now);
    if (action) this.suggestedKeys.add(key);
    return action;
  }

  /* ---------------- A song or hymn is live ---------------- */

  /** Follow the singing line by line against the song's own lines, and suggest the next slide as
   *  its last line begins (or the slide being sung, when the singer has jumped). */
  private onSong(live: LiveInfo, toks: string[], now: number): Action | null {
    const song = this.song;
    if (!song || song.itemId !== live.itemId) return null;
    const tail = toks.slice(-10);
    if (tail.length < 2) return null;
    const cur = live.index;
    // Where the singer can be: the rest of this slide, the start of the next, or the first line of
    // any other slide (a section repeated or skipped to), later ones first.
    const cands: { li: number; jump: boolean }[] = [];
    const fromLine = song.at.slide === cur ? Math.max(0, song.at.line - 1) : 0;
    for (const li of song.bySlide[cur] ?? []) if (song.lines[li].line >= fromLine) cands.push({ li, jump: false });
    for (const li of (song.bySlide[cur + 1] ?? []).slice(0, 2)) cands.push({ li, jump: false });
    const others = song.bySlide.map((_, si) => si).filter((si) => si !== cur && si !== cur + 1);
    for (const si of [...others.filter((si) => si > cur), ...others.filter((si) => si < cur)]) if (song.bySlide[si].length) cands.push({ li: song.bySlide[si][0], jump: true });

    let best: { li: number; score: number; done: boolean } | null = null;
    for (const c of cands) {
      const line = song.lines[c.li];
      if (!line.words.length) continue;
      const a = align(tail, line.words);
      const cover = a.count / line.words.length;
      if (a.count < Math.min(this.settings.lineWords, line.words.length) || (line.strong > 0 && a.strong < 1)) continue;
      // A jump needs stronger evidence than carrying on.
      if (c.jump && (a.strong < this.settings.jumpStrong || cover < this.settings.jumpCover)) continue;
      const score = a.strong * 2 + a.count + cover - (c.jump ? 2 : 0);
      // Sung to its end (or nearly: the transcript trails the singer).
      const done = cover >= this.settings.autoCover && a.at.length > 0 && a.at[a.at.length - 1] >= line.words.length - 1 - this.settings.autoEarlyWords;
      if (!best || score > best.score) best = { li: c.li, score, done };
    }
    if (!best) return null;
    return this.singingAt(live, song, best.li, "", now, best.done);
  }

  /** A line of the live song that the speech engine's lyric spotter heard sung. It names the exact
   *  line, so there is no alignment: of the song's lines with that text, the one where the singer
   *  most likely is (the rest of this slide, the next slide, later slides, then earlier ones). It
   *  leaves the transcript's own state alone. */
  heardLine(itemId: string, text: string, now: number): Action | null {
    this.now = now;
    const live = this.live;
    const song = this.song;
    if (!live?.itemId || live.itemId !== itemId || !isSong(live.kind) || this.types.songs === "off" || song?.itemId !== itemId) return null;
    const want = words(text).join(" ");
    const cur = live.index;
    const fromLine = song.at.slide === cur ? Math.max(0, song.at.line - 1) : 0;
    const rank = (l: SongLine) => (l.slide === cur && l.line >= fromLine ? 0 : l.slide === cur + 1 ? 1 : l.slide > cur ? 2 : 3);
    let best = -1;
    song.lines.forEach((l, li) => {
      if (l.words.join(" ") === want && (best < 0 || rank(l) < rank(song.lines[best]))) best = li;
    });
    return best < 0 ? null : this.singingAt(live, song, best, " (spotted)", now);
  }

  /** The singer is at line `li`: report it, and suggest the next slide on this slide's last line,
   *  or the slide being sung when it is not the live one. */
  private singingAt(live: LiveInfo, song: Song, li: number, source: string, now: number, done = false): Action | null {
    const cur = live.index;
    const line = song.lines[li];
    song.at = { slide: line.slide, line: line.line };
    const label = (si: number) => this.items.get(song.itemId)?.slides[si]?.label ?? `slide ${si + 1}`;
    if (line.slide === cur) {
      const last = song.bySlide[cur].length - 1;
      if (line.line !== last || cur + 1 >= song.bySlide.length) return null;
      // The last line: the next slide in Preview as it starts; Live as it ends, where Autopilot may.
      if (done && this.moves(live)) return this.nextSlide(live, cur + 1, `End of ${label(cur)}: ${label(cur + 1)}${source}`, now);
      return this.suggestSlide(live, cur + 1, `Last line of ${label(cur)}: ${label(cur + 1)} next${source}`, now);
    }
    // The next slide is being sung already: Live at once where Autopilot may (one slide on).
    if (line.slide === cur + 1) return this.nextSlide(live, cur + 1, `${label(line.slide)} is being sung${source}`, now);
    // A jump to another section is always a suggestion.
    return this.suggestSlide(live, line.slide, `Jumped to ${label(line.slide)}${source}`, now);
  }

  private startSong(info: LiveInfo) {
    const text = this.items.get(info.itemId!);
    if (!text) return;
    const lines: SongLine[] = [];
    const bySlide: number[][] = [];
    text.slides.forEach((s, si) => {
      const ids: number[] = [];
      s.text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .forEach((l, line) => {
          const w = words(l);
          ids.push(lines.length);
          lines.push({ slide: si, line, words: w, strong: w.filter((x) => !isStop(x)).length });
        });
      bySlide.push(ids);
    });
    this.song = { itemId: info.itemId!, lines, bySlide, at: { slide: info.index, line: -1 } };
  }

  /** Open a heard reference: planned or remembered ones Live, others to Preview. */
  private openFor(ref: SpokenReference, wordId: string, now: number): Action | null {
    const heard: Passage = { book: ref.book.id, chapter: ref.chapter, verses: ref.verses.map(([a, b]) => [a, b] as [number, number]) };
    const firstVerse = heard.verses[0]?.[0] ?? null;
    const planned = (this.planned.get(wordId) ?? []).find((p) => overlaps(p.passage, heard));
    const memory = (this.remembered.get(wordId) ?? []).find((m) => overlaps(m.passage, heard));
    if (memory) {
      const from = firstVerse && contains(memory.passage, firstVerse) ? firstVerse : memory.nextVerse;
      return this.open(memory.passage, from, true, `Heard ${ref.text}: resuming ${memory.title} at verse ${from}`, now);
    }
    if (planned) {
      const from = firstVerse && contains(planned.passage, firstVerse) && firstVerse !== planned.passage.verses[0][0] ? firstVerse : null;
      return this.open(planned.passage, from, true, `Heard ${ref.text}: planned ${planned.text}`, now);
    }
    // Not planned: Preview, and only a clear reference with verses ("John 3" alone is often prose).
    if (ref.confidence === "low" || !heard.verses.length) return null;
    return this.open(heard, null, false, `Heard ${ref.text}: not planned, so Preview`, now);
  }

  private open(passage: Passage, fromVerse: number | null, live: boolean, why: string, now: number): Action | null {
    const key = `${passageKey(passage)}@${fromVerse ?? ""}`;
    if (now - (this.lastOpen.get(key) ?? -Infinity) < this.settings.dedupeMs) return null;
    const action = this.act({ kind: "openScripture", passage, fromVerse, live: live && this.types.word === "auto", why }, now);
    if (action) {
      this.lastOpen.set(key, now);
      this.asked.set(passageKey(passage), passage);
    }
    return action;
  }

  /* ---------------- A passage from The Word is live ---------------- */

  private onReading(live: LiveInfo, ref: SpokenReference | null, toks: string[], final: boolean, now: number): Action | null {
    const r = this.reading!;
    const ctx = live.word!;
    // A spoken reference: a verse of this passage ("verse 18"), or another passage.
    if (ref) {
      const verse = ref.verses[0]?.[0];
      const here = r.passage && ref.book.id === r.passage.book && ref.chapter === r.passage.chapter && verse !== undefined && contains(r.passage, verse);
      if (here) {
        const slide = this.items.get(r.itemId)?.slides.findIndex((s) => s.verse === verse) ?? -1;
        if (slide >= 0 && slide !== live.index && this.types.word === "auto") {
          r.cursor = r.starts[slide] - 1;
          return this.act({ kind: "goto", index: slide, why: `Heard verse ${verse}` }, now);
        }
      } else if (final || ref.confidence === "high") {
        const open = this.openFor(ref, ctx.itemId, now);
        if (open) return open;
      }
    }

    // Follow the reading: the last words heard, in order, against the passage from where we are.
    const a = align(toks.slice(-14), r.words, r.cursor - 4, r.cursor + 70);
    const span = a.at.length ? a.at[a.at.length - 1] - a.at[0] + 1 : 0;
    const { readWords, readStrong, readDensity } = this.settings;
    const reading = a.count >= readWords && a.strong >= readStrong && a.count / span >= readDensity;
    if (reading) {
      r.lastMatchAt = now;
      r.commenting = false;
      r.cursor = Math.max(r.cursor, a.at[a.at.length - 1]);
      if (!r.finished && r.cursor >= r.ends[r.ends.length - 1] - 1) {
        r.finished = true;
        r.finishedAt = now;
      }
    } else if (final) {
      r.commenting = true;
    }

    // Back to The Word: a cue, the Word slide's own words, or speech after the last verse.
    const back = this.returnFor(ctx, toks, final, reading, now);
    if (back) return back;

    // The reader has started a later verse: show it (one verse at a time, unless a verse was skipped).
    if (reading && this.types.word === "auto") {
      const inNext = (slide: number) => a.at.filter((p) => r.slideOf[p] === slide).length;
      const next = live.index + 1;
      const short = (slide: number) => r.ends[slide] - r.starts[slide] + 1 <= 5;
      if (next < r.starts.length && inNext(next) >= this.settings.stepWords - (short(next) ? 1 : 0)) return this.act({ kind: "step", why: `Reading verse ${this.verseOf(next) ?? next + 1}` }, now);
      const at = r.slideOf[r.cursor];
      if (at > next && inNext(at) >= this.settings.gotoWords) return this.act({ kind: "goto", index: at, why: `Reading verse ${this.verseOf(at) ?? at + 1}` }, now);
    }
    return null;
  }

  private returnFor(ctx: { itemId: string; index: number }, toks: string[], final: boolean, reading: boolean, now: number): Action | null {
    const r = this.reading!;
    const to = (index: number, why: string) => this.act({ kind: "returnToWord", itemId: ctx.itemId, index, why }, now);
    if (final && CUE_RETURN.test(toks.join(" "))) return to(ctx.index, "Heard a cue to go back to The Word");
    if (reading) return null;
    // The Word slide's own words, leaving out those the passage shares (a slide may quote it).
    const word = this.items.get(ctx.itemId);
    if (word && final) {
      const inPassage = new Set(r.words);
      const distinct = (i: number) => new Set(slideWords(word.slides[i]?.text ?? "").filter((w) => !isStop(w) && !inPassage.has(w)));
      const dn = distinct(ctx.index);
      const dn1 = distinct(ctx.index + 1);
      const hn = overlap(toks, dn);
      const hn1 = overlap(toks, dn1);
      const enough = (h: number, set: Set<string>) => h >= 3 && (h >= 5 || h / Math.max(1, set.size) >= 0.3);
      if (enough(hn1, dn1) && hn1 > hn + 1) return to(ctx.index + 1, "The Word's next slide heard");
      if (enough(hn, dn)) return to(ctx.index, "Back on The Word");
    }
    // The last verse has been read and the speaker has moved on.
    if (r.finished && final && now - r.finishedAt > 800) return to(ctx.index, "Reading finished");
    return null;
  }

  /* ---------------- Bookkeeping ---------------- */

  private act(action: Action, now: number): Action | null {
    // A suggestion only fills Preview, so it does not wait for the operator to finish acting, and
    // a move may follow it at once (a song's next slide, suggested as its last line starts).
    if (this.paused || now < this.busyUntil || (action.kind !== "suggest" && now < this.holdUntil)) return null;
    if (action.kind !== "suggest") this.busyUntil = now + this.settings.busyMs;
    this.last = { text: action.why, at: now };
    return action;
  }

  private verseOf(slide: number): number | null {
    return this.reading ? (this.items.get(this.reading.itemId)?.slides[slide]?.verse ?? null) : null;
  }

  private startReading(info: LiveInfo, now: number) {
    const text = this.items.get(info.itemId!);
    if (!text) return;
    const out: string[] = [];
    const slideOf: number[] = [];
    const starts: number[] = [];
    const ends: number[] = [];
    text.slides.forEach((s, i) => {
      starts.push(out.length);
      for (const w of slideWords(s.text)) {
        out.push(w);
        slideOf.push(i);
      }
      ends.push(out.length - 1);
    });
    const passage = passageFromId(info.itemId!) ?? [...this.asked.values()].find((p) => text.slides.every((s) => s.verse === null || contains(p, s.verse))) ?? null;
    // "Verse 18" now means a verse of this passage, however it was opened.
    const book = passage ? BOOK_BY_ID.get(passage.book) : undefined;
    if (passage && book) this.refContext = { book, chapter: passage.chapter };
    this.reading = {
      itemId: info.itemId!,
      passage,
      title: info.title ?? text.title,
      words: out,
      slideOf,
      starts,
      ends,
      cursor: (starts[info.index] ?? 0) - 1,
      lastMatchAt: now,
      finished: false,
      finishedAt: 0,
      suggested: false,
      commenting: false,
    };
  }

  /** Leaving a passage unfinished: keep where it resumes. */
  private rememberReading(wordId: string) {
    const r = this.reading;
    if (!r?.passage) return;
    const slides = this.items.get(r.itemId)?.slides ?? [];
    const key = passageKey(r.passage);
    const list = (this.remembered.get(wordId) ?? []).filter((m) => m.key !== key);
    if (!r.finished) {
      const at = r.cursor >= 0 ? r.slideOf[r.cursor] : 0;
      // A verse read to its end resumes at the next one; one stopped halfway, at itself.
      const done = r.cursor >= r.ends[at] - 1;
      const nextSlide = done ? at + 1 : at;
      const nextVerse = slides[nextSlide]?.verse ?? slides[at]?.verse ?? null;
      if (nextVerse !== null && nextSlide < slides.length) list.push({ key, passage: r.passage, title: r.title, nextVerse, slides });
    }
    this.remembered.set(wordId, list);
  }

  view(): FollowerView {
    const live = this.live;
    const r = this.reading;
    const wordId = live?.kind === "sermon" ? live.itemId : live?.word?.itemId;
    const song = this.song && live?.itemId === this.song.itemId && this.types.songs !== "off" ? this.song : null;
    const state: FollowerView["state"] = song
      ? "song"
      : this.types.word === "off" || !live?.itemId
        ? "idle"
        : r
          ? r.finished
            ? "finished"
            : r.commenting
              ? "commenting"
              : "reading"
          : live.kind === "sermon"
            ? "word"
            : "idle";
    const position = song
      ? { itemId: song.itemId, slide: song.at.slide, line: song.at.line >= 0 ? song.at.line : null }
      : r && live?.itemId && r.cursor >= 0
        ? { itemId: live.itemId, slide: r.slideOf[r.cursor], line: null }
        : null;
    return {
      state,
      position,
      passage: r?.title ?? null,
      verse: r && live ? (this.items.get(r.itemId)?.slides[live.index]?.verse ?? null) : null,
      remembered: wordId ? (this.remembered.get(wordId) ?? []).map((m) => ({ title: m.title, nextVerse: m.nextVerse })) : [],
      planned: wordId ? (this.planned.get(wordId) ?? []).map((p) => p.text) : [],
      last: this.last,
    };
  }
}
