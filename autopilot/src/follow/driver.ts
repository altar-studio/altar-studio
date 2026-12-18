/* Runs the follower in Autopilot's window: Live, the live item's text, the planned scriptures,
 * every transcript and every spotted lyric line go in; its decisions go to Altar Studio as
 * commands, against the Live they were made on. The window keeps running while hidden
 * (backgroundThrottling is off), so this works when Altar Studio starts Autopilot in the
 * background. */
import { create } from "zustand";
import { api, listen, type LyricHit, type Transcript, type View } from "../api";
import { Follower, type Action, type FollowerView } from "./follower";

export interface Decision {
  id: string | null;
  text: string;
  at: number;
  /** sent · done · in Preview · not done: <reason> */
  outcome: string;
  ok: boolean | null;
}

export const useFollower = create<{ view: FollowerView | null; decisions: Decision[] }>(() => ({ view: null, decisions: [] }));

let started = false;

export function startFollowing() {
  if (started) return;
  started = true;
  const f = new Follower();
  let sentPosition = "";
  const publish = () => {
    const view = f.view();
    useFollower.setState({ view });
    // Altar Studio highlights the line being sung: tell it when it changes.
    const p = view.position;
    const key = p ? `${p.itemId}|${p.slide}|${p.line}` : "";
    if (p && key !== sentPosition) {
      sentPosition = key;
      void api.sendFollowing(p.itemId, p.slide, p.line).catch(() => {});
    }
  };
  const record = (patch: (d: Decision[]) => Decision[]) => useFollower.setState((s) => ({ decisions: patch(s.decisions).slice(0, 12) }));

  const send = (action: Action | null) => {
    if (!action) return;
    const { why, ...command } = action;
    const decision: Decision = { id: null, text: why, at: Date.now(), outcome: "sent", ok: null };
    record((d) => [decision, ...d]);
    api
      .sendCommand(command)
      .then((id) => record((d) => d.map((x) => (x === decision ? { ...x, id } : x))))
      .catch((e) => record((d) => d.map((x) => (x === decision ? { ...x, outcome: `not sent: ${String(e)}`, ok: false } : x))));
    publish();
  };

  let lastResult = "";
  const apply = (v: View) => {
    f.setTypes(v.types, v.paused);
    f.setAuto(v.auto ?? { hymns: false, songs: false, word: false });
    f.setHold(v.holdUntil ?? 0);
    if (v.item) f.setItem(v.item);
    if (v.planned) f.setPlanned(v.planned.itemId, v.planned.scriptures);
    f.setLive(v.link === "connected" ? v.live : null, Date.now());
    const r = v.lastResult;
    if (r && r.id !== lastResult) {
      lastResult = r.id;
      record((d) => d.map((x) => (x.id === r.id ? { ...x, outcome: r.accepted ? (r.message === "Put in Preview" ? "in Preview" : "done") : `not done: ${r.message}`, ok: r.accepted } : x)));
    }
    publish();
  };

  void api.view().then(apply);
  void listen<View>("autopilot:view", (e) => apply(e.payload));
  void listen<Transcript>("speech:transcript", (e) => {
    const t = e.payload;
    send(f.hear(t.session * 10_000 + t.utterance, t.text, t.final, Date.now()));
    publish();
  });
  void listen<LyricHit>("speech:lyric", (e) => {
    send(f.heardLine(e.payload.song, e.payload.text, Date.now()));
    publish();
  });
  setInterval(() => send(f.tick(Date.now())), 1000);
}
