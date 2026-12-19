/* Typed bindings to the Rust core. When running in a plain browser (UI development without
 * Tauri), calls are routed to an in-memory mock backend so the interface can still be explored. */
import { invoke as tauriInvoke, convertFileSrc, isTauri } from "@tauri-apps/api/core";
import { emit as tauriEmit, listen as tauriListen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  Asset,
  BiblePack,
  Frame,
  GraphicsInfo,
  GraphicsMode,
  LiveState,
  LiveTarget,
  MonitorInfo,
  OutputMode,
  OverlayCue,
  RenderSlide,
  Resource,
  ResourceKind,
  Service,
  VerseRow,
} from "./types";

export const inTauri = isTauri();

let mock: typeof import("./mock-backend") | null = null;
async function getMock() {
  if (!mock) mock = await import("./mock-backend");
  return mock;
}

export async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (inTauri) return tauriInvoke<T>(cmd, args);
  const m = await getMock();
  return m.mockInvoke<T>(cmd, args ?? {});
}

export async function listen<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  if (inTauri) return tauriListen<T>(event, (e) => cb(e.payload));
  const m = await getMock();
  return m.mockListen<T>(event, cb);
}

/** Tell every window (the control window telling the outputs, for example). */
export async function emitEvent(event: string, payload: unknown): Promise<void> {
  if (inTauri) return tauriEmit(event, payload);
  const m = await getMock();
  m.mockEmit(event, payload);
}

export function assetUrl(path: string | undefined): string | undefined {
  if (!path) return undefined;
  if (!inTauri) return path.startsWith("data:") || path.startsWith("blob:") || path.startsWith("/") ? path : undefined;
  return convertFileSrc(path);
}

