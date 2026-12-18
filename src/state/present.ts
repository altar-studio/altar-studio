/* Main View staging, Preview/Live commands and the single/double Enter gesture
 * (FR17–FR19, SCH02–SCH06, KEY01–KEY06, BRK03–BRK05). */
import { create } from "zustand";
import { toast } from "sonner";
import { api, errorMessage, listen } from "@/lib/api";
import { contentHash, findNode, flattenItems, mergeScriptureSnapshots } from "@/lib/items";
import type { FxSettings, LiveState, LiveTarget, RenderSlide, ScheduleGroup, ScheduleItem, ScheduleNode, ScriptureSnapshot } from "@/lib/types";
import { uid } from "@/lib/utils";
import { resolveLiveSlides } from "@/lib/liveSlides";
import { breakerSlide, buildItemSlides, isRenderable } from "@/render/layout";
import { useScriptureHistory } from "./scriptureHistory";
import { useService } from "./service";
import { useWorkspace } from "./workspace";

export interface StagedEntry {
  item: ScheduleItem;
  groupId: string | null;
  slides: RenderSlide[];
  renderable: boolean;
  revision: number;
  /** Items shown together as one entry (a group of media); `item` then stands for the group. */
  members?: ScheduleItem[];
}

export interface Staged {
  source: "item" | "group" | "scripture" | "library";
  nodeId: string | null;
  title: string;
  entries: StagedEntry[];
}

export interface Selection {
  itemId: string;
  index: number;
}

interface Armed {
  key: string; // pinned identity: item + slide + revision + context
  at: number;
  target: LiveTarget;
}

/** One item sent Live, newest first. `target.index` follows the slide last shown live. */
export interface HistoryEntry {
  id: string;
  target: LiveTarget;
  at: number;
}

const HISTORY_LIMIT = 50;

interface PresentStore {
  staged: Staged | null;
  previousStaged: Staged | null;
  selection: Selection | null;
  live: LiveState | null;
  armed: Armed | null;
  ack: { message: string; kind: "preview" | "live" | "error"; at: number } | null;
  lastPreviewTarget: LiveTarget | null;
  /** Staged scripture whose reference field is now incomplete/invalid: shown, but never a keyboard target. */
  stale: string | null;
  setStale: (reason: string | null) => void;
  /** Items sent Live this session, newest first; consecutive slides of one item share an entry. */
  history: HistoryEntry[];
  /** Index in `history` of what is live: 0 normally, higher after going back. */
  historyCursor: number;
  goLivePrevious: () => Promise<boolean>;
  goLiveFromHistory: (index: number) => Promise<boolean>;
  clearHistory: () => void;

  init: () => Promise<() => void>;
  stageNode: (nodeId: string) => void;
  stageItem: (item: ScheduleItem, source: Staged["source"], title?: string) => void;
  restageCurrent: () => void;
  goBack: () => void;
  select: (sel: Selection | null) => void;
  moveSelection: (delta: number) => void;

  currentTarget: () => LiveTarget | null;
  sendPreview: (target?: LiveTarget | null) => Promise<boolean>;
  /** `autopilot`: the Autopilot request this carries out; Altar Studio applies Autopilot's rules. */
  goLive: (target?: LiveTarget | null, opts?: { skipTransition?: boolean; historyIndex?: number; autopilot?: string }) => Promise<boolean>;
  /** Enter gesture on the staged selection, or on `target` when given (e.g. a sermon's scripture list). */
  enterGesture: (e: KeyboardEvent, context: string, target?: LiveTarget | null) => Promise<void>;
  cancelGesture: (reason?: string) => void;
  liveStep: (delta: number) => Promise<void>;
  setMode: (mode: "content" | "black" | "logo") => Promise<void>;
  toggleClearText: () => Promise<void>;
  stopMedia: () => Promise<void>;
  flash: (message: string, kind: "preview" | "live" | "error") => void;
}

