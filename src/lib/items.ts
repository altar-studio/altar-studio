/* Schedule item factories and helpers. Adding a library resource captures a versioned snapshot (FR11). */
import { formatReference, mergeRanges } from "./bible";
import type {
  Asset,
  BreakerData,
  DeckData,
  FeedData,
  ItemKind,
  PresentationData,
  Resource,
  ScheduleGroup,
  ScheduleItem,
  ScheduleNode,
  ScriptureSnapshot,
  SongData,
} from "./types";
import { uid } from "./utils";

const clone = <T,>(v: T): T => structuredClone(v);

export function itemFromResource(r: Resource): ScheduleItem | null {
  const base = { type: "item" as const, id: uid(), title: r.title, sourceId: r.id, sourceRevision: r.revision };
  switch (r.kind) {
    case "song": {
      const d = r.data as SongData;
      return { ...base, kind: d.contentType === "hymn" ? "hymn" : "song", snapshot: clone(d) };
    }
    case "presentation": {
      const d = r.data as PresentationData;
      const kind: ItemKind = d.subtype === "prayer" ? "prayer" : d.subtype === "sermon" ? "sermon" : "slides";
      return { ...base, kind, snapshot: clone(d) };
    }
    case "breaker":
      return { ...base, kind: "breaker", snapshot: { title: r.title, data: clone(r.data as BreakerData) } };
    case "feed":
      return { ...base, kind: "feed", snapshot: { feedId: r.id, label: r.title, type: (r.data as FeedData).type } };
    case "deck":
      return { ...base, kind: "deck", snapshot: clone(r.data as DeckData) };
    default:
      return null;
  }
}

export function scriptureItem(snap: ScriptureSnapshot): ScheduleItem {
  const ref = formatReference(snap.bookName, snap.chapter, snap.start, snap.end, snap.ranges);
  return { type: "item", id: uid(), kind: "scripture", title: `${ref} (${snap.attribution ?? snap.translation.toUpperCase()})`, snapshot: snap };
}

/** "Announcement" for announcement slides (a slides item), else the kind's label. */
export function itemKindLabel(item: ScheduleItem): string {
  if (item.kind === "slides" && (item.snapshot as PresentationData | null)?.subtype === "announcement") return "Announcement";
  return KIND_LABEL[item.kind];
}

/** One passage from several scripture snapshots of the same chapter (a dragged range split into
 *  one item per verse); null when they span translations, books or chapters. */
export function mergeScriptureSnapshots(snaps: ScriptureSnapshot[]): ScriptureSnapshot | null {
  if (!snaps.length) return null;
  const a = snaps[0];
  if (!snaps.every((s) => s.translation === a.translation && s.book === a.book && s.chapter === a.chapter)) return null;
  const byVerse = new Map<number, { verse: number; text: string }>();
  for (const s of snaps) for (const v of s.verses) byVerse.set(v.verse, v);
  const verses = [...byVerse.values()].sort((x, y) => x.verse - y.verse);
  if (!verses.length) return null;
  const ranges = mergeRanges(verses.map((v) => [v.verse, v.verse] as [number, number]));
  return {
    ...a,
    start: ranges[0][0],
    end: ranges[ranges.length - 1][1],
    ranges: ranges.length > 1 ? ranges : undefined,
    verses,
  };
}

export function mediaItem(a: Asset): ScheduleItem {
  const kind = a.kind === "audio" ? "audio" : "media";
  return {
    type: "item",
    id: uid(),
    kind,
    title: a.name.replace(/\.[^.]+$/, ""),
    snapshot: { assetHash: a.hash, name: a.name, kind: a.kind, loop: a.kind === "video" ? false : false, fit: "fit", volume: 1 },
  };
}

export function noteItem(text = ""): ScheduleItem {
  return { type: "item", id: uid(), kind: "note", title: "Note", snapshot: { text }, notes: text };
}

export function newGroup(name: string, children: ScheduleItem[] = []): ScheduleGroup {
  return { type: "group", id: uid(), name, children };
}

/** Deep copy a node with fresh IDs (duplicate). */
export function duplicateNode(n: ScheduleNode): ScheduleNode {
  if (n.type === "group") return { ...clone(n), id: uid(), children: n.children.map((c) => ({ ...clone(c), id: uid() })) };
  return { ...clone(n), id: uid() };
}

export function findNode(items: ScheduleNode[], id: string): { node: ScheduleNode; parent: ScheduleGroup | null; index: number } | null {
  for (let i = 0; i < items.length; i++) {
    const n = items[i];
    if (n.id === id) return { node: n, parent: null, index: i };
    if (n.type === "group") {
      const ci = n.children.findIndex((c) => c.id === id);
      if (ci >= 0) return { node: n.children[ci], parent: n, index: ci };
    }
  }
  return null;
}

export function flattenItems(items: ScheduleNode[]): { item: ScheduleItem; group: ScheduleGroup | null }[] {
  const out: { item: ScheduleItem; group: ScheduleGroup | null }[] = [];
  for (const n of items) {
    if (n.type === "group") n.children.forEach((c) => out.push({ item: c, group: n }));
    else out.push({ item: n, group: null });
  }
  return out;
}

/** Cheap stable hash used as a content revision for gesture/stale checks (KEY02). */
export function contentHash(v: unknown): number {
  const s = JSON.stringify(v);
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export const KIND_LABEL: Record<ItemKind, string> = {
  song: "Song",
  hymn: "Hymn",
  scripture: "Scripture",
  prayer: "Prayer",
  sermon: "The Word",
  slides: "Slides",
  media: "Media",
  feed: "Camera",
  breaker: "Breaker",
  note: "Note",
  audio: "Audio cue",
  deck: "PowerPoint",
};
