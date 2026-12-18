/* Measuring recordings from the command line (Phase 3), for tuning:
 *
 *   npm run autopilot:measure -- <recording folder>... [options]
 *
 *   --model <id>        follow the audio as transcribed again with this model
 *                       (transcript-<id>.jsonl; make it with the transcribe example or in Autopilot)
 *   --types word:auto,songs:suggest   follow in these modes instead of the service's own
 *   --set stepWords=2,jumpCover=0.5   other thresholds (see FollowerSettings)
 *   --earned hymns,songs,word          treat these kinds as having earned moving Live (Phase 4):
 *                       with --types …:auto, what Auto would have done
 *   --no-lyrics         leave out the lyric lines spotted live
 *   --keep-pause        do not follow while Autopilot was paused
 *   --details           list every decision that was wrong or late, and every move missed
 *   --sweep             try each threshold over a range, one at a time, on all the recordings
 *
 * Run through Vite (measure.mjs beside it) so the follower's imports resolve. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import type { TypeMode, Types } from "../src/api";
import { DEFAULT_SETTINGS, type FollowerSettings } from "../src/follow/follower";
import { heardLive, parseEvents, parseTranscription, type Heard, type RecEvent } from "../src/measure/recording";
import { replay, type ReplayOptions } from "../src/measure/replay";
import { AREA_NAME, AREAS, score, type AreaScore, type Score } from "../src/measure/score";

interface Loaded {
  name: string;
  events: RecEvent[];
  heard: Heard[] | null;
  note: string;
}

const SWEEP: Partial<Record<keyof FollowerSettings, number[]>> = {
  readWords: [2, 3, 4],
  readStrong: [1, 2, 3],
  stepWords: [2, 3, 4],
  gotoWords: [3, 4, 5],
  bodyStrong: [3, 4, 5],
  lineWords: [2, 3, 4],
  jumpStrong: [1, 2, 3],
  jumpCover: [0.5, 0.6, 0.7, 0.8],
  busyMs: [1500, 2500, 4000],
};

function fail(message: string): never {
  throw new Error(message);
}

function parseTypes(text: string): Partial<Types> {
  const out: Partial<Types> = {};
  for (const part of text.split(",")) {
    const [k, v] = part.split(":");
    if ((k === "word" || k === "songs") && (v === "off" || v === "suggest" || v === "auto")) out[k] = v as TypeMode;
    else fail(`--types: "${part}" is not word:<off|suggest|auto> or songs:<…>`);
  }
  return out;
}

function parseSettings(text: string): Partial<FollowerSettings> {
  const out: Partial<FollowerSettings> = {};
  for (const part of text.split(",")) {
    const [k, v] = part.split("=");
    if (!(k in DEFAULT_SETTINGS) || Number.isNaN(Number(v))) fail(`--set: "${part}" is not one of ${Object.keys(DEFAULT_SETTINGS).join(", ")} = a number`);
    out[k as keyof FollowerSettings] = Number(v);
  }
  return out;
}

function load(folder: string, model: string | null): Loaded {
  const file = path.join(folder, "events.jsonl");
  if (!existsSync(file)) fail(`${folder} is not a recording (no events.jsonl)`);
  const events = parseEvents(readFileSync(file, "utf8"));
  if (!model) return { name: path.basename(folder), events, heard: null, note: "as heard live" };
  const t = path.join(folder, `transcript-${model}.jsonl`);
  if (!existsSync(t)) {
    const have = readdirSync(folder).filter((f) => f.startsWith("transcript-")).map((f) => f.slice(11, -6));
    fail(`${path.basename(folder)} has not been transcribed with ${model}${have.length ? ` (it has ${have.join(", ")})` : ""}.\n  cargo run --release --example transcribe -- <models folder> ${model} "${folder}"   (in crates/altar-speech)`);
  }
  const tr = parseTranscription(readFileSync(t, "utf8"), model);
  const pct = tr.audioMs ? Math.round((tr.decodeMs / tr.audioMs) * 100) : 0;
  return { name: path.basename(folder), events, heard: tr.heard, note: `${model}: decoding ${pct}% of real time${tr.machine ? ` on ${tr.machine}` : ""}, at most ${(tr.maxBehindMs / 1000).toFixed(1)} s behind` };
}

function run(r: Loaded, opts: ReplayOptions): Score {
  const o = { ...opts, heard: r.heard ?? undefined };
  return score(r.events, replay(r.events, o), r.heard ?? heardLive(r.events), o);
}

const secs = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
const pad = (s: string | number, n: number) => String(s).padStart(n);

function table(rows: [string, AreaScore][]): string {
  const head = `${"".padEnd(24)}${pad("moves", 6)}${pad("caught", 8)}${pad("missed", 8)}${pad("decided", 9)}${pad("correct", 9)}${pad("late", 6)}${pad("wrong", 7)}${pad("ahead by", 10)}`;
  const lines = rows.map(
    ([name, s]) => `${name.padEnd(24)}${pad(s.moves, 6)}${pad(s.caught, 8)}${pad(s.missed, 8)}${pad(s.decisions, 9)}${pad(s.correct, 9)}${pad(s.late, 6)}${pad(s.wrong, 7)}${pad(secs(s.medianLeadMs), 10)}`,
  );
  return [head, ...lines].join("\n");
}

function clock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function sum(scores: Score[]): Score {
  const merged: Score = JSON.parse(JSON.stringify(scores[0]));
  for (const s of scores.slice(1)) {
    merged.durationMs += s.durationMs;
    merged.autopilotMoves += s.autopilotMoves;
    merged.corrected += s.corrected;
    merged.live.commands += s.live.commands;
    merged.live.matched += s.live.matched;
    for (const a of [...AREAS, "total"] as const) {
      const into = a === "total" ? merged.total : merged.areas[a];
      const from = a === "total" ? s.total : s.areas[a];
      for (const k of ["moves", "caught", "missed", "decisions", "correct", "late", "wrong"] as const) into[k] += from[k];
      into.leads.push(...from.leads);
    }
  }
  const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[xs.length >> 1] : null);
  for (const a of AREAS) merged.areas[a].medianLeadMs = median(merged.areas[a].leads);
  merged.total.medianLeadMs = median(merged.total.leads);
  merged.wrongPerHour = merged.durationMs ? merged.total.wrong / (merged.durationMs / 3_600_000) : 0;
  return merged;
}

export async function main(argv: string[]): Promise<number> {
  const folders: string[] = [];
  const opts: ReplayOptions = {};
  let model: string | null = null;
  let details = false;
  let sweep = false;
  try {
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i];
      if (a === "--model") model = argv[++i] ?? fail("--model needs a model id");
      else if (a === "--types") opts.types = parseTypes(argv[++i] ?? "");
      else if (a === "--set") opts.settings = parseSettings(argv[++i] ?? "");
      else if (a === "--earned") opts.auto = Object.fromEntries((argv[++i] ?? "").split(",").map((k) => (["hymns", "songs", "word"].includes(k) ? [k, true] : fail(`--earned: "${k}" is not hymns, songs or word`))));
      else if (a === "--no-lyrics") opts.lyrics = false;
      else if (a === "--keep-pause") opts.ignorePause = false;
      else if (a === "--details") details = true;
      else if (a === "--sweep") sweep = true;
      else if (a.startsWith("--")) fail(`Unknown option ${a}`);
      else folders.push(a);
    }
    if (!folders.length) fail("usage: npm run autopilot:measure -- <recording folder>... [--model <id>] [--types word:auto,songs:suggest] [--earned hymns,songs,word] [--set key=value] [--details] [--sweep]");
    const recordings = folders.map((f) => load(path.resolve(f), model));

    if (sweep) {
      const base = sum(recordings.map((r) => run(r, opts)));
      const line = (label: string, s: Score) =>
        `${label.padEnd(22)}${pad(`${s.total.caught}/${s.total.moves}`, 9)}${pad(s.total.wrong, 7)}${pad(s.total.late, 6)}${pad(s.wrongPerHour.toFixed(1), 9)}${pad(secs(s.total.medianLeadMs), 10)}`;
      console.log(`${"".padEnd(22)}${pad("caught", 9)}${pad("wrong", 7)}${pad("late", 6)}${pad("wrong/h", 9)}${pad("ahead by", 10)}`);
      console.log(line("as set", base));
      for (const [key, values] of Object.entries(SWEEP) as [keyof FollowerSettings, number[]][]) {
        for (const v of values) {
          if (v === (opts.settings?.[key] ?? DEFAULT_SETTINGS[key])) continue;
          const s = sum(recordings.map((r) => run(r, { ...opts, settings: { ...opts.settings, [key]: v } })));
          console.log(line(`${key}=${v}`, s));
        }
      }
      return 0;
    }

    const scores: Score[] = [];
    for (const r of recordings) {
      const s = run(r, opts);
      scores.push(s);
      console.log(`\n${r.name} · ${Math.round(s.durationMs / 60000)} min · ${r.note}`);
      console.log(table([...AREAS.map((a) => [AREA_NAME[a], s.areas[a]] as [string, AreaScore]), ["Total", s.total]]));
      const live = !r.heard && !opts.types && !opts.settings && !opts.auto ? ` · replay matches the live run on ${s.live.matched} of ${s.live.commands} commands` : "";
      console.log(`Wrong per hour: ${s.wrongPerHour.toFixed(1)} · Autopilot's own moves: ${s.autopilotMoves}${s.corrected ? ` (${s.corrected} undone by the operator)` : ""}${live}`);
      if (details) {
        for (const d of s.details.filter((x) => x.outcome !== "correct")) {
          console.log(`  ${clock(d.t)}  ${d.outcome.padEnd(7)} ${AREA_NAME[d.area]}: ${d.text}${d.leadMs !== null ? ` (${secs(d.leadMs)})` : ""}${d.heard ? `\n             heard: “${d.heard}”` : ""}`);
        }
      }
    }
    if (scores.length > 1) {
      const s = sum(scores);
      console.log(`\nAll ${scores.length} recordings · ${Math.round(s.durationMs / 60000)} min`);
      console.log(table([...AREAS.map((a) => [AREA_NAME[a], s.areas[a]] as [string, AreaScore]), ["Total", s.total]]));
      console.log(`Wrong per hour: ${s.wrongPerHour.toFixed(1)}`);
    }
    return 0;
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    return 1;
  }
}
