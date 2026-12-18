/* A recorded service (Phase 3), as Autopilot writes it (src-tauri/src/record.rs): what the
 * follower was given, each with its time in ms from the start (`t`), and the audio transcribed
 * again by other models. */
import type { AutoKinds, ItemText, LiveInfo, Types, View } from "../api";

export interface RecView {
  t: number;
  type: "view";
  link: View["link"];
  types: Types;
  paused: boolean;
  /** Kinds Autopilot could move Live itself (Phase 4; missing in earlier recordings). */
  auto?: AutoKinds;
  live: LiveInfo | null;
  /** The operator's hold, on the recording's clock. */
  holdUntil: number | null;
  planned: View["planned"];
}
export interface RecItem {
  t: number;
  type: "item";
  item: ItemText;
}
export interface RecTranscript {
  t: number;
  type: "transcript";
  utterance: number;
  text: string;
  final: boolean;
}
export interface RecLyric {
  t: number;
  type: "lyric";
  song: string;
  text: string;
}
export interface RecCommand {
  t: number;
  type: "command";
  id: string;
  command: { kind: string } & Record<string, unknown>;
}
export interface RecResult {
  t: number;
  type: "result";
  id: string;
  accepted: boolean;
  refusal: string | null;
  /** Live's revision after the command. */
  revision: number;
  previewed: boolean;
}
export interface RecListening {
  t: number;
  type: "listening";
  state: string;
  model: string | null;
  input: string | null;
}
export interface RecEnd {
  t: number;
  type: "end";
}

export type RecEvent = RecView | RecItem | RecTranscript | RecLyric | RecCommand | RecResult | RecListening | RecEnd;

/** Text heard, at the time it arrived (or would have, for a model run on the audio afterwards). */
export interface Heard {
  t: number;
  utterance: number;
  text: string;
  final: boolean;
}

/** The audio transcribed again with a model. */
export interface Transcription {
  model: string;
  audioMs: number;
  /** Time spent decoding, against `audioMs`: how hard the model works on the computer it ran on. */
  decodeMs: number;
  /** The most it fell behind the audio. */
  maxBehindMs: number;
  machine: string | null;
  heard: Heard[];
}

const KNOWN = new Set(["view", "item", "transcript", "lyric", "command", "result", "listening", "end"]);

/** events.jsonl: one event a line; lines that are not events (a recording cut short) are skipped. */
export function parseEvents(text: string): RecEvent[] {
  const out: RecEvent[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const e = JSON.parse(line) as RecEvent;
      if (typeof e.t === "number" && KNOWN.has(e.type)) out.push(e);
    } catch {
      // A line cut off when Autopilot stopped.
    }
  }
  return out;
}

/** transcript-<model>.jsonl: a meta line, then one result a line. */
export function parseTranscription(text: string, model = ""): Transcription {
  const t: Transcription = { model, audioMs: 0, decodeMs: 0, maxBehindMs: 0, machine: null, heard: [] };
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const x = JSON.parse(line);
      if (x.type === "meta") {
        t.model = x.model ?? model;
        t.audioMs = x.audioMs ?? 0;
        t.decodeMs = x.decodeMs ?? 0;
        t.maxBehindMs = x.maxBehindMs ?? 0;
        t.machine = x.machine?.summary ?? null;
      } else if (typeof x.t === "number" && typeof x.text === "string") {
        t.heard.push({ t: x.t, utterance: x.utterance, text: x.text, final: !!x.final });
      }
    } catch {
      // skip
    }
  }
  return t;
}

/** The transcripts heard live, in the same shape. */
export function heardLive(events: RecEvent[]): Heard[] {
  return events.filter((e): e is RecTranscript => e.type === "transcript").map(({ t, utterance, text, final }) => ({ t, utterance, text, final }));
}

export function durationOf(events: RecEvent[]): number {
  return events.length ? events[events.length - 1].t : 0;
}
