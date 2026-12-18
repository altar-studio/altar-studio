/* Scoring a replay (Phase 3): Autopilot's decisions against what really happened on Live.
 *
 * - **correct**: the next move on Live (within a minute) went where Autopilot said, ahead of it by
 *   `leadMs` (for a suggestion, how long the slide waited ready in Preview);
 * - **late**: Live had already gone there, at most 10 s before (by the operator);
 * - **wrong**: Live went somewhere else first, or nowhere within a minute;
 * - **missed**: a move Autopilot is meant to make (a step within The Word, a passage or a song;
 *   opening a passage from The Word; going back to it) that it did not decide.
 *
 * Moves Autopilot itself made during the service count as what happened, unless the operator
 * undid them within 10 s (then the operator's move counts instead). Decisions repeated before Live
 * moved (the replay does not move Live) count once. */
import type { ItemText, LiveInfo, Types } from "../api";
import { passageFromId, type Action, type Passage } from "../follow/follower";
import type { Heard, RecEvent } from "./recording";
import { effectiveTypes, type Decided, type ReplayOptions } from "./replay";

export const WINDOW_MS = 60_000;
export const LATE_MS = 10_000;
export const CORRECTED_MS = 10_000;

export type Area = "word" | "scripture" | "songs";
export const AREAS: Area[] = ["word", "scripture", "songs"];
export const AREA_NAME: Record<Area, string> = { word: "The Word's slides", scripture: "Scriptures in The Word", songs: "Songs & hymns" };

interface LiveState {
  t: number;
  itemId: string;
  kind: string | null;
  index: number;
  revision: number;
  word: { itemId: string; index: number } | null;
  verse: number | null;
}

export interface Move {
  t: number;
  from: LiveState | null;
  to: LiveState;
  byAutopilot: boolean;
  /** Undone by the operator within 10 s: not counted as what happened. */
  corrected: boolean;
  area: Area | null;
  caught: boolean;
}

type Target = { kind: "slide"; itemId: string; index: number } | { kind: "open"; passage: Passage; fromVerse: number | null };

export type Outcome = "correct" | "late" | "wrong" | "missed";

export interface Detail {
  t: number;
  area: Area;
  outcome: Outcome;
  /** The decision's reason, or the move that was missed. */
  text: string;
  leadMs: number | null;
  /** What was heard just before. */
  heard: string | null;
}

export interface AreaScore {
  /** Moves Autopilot is meant to make in this area, and how many it decided. */
  moves: number;
  caught: number;
  missed: number;
  decisions: number;
  correct: number;
  late: number;
  wrong: number;
  /** Median time a correct decision came before the move. */
  medianLeadMs: number | null;
  leads: number[];
}

export interface Score {
  durationMs: number;
  areas: Record<Area, AreaScore>;
  total: AreaScore;
  /** Wrong decisions per hour of service. */
  wrongPerHour: number;
  autopilotMoves: number;
  corrected: number;
  /** The replay against the live run's own commands (same transcripts and modes: they should match). */
  live: { commands: number; matched: number };
  details: Detail[];
}

const isSong = (kind: string | null) => kind === "song" || kind === "hymn";

function emptyArea(): AreaScore {
  return { moves: 0, caught: 0, missed: 0, decisions: 0, correct: 0, late: 0, wrong: 0, medianLeadMs: null, leads: [] };
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2);
}

const overlaps = (a: Passage, b: Passage) =>
  a.book === b.book && a.chapter === b.chapter && (a.verses.length === 0 || b.verses.length === 0 || a.verses.some(([x, y]) => b.verses.some(([c, d]) => x <= d && c <= y)));

