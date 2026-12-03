/* Toasts that need the operator: a short sound with each, and an empty-field warning that names the
 * field, puts the cursor in it and outlines it until something is typed. They show at the top so they
 * never cover the dialog button that raised them (the default spot overlaps editors' Save buttons).
 *
 * The sounds are synthesised with Web Audio, so there are no sound files. They can be turned off per
 * computer (Settings → Appearance & fonts), since this computer's sound may also go to the room. */
import { create } from "zustand";
import { toast, type ExternalToast } from "sonner";

const KEY = "altar.alertSounds";

function storedOn(): boolean {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export const useAlertSounds = create<{ on: boolean; setOn: (on: boolean) => void }>((set) => ({
  on: storedOn(),
  setOn: (on) => {
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      /* private storage: keep it for this session only */
    }
    set({ on });
  },
}));

export type AlertKind = "warning" | "error";

/** [frequency Hz, start s, length s]: a soft falling chime to warn, a lower falling three for errors. */
const TONES: Record<AlertKind, { wave: OscillatorType; notes: [number, number, number][] }> = {
  warning: { wave: "sine", notes: [[880, 0, 0.13], [660, 0.14, 0.2]] },
  error: { wave: "triangle", notes: [[392, 0, 0.13], [311, 0.14, 0.13], [233, 0.28, 0.26]] },
};

let audio: AudioContext | null = null;

/** Plays an alert tone (unless alert sounds are off, or `force` for the settings preview). */
export function playAlert(kind: AlertKind, force = false) {
  if (!force && !useAlertSounds.getState().on) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
    const t0 = audio.currentTime + 0.02;
    const { wave, notes } = TONES[kind];
    for (const [freq, at, len] of notes) {
      const osc = audio.createOscillator();
      const gain = audio.createGain();
      osc.type = wave;
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, t0 + at);
      gain.gain.exponentialRampToValueAtTime(0.16, t0 + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
      osc.connect(gain).connect(audio.destination);
      osc.start(t0 + at);
      osc.stop(t0 + at + len + 0.02);
    }
  } catch {
    /* no audio output: the toast still shows */
  }
}

const POSITION: ExternalToast["position"] = "top-center";

/** A required field is empty: "<field> is empty", the warning sound, and the field focused and outlined. */
export function warnEmpty(field: string, opts: { description?: string; focus?: string } = {}) {
  playAlert("warning");
  toast.warning(`${field} is empty`, { description: opts.description, position: POSITION });
  if (opts.focus) markInvalid(opts.focus);
}

/** Something to fix before carrying on that is not an empty field (a wrong address, no device chosen). */
export function warn(message: string, opts: ExternalToast & { focus?: string } = {}) {
  const { focus, ...rest } = opts;
  playAlert("warning");
  toast.warning(message, { position: POSITION, ...rest });
  if (focus) markInvalid(focus);
}

/** Something failed (saving, for example). */
export function fail(message: string, opts: ExternalToast = {}) {
  playAlert("error");
  toast.error(message, { position: POSITION, ...opts });
}

/** Focuses the input with this id and outlines it as invalid until it is typed in. */
function markInvalid(id: string) {
  if (typeof document === "undefined") return;
  const el = document.getElementById(id);
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  el.focus();
  el.setAttribute("aria-invalid", "true");
  el.addEventListener("input", () => el.removeAttribute("aria-invalid"), { once: true });
}