/** Scripture shown in Main View or sent Live, by item ID, so a Go Live can be logged in the
 *  scripture history with its passage. */
const scriptureById = new Map<string, ScriptureSnapshot>();
/** The scripture item behind a staged or live target, so it can be laid out again beside the live view. */
const scriptureItems = new Map<string, ScheduleItem>();

function stagedEntry(item: ScheduleItem, groupId: string | null): StagedEntry {
  const lc = useWorkspace.getState().layout();
  if (item.kind === "scripture" && item.snapshot) {
    scriptureById.set(item.id, item.snapshot as ScriptureSnapshot);
    scriptureItems.set(item.id, item);
  }
  return {
    item,
    groupId,
    slides: isRenderable(item.kind) ? buildItemSlides(item, lc) : [],
    renderable: isRenderable(item.kind),
    revision: contentHash([item.snapshot, item.layout, item.themeId, item.background]),
  };
}

/** A group made only of media, or only of scripture (a dragged verse range), plays as one item:
 *  all of its pictures or verses show together in Main View and in the live item slides. */
export function mergedGroupKind(g: ScheduleGroup): "media" | "scripture" | null {
  if (g.children.length < 2) return null;
  if (g.children.every((c) => c.kind === "media")) return "media";
  if (g.children.every((c) => c.kind === "scripture")) return "scripture";
  return null;
}

export const isMergedGroup = (g: ScheduleGroup) => mergedGroupKind(g) !== null;

function mergedEntry(g: ScheduleGroup, kind: "media" | "scripture"): StagedEntry {
  const parts = g.children.map((c) => stagedEntry(c, g.id));
  const first = g.children[0];
  const passage = kind === "scripture" ? mergeScriptureSnapshots(g.children.map((c) => c.snapshot as ScriptureSnapshot)) : null;
  if (passage) scriptureById.set(g.id, passage);
  const merged: ScheduleItem = {
    type: "item",
    id: g.id,
    kind,
    title: g.name,
    snapshot: passage,
    fx: g.fx,
    transition: g.transition,
    // Verses share the camera layout and theme of the first verse (the layout selector sets all).
    layout: kind === "scripture" ? first.layout : undefined,
    themeId: kind === "scripture" ? first.themeId : undefined,
  };
  if (passage) scriptureItems.set(g.id, merged);
  return {
    item: {
      type: "item",
      id: g.id,
      kind,
      title: g.name,
      snapshot: passage,
      fx: g.fx,
      transition: g.transition,
      // Verses share the camera layout and theme of the first verse (the layout selector sets all).
      layout: kind === "scripture" ? first.layout : undefined,
      themeId: kind === "scripture" ? first.themeId : undefined,
    },
    groupId: g.id,
    // Label each picture with its own name ("image4") rather than "Image"; verses keep "23:1".
    slides: parts.flatMap((p) => (kind === "media" ? p.slides.map((sl) => ({ ...sl, label: p.item.title })) : p.slides)),
    renderable: true,
    revision: contentHash(parts.map((p) => p.revision)),
    members: g.children,
  };
}

function groupEntries(g: ScheduleGroup): StagedEntry[] {
  const kind = mergedGroupKind(g);
  return kind ? [mergedEntry(g, kind)] : g.children.map((c) => stagedEntry(c, g.id));
}

/** A group's entries exactly as Main View stages them (used by the timed slideshow). */
export const groupEntriesFor = groupEntries;

let enterDownAt = 0;
let enterHeld = false;
let suppressUntil = 0;