/** What Live did: every change of item or slide while connected. */
export function timeline(events: RecEvent[]): Move[] {
  const items = new Map<string, ItemText>();
  const byAutopilot = new Set<number>();
  for (const e of events) if (e.type === "result" && e.accepted && !e.previewed) byAutopilot.add(e.revision);
  const moves: Move[] = [];
  let prev: LiveState | null = null;
  for (const e of events) {
    if (e.type === "item") items.set(e.item.itemId, e.item);
    if (e.type !== "view") continue;
    const l: LiveInfo | null = e.link === "connected" ? e.live : null;
    if (!l?.itemId) {
      prev = null;
      continue;
    }
    if (prev && prev.itemId === l.itemId && prev.index === l.index) continue;
    const to: LiveState = {
      t: e.t,
      itemId: l.itemId,
      kind: l.kind,
      index: l.index,
      revision: l.revision,
      word: l.word,
      verse: items.get(l.itemId)?.slides[l.index]?.verse ?? null,
    };
    moves.push({ t: e.t, from: prev, to, byAutopilot: byAutopilot.has(l.revision), corrected: false, area: areaOfMove(prev, to), caught: false });
    prev = to;
  }
  // An Autopilot move the operator undid at once did not really happen.
  moves.forEach((m, i) => {
    if (!m.byAutopilot) return;
    const next = moves[i + 1];
    if (next && !next.byAutopilot && next.t - m.t <= CORRECTED_MS && (next.to.itemId === m.to.itemId || next.to.itemId === m.from?.itemId)) m.corrected = true;
  });
  return moves;
}

function areaOfMove(from: LiveState | null, to: LiveState): Area | null {
  if (!from) return null;
  if (to.kind === "scripture" && to.word && to.itemId !== from.itemId) return "scripture";
  if (from.kind === "scripture" && from.word && to.itemId === from.word.itemId) return "scripture";
  if (from.itemId !== to.itemId) return null;
  if (to.kind === "sermon") return "word";
  if (to.kind === "scripture" && to.word) return "scripture";
  if (isSong(to.kind)) return "songs";
  return null;
}

function targetOf(d: Decided): Target | null {
  const a: Action = d.action;
  const live = d.live;
  switch (a.kind) {
    case "step":
      return live?.itemId ? { kind: "slide", itemId: live.itemId, index: live.index + 1 } : null;
    case "goto":
      return live?.itemId ? { kind: "slide", itemId: live.itemId, index: a.index } : null;
    case "suggest":
    case "returnToWord":
      return { kind: "slide", itemId: a.itemId, index: a.index };
    case "openScripture":
      return { kind: "open", passage: a.passage, fromVerse: a.fromVerse };
  }
}

function areaOfDecision(d: Decided): Area | null {
  const a = d.action;
  if (a.kind === "openScripture" || a.kind === "returnToWord") return "scripture";
  const kind = d.live?.kind ?? null;
  if (a.kind === "suggest" && d.live?.itemId && a.itemId !== d.live.itemId) return "scripture";
  if (kind === "sermon") return "word";
  if (kind === "scripture") return "scripture";
  if (isSong(kind)) return "songs";
  return null;
}

function reaches(target: Target, to: LiveState): boolean {
  if (target.kind === "slide") return to.itemId === target.itemId && to.index === target.index;
  if (to.kind !== "scripture") return false;
  const p = passageFromId(to.itemId);
  if (!p || !overlaps(p, target.passage)) return false;
  return target.fromVerse === null || to.verse === null || to.verse === target.fromVerse;
}

const sameTarget = (a: Target, b: Target) => JSON.stringify(a) === JSON.stringify(b);

function describe(m: Move): string {
  const to = m.to;
  const where = to.verse !== null ? `verse ${to.verse}` : `slide ${to.index + 1}`;
  if (to.kind === "scripture" && m.from?.itemId !== to.itemId) return `Opened ${to.itemId.split(":").slice(2).join(" ")} at ${where}`;
  if (m.from?.kind === "scripture" && m.from.word && to.itemId === m.from.word.itemId) return `Back to The Word, slide ${to.index + 1}`;
  return `Moved to ${where}`;
}

