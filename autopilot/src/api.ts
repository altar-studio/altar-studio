/* Autopilot's commands and events (src-tauri/src/lib.rs, link.rs, listen.rs). */
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export type TypeMode = "off" | "suggest" | "auto";
export interface Types {
  word: TypeMode;
  songs: TypeMode;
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
  /** Pair with the Altar Studio at `address` ("192.168.1.20" or "192.168.1.20:47820") using its code. */
  pair: (address: string, port: number | null, code: string) => invoke<string>("pair", { address, port, code }),
  connectTo: (studioId: string | null) => invoke<void>("connect_to", { studioId }),
  forget: (studioId: string) => invoke<void>("forget", { studioId }),
};

export { listen };

export function errorMessage(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}
