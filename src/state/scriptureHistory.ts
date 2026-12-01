/* Scripture history: every passage sent Live, newest first, kept in the workspace so it survives
 * restarts. Shown under The Word in the library, ready to project or add to a service again. */
import { create } from "zustand";
import { api } from "@/lib/api";
import { formatReference, passageId, passageRanges } from "@/lib/bible";
import type { ScriptureSnapshot } from "@/lib/types";

export interface ScriptureHistoryEntry {
  /** Passage identity (translation, book, chapter, verses): a passage is listed once. */
  id: string;
  reference: string;
  snapshot: ScriptureSnapshot;
  /** Last time it went Live. */
  at: number;
  /** How many times it went Live. */
  count: number;
}

const KEY = "scripture-history";
const LIMIT = 200;

interface ScriptureHistoryStore {
  entries: ScriptureHistoryEntry[];
  loaded: boolean;
  load: () => Promise<void>;
  record: (snap: ScriptureSnapshot) => Promise<void>;
  remove: (id: string) => Promise<void>;
  clear: () => Promise<void>;
}

export const scriptureReference = (s: ScriptureSnapshot) =>
  `${formatReference(s.bookName, s.chapter, s.start, s.end, s.ranges)} (${s.attribution ?? s.translation.toUpperCase()})`;

let loading: Promise<void> | null = null;

export const useScriptureHistory = create<ScriptureHistoryStore>((set, get) => {
  const save = (entries: ScriptureHistoryEntry[]) => {
    set({ entries });
    return api.settingsSet(KEY, entries).catch(() => {});
  };
  return {
    entries: [],
    loaded: false,
    load: () => {
      if (get().loaded) return Promise.resolve();
      loading ??= api
        .settingsGet<ScriptureHistoryEntry[]>(KEY)
        .then((stored) => {
          // Keep anything recorded before the stored list arrived.
          const ids = new Set(get().entries.map((e) => e.id));
          const rest = Array.isArray(stored) ? stored.filter((e) => e && e.snapshot && !ids.has(e.id)) : [];
          set({ entries: [...get().entries, ...rest].slice(0, LIMIT), loaded: true });
        })
        .catch(() => set({ loaded: true }));
      return loading;
    },
    record: async (snap) => {
      await get().load();
      const id = passageId(snap.translation, snap.book, snap.chapter, passageRanges(snap));
      const prev = get().entries.find((e) => e.id === id);
      const entry: ScriptureHistoryEntry = { id, reference: scriptureReference(snap), snapshot: snap, at: Date.now(), count: (prev?.count ?? 0) + 1 };
      await save([entry, ...get().entries.filter((e) => e.id !== id)].slice(0, LIMIT));
    },
    remove: async (id) => {
      await get().load();
      await save(get().entries.filter((e) => e.id !== id));
    },
    clear: async () => {
      await save([]);
    },
  };
});

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