/** Score a replay's decisions against the recording. */
export function score(events: RecEvent[], decided: Decided[], heard: Heard[], opts: ReplayOptions = {}): Score {
  const moves = timeline(events);
  const truth = moves.filter((m) => !m.corrected);
  const durationMs = events.length ? events[events.length - 1].t : 0;
  const areas: Record<Area, AreaScore> = { word: emptyArea(), scripture: emptyArea(), songs: emptyArea() };
  const details: Detail[] = [];
  const heardBefore = (t: number) => {
    let last: Heard | null = null;
    for (const h of heard) {
      if (h.t > t) break;
      last = h;
    }
    return last && t - last.t < 15_000 ? last.text : null;
  };

  // Types in force at a time (as recorded, with the replay's choices on top).
  const views = events.filter((e) => e.type === "view");
  const typesAt = (t: number): Types => {
    let types: Types = { word: "off", songs: "off" };
    for (const v of views) {
      if (v.t > t) break;
      types = v.types;
    }
    return effectiveTypes(types, opts);
  };
  const followed = (area: Area, t: number) => (area === "songs" ? typesAt(t).songs : typesAt(t).word) !== "off";

  // Decisions, once each until Live next moves. A suggestion followed by the move to the same
  // slide (Auto: Preview as a song's last line starts, Live as it ends) counts once, at the move:
  // that is when the screen changed.
  let last: { target: Target; moveIndex: number; suggest: boolean; detail: Detail; lead: number | null } | null = null;
  for (const d of decided) {
    const target = targetOf(d);
    const area = areaOfDecision(d);
    if (!target || !area) continue;
    const nextIndex = truth.findIndex((m) => m.t > d.t);
    const moveIndex = nextIndex < 0 ? truth.length : nextIndex;
    const isMove = d.action.kind !== "suggest";
    if (last && last.moveIndex === moveIndex && sameTarget(last.target, target)) {
      if (last.suggest && isMove && last.detail.outcome !== "wrong") {
        // The move replaces the suggestion's time and lead.
        const lead = last.detail.outcome === "correct" ? truth[moveIndex].t - d.t : truth[moveIndex - 1].t - d.t;
        const leads = areas[last.detail.area].leads;
        if (last.lead !== null && last.detail.outcome === "correct") leads.splice(leads.lastIndexOf(last.lead), 1, lead);
        Object.assign(last.detail, { t: d.t, text: d.action.why, leadMs: lead, heard: heardBefore(d.t) });
        last.suggest = false;
        last.lead = lead;
      }
      continue;
    }

    const s = areas[area];
    s.decisions++;
    const next: Move | undefined = truth[moveIndex];
    const before: Move | null = moveIndex > 0 ? truth[moveIndex - 1] : null;
    let outcome: Outcome;
    let leadMs: number | null = null;
    if (next && next.t - d.t <= WINDOW_MS && reaches(target, next.to)) {
      outcome = "correct";
      leadMs = next.t - d.t;
      next.caught = true;
      s.leads.push(leadMs);
    } else if (before && d.t - before.t <= LATE_MS && reaches(target, before.to)) {
      outcome = "late";
      leadMs = before.t - d.t;
      before.caught = true;
    } else outcome = "wrong";
    s[outcome]++;
    const detail: Detail = { t: d.t, area, outcome, text: d.action.why, leadMs, heard: heardBefore(d.t) };
    details.push(detail);
    last = { target, moveIndex, suggest: !isMove, detail, lead: leadMs };
  }

  for (const m of truth) {
    if (!m.area || !followed(m.area, m.t)) continue;
    const s = areas[m.area];
    s.moves++;
    if (m.caught) s.caught++;
    else {
      s.missed++;
      details.push({ t: m.t, area: m.area, outcome: "missed", text: describe(m), leadMs: null, heard: heardBefore(m.t) });
    }
  }

  const total = emptyArea();
  for (const a of AREAS) {
    const s = areas[a];
    s.medianLeadMs = median(s.leads);
    for (const k of ["moves", "caught", "missed", "decisions", "correct", "late", "wrong"] as const) total[k] += s[k];
    total.leads.push(...s.leads);
  }
  total.medianLeadMs = median(total.leads);
  details.sort((a, b) => a.t - b.t);

  // The live run's own commands, against the replay's (before merging repeats).
  const commands = events.filter((e) => e.type === "command");
  const used = new Set<number>();
  let matched = 0;
  for (const c of commands) {
    const i = decided.findIndex((d, k) => !used.has(k) && Math.abs(d.t - c.t) <= 1500 && d.action.kind === c.command.kind);
    if (i >= 0) {
      used.add(i);
      matched++;
    }
  }

  return {
    durationMs,
    areas,
    total,
    wrongPerHour: durationMs > 0 ? total.wrong / (durationMs / 3_600_000) : 0,
    autopilotMoves: moves.filter((m) => m.byAutopilot).length,
    corrected: moves.filter((m) => m.corrected).length,
    live: { commands: commands.length, matched },
    details,
  };
}
