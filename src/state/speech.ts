/* Listening: offline speech-to-text (speech.rs) and the scripture references heard in it
 * (spokenRefs.ts). The model and input device are remembered on this computer, since models and
 * audio inputs belong to the machine, not the workspace. */
import { create } from "zustand";
import { api, errorMessage, listen, type InputDevice, type SpeechDownload, type SpeechModel, type SpeechStatus, type SpeechTranscript } from "@/lib/api";
import { findSpokenReferences, type SpokenContext, type SpokenReference } from "@/lib/spokenRefs";

export interface HeardLine {
  /** Utterance order across sessions (session * 1e6 + utterance): later is larger. */
  utterance: number;
  text: string;
  final: boolean;
  at: number;
}

export interface HeardReference {
  /** Passage identity: book, chapter and verses. A passage is listed once, at its latest mention. */
  key: string;
  ref: SpokenReference;
  /** The words it was heard in. */
  line: string;
  utterance: number;
  at: number;
}

const LINE_LIMIT = 60;
const HEARD_LIMIT = 40;
const MODEL_KEY = "speech.model";
const DEVICE_KEY = "speech.device";
export const DEFAULT_SPEECH_MODEL = "moonshine-base-en";

function remembered(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function remember(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* preference only */
  }
}

export const referenceKey = (r: SpokenReference) => `${r.book.id} ${r.chapter}:${r.verses.map(([a, b]) => `${a}-${b}`).join(",")}`;

/** Newest first, one entry per passage. Later utterances win; within one, the last spoken wins. */
export function heardList(byUtterance: Map<number, { refs: SpokenReference[]; line: string; at: number }>): HeardReference[] {
  const out: HeardReference[] = [];
  const seen = new Set<string>();
  for (const u of [...byUtterance.keys()].sort((a, b) => b - a)) {
    const { refs, line, at } = byUtterance.get(u)!;
    for (const ref of [...refs].reverse()) {
      const key = referenceKey(ref);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, ref, line, utterance: u, at });
      if (out.length >= HEARD_LIMIT) return out;
    }
  }
  return out;
}

interface SpeechStore {
  status: SpeechStatus;
  /** Input level, 0..1, while listening. */
  level: number;
  /** Listening, but no sound at all for a few seconds: microphone access denied or the input muted. */
  silent: boolean;
  lines: HeardLine[];
  heard: HeardReference[];
  models: SpeechModel[];
  devices: InputDevice[];
  download: SpeechDownload | null;
  /** Chosen model id and input device id (null: the system default). */
  model: string;
  device: string | null;
  init: () => Promise<void>;
  refresh: () => Promise<void>;
  setModel: (id: string) => void;
  setDevice: (id: string | null) => void;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  toggle: () => Promise<void>;
  clear: () => void;
  downloadModel: (id: string) => Promise<void>;
  cancelDownload: () => Promise<void>;
  installModel: (path: string) => Promise<void>;
  removeModel: (id: string) => Promise<void>;
}

let initialised: Promise<void> | null = null;
/* Reference state per utterance, outside React state: partial text replaces an utterance's
 * references, and each utterance is read with the context left by the final text before it.
 * The list outlives stop and start (a mis-pressed M loses nothing); only the context resets. */
let byUtterance = new Map<number, { refs: SpokenReference[]; line: string; at: number }>();
let contextFor = new Map<number, SpokenContext | null>();
let lastContext: SpokenContext | null = null;

function resetContext() {
  contextFor = new Map();
  lastContext = null;
}
function resetHeard() {
  byUtterance = new Map();
  resetContext();
}
const order = (t: SpeechTranscript) => t.session * 1_000_000 + t.utterance;