export const usePresent = create<PresentStore>((set, get) => ({
  staged: null,
  previousStaged: null,
  selection: null,
  live: null,
  armed: null,
  ack: null,
  lastPreviewTarget: null,
  stale: null,
  history: [],
  historyCursor: 0,
  setStale: (stale) => {
    if (stale) get().cancelGesture("stale");
    if (get().stale !== stale) set({ stale });
  },

  init: async () => {
    /** Apply a full state from `live_state` unless an event already brought something newer. */
    const applyFull = (full: LiveState) => {
      const cur = get().live;
      const resolved = resolveLiveSlides(full, cur);
      if (!resolved) return;
      if (cur && (full.revision < cur.revision || full.previewRevision < cur.previewRevision)) return;
      set({ live: resolved });
    };
    applyFull(await api.liveState());
    const un1 = await listen<LiveState>("live:state", (event) => {
      const live = resolveLiveSlides(event, get().live);
      if (!live) {
        // Slides were sent in an event this window missed: fetch everything once.
        void api.liveState().then(applyFull).catch(() => {});
        return;
      }
      set({ live });
      // Remember the slide reached by stepping (PageDown etc.) so going back returns to it.
      const { history, historyCursor } = get();
      const h = history[historyCursor];
      const l = live.live;
      if (h && l && l.itemId === h.target.itemId && l.index !== h.target.index) {
        const next = history.slice();
        next[historyCursor] = { ...h, target: { ...h.target, index: Math.min(l.index, h.target.slides.length - 1) } };
        set({ history: next });
      }
    });
    const un2 = await listen<{ role: string; monitor: string }>("output:lost", (p) => {
      get().cancelGesture("output");
      toast.error(`${p.role === "audience" ? "Audience" : "Confidence"} display disconnected`, {
        description: "Output was closed and set to black. Reassign a display and resume explicitly.",
        duration: 15000,
      });
    });
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "Enter") enterHeld = false;
    };
    const onBlur = () => get().cancelGesture("focus");
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      un1();
      un2();
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  },

  /* ---------------- Staging (never touches Live) ---------------- */

  stageNode: (nodeId) => {
    const svc = useService.getState().current;
    if (!svc) return;
    const f = findNode(svc.data.items, nodeId);
    if (!f) return;
    let staged: Staged;
    let selection: Selection | null = null;
    if (f.node.type === "group") {
      const g = f.node as ScheduleGroup;
      staged = { source: "group", nodeId, title: g.name, entries: groupEntries(g) };
    } else if (f.parent && isMergedGroup(f.parent)) {
      // A verse or picture of a group shown as one item opens the whole group at that slide.
      const g = f.parent;
      staged = { source: "group", nodeId: g.id, title: g.name, entries: groupEntries(g) };
      const entry = staged.entries[0];
      const at = entry.slides.findIndex((sl) => sl.itemId === f.node.id);
      if (at >= 0) selection = { itemId: entry.item.id, index: at };
    } else {
      staged = { source: "item", nodeId, title: f.node.title, entries: [stagedEntry(f.node, f.parent?.id ?? null)] };
    }
    const prev = get().staged;
    // Highlight the first available slide as the initial target (SCH02).
    const first = staged.entries.find((e) => e.slides.length);
    get().cancelGesture("selection");
    set({
      staged,
      previousStaged: prev?.source === "group" && staged.source !== "group" ? prev : get().previousStaged,
      selection: selection ?? (first ? { itemId: first.item.id, index: 0 } : null),
    });
  },

  stageItem: (item, source, title) => {
    const prev = get().staged;
    const staged: Staged = { source, nodeId: null, title: title ?? item.title, entries: [stagedEntry(item, null)] };
    const first = staged.entries[0].slides.length ? { itemId: item.id, index: 0 } : null;
    get().cancelGesture("selection");
    set({ staged, previousStaged: prev && prev.source !== source ? prev : get().previousStaged, selection: first, stale: null });
  },

  /** Rebuild staged slides after an edit; keeps the selection by ID (SCH05). */
  restageCurrent: () => {
    const st = get().staged;
    if (!st) return;
    const svc = useService.getState().current;
    let entries = st.entries;
    if (svc && st.nodeId) {
      const f = findNode(svc.data.items, st.nodeId);
      if (!f) {
        set({ staged: null, selection: null });
        return;
      }
      entries =
        f.node.type === "group" ? groupEntries(f.node) : [stagedEntry(f.node, f.parent?.id ?? null)];
    } else {
      entries = st.entries.map((e) => (e.members ? e : stagedEntry(e.item, e.groupId)));
    }
    const sel = get().selection;
    const entry = sel && entries.find((e) => e.item.id === sel.itemId);
    const changed = !entry || entry.revision !== st.entries.find((e) => e.item.id === sel?.itemId)?.revision;
    if (changed) get().cancelGesture("edit");
    set({
      staged: { ...st, entries },
      selection: entry ? { itemId: entry.item.id, index: Math.min(sel!.index, Math.max(0, entry.slides.length - 1)) } : null,
    });
  },

  goBack: () => {
    const prev = get().previousStaged;
    if (!prev) return;
    get().cancelGesture("selection");
    const first = prev.entries.find((e) => e.slides.length);
    set({ staged: prev, previousStaged: null, selection: first ? { itemId: first.item.id, index: 0 } : null });
  },

  select: (selection) => {
    const cur = get().selection;
    if (cur?.itemId !== selection?.itemId || cur?.index !== selection?.index) get().cancelGesture("selection");
    set({ selection });
  },

  // Arrow keys move staged selection only (FR18).
  moveSelection: (delta) => {
    const { staged, selection } = get();
    if (!staged) return;
    const flat: Selection[] = [];
    staged.entries.forEach((e) => e.slides.forEach((_, i) => flat.push({ itemId: e.item.id, index: i })));
    if (!flat.length) return;
    const cur = selection ? flat.findIndex((s) => s.itemId === selection.itemId && s.index === selection.index) : -1;
    const next = Math.max(0, Math.min(flat.length - 1, cur + delta));
    get().select(flat[next]);
  },

  currentTarget: () => {
    const { staged, selection, stale } = get();
    if (!staged || !selection) return null;
    if (stale && staged.source === "scripture") return null;
    const entry = staged.entries.find((e) => e.item.id === selection.itemId);
    if (!entry || !entry.slides.length) return null;
    return {
      itemId: entry.item.id,
      serviceId: useService.getState().current?.id,
      sectionId: entry.groupId ?? entry.item.id,
      title: entry.item.title,
      kind: entry.item.kind,
      sourceRevision: entry.revision,
      slides: entry.slides,
      index: Math.min(selection.index, entry.slides.length - 1),
    };
  },

  /* ---------------- Preview / Live ---------------- */

  sendPreview: async (target) => {
    const raw = target === undefined ? get().currentTarget() : target;
    if (!raw) return false;
    const t = scriptureSplit(raw, get().live);
    const slide = t.slides[t.index];
    if (!slide.ready) {
      get().flash(`Not ready: ${slide.notReadyReason ?? "content is not ready"}`, "error");
      return false;
    }
    try {
      await api.livePreview(t);
      set({ lastPreviewTarget: t });
      get().flash("Preview", "preview");
      return true;
    } catch (e) {
      get().flash(errorMessage(e), "error");
      return false;
    }
  },

  goLive: async (target, opts) => {
    const raw = target === undefined ? get().currentTarget() : target;
    if (!raw) return false;
    // Scripture can share the screen with what is live now (Settings → Presentation → Scripture).
    const t = scriptureSplit(raw, get().live);
    get().cancelGesture("live");
    const slide = t.slides[t.index];
    if (!slide.ready) {
      get().flash(`Not ready: ${slide.notReadyReason ?? "content is not ready"}`, "error");
      return false;
    }
    // An announcement marquee is an overlay, like a lower third: it runs over whatever is on Live
    // (and keeps running across items) until it is hidden. Taking it again restarts it.
    if (slide.marquee) {
      const id = `marquee:${t.itemId}`;
      try {
        await api.liveOverlay("show", {
          id,
          revision: t.sourceRevision,
          title: t.title,
          marquee: { ...slide.marquee, canvas: slide.canvas },
          itemId: t.itemId,
          keepVisible: true,
          nonce: get().live?.overlays.find((o) => o.id === id)?.nonce,
        });
        get().flash("Marquee on air", "live");
        return true;
      } catch (e) {
        get().flash(errorMessage(e), "error");
        return false;
      }
    }
    // Every slide carries the effect used when Live arrives at this item (FX01).
    const fx = resolveFx(t);
    const pinned: LiveTarget = { ...t, slides: t.slides.map((s) => ({ ...s, fx })) };
    const breaker = opts?.skipTransition ? null : resolveTransition(pinned, get().live);
    const transition = breaker ? { ...breaker, slide: { ...breaker.slide, fx } } : null;
    try {
      await api.liveGo(uid(), pinned, transition, opts?.autopilot);
      recordHistory(t, opts?.historyIndex);
      if (t.kind === "scripture") {
        const passage = scriptureById.get(t.itemId);
        if (passage) void useScriptureHistory.getState().record(passage);
      }
      // A verse range that goes Live is listed beside Main View (LiveScriptureRail); staging stays as it is.
      // The coordinator moves Preview to what was committed (no second upload of the slides).
      const what = opts?.autopilot ? `Autopilot: ${t.title}` : "Live";
      get().flash(transition ? `${what} after ${transition.durationMs} ms transition` : what, "live");
      return true;
    } catch (e) {
      get().flash(errorMessage(e), "error");
      return false;
    }
  },

  /**
   * Enter once → Preview immediately; a second distinct Enter on the same pinned target within the
   * interval → Live exactly once. Held keys, auto-repeat, IME composition and triple taps never
   * produce an extra live command.
   */
  enterGesture: async (e, context, explicit) => {
    if (e.repeat || e.isComposing || enterHeld) return;
    enterHeld = true;
    // Use the event time, not processing time, so main-thread work cannot stretch the interval.
    const now = e.timeStamp || performance.now();
    enterDownAt = now;
    if (now < suppressUntil) return; // swallow the third tap of a triple
    const interval = useWorkspace.getState().settings.enterIntervalMs;
    const target = explicit ?? get().currentTarget();
    if (!target) return;
    const slide = target.slides[target.index];
    const key = `${context}|${target.itemId}|${slide.id}|${target.sourceRevision}`;
    const armed = get().armed;
    if (armed && armed.key === key && now - armed.at <= interval) {
      set({ armed: null });
      suppressUntil = now + interval;
      await get().goLive(armed.target);
      return;
    }
    // First tap (or a late second tap): new Preview action, arm only if ready.
    if (!slide.ready) {
      set({ armed: null });
      get().flash(`Not ready: ${slide.notReadyReason ?? "content is not ready"}`, "error");
      return;
    }
    set({ armed: { key, at: now, target } });
    const ok = await get().sendPreview(target);
    if (!ok) set({ armed: null });
  },

  goLivePrevious: async () => {
    const { history, historyCursor, live } = get();
    // Skip entries for what is on screen now (e.g. it went live again from the schedule).
    let i = historyCursor + 1;
    while (i < history.length && history[i].target.itemId === live?.live?.itemId) i++;
    if (i >= history.length) {
      get().flash("Nothing earlier in the live history", "error");
      return false;
    }
    return get().goLiveFromHistory(i);
  },

  goLiveFromHistory: async (index) => {
    const h = get().history[index];
    if (!h) return false;
    return get().goLive(h.target, { historyIndex: index });
  },

  clearHistory: () => set({ history: [], historyCursor: 0 }),

  cancelGesture: () => {
    if (get().armed) set({ armed: null });
  },

  liveStep: async (delta) => {
    try {
      const r = await api.liveStep(uid(), delta);
      if (!r.moved && r.boundary) get().flash(r.boundary === "end" ? "End of item — holding" : "Start of item", "live");
    } catch (e) {
      get().flash(errorMessage(e), "error");
    }
  },

  setMode: async (mode) => {
    get().cancelGesture("mode");
    try {
      await api.liveMode(mode);
    } catch (e) {
      get().flash(errorMessage(e), "error");
    }
  },

  toggleClearText: async () => {
    const on = !get().live?.clearText;
    await api.liveClearText(on);
  },

  stopMedia: async () => {
    await api.liveMedia("stop");
  },

  flash: (message, kind) => set({ ack: { message, kind, at: Date.now() } }),
}));

