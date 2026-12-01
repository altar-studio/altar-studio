/* Current service, schedule mutations, autosave and undo/redo (FR09–FR11, FR16, SCH01, SCH05, NFR01). */
import { create } from "zustand";
import { toast } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { duplicateNode, findNode, newGroup } from "@/lib/items";
import type { ScheduleGroup, ScheduleItem, ScheduleNode, Service, ServiceData } from "@/lib/types";
import { uid } from "@/lib/utils";

export type SaveStatus = "idle" | "saving" | "saved" | "failed";

interface ServiceStore {
  list: Service[];
  current: Service | null;
  saveStatus: SaveStatus;
  saveError?: string;
  undoStack: ServiceData[];
  redoStack: ServiceData[];
  selectedNodeId: string | null;

  loadList: () => Promise<void>;
  open: (id: string) => Promise<void>;
  create: (name: string, date?: string) => Promise<Service>;
  updateMeta: (patch: Partial<Pick<Service, "name" | "serviceDate" | "notes">>) => void;
  duplicate: (id: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  mutate: (fn: (d: ServiceData) => void, opts?: { skipUndo?: boolean }) => void;
  undo: () => void;
  redo: () => void;
  flush: () => Promise<void>;
  select: (id: string | null) => void;

  addNodes: (nodes: ScheduleNode[], opts?: { groupId?: string; index?: number }) => void;
  removeNode: (id: string) => void;
  updateItem: (id: string, patch: Partial<ScheduleItem>) => void;
  updateGroup: (id: string, patch: Partial<ScheduleGroup>) => void;
  moveNode: (id: string, dest: { groupId: string | null; index: number }) => void;
  duplicateNodeById: (id: string) => void;
  groupNodes: (ids: string[], name: string) => void;
  ungroup: (id: string) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saveChain: Promise<void> = Promise.resolve();

export const useService = create<ServiceStore>((set, get) => {
  const scheduleSave = () => {
    if (saveTimer) clearTimeout(saveTimer);
    set({ saveStatus: "saving" });
    // Persist within 2 s after editing pauses (NFR01).
    saveTimer = setTimeout(() => void get().flush(), 700);
  };

  return {
    list: [],
    current: null,
    saveStatus: "idle",
    undoStack: [],
    redoStack: [],
    selectedNodeId: null,

    loadList: async () => set({ list: await api.serviceList() }),

    open: async (id) => {
      await get().flush();
      const s = await api.serviceGet(id);
      if (!s.data || !Array.isArray(s.data.items)) s.data = { items: [] };
      set({ current: s, undoStack: [], redoStack: [], saveStatus: "saved", selectedNodeId: null });
      await api.settingsSet("lastServiceId", id);
    },

    create: async (name, date) => {
      await get().flush();
      const s = await api.serviceSave({ id: uid(), name, serviceDate: date ?? null, notes: "", data: { items: [] } });
      set({ current: s, undoStack: [], redoStack: [], saveStatus: "saved", selectedNodeId: null });
      await api.settingsSet("lastServiceId", s.id);
      await get().loadList();
      return s;
    },

    updateMeta: (patch) => {
      const cur = get().current;
      if (!cur) return;
      set({ current: { ...cur, ...patch } });
      scheduleSave();
    },

    duplicate: async (id) => {
      const s = await api.serviceGet(id);
      const data: ServiceData = { items: (s.data?.items ?? []).map(duplicateNode) };
      await api.serviceSave({ id: uid(), name: `${s.name} (copy)`, serviceDate: s.serviceDate, notes: s.notes, data });
      await get().loadList();
    },

    remove: async (id) => {
      await api.serviceDelete(id);
      if (get().current?.id === id) set({ current: null });
      await get().loadList();
    },

    mutate: (fn, opts) => {
      const cur = get().current;
      if (!cur) return;
      const before = structuredClone(cur.data);
      const next = structuredClone(cur.data);
      fn(next);
      set((s) => ({
        current: { ...cur, data: next },
        undoStack: opts?.skipUndo ? s.undoStack : [...s.undoStack.slice(-99), before],
        redoStack: opts?.skipUndo ? s.redoStack : [],
      }));
      scheduleSave();
    },

    // Undo/redo only change the prepared schedule; they never issue live commands (FR16).
    undo: () => {
      const { current, undoStack, redoStack } = get();
      if (!current || !undoStack.length) return;
      const prev = undoStack[undoStack.length - 1];
      set({ current: { ...current, data: prev }, undoStack: undoStack.slice(0, -1), redoStack: [...redoStack, current.data] });
      scheduleSave();
    },
    redo: () => {
      const { current, undoStack, redoStack } = get();
      if (!current || !redoStack.length) return;
      const next = redoStack[redoStack.length - 1];
      set({ current: { ...current, data: next }, redoStack: redoStack.slice(0, -1), undoStack: [...undoStack, current.data] });
      scheduleSave();
    },

    flush: async () => {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = undefined;
      } else if (get().saveStatus !== "saving") {
        return saveChain;
      }
      const cur = get().current;
      if (!cur) return;
      saveChain = saveChain.then(async () => {
        try {
          const saved = await api.serviceSave(cur);
          // Only mark saved if nothing changed meanwhile.
          if (get().current === cur) set({ saveStatus: "saved", saveError: undefined, current: { ...cur, revision: saved.revision } });
          else set((s) => ({ current: s.current ? { ...s.current, revision: saved.revision } : s.current }));
          set((s) => ({ list: s.list.some((x) => x.id === saved.id) ? s.list.map((x) => (x.id === saved.id ? { ...x, name: saved.name, serviceDate: saved.serviceDate, updatedAt: saved.updatedAt } : x)) : [saved, ...s.list] }));
        } catch (e) {
          set({ saveStatus: "failed", saveError: errorMessage(e) });
          toast.error("Save failed", { description: errorMessage(e) });
        }
      });
      return saveChain;
    },

    select: (id) => set({ selectedNodeId: id }),

    addNodes: (nodes, opts) =>
      get().mutate((d) => {
        if (opts?.groupId) {
          const g = d.items.find((n) => n.id === opts.groupId) as ScheduleGroup | undefined;
          if (g && g.type === "group") {
            const items = nodes.flatMap((n) => (n.type === "group" ? n.children : [n]));
            g.children.splice(opts.index ?? g.children.length, 0, ...items);
            return;
          }
        }
        d.items.splice(opts?.index ?? d.items.length, 0, ...nodes);
      }),

    removeNode: (id) =>
      get().mutate((d) => {
        const f = findNode(d.items, id);
        if (!f) return;
        if (f.parent) f.parent.children.splice(f.index, 1);
        else d.items.splice(f.index, 1);
      }),

    updateItem: (id, patch) =>
      get().mutate((d) => {
        const f = findNode(d.items, id);
        if (f && f.node.type === "item") Object.assign(f.node, patch);
      }),

    updateGroup: (id, patch) =>
      get().mutate(
        (d) => {
          const g = d.items.find((n) => n.id === id);
          if (g && g.type === "group") Object.assign(g, patch);
        },
        { skipUndo: Object.keys(patch).length === 1 && "collapsed" in patch },
      ),

    // Moving a group moves its children; IDs are preserved so selection survives reorder (SCH05).
    moveNode: (id, dest) =>
      get().mutate((d) => {
        const f = findNode(d.items, id);
        if (!f) return;
        const node = f.node;
        if (node.type === "group" && dest.groupId) return; // one grouping level
        const srcList: ScheduleNode[] = f.parent ? f.parent.children : d.items;
        srcList.splice(f.index, 1);
        if (dest.groupId) {
          const g = d.items.find((n) => n.id === dest.groupId) as ScheduleGroup | undefined;
          if (!g) return;
          g.children.splice(Math.min(dest.index, g.children.length), 0, node as ScheduleItem);
        } else {
          d.items.splice(Math.min(dest.index, d.items.length), 0, node);
        }
      }),

    duplicateNodeById: (id) =>
      get().mutate((d) => {
        const f = findNode(d.items, id);
        if (!f) return;
        const copy = duplicateNode(f.node);
        if (f.parent) f.parent.children.splice(f.index + 1, 0, copy as ScheduleItem);
        else d.items.splice(f.index + 1, 0, copy);
      }),

    groupNodes: (ids, name) =>
      get().mutate((d) => {
        const items: ScheduleItem[] = [];
        let insertAt = -1;
        for (const id of ids) {
          const f = findNode(d.items, id);
          if (!f || f.node.type !== "item") continue;
          if (!f.parent && (insertAt < 0 || f.index < insertAt)) insertAt = f.index;
        }
        for (const id of ids) {
          const f = findNode(d.items, id);
          if (!f || f.node.type !== "item") continue;
          items.push(f.node);
          if (f.parent) f.parent.children.splice(f.index, 1);
          else d.items.splice(f.index, 1);
        }
        if (!items.length) return;
        d.items.splice(Math.max(0, Math.min(insertAt < 0 ? d.items.length : insertAt, d.items.length)), 0, newGroup(name, items));
      }),

    // Ungrouping keeps the children at the former group position (SCH05).
    ungroup: (id) =>
      get().mutate((d) => {
        const i = d.items.findIndex((n) => n.id === id);
        const g = d.items[i];
        if (!g || g.type !== "group") return;
        d.items.splice(i, 1, ...g.children);
      }),
  };
});

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
