/* Timed slideshow for a schedule group: Live advances through the group's slides by itself every
 * few seconds (5 s by default), across its items, optionally starting over after the last one.
 * It stops when you stop it, when something outside the group goes Live, or when the group goes. */
import { create } from "zustand";
import { findNode } from "@/lib/items";
import type { GroupSlideshow, LiveTarget, ScheduleGroup } from "@/lib/types";
import { groupEntriesFor, usePresent } from "./present";
import { useService } from "./service";

export const DEFAULT_SLIDESHOW: GroupSlideshow = { enabled: true, intervalMs: 5000, loop: true };

export const slideshowOf = (g: ScheduleGroup): GroupSlideshow => ({ ...DEFAULT_SLIDESHOW, ...(g.slideshow ?? {}) });

interface SlideshowStore {
  /** The group playing, or null. */
  groupId: string | null;
  /** When the next slide goes Live (ms since epoch), for the countdown. */
  nextAt: number;
  paused: boolean;
  start: (groupId: string, from?: { itemId: string; index: number } | null) => Promise<void>;
  stop: () => void;
  togglePause: () => void;
}

let timer: ReturnType<typeof setTimeout> | null = null;
let unsubLive: (() => void) | null = null;

function clear() {
  if (timer) clearTimeout(timer);
  timer = null;
  unsubLive?.();
  unsubLive = null;
}

function groupOf(id: string): ScheduleGroup | null {
  const svc = useService.getState().current;
  const f = svc ? findNode(svc.data.items, id) : null;
  return f?.node.type === "group" ? (f.node as ScheduleGroup) : null;
}

/** Every slide of the group in order, as Live targets. */
function playlist(g: ScheduleGroup): LiveTarget[] {
  const out: LiveTarget[] = [];
  for (const e of groupEntriesFor(g)) {
    if (!e.renderable || !e.slides.length) continue;
    const base: LiveTarget = {
      itemId: e.item.id,
      serviceId: useService.getState().current?.id,
      sectionId: e.groupId ?? e.item.id,
      title: e.item.title,
      kind: e.item.kind,
      sourceRevision: e.revision,
      slides: e.slides,
      index: 0,
    };
    e.slides.forEach((s, i) => s.ready && out.push({ ...base, index: i }));
  }
  return out;
}

export const useSlideshow = create<SlideshowStore>((set, get) => {
  /** Live is one of our slides (or nothing live yet) — anything else means the operator took over. */
  const ours = (list: LiveTarget[]) => {
    const l = usePresent.getState().live?.live;
    return !l || list.some((t) => t.itemId === l.itemId);
  };

  const schedule = () => {
    if (timer) clearTimeout(timer);
    const g = get().groupId ? groupOf(get().groupId!) : null;
    if (!g) return get().stop();
    const ms = Math.max(1000, slideshowOf(g).intervalMs);
    set({ nextAt: Date.now() + ms });
    timer = setTimeout(() => void advance(), ms);
  };

  const advance = async () => {
    const id = get().groupId;
    const g = id ? groupOf(id) : null;
    if (!g || get().paused) return;
    const list = playlist(g);
    if (!list.length || !ours(list)) return get().stop();
    const l = usePresent.getState().live?.live;
    const at = l ? list.findIndex((t) => t.itemId === l.itemId && t.index === l.index) : -1;
    let next = at + 1;
    if (next >= list.length) {
      if (!slideshowOf(g).loop) return get().stop();
      next = 0;
    }
    await go(list[next]);
    schedule();
  };

  const go = async (t: LiveTarget) => {
    const ok = await usePresent.getState().goLive(t, { skipTransition: true });
    // Keep Main View's highlight on the slide that is showing.
    const st = usePresent.getState().staged;
    if (ok && st?.entries.some((e) => e.item.id === t.itemId)) usePresent.getState().select({ itemId: t.itemId, index: t.index });
    return ok;
  };

  return {
    groupId: null,
    nextAt: 0,
    paused: false,
    start: async (groupId, from) => {
      clear();
      const g = groupOf(groupId);
      if (!g) return;
      const list = playlist(g);
      if (!list.length) {
        usePresent.getState().flash("Nothing in this group can go Live", "error");
        return;
      }
      set({ groupId, paused: false });
      const first = (from && list.find((t) => t.itemId === from.itemId && t.index === from.index)) || list[0];
      if (!(await go(first))) {
        set({ groupId: null });
        return;
      }
      // Something outside the group going Live ends the slideshow.
      unsubLive = usePresent.subscribe((s, prev) => {
        if (!get().groupId || s.live?.live?.itemId === prev.live?.live?.itemId) return;
        const cur = groupOf(get().groupId!);
        if (!cur || !ours(playlist(cur))) get().stop();
      });
      schedule();
    },
    stop: () => {
      clear();
      if (get().groupId) set({ groupId: null, nextAt: 0, paused: false });
    },
    togglePause: () => {
      if (!get().groupId) return;
      if (get().paused) {
        set({ paused: false });
        schedule();
      } else {
        if (timer) clearTimeout(timer);
        timer = null;
        set({ paused: true, nextAt: 0 });
      }
    },
  };
});

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
