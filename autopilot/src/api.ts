/* Autopilot's commands and events (src-tauri/src/lib.rs, link.rs, listen.rs). */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type TypeMode = "off" | "suggest" | "auto";
export interface Types {
  word: TypeMode;
  songs: TypeMode;
}

/** The kinds Autopilot may move Live itself now (Phase 4): Auto mode, and a track record earned
 *  on Altar Studio's computer (or the operator's say-so). */
export interface AutoKinds {
  hymns: boolean;
  songs: boolean;
  word: boolean;
}

export interface LiveInfo {
  revision: number;
  itemId: string | null;
  kind: string | null;
  title: string | null;
  index: number;
  count: number;
  output: "content" | "black" | "logo";
  clearText: boolean;
  transition: boolean;
  /** While scripture opened from The Word is live: the Word item and slide it left. */
  word: { itemId: string; index: number } | null;
}

export interface SlideText {
  label: string;
  section: string | null;
  text: string;
  /** Scripture slides: the verse shown. */
  verse: number | null;
}

export interface ItemText {
  itemId: string;
  kind: string;
  title: string;
  sourceRevision: number;
  slides: SlideText[];
}

export interface View {
  link: "standalone" | "connecting" | "connected" | "disconnected" | "refused";
  message: string | null;
  studioVersion: string | null;
  types: Types;
  paused: boolean;
  /** Kinds Autopilot may move Live itself now. */
  auto: AutoKinds;
  live: LiveInfo | null;
  item: ItemText | null;
  holdUntil: number | null;
  lastResult: { id: string; accepted: boolean; message: string; at: number } | null;
  /** The scriptures planned in the live Word item. */
  planned: { itemId: string; scriptures: { passage: { book: string; chapter: number; verses: [number, number][] }; text: string }[] } | null;
  model: string;
  device: string | null;
  version: string;
  /** Network mode (started on its own): paired and discovered Altar Studios. */
  network: NetworkView | null;
  studioName: string | null;
  /** Also spot the live song's lines as they are sung (saved on this computer). */
  lyricSpotting: boolean;
  /** The speech model chosen: "auto" (for this computer) or a model id; `model` is the one in use. */
  modelChoice: string;
  /** This computer is too slow for the chosen (or the Accurate) model. */
  modelWarning: string | null;
  /** This computer could run the Accurate model, which is not downloaded. */
  modelHint: string | null;
  /** "Apple M2 Pro · 32 GB" */
  machine: string;
  /** The service being recorded. */
  recording: RecordingView | null;
}

export interface RecordingView {
  id: string;
  /** ms since the epoch */
  started: number;
  bytes: number;
}

export interface RecordingSummary {
  id: string;
  started: number | null;
  durationMs: number | null;
  bytes: number;
  /** Models it was transcribed with again. */
  transcribed: string[];
  titles: string[];
  recording: boolean;
}

export interface RecordingData {
  id: string;
  meta: Record<string, unknown> | null;
  events: string;
  transcripts: Record<string, string>;
}

export interface SavedStudio {
  studioId: string;
  name: string;
  address: string;
  port: number;
  lastConnected: number | null;
}

export interface FoundStudio {
  studioId: string;
  name: string;
  address: string;
  port: number;
  version: string | null;
}

export interface NetworkView {
  deviceName: string;
  studios: SavedStudio[];
  found: FoundStudio[];
  /** The paired Altar Studio Autopilot stays connected to. */
  target: string | null;
}

export interface SpeechStatus {
  session: number;
  state: "off" | "loading" | "listening" | "error";
  model: string | null;
  device: string | null;
  input: string | null;
  message: string | null;
}

export interface Transcript {
  session: number;
  utterance: number;
  text: string;
  final: boolean;
}

/** A line of the live song the lyric spotter heard sung (`song` is its item id). */
export interface LyricHit {
  session: number;
  song: string;
  text: string;
}

export interface SpeechModel {
  id: string;
  name: string;
  description: string;
  downloadMb: number;
  installed: boolean;
}

export interface InputDevice {
  id: string;
  name: string;
  isDefault: boolean;
}

export const api = {
  view: () => invoke<View>("view"),
  step: () => invoke<void>("step"),
  /** Send one of the follower's commands; resolves to its id (the answer comes as `lastResult`). */
  sendCommand: (command: Record<string, unknown>) => invoke<string>("send_command", { command }),
  /** Where the singer or speaker is, for Altar Studio's highlight. */
  sendFollowing: (itemId: string, slide: number, line: number | null) => invoke<void>("send_following", { itemId, slide, line }),
  hide: () => invoke<void>("hide"),
  listenStatus: () => invoke<SpeechStatus>("listen_status"),
  models: () => invoke<SpeechModel[]>("speech_models"),
  devices: () => invoke<InputDevice[]>("speech_devices"),
  download: (id: string) => invoke<SpeechModel[]>("speech_model_download", { id }),
  setListenChoice: (model: string, device: string | null) => invoke<void>("set_listen_choice", { model, device }),
  /** The lyric-spotting model (download it with `download`). */
  lyricModel: () => invoke<SpeechModel>("lyric_model"),
  setLyricSpotting: (on: boolean) => invoke<void>("set_lyric_spotting", { on }),
  /** Record the service; `permission`: the operator confirmed the church allows it. */
  recordingStart: (permission: boolean) => invoke<string>("recording_start", { permission }),
  recordingStop: () => invoke<string | null>("recording_stop"),
  recordings: () => invoke<RecordingSummary[]>("recordings_list"),
  recordingRead: (id: string) => invoke<RecordingData>("recording_read", { id }),
  recordingDelete: (id: string) => invoke<void>("recording_delete", { id }),
  recordingReveal: (id: string) => invoke<void>("recording_reveal", { id }),
  /** Transcribe a recording again with a model (progress: "recordings:progress"). */
  recordingTranscribe: (id: string, model: string) => invoke<string>("recording_transcribe", { id, model }),
  recordingTranscribeCancel: () => invoke<void>("recording_transcribe_cancel"),
  /** Pair with the Altar Studio at `address` ("192.168.1.20" or "192.168.1.20:47820") using its code. */
  pair: (address: string, port: number | null, code: string) => invoke<string>("pair", { address, port, code }),
  connectTo: (studioId: string | null) => invoke<void>("connect_to", { studioId }),
  forget: (studioId: string) => invoke<void>("forget", { studioId }),
};

export { listen };

export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}