/**
 * With the scripture split on, scripture sent to Preview or Live is laid out in one part of the
 * screen and the slide that is live now keeps the other part. Stepping through the verses keeps that
 * slide; anything that is not scripture going Live ends the split. Items with their own camera
 * layout keep it.
 */
function scriptureSplit(t: LiveTarget, live: LiveState | null): LiveTarget {
  const ws = useWorkspace.getState();
  const st = ws.settings;
  if (!st.scriptureSplitView || t.kind !== "scripture") return t;
  const item = scriptureItems.get(t.itemId);
  if (!item || (item.layout && item.layout.mode !== "full")) return t;
  const onAir = live?.live?.slides[live.live.index];
  // Scripture already sharing the screen keeps the same companion; otherwise the live slide becomes it.
  const companion = onAir?.split?.companion ?? (onAir && onAir.itemKind !== "scripture" && onAir.itemKind !== "breaker" ? onAir : null);
  if (!companion) return t;
  const side = st.scriptureSplitSide ?? "right";
  const share = Math.min(0.7, Math.max(0.3, st.scriptureSplitRatio ?? 0.5));
  const slides = buildItemSlides({ ...item, layout: { mode: "split", cameraSide: side === "right" ? "left" : "right", ratio: 1 - share } }, ws.layout()).map((s) => ({
    ...s,
    split: s.split && { ...s.split, companion: { ...companion, split: companion.split && { ...companion.split, companion: undefined } } },
    warnings: s.warnings.filter((w) => !w.startsWith("Camera feed is not mapped")),
  }));
  if (slides.length !== t.slides.length) return t;
  return { ...t, slides, sourceRevision: contentHash([t.sourceRevision, companion.id, side, share, st.splitCameraFit ?? "fill"]) };
}

