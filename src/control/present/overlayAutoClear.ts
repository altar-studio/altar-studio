/* Lower-third overlays leave on their own after Settings' clear time (Settings → Lower thirds):
 * the control window takes the cue off air, and every output then clears its text word by word
 * and builds it off. The clock starts once the overlay has built on and its text has come in,
 * and starts again when its text changes (an updated field) or it is retriggered. */
import * as React from "react";
import { api } from "@/lib/api";
import type { OverlayCue } from "@/lib/types";
import { overlayRevealMs } from "@/render/ltMotion";
import { usePresent } from "@/state/present";

const NO_OVERLAYS: OverlayCue[] = [];

/** What restarts an overlay's clear time: a retrigger or new text (a ticking clock does not). */
function signature(c: OverlayCue) {
  const text = (c.data?.fields ?? []).filter((f) => f.binding !== "clock.time").map((f) => f.value);
  return JSON.stringify([c.nonce ?? 0, text, c.motion?.clearAfterSec ?? 0, c.motion?.enabled]);
}

export function useOverlayAutoClear() {
  const overlays = usePresent((s) => s.live?.overlays) ?? NO_OVERLAYS;
  const timers = React.useRef(new Map<string, { sig: string; timer: ReturnType<typeof setTimeout> }>());
  React.useEffect(() => {
    const map = timers.current;
    for (const [id, t] of map)
      if (!overlays.some((o) => o.id === id)) {
        clearTimeout(t.timer);
        map.delete(id);
      }
    for (const o of overlays) {
      const sig = signature(o);
      const cur = map.get(o.id);
      if (cur?.sig === sig) continue;
      if (cur) clearTimeout(cur.timer);
      map.delete(o.id);
      const sec = o.motion?.clearAfterSec ?? 0;
      // A marquee (no lower-third data) runs until it is hidden.
      if (!o.data || !o.motion || !(sec > 0)) continue;
      const ms = overlayRevealMs(o.data, o.motion) + sec * 1000;
      const timer = setTimeout(() => {
        map.delete(o.id);
        // Only the same showing of the cue: never one shown again since.
        const now = usePresent.getState().live?.overlays.find((x) => x.id === o.id);
        if (now && signature(now) === sig) void api.liveOverlay("hide", { id: o.id }).catch(() => {});
      }, ms);
      map.set(o.id, { sig, timer });
    }
  }, [overlays]);
  React.useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t.timer);
      map.clear();
    };
  }, []);
}
