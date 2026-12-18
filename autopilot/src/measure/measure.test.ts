import { describe, expect, it } from "vitest";
import type { ItemText, LiveInfo, Types } from "../api";
import { parseEvents, parseTranscription, type RecEvent } from "./recording";
import { replay } from "./replay";
import { score, timeline } from "./score";

/* Amazing Grace (John Newton, public domain), two lines a slide, verse 1 sung again at the end. */
const LINES = [
  ["Amazing grace how sweet the sound", "That saved a wretch like me"],
  ["I once was lost but now am found", "Was blind but now I see"],
  ["'Twas grace that taught my heart to fear", "And grace my fears relieved"],
  ["How precious did that grace appear", "The hour I first believed"],
  ["Amazing grace how sweet the sound", "That saved a wretch like me"],
];
const hymn: ItemText = {
  itemId: "hymn-1",
  kind: "hymn",
  title: "Amazing Grace",
  sourceRevision: 1,
  slides: LINES.map((l, i) => ({ label: `S${i + 1}`, section: null, text: l.join("\n"), verse: null })),
};
const notices: ItemText = { itemId: "notices", kind: "announcement", title: "Notices", sourceRevision: 1, slides: [{ label: "1", section: null, text: "Welcome", verse: null }] };

/** A recording made by hand: Live as the operator moved it, and what was heard. */
class Recording {
  events: RecEvent[] = [];
  private revision = 100;
  private utterance = 1;
  constructor(private types: Types = { word: "off", songs: "suggest" }) {}
  item(t: number, item: ItemText) {
    this.events.push({ t, type: "item", item });
    return this;
  }
  live(t: number, item: ItemText, index: number) {
    const live: LiveInfo = { revision: ++this.revision, itemId: item.itemId, kind: item.kind, title: item.title, index, count: item.slides.length, output: "content", clearText: false, transition: false, word: null };
    this.events.push({ t, type: "view", link: "connected", types: this.types, paused: false, live, holdUntil: null, planned: null });
    return this;
  }
  heard(t: number, text: string, final = true) {
    this.events.push({ t, type: "transcript", utterance: this.utterance++, text, final });
    return this;
  }
  command(t: number, kind: string, revisionAfter: number | null) {
    this.events.push({ t, type: "command", id: `c${t}`, command: { kind } });
    if (revisionAfter !== null) this.events.push({ t: t + 50, type: "result", id: `c${t}`, accepted: true, refusal: null, revision: revisionAfter, previewed: false });
    return this;
  }
  get rev() {
    return this.revision;
  }
  end(t: number) {
    this.events.push({ t, type: "end" });
    return this.events;
  }
}

/** A hymn the operator follows by hand; Autopilot in Suggest mode. */
function hymnService() {
  return new Recording()
    .item(0, hymn)
    .live(0, hymn, 0)
    .heard(1000, "amazing grace how sweet the sound")
    .heard(4000, "that saved a wretch", false) // last line of slide 1: suggest slide 2
    .live(6000, hymn, 1)
    .heard(8000, "i once was lost but now am found")
    .heard(11000, "was blind but now", false) // suggest slide 3
    .live(12500, hymn, 2)
    .heard(14000, "twas grace that taught my heart to fear")
    .live(20000, hymn, 3) // nothing heard for it: missed
    .heard(23000, "amazing grace how sweet the sound") // suggest slide 5...
    .item(26000, notices)
    .live(26000, notices, 0) // ...but the operator went to the notices: wrong
    .end(30000);
}

describe("reading a recording", () => {
  it("skips lines cut off when Autopilot stopped", () => {
    const text = ['{"t":0,"type":"view","link":"connected","types":{"word":"off","songs":"off"},"paused":false,"live":null,"holdUntil":null,"planned":null}', '{"t":5,"type":"transcript","utter', ""].join("\n");
    expect(parseEvents(text)).toHaveLength(1);
  });

  it("reads a transcription with its meta line", () => {
    const t = parseTranscription('{"type":"meta","model":"moonshine-base-en","audioMs":60000,"decodeMs":9000,"maxBehindMs":120,"machine":{"summary":"Apple M2 Pro · 32 GB"}}\n{"t":1200,"utterance":1,"text":"hello","final":true}\n');
    expect(t).toMatchObject({ model: "moonshine-base-en", decodeMs: 9000, machine: "Apple M2 Pro · 32 GB", heard: [{ t: 1200, text: "hello", final: true }] });
  });
});