/** Record a Go Live. Going back through history only moves the cursor; anything else becomes
 *  the newest entry (or refreshes it when it is the same item as the newest). */
function recordHistory(t: LiveTarget, historyIndex: number | undefined) {
  const { history } = usePresent.getState();
  if (historyIndex !== undefined && history[historyIndex]?.target.itemId === t.itemId) {
    const next = history.slice();
    next[historyIndex] = { ...next[historyIndex], target: t, at: Date.now() };
    usePresent.setState({ history: next, historyCursor: historyIndex });
    return;
  }
  const entry: HistoryEntry = { id: uid(), target: t, at: Date.now() };
  const rest = history[0]?.target.itemId === t.itemId ? history.slice(1) : history;
  usePresent.setState({ history: [entry, ...rest].slice(0, HISTORY_LIMIT), historyCursor: 0 });
}

/** Visual effect into an item: the item's own setting, else its group's, else the app default. */
function resolveFx(target: LiveTarget): FxSettings {
  const ws = useWorkspace.getState();
  const svc = useService.getState().current;
  const entry = svc ? flattenItems(svc.data.items).find((f) => f.item.id === target.itemId) : undefined;
  if (!entry && svc) {
    // A media or scripture group live as one item.
    const g = svc.data.items.find((n): n is ScheduleGroup => n.type === "group" && n.id === target.itemId);
    if (g) {
      const fx = g.fx ?? ws.settings.itemTransition ?? { type: "cut", durationMs: 0 };
      // Pictures change with the group's effect; verses step like any multi-verse passage.
      return target.kind === "media" ? { ...fx, betweenSlides: true } : fx;
    }
  }
  return entry?.item.fx ?? entry?.group?.fx ?? ws.settings.itemTransition ?? { type: "cut", durationMs: 0 };
}

