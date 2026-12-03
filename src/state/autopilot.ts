/* Autopilot: the separate app that listens to the service and follows it (src-tauri/src/autopilot.rs).
 * It is switched on per resource type; switching the first type on launches it in the background,
 * switching the last one off ends it. Altar Studio stays in charge of Live and enforces the safety
 * rules itself.
 *
 * One listener per service: while Autopilot is on, Altar Studio's Listen is off (Rust stops it
 * before Autopilot opens the microphone) and Autopilot's text feeds the Heard list instead. When
 * Autopilot turns off, stops or cannot start, Listen resumes if it was on before. */
import { create } from "zustand";
import { api, listen, type AutopilotMode, type AutopilotStatus, type AutopilotTypes } from "@/lib/api";
import { useSpeech } from "./speech";

export type AutopilotType = keyof AutopilotTypes;
/** A mode for a type that is on. */
export type OnMode = Exclude<AutopilotMode, "off">;
type Modes = Record<AutopilotType, OnMode>;

const OFF: AutopilotTypes = { word: "off", songs: "off" };
const MODES_KEY = "autopilot.modes";

/** Running or about to: Autopilot is the one listening. */
export const autopilotActive = (s: AutopilotStatus) => (s.types.word !== "off" || s.types.songs !== "off") && (s.phase === "starting" || s.phase === "connected" || s.phase === "disconnected");

/** The mode a type gets when switched on, remembered on this computer (Suggest until changed). */
function rememberedModes(): Modes {
  try {
    const saved = JSON.parse(localStorage.getItem(MODES_KEY) ?? "null");
    const pick = (m: unknown): OnMode => (m === "auto" ? "auto" : "suggest");
    return { word: pick(saved?.word), songs: pick(saved?.songs) };
  } catch {
    return { word: "suggest", songs: "suggest" };
  }
}

function rememberModes(modes: Modes) {
  try {
    localStorage.setItem(MODES_KEY, JSON.stringify(modes));
  } catch {
    /* preference only */
  }
}

interface AutopilotStore {
  status: AutopilotStatus;
  /** Listen was on when Autopilot took over. */
  resumeListen: boolean;
  /** The mode each type uses when switched on. */
  modes: Modes;
  init: () => Promise<void>;
  /** Switch one type on (in its remembered mode) or off. */
  setOn: (type: AutopilotType, on: boolean) => Promise<void>;
  /** Change a type's mode; it switches on if it was off. */
  setMode: (type: AutopilotType, mode: OnMode) => Promise<void>;
  /** The off switch: every type off, Autopilot ends. */
  turnOff: () => Promise<void>;
  togglePause: () => Promise<void>;
  show: () => Promise<void>;
  restart: () => Promise<void>;
}

let initialised: Promise<void> | null = null;

export const useAutopilot = create<AutopilotStore>((set, get) => {
  const apply = (status: AutopilotStatus) => {
    set({ status });
    // Autopilot ended (turned off, crashed, could not start): Listen comes back if it was on.
    if (get().resumeListen && !autopilotActive(status)) {
      set({ resumeListen: false });
      const speech = useSpeech.getState();
      if (speech.status.state === "off" || speech.status.state === "error") void speech.start().catch(() => {});
    }
  };

  const send = async (types: AutopilotTypes) => {
    const before = get().status;
    const wasOn = before.types.word !== "off" || before.types.songs !== "off";
    const turningOn = !wasOn && (types.word !== "off" || types.songs !== "off");
    if (turningOn) {
      const listen = useSpeech.getState().status.state;
      set({ resumeListen: listen === "listening" || listen === "loading" });
    }
    const speech = useSpeech.getState();
    apply(await api.autopilotSet(types, speech.model, speech.device));
  };

  return {
    status: { phase: "off", types: OFF, paused: false, message: null, peer: null, listening: null, downloadUrl: "" },
    resumeListen: false,
    modes: rememberedModes(),

    init: () => {
      initialised ??= (async () => {
        await listen<AutopilotStatus>("autopilot:status", apply);
        set({ status: await api.autopilotStatus() });
      })().catch((e) => {
        initialised = null;
        throw e;
      });
      return initialised;
    },

    setOn: (type, on) => send({ ...get().status.types, [type]: on ? get().modes[type] : "off" }),

    setMode: (type, mode) => {
      const modes = { ...get().modes, [type]: mode };
      rememberModes(modes);
      set({ modes });
      return send({ ...get().status.types, [type]: mode });
    },

    turnOff: () => send(OFF),

    togglePause: async () => {
      const s = get().status;
      if (!autopilotActive(s)) return;
      apply(await api.autopilotPause(!s.paused));
    },

    show: () => api.autopilotShow(),

    restart: async () => apply(await api.autopilotRestart()),
  };
});