describe("measuring a replay", () => {
  it("counts correct, wrong and missed moves, and how far ahead Autopilot was", () => {
    const events = hymnService();
    const decided = replay(events);
    expect(decided.map((d) => [d.t, d.action.kind, "index" in d.action ? d.action.index : null])).toEqual([
      [4000, "suggest", 1],
      [11000, "suggest", 2],
      [23000, "suggest", 4],
    ]);
    const s = score(events, decided, []);
    expect(s.areas.songs).toMatchObject({ moves: 3, caught: 2, missed: 1, decisions: 3, correct: 2, wrong: 1, late: 0, medianLeadMs: 1750 });
    expect(s.areas.word.decisions).toBe(0);
    expect(s.details.map((d) => d.outcome)).toEqual(["correct", "correct", "missed", "wrong"]);
    expect(s.wrongPerHour).toBeCloseTo(120);
  });

  it("calls a decision after the operator's own move late", () => {
    const events = new Recording().item(0, hymn).live(0, hymn, 0).heard(1000, "amazing grace how sweet the sound").live(3000, hymn, 1).heard(4000, "that saved a wretch", false).end(10000);
    // Heard after Live moved, the words belong to the slide before; nothing is decided at all.
    expect(replay(events)).toEqual([]);
    const late = new Recording().item(0, hymn).live(0, hymn, 0).heard(1000, "amazing grace how sweet the sound").live(3500, hymn, 1).end(10000);
    const liveNow = late.filter((e) => e.type === "view").pop()!;
    const s = score(late, [{ t: 4000, action: { kind: "suggest", itemId: "hymn-1", index: 1, why: "late" }, live: liveNow.type === "view" ? liveNow.live : null }], []);
    expect(s.areas.songs).toMatchObject({ decisions: 1, late: 1, caught: 1, missed: 0 });
    expect(s.details[0].leadMs).toBe(-500);
  });

  it("follows types the service did not, and other transcripts", () => {
    const events = hymnService().map((e) => (e.type === "view" ? { ...e, types: { word: "off", songs: "off" } as Types } : e));
    expect(replay(events)).toEqual([]);
    expect(score(events, [], []).areas.songs.moves).toBe(0);
    expect(replay(events, { types: { songs: "suggest" } })).toHaveLength(3);
    // Another model heard only the first verse.
    const heard = [
      { t: 900, utterance: 1, text: "amazing grace how sweet the sound", final: true },
      { t: 3900, utterance: 2, text: "that saved a wretch", final: false },
    ];
    const decided = replay(events, { types: { songs: "suggest" }, heard });
    expect(decided.map((d) => d.t)).toEqual([3900]);
    expect(score(events, decided, heard, { types: { songs: "suggest" } }).areas.songs).toMatchObject({ moves: 3, caught: 1, missed: 2 });
  });

  it("takes Autopilot's own moves as what happened, unless the operator undid them at once", () => {
    const r = new Recording({ word: "off", songs: "auto" }).item(0, hymn).live(0, hymn, 0);
    r.command(4000, "suggest", null).live(6000, hymn, 1);
    const stepped = r.rev + 1;
    r.command(9000, "step", stepped).live(9050, hymn, 2).live(12000, hymn, 1); // undone
    const events = r.end(20000);
    const moves = timeline(events);
    expect(moves.map((m) => [m.to.index, m.byAutopilot, m.corrected])).toEqual([
      [0, false, false],
      [1, false, false],
      [2, true, true],
      [1, false, false],
    ]);
    const s = score(events, [], []);
    expect(s).toMatchObject({ autopilotMoves: 1, corrected: 1, live: { commands: 2, matched: 0 } });
    expect(s.areas.songs.moves).toBe(2);
  });

  it("matches the live run when replayed as it was", () => {
    const events = hymnService();
    const live = replay(events);
    const withCommands = [...events, ...live.map((d) => ({ t: d.t, type: "command" as const, id: `x${d.t}`, command: { kind: d.action.kind } }))].sort((a, b) => a.t - b.t);
    expect(score(withCommands, replay(withCommands), []).live).toEqual({ commands: 3, matched: 3 });
  });

  it("tries other thresholds", () => {
    const events = hymnService();
    // Needing whole lines heard, the partial last lines no longer count.
    expect(replay(events, { settings: { lineWords: 6 } }).length).toBeLessThan(replay(events).length);
  });

  it("shows what Auto would have done once a kind had earned it", () => {
    const events = new Recording({ word: "off", songs: "auto" })
      .item(0, hymn)
      .live(0, hymn, 0)
      .heard(1000, "amazing grace how sweet the sound")
      .heard(3000, "that saved a", false)
      .heard(4000, "that saved a wretch like", false)
      .live(5000, hymn, 1) // the operator moved it, a second after Autopilot would have
      .end(10000);
    expect(replay(events).map((d) => d.action.kind)).toEqual(["suggest"]);
    const decided = replay(events, { auto: { hymns: true } });
    expect(decided.map((d) => [d.t, d.action.kind])).toEqual([
      [3000, "suggest"],
      [4000, "step"],
    ]);
    // The suggestion and the step aim at the same slide: one decision, timed at the move.
    expect(score(events, decided, [], { auto: { hymns: true } }).areas.songs).toMatchObject({ decisions: 1, correct: 1, medianLeadMs: 1000 });
  });
});
