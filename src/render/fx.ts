/* Visual transitions between live items (and optionally between slides). Each effect animates
 * the outgoing scene (drawn on top) and, for some, the incoming scene underneath it. */
import type { FxSettings, FxType } from "@/lib/types";

export const FX_OPTIONS: { value: FxType; label: string }[] = [
  { value: "cut", label: "Cut (instant)" },
  { value: "fade", label: "Cross-fade" },
  { value: "dip", label: "Dip to black" },
  { value: "push-left", label: "Push left" },
  { value: "push-up", label: "Push up" },
  { value: "wipe", label: "Wipe" },
  { value: "zoom", label: "Zoom" },
];

export const fxLabel = (fx?: FxSettings) => FX_OPTIONS.find((o) => o.value === fx?.type)?.label ?? "Default";

export interface FxKeyframes {
  /** Outgoing wrapper (on top). */
  out: Keyframe[];
  /** Outgoing content inside its black backing (dip only). */
  outInner?: Keyframe[];
  /** Incoming scene (underneath). */
  in?: Keyframe[];
  /** The outgoing wrapper has a black backing (dip). */
  black?: boolean;
  /** Both scenes move, so the outgoing must carry its own background. */
  needsBackground?: boolean;
}

export const FX: Record<Exclude<FxType, "cut">, FxKeyframes> = {
  fade: { out: [{ opacity: 1 }, { opacity: 0 }] },
  dip: {
    black: true,
    needsBackground: true,
    out: [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }],
    outInner: [{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }],
  },
  "push-left": {
    needsBackground: true,
    out: [{ transform: "translateX(0)" }, { transform: "translateX(-100%)" }],
    in: [{ transform: "translateX(100%)" }, { transform: "translateX(0)" }],
  },
  "push-up": {
    needsBackground: true,
    out: [{ transform: "translateY(0)" }, { transform: "translateY(-100%)" }],
    in: [{ transform: "translateY(100%)" }, { transform: "translateY(0)" }],
  },
  wipe: { out: [{ clipPath: "inset(0 0 0 0)" }, { clipPath: "inset(0 0 0 100%)" }] },
  zoom: {
    out: [{ opacity: 1, transform: "scale(1)" }, { opacity: 0, transform: "scale(1.08)" }],
    in: [{ transform: "scale(1.06)" }, { transform: "scale(1)" }],
  },
};

export const FX_EASING = "cubic-bezier(.45,0,.25,1)";
