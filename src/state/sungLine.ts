/* Deciding the sung line to color on screen (src/render/sungLine.ts): in the control window, from
 * where Autopilot hears the singer, what is live, Autopilot's state and the setting. Every change
 * is sent to all windows; nothing is sent while it stays the same. */
import { emitEvent } from "@/lib/api";
import { SUNG_EVENT, type SungLine } from "@/render/sungLine";
import { useAutopilot } from "./autopilot";
import { usePresent } from "./present";
import { useWorkspace } from "./workspace";

export const DEFAULT_SUNG_COLOR = "#ffd166";

function current(): SungLine | null {
  const setting = useWorkspace.getState().settings.sungLine;
  const { following: f, status } = useAutopilot.getState();
  const live = usePresent.getState().live?.live;
  if (!setting?.on || !f || f.line === null || !live) return null;
  if (status.phase !== "connected" || status.paused || status.types.songs === "off") return null;
  if (live.itemId !== f.itemId || live.index !== f.slide) return null;
  const slide = live.slides[live.index];
  if (!slide || (slide.itemKind !== "song" && slide.itemKind !== "hymn")) return null;
  return { itemId: live.itemId, index: live.index, slideId: slide.id, line: f.line, color: setting.color || DEFAULT_SUNG_COLOR };
}

let started = false;

export function startSungLine() {
  if (started) return;
  started = true;
  let sent = "null";
  const publish = () => {
    const s = current();
    const key = JSON.stringify(s);
    if (key === sent) return;
    sent = key;
    void emitEvent(SUNG_EVENT, s).catch(() => {});
  };
  useAutopilot.subscribe(publish);
  usePresent.subscribe(publish);
  useWorkspace.subscribe(publish);
  // Output windows cannot ask (they only listen), so an audience window opened mid-song learns the
  // line from a repeat.
  setInterval(() => {
    if (sent !== "null") void emitEvent(SUNG_EVENT, JSON.parse(sent)).catch(() => {});
  }, 3000);
}
