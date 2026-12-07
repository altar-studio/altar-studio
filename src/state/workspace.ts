/* Workspace-wide caches: settings, themes, breakers, feeds, lower thirds, assets and Bible packs. */
import { create } from "zustand";
import { api, errorMessage, type WorkspaceInfo } from "@/lib/api";
import type {
  AppSettings,
  Asset,
  BiblePack,
  BreakerData,
  FeedData,
  LowerThirdData,
  Resource,
  ResourceKind,
  ThemeData,
} from "@/lib/types";
import { DEFAULT_SETTINGS, ltMotionOf } from "@/render/defaults";
import { canvasFor, type LayoutContext } from "@/render/layout";

type ResMap<T> = Record<string, Resource<T>>;

interface WorkspaceStore {
  ready: boolean;
  error?: string;
  info?: WorkspaceInfo;
  settings: AppSettings;
  themes: ResMap<ThemeData>;
  breakers: ResMap<BreakerData>;
  feeds: ResMap<FeedData>;
  lowerThirds: ResMap<LowerThirdData>;
  assets: Record<string, Asset>;
  bibles: BiblePack[];
  /** Bumped whenever anything that affects rendering changes. */
  renderVersion: number;
  init: () => Promise<void>;
  /** Output windows only need display settings — never the library. */
  initOutput: () => Promise<void>;
  reloadKind: (kind: ResourceKind) => Promise<void>;
  reloadAssets: () => Promise<void>;
  reloadBibles: () => Promise<void>;
  upsertAsset: (a: Asset) => void;
  updateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  layout: () => LayoutContext;
}

const kindKey: Partial<Record<ResourceKind, "themes" | "breakers" | "feeds" | "lowerThirds">> = {
  theme: "themes",
  breaker: "breakers",
  feed: "feeds",
  lowerthird: "lowerThirds",
};

let cachedLayout: { version: number; ctx: LayoutContext } | null = null;

export const useWorkspace = create<WorkspaceStore>((set, get) => ({
  ready: false,
  settings: DEFAULT_SETTINGS,
  themes: {},
  breakers: {},
  feeds: {},
  lowerThirds: {},
  assets: {},
  bibles: [],
  renderVersion: 0,

  init: async () => {
    try {
      const info = await api.workspaceInfo();
      const stored = await api.settingsGet<Partial<AppSettings>>("app");
      const settings: AppSettings = {
        ...DEFAULT_SETTINGS,
        ...(stored ?? {}),
        church: { ...DEFAULT_SETTINGS.church, ...(stored?.church ?? {}) },
        confidence: { ...DEFAULT_SETTINGS.confidence, ...(stored?.confidence ?? {}) },
      };
      set({ info, settings });
      await Promise.all([
        get().reloadKind("theme"),
        get().reloadKind("breaker"),
        get().reloadKind("feed"),
        get().reloadKind("lowerthird"),
        get().reloadAssets(),
        get().reloadBibles(),
      ]);
      set({ ready: true });
    } catch (e) {
      set({ error: errorMessage(e), ready: false });
    }
  },

  initOutput: async () => {
    const stored = await api.settingsGet<Partial<AppSettings>>("app").catch(() => null);
    set({ settings: { ...DEFAULT_SETTINGS, ...(stored ?? {}), confidence: { ...DEFAULT_SETTINGS.confidence, ...(stored?.confidence ?? {}) } } });
  },

  reloadKind: async (kind) => {
    const key = kindKey[kind];
    if (!key) return;
    const list = await api.libraryList({ kind, withData: true });
    const map: Record<string, Resource> = {};
    for (const r of list) map[r.id] = r;
    set((s) => ({ ...s, [key]: map, renderVersion: s.renderVersion + 1 }));
  },

  reloadAssets: async () => {
    const list = await api.assetList(undefined, true);
    const map: Record<string, Asset> = {};
    for (const a of list) map[a.hash] = a;
    set((s) => ({ assets: map, renderVersion: s.renderVersion + 1 }));
  },

  reloadBibles: async () => {
    const bibles = await api.bibleList();
    set({ bibles });
  },

  upsertAsset: (a) => set((s) => ({ assets: { ...s.assets, [a.hash]: a }, renderVersion: s.renderVersion + 1 })),

  updateSettings: async (patch) => {
    const settings = { ...get().settings, ...patch };
    set((s) => ({ settings, renderVersion: s.renderVersion + 1 }));
    await api.settingsSet("app", settings);
  },

  layout: () => {
    const s = get();
    if (cachedLayout && cachedLayout.version === s.renderVersion) return cachedLayout.ctx;
    const ctx: LayoutContext = {
      canvas: canvasFor(s.settings.aspect),
      theme: (id) => (id ? s.themes[id]?.data : undefined),
      defaults: s.settings.defaultThemes,
      asset: (hash) => (hash ? s.assets[hash] : undefined),
      feed: (id) => (id ? s.feeds[id]?.data : undefined),
      minFontSize: s.settings.minFontSize,
      breaker: (id) => (id && s.breakers[id] ? { title: s.breakers[id].title, data: s.breakers[id].data } : undefined),
      fonts: s.settings.fonts,
      ltMotion: ltMotionOf(s.settings),
      splitCameraFit: s.settings.splitCameraFit,
    };
    cachedLayout = { version: s.renderVersion, ctx };
    return ctx;
  },
}));
if (import.meta.env.DEV) (window as unknown as { __ws: typeof useWorkspace }).__ws = useWorkspace;

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