/** Resolve whether a timed transition breaker applies to this Go Live (BRK02, BRK04). */
function resolveTransition(target: LiveTarget, live: LiveState | null): { slide: RenderSlide; durationMs: number } | null {
  const ws = useWorkspace.getState();
  const lc = ws.layout();
  const svc = useService.getState().current;
  const liveItemId = live?.live?.itemId;
  if (liveItemId === target.itemId) return null; // stepping within an item never retriggers
  let assignment: { breakerId?: string; durationMs?: number } | null = null;
  if (svc) {
    const flat = flattenItems(svc.data.items);
    const entry = flat.find((f) => f.item.id === target.itemId);
    const liveEntry = flat.find((f) => f.item.id === liveItemId);
    const mediaGroup = entry ? undefined : svc.data.items.find((n): n is ScheduleGroup => n.type === "group" && n.id === target.itemId);
    if (mediaGroup?.transition?.enabled && liveEntry?.group?.id !== mediaGroup.id) assignment = mediaGroup.transition;
    else if (entry?.item.transition?.enabled) assignment = entry.item.transition;
    else if (entry?.group?.transition?.enabled && liveEntry?.group?.id !== entry.group.id) assignment = entry.group.transition;
    else if (ws.settings.sectionBoundaryTransitions && live?.live && (live.live.sectionId ?? live.live.itemId) !== target.sectionId)
      assignment = { breakerId: ws.settings.church.transitionBreakerId };
  }
  if (!assignment) return null;
  const breakerId = assignment.breakerId ?? ws.settings.church.transitionBreakerId;
  const b = lc.breaker(breakerId);
  if (!b) return null;
  const slide = breakerSlide(`transition-${breakerId}`, b.title, b.data, lc);
  if (!slide.ready) return null; // never show a broken breaker; commit directly instead
  const durationMs = assignment.durationMs ?? (b.data.mode === "timed" ? b.data.durationMs : ws.settings.church.transitionMs);
  return { slide, durationMs };
}

