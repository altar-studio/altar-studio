import { create } from "zustand";
import type { ResourceKind } from "@/lib/types";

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
  searchFocusNonce: number;
  /** Live item slides / stage display section open. When it is closed, Main View sends a
   *  slide Live on one click or one Enter instead of click-to-stage and Enter twice. */
  liveDetailsOpen: boolean;
  setLiveDetailsOpen: (v: boolean) => void;
  /** Bumped to ask the Live panel to open the live item slides. */
  liveDetailsRequest: number;
  openLiveDetails: () => void;
  setPage: (p: Page) => void;
  /** A Settings tab to open, consumed by the Settings page. */
  settingsTab: string | null;
  openSettings: (tab: string) => void;
  setSection: (s: SectionId) => void;
  cycleSection: (dir: 1 | -1, hidden: string[]) => void;
  openEditor: (r: EditorRequest | null) => void;
  setShortcutsOpen: (v: boolean) => void;
  setOutputsOpen: (v: boolean) => void;
  setImportDocOpen: (v: boolean) => void;
}

export const useUI = create<UIStore>((set, get) => ({
  page: "present",
  section: "schedule",
  resourceSection: "scripture",
  editor: null,
  shortcutsOpen: false,
  outputsOpen: false,
  importDocOpen: false,
  searchFocusNonce: 0,
  liveDetailsOpen: true,
  setLiveDetailsOpen: (liveDetailsOpen) => set({ liveDetailsOpen }),
  liveDetailsRequest: 0,
  openLiveDetails: () => set((s) => ({ liveDetailsRequest: s.liveDetailsRequest + 1 })),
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
  setImportDocOpen: (importDocOpen) => set({ importDocOpen }),
}));