export const useSpeech = create<SpeechStore>((set, get) => {
  const onTranscript = (t: SpeechTranscript) => {
    if (t.session !== get().status.session) return;
    heardText(t);
  };
  /* Text from Listen, or from Autopilot while it does the listening (session numbers below zero
   * keep its utterances apart from Listen's). */
  const heardText = (t: SpeechTranscript) => {
    const at = Date.now();
    const u = order(t);
    if (!contextFor.has(u)) contextFor.set(u, lastContext);
    const { refs, context } = findSpokenReferences(t.text, contextFor.get(u) ?? null);
    if (t.final) {
      lastContext = context ?? lastContext;
      contextFor.delete(u);
    }
    // Partial text that has not found a reference yet keeps the earlier partial's findings.
    if (refs.length || t.final) byUtterance.set(u, { refs, line: t.text, at });
    if (byUtterance.size > HEARD_LIMIT * 2) byUtterance.delete(Math.min(...byUtterance.keys()));
    const lines = get().lines.filter((l) => l.utterance !== u);
    lines.push({ utterance: u, text: t.text, final: t.final, at });
    set({ lines: lines.slice(-LINE_LIMIT), heard: heardList(byUtterance) });
  };

  return {
    status: { session: 0, state: "off" },
    level: 0,
    silent: false,
    lines: [],
    heard: [],
    models: [],
    devices: [],
    download: null,
    model: remembered(MODEL_KEY) ?? DEFAULT_SPEECH_MODEL,
    device: remembered(DEVICE_KEY),

    init: () => {
      initialised ??= (async () => {
        await listen<SpeechStatus>("speech:status", (status) => {
          if (status.session < get().status.session) return;
          if (status.session !== get().status.session) resetContext();
          set({ status, ...(status.state === "listening" ? {} : { level: 0, silent: false }) });
        });
        await listen<SpeechTranscript>("speech:transcript", onTranscript);
        // While Autopilot listens, its text fills the Heard list instead.
        // Ordered after the Listen session it took over from, and before the next one.
        await listen<{ utterance: number; text: string; final: boolean }>("autopilot:transcript", (t) => heardText({ ...t, session: get().status.session + 0.5 }));
        await listen<{ session: number; level: number; silent: boolean }>("speech:level", (l) => {
          if (l.session === get().status.session && get().status.state === "listening") set({ level: l.level, silent: !!l.silent });
        });
        await listen<SpeechDownload>("speech:download", (download) => set({ download }));
        set({ status: await api.speechStatus() });
        await get().refresh();
      })().catch((e) => {
        initialised = null;
        throw e;
      });
      return initialised;
    },

    refresh: async () => {
      const [models, devices] = await Promise.all([api.speechModels(), api.speechDevices().catch(() => [] as InputDevice[])]);
      set({ models, devices });
    },

    setModel: (id) => {
      remember(MODEL_KEY, id);
      set({ model: id });
    },
    setDevice: (id) => {
      remember(DEVICE_KEY, id);
      set({ device: id });
    },

    start: async () => {
      const { model, device, devices } = get();
      // A remembered device that is unplugged today falls back to the system default.
      const use = device && devices.some((d) => d.id === device) ? device : null;
      try {
        const status = await api.speechStart(model, use);
        resetContext();
        set({ status, level: 0, silent: false });
      } catch (e) {
        set({ status: { ...get().status, state: "error", message: errorMessage(e) } });
        throw e;
      }
    },
    stop: async () => {
      await api.speechStop();
    },
    toggle: () => (get().status.state === "off" || get().status.state === "error" ? get().start() : get().stop()),
    clear: () => {
      resetHeard();
      set({ lines: [], heard: [] });
    },

    downloadModel: async (id) => {
      set({ download: { id, received: 0, total: 0 } });
      try {
        set({ models: await api.speechModelDownload(id) });
      } finally {
        set({ download: null });
      }
    },
    cancelDownload: () => api.speechModelCancel(),
    installModel: async (path) => set({ models: await api.speechModelInstall(path) }),
    removeModel: async (id) => set({ models: await api.speechModelRemove(id) }),
  };
});