export function errorMessage(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

/* ---------------- Workspace ---------------- */
export interface WorkspaceInfo {
  path: string;
  defaultPath: string;
  firstRun: boolean;
  version: string;
}
export const api = {
  workspaceInfo: () => invoke<WorkspaceInfo>("workspace_info"),
  workspaceOpen: (path: string) => invoke<void>("workspace_open", { path }),
  workspaceReveal: () => invoke<void>("workspace_reveal"),

  /* Library */
  libraryList: <T = unknown>(opts: { kind?: ResourceKind; query?: string; includeArchived?: boolean; withData?: boolean; limit?: number }) =>
    invoke<Resource<T>[]>("library_list", opts),
  libraryGet: <T = unknown>(id: string) => invoke<Resource<T>>("library_get", { id }),
  libraryGetMany: <T = unknown>(ids: string[]) => invoke<Resource<T>[]>("library_get_many", { ids }),
  librarySave: <T = unknown>(resource: Partial<Resource<T>> & { id: string; kind: ResourceKind; title: string }, expectedRevision?: number) =>
    invoke<Resource<T>>("library_save", { resource, expectedRevision }),
  librarySaveBatch: (resources: Partial<Resource>[]) => invoke<Resource[]>("library_save_batch", { resources }),
  libraryDelete: (ids: string[], permanent = false) => invoke<void>("library_delete", { ids, permanent }),
  libraryRestore: (id: string) => invoke<void>("library_restore", { id }),
  libraryCounts: () => invoke<Record<string, number>>("library_counts"),

  /* Services */
  serviceList: () => invoke<Service[]>("service_list"),
  serviceGet: (id: string) => invoke<Service>("service_get", { id }),
  serviceSave: (service: Partial<Service> & { id: string; name: string }) => invoke<Service>("service_save", { service }),
  serviceDelete: (id: string) => invoke<void>("service_delete", { id }),

  /* Settings */
  settingsGet: <T>(key: string) => invoke<T | null>("settings_get", { key }),
  settingsSet: (key: string, value: unknown) => invoke<void>("settings_set", { key, value }),
  historyList: (limit?: number) =>
    invoke<{ id: number; at: number; serviceId?: string; command: string; sceneRevision: number; result: string }[]>("history_list", { limit }),

  /* Assets */
  assetImport: (paths: string[]) =>
    invoke<{ ok: boolean; path: string; asset?: Asset; error?: string }[]>("asset_import", { paths }),
  assetImportBytes: async (name: string, bytes: Uint8Array) => {
    if (!inTauri) {
      const m = await getMock();
      return m.mockImportBytes(name, bytes);
    }
    // Header values must be ASCII; the display name can be corrected afterwards with assetUpdate.
    const safe = name.replace(/[^\x20-\x7E]/g, "_");
    const asset = await tauriInvoke<Asset>("asset_import_bytes", bytes, { headers: { "x-name": safe } });
    if (safe !== name) await tauriInvoke("asset_update", { hash: asset.hash, name });
    return { ...asset, name };
  },
  /** A photo's subject as a mask (0..255 per pixel at the image's size): Apple Vision, macOS 14+.
   *  `bytes` is the encoded image (PNG/JPEG), already upright. */
  subjectMask: async (bytes: Uint8Array): Promise<{ width: number; height: number; mask: Uint8Array }> => {
    if (!inTauri) throw new Error("Cutting a subject out of a photo needs the desktop app on a Mac");
    const buf = await tauriInvoke<ArrayBuffer>("image_subject_mask", bytes);
    const v = new DataView(buf);
    return { width: v.getUint32(0, true), height: v.getUint32(4, true), mask: new Uint8Array(buf, 8) };
  },
  /** Save an exported lower-third pack (.altarlt) to a path from the save dialog (desktop only). */
  writePackFile: (path: string, bytes: Uint8Array) => tauriInvoke<void>("write_pack_file", bytes, { headers: { "x-path": encodeURIComponent(path) } }),
  assetList: (kind?: string, includeArchived = false) => invoke<Asset[]>("asset_list", { kind, includeArchived }),
  assetGet: (hash: string) => invoke<Asset | null>("asset_get", { hash }),
  assetUpdate: (hash: string, patch: { name?: string; meta?: Record<string, unknown> }) => invoke<void>("asset_update", { hash, ...patch }),
  assetArchive: (hash: string, archived: boolean) => invoke<void>("asset_archive", { hash, archived }),
  /** Deletes media and its files from the workspace. */
  assetDelete: (hashes: string[]) => invoke<void>("asset_delete", { hashes }),
  /** Points everything that used `old` at `new`, then deletes `old`. */
  assetReplace: (old: string, next: string) => invoke<void>("asset_replace", { old, new: next }),
  assetCheck: (hashes: string[]) => invoke<string[]>("asset_check", { hashes }),
  readTextFile: (path: string) => invoke<string>("read_text_file", { path }),
  readBinaryFile: async (path: string) => new Uint8Array(await invoke<ArrayBuffer>("read_binary_file", { path })),

  /* Bible */
  bibleInstall: (path: string) => invoke<BiblePack>("bible_install", { path }),
  bibleInstallJson: (json: string) => invoke<BiblePack>("bible_install_json", { json }),
  bibleList: () => invoke<BiblePack[]>("bible_list"),
  bibleRemove: (id: string) => invoke<void>("bible_remove", { id }),
  biblePassage: (translation: string, book: string, chapter: number, start: number, end: number) =>
    invoke<VerseRow[]>("bible_passage", { translation, book, chapter, start, end }),
  bibleSearch: (translation: string, query: string, limit = 100) => invoke<VerseRow[]>("bible_search", { translation, query, limit }),

  /* Backups */
  backupCreate: () => invoke<string>("backup_create"),
  backupList: () => invoke<{ name: string; size: number; modified: number; kind: string }[]>("backup_list"),
  backupRestore: (name: string) => invoke<void>("backup_restore", { name }),

  /* Packages and documents */
  packageExport: (path: string, manifest: unknown, service: unknown, resources: unknown[], assetHashes: string[]) =>
    invoke<{ size: number; entries: number }>("package_export", { path, manifest, service, resources, assetHashes }),
  packageInspect: (path: string) => invoke<PackageInspect>("package_inspect", { path }),
  packageImport: (path: string) => invoke<PackageInspect>("package_import", { path }),
  themeKitInspect: (path: string) => invoke<ThemeKitInspect>("theme_kit_inspect", { path }),
  themeKitImport: (path: string) => invoke<ThemeKitImport>("theme_kit_import", { path }),
  /** Save a dropped kit (a web drop carries no path) where the importer can read it; returns its path. */
  themeKitStage: async (file: File) => {
    if (!inTauri) return (await getMock()).mockStageFile(file);
    return tauriInvoke<string>("theme_kit_stage", new Uint8Array(await file.arrayBuffer()));
  },
  /** Remove a dropped kit saved by themeKitStage. */
  themeKitUnstage: (path: string) => invoke<void>("theme_kit_unstage", { path }),
  themeKitExport: (path: string, kit: ThemeKitExport) => invoke<ThemeKitExportResult>("theme_kit_export", { path, kit }),
  /** The kit's lower-third pack (.altarlt bytes), verified against the kit's manifest. */
  themeKitLowerThirds: async (path: string) => new Uint8Array(await invoke<ArrayBuffer>("theme_kit_lower_thirds", { path })),
  /** keepEmpty adds "empty" blocks for blank paragraphs (stanza breaks in lyrics). */
  docxExtract: (path: string, keepEmpty = false) => invoke<DocBlock[]>("docx_extract", { path, keepEmpty }),
  pptxImport: (path: string) => invoke<PptxImport>("pptx_import", { path }),

  /* Live coordinator */
  liveState: () => invoke<LiveState>("live_state"),
  liveFrame: () => invoke<Frame>("live_frame"),
  livePreview: (target: LiveTarget | null) => invoke<number>("live_preview", { target }),
  /** `autopilot`: the id of the Autopilot request this carries out (its own rules apply then). */
  liveGo: (commandId: string, target: LiveTarget, transition?: { slide: RenderSlide; durationMs: number } | null, autopilot?: string) =>
    invoke<number>("live_go", { commandId, target, transition: transition ?? null, autopilot: autopilot ?? null }),
  liveStep: (commandId: string, delta: number) =>
    invoke<{ moved: boolean; revision: number; boundary?: "start" | "end"; reason?: string }>("live_step", { commandId, delta }),
  liveGoto: (commandId: string, itemId: string, index: number) => invoke<number>("live_goto", { commandId, itemId, index }),
  liveMode: (mode: OutputMode) => invoke<number>("live_mode", { mode }),
  liveClearText: (on: boolean) => invoke<number>("live_clear_text", { on }),
  liveSetLogo: (slide: RenderSlide | null) => invoke<void>("live_set_logo", { slide }),
  liveTransition: (action: "skip" | "stop") => invoke<number>("live_transition", { action }),
  liveOverlay: (action: "show" | "hide" | "update" | "retrigger" | "hideAll" | "reorder", cue?: Partial<OverlayCue> | { order: string[] }) =>
    invoke<number>("live_overlay", { action, cue: cue ?? null }),
  liveHideOverlays: (on: boolean) => invoke<number>("live_hide_overlays", { on }),
  liveMedia: (action: "play" | "pause" | "stop" | "restart" | "volume" | "mute", value?: number) =>
    invoke<void>("live_media", { action, value }),
  liveCountdown: (seconds: number | null) => invoke<void>("live_countdown", { seconds }),
  liveStageMessage: (message: string | null) => invoke<void>("live_stage_message", { message }),
  liveClear: () => invoke<number>("live_clear"),
  outputAck: (role: string, session: string, revision: number) => invoke<void>("output_ack", { role, session, revision }),

  /* Displays */
  monitorsList: () => invoke<MonitorInfo[]>("monitors_list"),
  outputOpen: (role: "audience" | "confidence", monitorKey: string) => invoke<void>("output_open", { role, monitorKey }),
  outputClose: (role: "audience" | "confidence") => invoke<void>("output_close", { role }),
  outputIdentify: (seconds?: number) => invoke<void>("output_identify", { seconds }),
  graphicsGet: () => invoke<GraphicsInfo>("graphics_get"),
  graphicsSet: (mode: GraphicsMode) => invoke<void>("graphics_set", { mode }),

  /* Listening: offline speech-to-text for spoken scripture references */
  speechModels: () => invoke<SpeechModel[]>("speech_models"),
  speechModelDownload: (id: string) => invoke<SpeechModel[]>("speech_model_download", { id }),
  speechModelCancel: () => invoke<void>("speech_model_cancel"),
  speechModelInstall: (path: string) => invoke<SpeechModel[]>("speech_model_install", { path }),
  speechModelRemove: (id: string) => invoke<SpeechModel[]>("speech_model_remove", { id }),
  speechDevices: () => invoke<InputDevice[]>("speech_devices"),
  speechStatus: () => invoke<SpeechStatus>("speech_status"),
  /** `device` null: the system default input. */
  speechStart: (model: string, device: string | null) => invoke<SpeechStatus>("speech_start", { model, device }),
  speechStop: () => invoke<void>("speech_stop"),
  /** The system's microphone privacy settings (macOS, Windows). */
  speechOpenPrivacy: () => invoke<void>("speech_open_privacy"),

  /* Autopilot: the separate app that follows the service (state/autopilot.ts) */
  autopilotStatus: () => invoke<AutopilotStatus>("autopilot_status"),
  /** `model` and `device` are Listen's choices, offered to Autopilot when it starts. */
  autopilotSet: (types: AutopilotTypes, model: string | null, device: string | null) => invoke<AutopilotStatus>("autopilot_set", { types, model, device }),
  autopilotPause: (paused: boolean) => invoke<AutopilotStatus>("autopilot_pause", { paused }),
  autopilotShow: () => invoke<void>("autopilot_show"),
  autopilotRestart: () => invoke<AutopilotStatus>("autopilot_restart"),
  /** Where Autopilot runs: on another computer on the network (true) or on this one. */
  autopilotNetwork: (enabled: boolean) => invoke<AutopilotStatus>("autopilot_network", { enabled }),
  autopilotPairStart: () => invoke<AutopilotStatus>("autopilot_pair_start"),
  autopilotPairCancel: () => invoke<AutopilotStatus>("autopilot_pair_cancel"),
  autopilotUnpair: (deviceId: string) => invoke<AutopilotStatus>("autopilot_unpair", { deviceId }),
  /* MCP server: lets an AI assistant prepare material (never Live) */
  mcpStatus: () => invoke<McpStatus>("mcp_status"),
  mcpSet: (enabled: boolean) => invoke<McpStatus>("mcp_set", { enabled }),
  mcpNewToken: () => invoke<McpStatus>("mcp_new_token"),
  /** An Autopilot request finished without going Live: in Preview, or not done (`refusal`). */
  autopilotRequestDone: (requestId: string, previewed: boolean, refusal?: string) =>
    invoke<void>("autopilot_request_done", { requestId, previewed, refusal: refusal ?? null }),
  autopilotPlanned: (itemId: string, scriptures: PlannedScripture[]) => invoke<void>("autopilot_planned", { itemId, scriptures }),
  /** Let a kind move Live in Auto without a track record (or take that back). */
  autopilotAllow: (kind: AutopilotKind, allowed: boolean) => invoke<AutopilotStatus>("autopilot_allow", { kind, allowed }),
  /** Start a kind's track record again. */
  autopilotTrackReset: (kind: AutopilotKind) => invoke<AutopilotStatus>("autopilot_track_reset", { kind }),
  /* Camera decoder service and the Altar Companion phone app */
  companionState: () => invoke<CompanionState>("companion_state"),
  companionPairStart: () => invoke<CompanionState>("companion_pair_start"),
  companionPairCancel: () => invoke<void>("companion_pair_cancel"),
  companionPairDecide: (requestId: string, approve: boolean) => invoke<void>("companion_pair_decide", { requestId, approve }),
  companionRename: (deviceId: string, name: string) => invoke<void>("companion_rename", { deviceId, name }),
  companionRemove: (deviceId: string) => invoke<void>("companion_remove", { deviceId }),
  companionTally: (deviceId: string, tally: "live" | "preview" | "off") => invoke<void>("companion_tally", { deviceId, tally }),
  companionConfigure: (deviceId: string, settings: CompanionSettings) => invoke<void>("companion_configure", { deviceId, settings }),
  decoderPlay: (source: DecoderSource, offer: RTCSessionDescriptionInit) => invoke<{ sessionId: string; answer: RTCSessionDescriptionInit }>("decoder_play", { source, offer }),
  decoderClose: (sessionId: string) => invoke<void>("decoder_close", { sessionId }),
  decoderSources: () => invoke<DecoderSourceStatus[]>("decoder_sources"),
};

/** A passage: book (pack id, "JHN"), chapter and inclusive verse ranges. */
export interface AutopilotPassage {
  book: string;
  chapter: number;
  verses: [number, number][];
}

export interface PlannedScripture {
  passage: AutopilotPassage;
  text: string;
}

/** `autopilot:request`: what Autopilot asks the control window to lay out and send Live (or to Preview). */
export type AutopilotRequest =
  | { kind: "open"; requestId: string; passage: AutopilotPassage; fromVerse: number | null; live: boolean }
  | { kind: "slide"; requestId: string; itemId: string; index: number; live: boolean };

/** `autopilot:following`: the slide and line Autopilot hears in the live item (null: not following). */
export interface AutopilotFollowing {
  itemId: string;
  slide: number;
  line: number | null;
}

/* ---------------- Autopilot ---------------- */
export type AutopilotMode = "off" | "suggest" | "auto";
/** The mode per resource type Autopilot can follow. */
export interface AutopilotTypes {
  word: AutopilotMode;
  songs: AutopilotMode;
}

export interface AutopilotStatus {
  phase: "off" | "starting" | "waiting" | "connected" | "disconnected" | "stopped" | "notInstalled" | "error";
  types: AutopilotTypes;
  paused: boolean;
  message?: string | null;
  /** The computer Autopilot runs on, while connected. */
  peer?: { host: string; version: string; local: boolean; deviceId?: string | null } | null;
  /** How Autopilot's suggestions went in this service. */
  stats?: { suggestions: number; taken: number; other: number; expired: number; missed: number; moves: number; refused: number; takeMs: number } | null;
  listening?: {
    state: "off" | "loading" | "listening" | "error";
    model?: string | null;
    input?: string | null;
    message?: string | null;
    silent: boolean;
    /** Autopilot is recording the service (with the church's permission). */
    recording?: boolean;
    /** The computer is too slow for the Accurate speech model, so a smaller one is used (or it may lag). */
    warning?: string | null;
  } | null;
  downloadUrl: string;
  /** Autopilot runs on another computer on the network. */
  remote: boolean;
  network?: AutopilotNetwork | null;
  /** Each kind's track record: whether it has earned moving Live in Auto (Phase 4). */
  track?: Record<AutopilotKind, AutopilotKindTrack> | null;
  /** The kinds Autopilot may move Live itself now (Auto mode and earned). */
  auto?: Record<AutopilotKind, boolean> | null;
}

export type AutopilotKind = "hymns" | "songs" | "word";

export interface AutopilotKindTrack {
  earned: boolean;
  /** The operator lets it move Live without a record. */
  allowed: boolean;
  /** Recent outcomes, how many were right, and how many are needed to earn Auto. */
  outcomes: number;
  right: number;
  need: number;
}

export interface McpStatus {
  enabled: boolean;
  running: boolean;
  port: number;
  url: string;
  token: string;
  error?: string | null;
  /** This program, for assistants that start a program (Claude Desktop). */
  exe: string;
}

/** Network mode: how Autopilot on another computer finds and trusts this one. */
export interface AutopilotNetwork {
  listening: boolean;
  port?: number | null;
  /** This computer's name, as Autopilot lists it. */
  name: string;
  addresses: string[];
  /** Announced on the network, so Autopilot finds it without an address. */
  discoverable: boolean;
  pairing?: { code: string; expiresAt: number } | null;
  paired: { deviceId: string; name: string; pairedAt: number; lastSeen?: number | null; connected: boolean }[];
  message?: string | null;
}

/* ---------------- Camera decoder and phone companion ---------------- */
export type DecoderSource = { kind: "phone"; device_id: string } | { kind: "rtsp"; url: string };

export interface DecoderSourceStatus {
  /** `phone:<device id>` or `rtsp:<url>` */
  key: string;
  state: "connecting" | "live" | "offline" | "error";
  detail?: string;
}

export interface CompanionDevice {
  id: string;
  name: string;
  platform: string;
  model: string;
  pairedAt: number;
  connected: boolean;
  /** What the phone last reported: battery, temperature, lens, resolution… */
  info?: { battery?: number; charging?: boolean; thermal?: string; width?: number; height?: number; fps?: number; lens?: string; [k: string]: unknown } | null;
}

export interface CompanionState {
  service: "stopped" | "starting" | "running" | "restarting" | "missing";
  error?: string | null;
  lanPort?: number | null;
  addresses: string[];
  invite?: { uri: string; qrSvg: string; expiresAtMs: number } | null;
  requests: { requestId: string; deviceId: string; name: string; platform: string; model: string }[];
  devices: CompanionDevice[];
}

/** Settings Studio asks a phone to use; the phone applies what its camera supports. */
export interface CompanionSettings {
  height?: number;
  fps?: number;
  lens?: "back" | "front" | "wide" | "tele";
  torch?: boolean;
  bitrateKbps?: number;
}

/* ---------------- Listening ---------------- */
export interface SpeechModel {
  id: string;
  name: string;
  description: string;
  downloadMb: number;
  installed: boolean;
  /** The release archive, for installing on a computer without internet. */
  url: string;
}

export interface InputDevice {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface SpeechStatus {
  /** Increments on every start; events from older sessions are stale. */
  session: number;
  state: "off" | "loading" | "listening" | "error";
  model?: string | null;
  device?: string | null;
  /** The name of the input in use while listening (the system default's when `device` is null). */
  input?: string | null;
  message?: string | null;
}

/** `speech:transcript` — partial text repeats the utterance id until `final`. */
export interface SpeechTranscript {
  session: number;
  utterance: number;
  text: string;
  final: boolean;
}

export interface SpeechDownload {
  id: string;
  received: number;
  total: number;
}

export interface DocBlock {
  kind: "heading" | "paragraph" | "list" | "table" | "empty";
  level: number;
  text: string;
  locator: string;
  style?: string;
}

export interface PackageInspect {
  manifest: Record<string, unknown>;
  service: Service;
  resources: Resource[];
  assets: { hash: string; name: string; present: boolean }[];
  warnings: string[];
}

/** A theme kit (.altartheme) as the importer read it; nothing is written yet. */
export interface ThemeKitInspect {
  manifest: { id: string; name: string; version: string; author?: string; description?: string; license?: string; [k: string]: unknown };
  kit: {
    /** Theme ids by part. */
    defaults?: Partial<Record<"song" | "scripture" | "presentation" | "announcement", string>>;
    /** Breaker ids by role: logo, welcome, stand, offering, countdown, moment. */
    breakers?: Record<string, string>;
  };
  resources: Resource[];
  assets: { hash: string; name: string; present: boolean }[];
  credits: { file?: string; photographer?: string; photographerUrl?: string; photoUrl?: string; source?: string; changes?: string }[];
  hasLowerThirds: boolean;
  sample: string | null;
  /** The kit's first preview picture, as a data URL. */
  preview: string | null;
  installedVersion: string | null;
  installedIds: string[];
  warnings: string[];
}

export interface ThemeKitImport extends ThemeKitInspect {
  added: number;
  updated: number;
  sampleServiceId: string | null;
  sampleAdded: boolean;
}

/** Export kit: the kit assembled from library items; the desktop writes and checks the file. */
export interface ThemeKitExport {
  manifest: Record<string, unknown>;
  kit: { defaults: Record<string, string>; breakers: Record<string, string> };
  resources: unknown[];
  sample: unknown | null;
  /** The kit's .altarlt, base64. */
  lowerThirds: string | null;
  assetHashes: string[];
  previewHash: string | null;
}

export interface ThemeKitExportResult {
  size: number;
  entries: number;
  assets: number;
  /** Photos carried with their credit. */
  credited: number;
  missingAssets: string[];
}

export interface PptxImport {
  sourceHash: string;
  filename: string;
  width: number;
  height: number;
  slides: import("./types").DeckSlide[];
  fonts: string[];
  warnings: string[];
}

/* ---------------- Native dialogs ---------------- */
export async function pickFiles(opts: { title?: string; multiple?: boolean; filters?: { name: string; extensions: string[] }[]; directory?: boolean }) {
  if (!inTauri) {
    const m = await getMock();
    return m.mockPickFiles(opts);
  }
  const { open } = await import("@tauri-apps/plugin-dialog");
  const res = await open({ title: opts.title, multiple: opts.multiple ?? false, filters: opts.filters, directory: opts.directory });
  if (!res) return [];
  return Array.isArray(res) ? res : [res];
}

export async function pickSavePath(opts: { title?: string; defaultPath?: string; filters?: { name: string; extensions: string[] }[] }) {
  if (!inTauri) return null;
  const { save } = await import("@tauri-apps/plugin-dialog");
  return save({ title: opts.title, defaultPath: opts.defaultPath, filters: opts.filters });
}

export async function confirmDialog(message: string, title = "Altar Studio"): Promise<boolean> {
  if (!inTauri) return window.confirm(message);
  const { confirm } = await import("@tauri-apps/plugin-dialog");
  return confirm(message, { title, kind: "warning" });
}
