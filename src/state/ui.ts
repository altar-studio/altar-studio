import { create } from "zustand";
import type { ResourceKind } from "@/lib/types";
import type { ImportTarget } from "@/lib/docparse";

export type Page = "present" | "library" | "services" | "settings";

/** Workspace cycle order (spec "Workspace cycle"). */
export const SECTIONS = [
  { id: "schedule", label: "Schedule" },
  { id: "scripture", label: "Scripture" },
  { id: "songs", label: "Songs & Hymns" },
  { id: "prayers", label: "Prayers" },
  { id: "word", label: "The Word" },
  { id: "media", label: "Media" },
  { id: "feeds", label: "Feeds" },
  { id: "presentations", label: "Presentations" },
  { id: "announcements", label: "Announcements" },
  { id: "themes", label: "Themes" },
  { id: "lowerthirds", label: "Lower Thirds" },
  { id: "breakers", label: "Breakers" },
] as const;

export type SectionId = (typeof SECTIONS)[number]["id"];

export interface EditorRequest {
  kind: ResourceKind | "scheduleItem";
  id?: string; // resource id; undefined → new
  subtype?: string;
  /** For editing an item snapshot inside the current service. */
  itemId?: string;
}

interface UIStore {
  page: Page;
  section: SectionId;
  resourceSection: Exclude<SectionId, "schedule">;
  editor: EditorRequest | null;
  shortcutsOpen: boolean;
  outputsOpen: boolean;
  importDocOpen: boolean;
  /** The format the document import starts on: the tab it was opened from (The Word or Prayer). */
  importDocTarget: ImportTarget;
  searchFocusNonce: number;
  /** Live item slides / stage display section open. When it is closed, Main View sends a
   *  slide Live on one click or one Enter instead of click-to-stage and Enter twice. */
  liveDetailsOpen: boolean;
  setLiveDetailsOpen: (v: boolean) => void;
  /** Asks the Live panel to show or hide the live item slides (`n` changes with every request). */
  liveDetailsRequest: { open: boolean; n: number };
  /** Staging on/off: shows or hides the live item slides, which switches Main View between
   *  click-to-stage with Enter twice and one click or Enter to go Live. */
  requestLiveDetails: (open: boolean) => void;
  setPage: (p: Page) => void;
  /** A Settings tab to open, consumed by the Settings page. */
  settingsTab: string | null;
  openSettings: (tab: string) => void;
  setSection: (s: SectionId) => void;
  cycleSection: (dir: 1 | -1, hidden: string[]) => void;
  openEditor: (r: EditorRequest | null) => void;
  setShortcutsOpen: (v: boolean) => void;
  setOutputsOpen: (v: boolean) => void;
  setImportDocOpen: (v: boolean, target?: ImportTarget) => void;
}

export const useUI = create<UIStore>((set, get) => ({
  page: "present",
  section: "schedule",
  resourceSection: "scripture",
  editor: null,
  shortcutsOpen: false,
  outputsOpen: false,
  importDocOpen: false,
  importDocTarget: "prayer",
  searchFocusNonce: 0,
  liveDetailsOpen: true,
  setLiveDetailsOpen: (liveDetailsOpen) => set({ liveDetailsOpen }),
  liveDetailsRequest: { open: true, n: 0 },
  requestLiveDetails: (open) => set((s) => ({ liveDetailsOpen: open, liveDetailsRequest: { open, n: s.liveDetailsRequest.n + 1 } })),
  setPage: (page) => set({ page }),
  settingsTab: null,
  openSettings: (settingsTab) => set({ page: "settings", settingsTab }),
  setSection: (section) =>
    set((s) => ({
      section,
      resourceSection: section === "schedule" ? s.resourceSection : section,
      searchFocusNonce: s.searchFocusNonce + 1,
    })),
  cycleSection: (dir, hidden) => {
    const visible = SECTIONS.filter((s) => !hidden.includes(s.id));
    const i = visible.findIndex((s) => s.id === get().section);
    const next = visible[(i + dir + visible.length) % visible.length];
    get().setSection(next.id);
  },
  openEditor: (editor) => set({ editor }),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setOutputsOpen: (outputsOpen) => set({ outputsOpen }),
  setImportDocOpen: (importDocOpen, target) => set(target ? { importDocOpen, importDocTarget: target } : { importDocOpen }),
}));

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
