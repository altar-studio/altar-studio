/* Autopilot: the separate app that listens to the service and follows it (src-tauri/src/autopilot.rs).
 * It is switched on per resource type; switching the first type on launches it in the background,
 * switching the last one off ends it. Altar Studio stays in charge of Live and enforces the safety
 * rules itself.
 *
 * One listener per service: while Autopilot is on, Altar Studio's Listen is off (Rust stops it
 * before Autopilot opens the microphone) and Autopilot's text feeds the Heard list instead. When
 * Autopilot turns off, stops or cannot start, Listen resumes if it was on before. */
import { create } from "zustand";
import { toast } from "sonner";
import { api, errorMessage, listen, type AutopilotFollowing, type AutopilotMode, type AutopilotStatus, type AutopilotTypes } from "@/lib/api";
import { useSpeech } from "./speech";

export type AutopilotType = keyof AutopilotTypes;
/** A mode for a type that is on. */
export type OnMode = Exclude<AutopilotMode, "off">;
type Modes = Record<AutopilotType, OnMode>;

const OFF: AutopilotTypes = { word: "off", songs: "off" };
const MODES_KEY = "autopilot.modes";
/** Autopilot runs on another computer on the network: a choice for this computer, off by default. */
const NETWORK_KEY = "autopilot.network";

/** Running or about to: Autopilot is the one listening. */
export const autopilotActive = (s: AutopilotStatus) =>
  (s.types.word !== "off" || s.types.songs !== "off") && (s.phase === "starting" || s.phase === "waiting" || s.phase === "connected" || s.phase === "disconnected");

function rememberedNetwork(): boolean {
  try {
    return localStorage.getItem(NETWORK_KEY) === "1";
  } catch {
    return false;
  }
}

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
  /** The slide and line Autopilot hears in the live item, for the Live panel's highlight. */
  following: AutopilotFollowing | null;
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
  /** Where Autopilot runs: on another computer on the network, or on this one. */
  setRemote: (remote: boolean) => Promise<void>;
  pairStart: () => Promise<void>;
  pairCancel: () => Promise<void>;
  unpair: (deviceId: string) => Promise<void>;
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
    status: { phase: "off", types: OFF, paused: false, message: null, peer: null, listening: null, downloadUrl: "", remote: false, network: null },
    resumeListen: false,
    following: null,
    modes: rememberedModes(),

    init: () => {
      initialised ??= (async () => {
        await listen<AutopilotStatus>("autopilot:status", apply);
        await listen<AutopilotFollowing>("autopilot:following", (following) => set({ following }));
        // The audience screen colors the line being sung, when that is switched on.
        void import("./sungLine").then((m) => m.startSungLine());
        await listen<string>("autopilot:paired", (name) => toast.success(`Paired with ${name}`, { description: "Autopilot on that computer can now connect." }));
        set({ status: await api.autopilotStatus() });
        // Network mode was chosen on this computer: listen on the network from the start.
        if (rememberedNetwork() && !get().status.remote) {
          apply(await api.autopilotNetwork(true).catch((e) => {
            toast.error("Autopilot could not listen on the network", { description: errorMessage(e) });
            return get().status;
          }));
        }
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

    setRemote: async (remote) => {
      try {
        localStorage.setItem(NETWORK_KEY, remote ? "1" : "0");
      } catch {
        /* preference only */
      }
      apply(await api.autopilotNetwork(remote));
    },
    pairStart: async () => apply(await api.autopilotPairStart()),
    pairCancel: async () => apply(await api.autopilotPairCancel()),
    unpair: async (deviceId) => apply(await api.autopilotUnpair(deviceId)),
  };
});