/** Configure the held logo used by Ctrl+L from the church profile. */
export async function syncLogo() {
  const ws = useWorkspace.getState();
  const lc = ws.layout();
  const id = ws.settings.church.logoBreakerId;
  const b = lc.breaker(id);
  if (b) await api.liveSetLogo(breakerSlide(`logo-${id}`, b.title, b.data, lc));
  else if (ws.settings.church.logoHash) {
    await api.liveSetLogo(
      breakerSlide(
        "logo-church",
        ws.settings.church.name,
        { mode: "held", durationMs: 0, logoHash: ws.settings.church.logoHash, logoScale: 45, background: { type: "color", color: "#000", fit: "fill", dim: 0, loop: false, muted: true } },
        lc,
      ),
    );
  } else await api.liveSetLogo(null);
}

/** A Preview/Live target for an item that is not staged in Main View (first slide). `sectionId`
 *  ties it to the section it belongs to, so no section-boundary breaker plays on the way in. */
export function targetForItem(item: ScheduleItem, sectionId?: string): LiveTarget | null {
  const entry = stagedEntry(item, null);
  if (!entry.slides.length) return null;
  return {
    itemId: item.id,
    serviceId: useService.getState().current?.id,
    sectionId: sectionId ?? item.id,
    title: item.title,
    kind: item.kind,
    sourceRevision: entry.revision,
    slides: entry.slides,
    index: 0,
  };
}

export function allSlides(staged: Staged | null) {
  return staged?.entries.flatMap((e) => e.slides) ?? [];
}

export type { ScheduleNode };
export { enterDownAt };

if (import.meta.env.DEV) (window as unknown as { __present: typeof usePresent }).__present = usePresent;

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
