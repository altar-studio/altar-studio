/* Replaying a recording through the follower (Phase 3): the same inputs the window's driver gives
 * it (driver.ts), on the recording's clock, with other settings, modes or transcripts if wanted.
 *
 * The replay is open loop: Live follows the recording (what the operator, or Autopilot then, really
 * did), whatever the follower decides now. Its decisions are compared with that afterwards
 * (score.ts). */
import type { AutoKinds, ItemText, LiveInfo, Types } from "../api";
import { Follower, type Action, type FollowerSettings } from "../follow/follower";
import type { Heard, RecEvent, RecView } from "./recording";

export interface ReplayOptions {
  /** Text to follow instead of what was heard live (the audio transcribed with another model). */
  heard?: Heard[];
  /** Use the lyric lines spotted live (default: yes). */
  lyrics?: boolean;
  /** Follow types in these modes instead of the ones set during the service. */
  types?: Partial<Types>;
  /** Follow while Autopilot was paused, too (default: yes, so the whole service is measured). */
  ignorePause?: boolean;
  /** Kinds Autopilot may move Live itself (Phase 4), instead of those earned during the service:
   *  what Auto would have done once earned. */
  auto?: Partial<AutoKinds>;
  settings?: Partial<FollowerSettings>;
}

export interface Decided {
  t: number;
  action: Action;
  /** Live when it was decided. */
  live: LiveInfo | null;
}

type Input = { t: number; order: number; seq: number } & (
  | { kind: "event"; e: RecEvent }
  | { kind: "heard"; h: Heard }
  | { kind: "tick" }
);

export function effectiveTypes(recorded: Types, opts: ReplayOptions): Types {
  return { word: opts.types?.word ?? recorded.word, songs: opts.types?.songs ?? recorded.songs };
}

export function replay(events: RecEvent[], opts: ReplayOptions = {}): Decided[] {
  const f = new Follower(opts.settings);
  const inputs: Input[] = [];
  let seq = 0;
  for (const e of events) {
    if (e.type === "transcript" && opts.heard) continue;
    if (e.type === "lyric" && opts.lyrics === false) continue;
    inputs.push({ t: e.t, order: 0, seq: seq++, kind: "event", e });
  }
  for (const h of opts.heard ?? []) inputs.push({ t: h.t, order: 1, seq: seq++, kind: "heard", h });
  const end = events.length ? events[events.length - 1].t : 0;
  // The driver's once-a-second tick.
  for (let t = 1000; t <= end; t += 1000) inputs.push({ t, order: 2, seq: seq++, kind: "tick" });
  inputs.sort((a, b) => a.t - b.t || a.order - b.order || a.seq - b.seq);

  let view: RecView | null = null;
  let item: ItemText | null = null;
  const out: Decided[] = [];
  const decided = (t: number, action: Action | null) => {
    if (action) out.push({ t, action, live: view?.link === "connected" ? view.live : null });
  };
  // driver.ts `apply`, with the view as recorded.
  const apply = (t: number) => {
    if (!view) return;
    f.setTypes(effectiveTypes(view.types, opts), opts.ignorePause === false ? view.paused : false);
    const recorded = view.auto ?? { hymns: false, songs: false, word: false };
    f.setAuto({ ...recorded, ...opts.auto });
    f.setHold(view.holdUntil ?? 0);
    if (item) f.setItem(item);
    if (view.planned) f.setPlanned(view.planned.itemId, view.planned.scriptures);
    f.setLive(view.link === "connected" ? view.live : null, t);
  };

  for (const x of inputs) {
    if (x.kind === "tick") decided(x.t, f.tick(x.t));
    else if (x.kind === "heard") decided(x.t, f.hear(x.h.utterance, x.h.text, x.h.final, x.t));
    else {
      const e = x.e;
      if (e.type === "view") {
        view = e;
        apply(e.t);
      } else if (e.type === "item") {
        item = e.item;
        apply(e.t);
      } else if (e.type === "transcript") decided(e.t, f.hear(e.utterance, e.text, e.final, e.t));
      else if (e.type === "lyric") decided(e.t, f.heardLine(e.song, e.text, e.t));
    }
  }
  return out;
}
