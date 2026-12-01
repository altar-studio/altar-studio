/* Lower-third motion (Settings → Lower thirds): text effects that clear word by word, each
 * design's own build on and off, and the timeline that runs them:
 *   build on → text comes in → (after the clear time, or when taken off) text clears → build off.
 * Every window computes the same timeline from the same data, so outputs stay in step. */
import * as React from "react";
import type { LowerThirdData, LowerThirdElement, LowerThirdMotion, LtTextEffect } from "@/lib/types";

export const LT_TEXT_EFFECTS: { value: LtTextEffect; label: string }[] = [
  { value: "type", label: "Typewriter" },
  { value: "fade", label: "Fade in" },
  { value: "rise", label: "Rise" },
  { value: "fall", label: "Falling letters" },
  { value: "fly", label: "Flying letters" },
  { value: "none", label: "None" },
];

export const LT_SPEEDS = [
  { value: "0.6", label: "Slow" },
  { value: "1", label: "Normal" },
  { value: "1.6", label: "Fast" },
];

/* ---------------- Text timing ---------------- */

const speedOf = (speed?: number) => Math.min(3, Math.max(0.3, speed || 1));
export const countWords = (s: string) => s.split(/\s+/).filter(Boolean).length;
const countChars = (s: string) => s.replace(/\s+/g, "").length;

/** One staggered run: each char or word starts `step` ms after the previous and takes `dur` ms. */
export interface Stagger {
  unit: "char" | "word" | "block";
  step: number;
  dur: number;
  /** Until the last char or word has finished. */
  total: number;
}

function stagger(unit: Stagger["unit"], count: number, step: number, dur: number): Stagger {
  return { unit, step, dur, total: Math.round(step * Math.max(0, count - 1) + dur) };
}

/** How the text comes in. Long text runs faster so it never takes more than about 3 s. */
export function textInTiming(effect: LtTextEffect, text: string, speed = 1): Stagger {
  const s = speedOf(speed);
  const chars = Math.max(1, countChars(text));
  const words = Math.max(1, countWords(text));
  switch (effect) {
    case "type":
      return stagger("char", chars, Math.min(1000 / 45, 2600 / chars) / s, 1);
    case "fade":
      return stagger("word", words, Math.min(90, 1500 / words) / s, 420 / s);
    case "rise":
      return stagger("word", words, Math.min(90, 1500 / words) / s, 480 / s);
    case "fall":
    case "fly":
      return stagger("char", chars, Math.min(28, 1500 / chars) / s, 620 / s);
    default:
      return stagger("block", 1, 0, 250);
  }
}

/** How the text clears: word by word (typewriter text deletes from the end). */
export function textOutTiming(effect: LtTextEffect, text: string, speed = 1): Stagger {
  const s = speedOf(speed);
  const words = Math.max(1, countWords(text));
  switch (effect) {
    case "type":
      return stagger("word", words, Math.min(80, 1100 / words) / s, 1);
    case "none":
      return stagger("block", 1, 0, 200);
    default:
      return stagger("word", words, Math.min(60, 900 / words) / s, 320 / s);
  }
}

/* ---------------- Animated text ---------------- */

const CSS = `
@keyframes lt-show { from { opacity: 0 } to { opacity: 1 } }
@keyframes lt-hide { from { opacity: 1 } to { opacity: 0 } }
@keyframes lt-fade-in { from { opacity: 0 } to { opacity: 1 } }
@keyframes lt-fade-out { from { opacity: 1 } to { opacity: 0 } }
@keyframes lt-rise-in { from { opacity: 0; transform: translateY(0.5em) } to { opacity: 1; transform: none } }
@keyframes lt-rise-out { from { opacity: 1; transform: none } to { opacity: 0; transform: translateY(-0.45em) } }
@keyframes lt-fall-in {
  0% { opacity: 0; transform: translateY(-1.6em) rotate(var(--lt-r)) }
  55% { opacity: 1; transform: translateY(0.12em) rotate(0deg) }
  78% { transform: translateY(-0.05em) }
  100% { opacity: 1; transform: none }
}
@keyframes lt-fall-out { from { opacity: 1; transform: none } to { opacity: 0; transform: translateY(1.3em) rotate(var(--lt-r)) } }
@keyframes lt-fly-in {
  0% { opacity: 0; transform: translate(var(--lt-x), var(--lt-y)) rotate(var(--lt-r)) scale(0.4) }
  60% { opacity: 1 }
  100% { opacity: 1; transform: none }
}
@keyframes lt-fly-out { from { opacity: 1; transform: none } to { opacity: 0; transform: translate(var(--lt-x), var(--lt-y)) rotate(var(--lt-r)) scale(0.5) } }
.lt-ib { display: inline-block }
`;

let stylesAdded = false;
function addStyles() {
  if (stylesAdded || typeof document === "undefined") return;
  const el = document.createElement("style");
  el.dataset.lt = "motion";
  el.textContent = CSS;
  document.head.appendChild(el);
  stylesAdded = true;
}

/** Same "random" numbers in every window, so flying letters match on all outputs. */
function rnd(i: number, salt: number) {
  const v = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

function scatter(i: number, far: boolean): React.CSSProperties {
  const k = far ? 1 : 0.5;
  return {
    ["--lt-x" as string]: `${((rnd(i, 1) - 0.5) * 7 * k).toFixed(2)}em`,
    ["--lt-y" as string]: `${((rnd(i, 2) - 0.6) * 4 * k).toFixed(2)}em`,
    ["--lt-r" as string]: `${Math.round((rnd(i, 3) - 0.5) * 140 * k)}deg`,
  };
}

const EASE = {
  fade: "cubic-bezier(.2,.7,.2,1)",
  fall: "cubic-bezier(.3,.7,.4,1)",
  fly: "cubic-bezier(.15,.75,.25,1)",
  out: "cubic-bezier(.5,0,.75,0)",
};

export type TextAnimMode = "in" | "out" | "static";

/**
 * Text that comes in with an effect ("in", on mount) or clears word by word ("out"). Lines are
 * drawn as blocks; `nowrap` keeps lines the layout already wrapped from wrapping again (letters
 * drawn one by one can be a hair wider than the measured line).
 */
export function AnimatedText({
  text,
  lines: givenLines,
  effect,
  mode,
  delay = 0,
  speed = 1,
  nowrap,
  prefix,
  blankLineEm,
}: {
  text?: string;
  lines?: string[];
  /** Height of an empty line in em; a full line when not set. */
  blankLineEm?: number;
  effect: LtTextEffect;
  mode: TextAnimMode;
  delay?: number;
  speed?: number;
  nowrap?: boolean;
  /** Drawn before a line's first word (verse numbers); comes and goes with that word. */
  prefix?: (line: number) => React.ReactNode;
}) {
  addStyles();
  const lines = givenLines ?? (text ?? "").split("\n");
  const all = lines.join(" ");
  const tin = textInTiming(effect, all, speed);
  const tout = textOutTiming(effect, all, speed);
  const totalWords = countWords(all);
  const ws = nowrap ? "pre" : "pre-wrap";
  const blank = (l: string) => blankLineEm !== undefined && !l.trim();
  const anim = (name: string, dur: number, ease: string, at: number) => `${name} ${Math.max(1, Math.round(dur))}ms ${ease} ${Math.round(at)}ms both`;

  // No effect, or nothing to animate: the whole block fades (or just shows).
  if (mode === "static" || effect === "none") {
    const block: React.CSSProperties | undefined =
      mode === "in" ? { animation: anim("lt-fade-in", tin.dur, EASE.fade, delay) } : mode === "out" ? { animation: anim("lt-fade-out", tout.dur, EASE.out, delay) } : undefined;
    return (
      <div style={block}>
        {lines.map((l, i) =>
          blank(l) ? (
            <div key={i} style={{ height: `${blankLineEm}em` }} />
          ) : (
            <div key={i} style={{ whiteSpace: ws }}>
              {prefix?.(i)}
              {l || "​"}
            </div>
          ),
        )}
      </div>
    );
  }

  let ci = 0; // char index across all lines
  let wi = 0; // word index across all lines
  const wordStart = (w: number) => (mode === "in" ? delay + w * (tin.unit === "word" ? tin.step : 0) : delay + (effect === "type" ? totalWords - 1 - w : w) * tout.step);
  const outWord = (w: number): React.CSSProperties => {
    const at = wordStart(w);
    switch (effect) {
      case "type":
        return { animation: anim("lt-hide", 1, "linear", at) };
      case "fade":
        return { animation: anim("lt-fade-out", tout.dur, EASE.out, at) };
      case "rise":
        return { animation: anim("lt-rise-out", tout.dur, EASE.out, at) };
      case "fall":
        return { ...scatter(w, false), animation: anim("lt-fall-out", tout.dur, EASE.out, at) };
      default:
        return { ...scatter(w, true), animation: anim("lt-fly-out", tout.dur, EASE.out, at) };
    }
  };

  return (
    <>
      {lines.map((line, li) => {
        if (blank(line)) return <div key={li} style={{ height: `${blankLineEm}em` }} />;
        const tokens = line.split(/(\s+)/).filter((t) => t !== "");
        let firstWord: number | undefined;
        const parts = tokens.map((tok, ti) => {
          if (/^\s+$/.test(tok)) return <React.Fragment key={ti}>{tok}</React.Fragment>;
          const w = wi++;
          firstWord ??= w;
          const chars = Array.from(tok);
          if (mode === "out") {
            const box = effect === "type" || effect === "fade" ? undefined : "lt-ib";
            return (
              <span key={ti} className={box} style={outWord(w)}>
                {tok}
              </span>
            );
          }
          switch (effect) {
            case "type":
              return (
                <span key={ti}>
                  {chars.map((ch, k) => (
                    <span key={k} style={{ animation: anim("lt-show", 1, "linear", delay + ci++ * tin.step) }}>
                      {ch}
                    </span>
                  ))}
                </span>
              );
            case "fade":
              return (
                <span key={ti} style={{ animation: anim("lt-fade-in", tin.dur, EASE.fade, wordStart(w)) }}>
                  {tok}
                </span>
              );
            case "rise":
              return (
                <span key={ti} className="lt-ib" style={{ animation: anim("lt-rise-in", tin.dur, EASE.fade, wordStart(w)) }}>
                  {tok}
                </span>
              );
            default: {
              const fall = effect === "fall";
              return (
                <span key={ti} className="lt-ib">
                  {chars.map((ch, k) => {
                    const i = ci++;
                    return (
                      <span key={k} className="lt-ib" style={{ ...scatter(i, !fall), ...(fall ? { ["--lt-r" as string]: `${Math.round((rnd(i, 3) - 0.5) * 30)}deg` } : {}), animation: anim(fall ? "lt-fall-in" : "lt-fly-in", tin.dur, fall ? EASE.fall : EASE.fly, delay + i * tin.step) }}>
                        {ch}
                      </span>
                    );
                  })}
                </span>
              );
            }
          }
        });
        // A verse number comes and goes with its line's first word.
        const pre = prefix?.(li);
        const preAt = firstWord === undefined ? delay : mode === "in" && tin.unit === "char" ? delay : wordStart(firstWord);
        return (
          <div key={li} style={{ whiteSpace: ws }}>
            {pre && <span style={{ animation: mode === "in" ? anim("lt-fade-in", 250, EASE.fade, preAt) : anim("lt-fade-out", 200, EASE.out, preAt) }}>{pre}</span>}
            {parts.length ? parts : "​"}
          </div>
        );
      })}
    </>
  );
}

/* ---------------- Each design's own build ---------------- */

type Role = "bar" | "block" | "round" | "image" | "text";
type Move = "wipe" | "wipe-r" | "stretch" | "pop" | "slide" | "slide-r" | "drop" | "rise" | "flip" | "slam" | "fade";

interface Preset {
  bar: Move;
  block: Move;
  round: Move;
  image: Move;
  /** Elements build from this side (or out from the middle). */
  from: "left" | "right" | "center";
  /** ms between the first and the last element starting. */
  spread: number;
  dur: number;
  ease: string;
}

const OUT = "cubic-bezier(.16,.84,.3,1)";
const BACK = "cubic-bezier(.34,1.45,.64,1)";
const SNAP = "cubic-bezier(.8,0,.2,1)";
const IN = "cubic-bezier(.55,0,.8,.3)";

const GENERIC: Preset = { bar: "wipe", block: "slide", round: "pop", image: "pop", from: "left", spread: 260, dur: 520, ease: OUT };

/** The bundled packs, by pack id; anything else (your own designs) builds with GENERIC. */
const PRESETS: Record<string, Preset> = {
  "altar.slant-blue": { bar: "slide", block: "slide", round: "pop", image: "pop", from: "left", spread: 320, dur: 520, ease: OUT },
  "altar.citrus-pill": { bar: "stretch", block: "pop", round: "pop", image: "pop", from: "center", spread: 200, dur: 560, ease: BACK },
  "altar.faceted-badge": { bar: "wipe", block: "flip", round: "flip", image: "flip", from: "left", spread: 340, dur: 560, ease: OUT },
  "altar.news-ribbon": { bar: "wipe", block: "drop", round: "pop", image: "pop", from: "left", spread: 380, dur: 480, ease: OUT },
  "altar.breaking-red": { bar: "slam", block: "slam", round: "pop", image: "fade", from: "left", spread: 140, dur: 320, ease: SNAP },
  "altar.carbon-red": { bar: "wipe-r", block: "slide-r", round: "pop", image: "fade", from: "right", spread: 260, dur: 460, ease: OUT },
  "altar.magenta-wave": { bar: "rise", block: "rise", round: "pop", image: "pop", from: "center", spread: 220, dur: 650, ease: OUT },
};

export function roleOf(el: Pick<LowerThirdElement, "type" | "shape" | "w" | "h">): Role {
  if (el.type === "text") return "text";
  if (el.type === "image") return "image";
  if (el.shape === "ellipse") return "round";
  return el.w >= el.h * 2.2 && el.w >= 160 ? "bar" : "block";
}

/** Room around the box a wipe must uncover: slanted edges and drop shadows reach past it. */
function wipePad(el: LowerThirdElement) {
  const slant = el.skew && el.shape !== "ellipse" ? Math.abs(Math.tan((el.skew * Math.PI) / 180) * el.h) : 0;
  const shadow = el.shadow ? el.shadow.blur * 2 + Math.max(Math.abs(el.shadow.x), Math.abs(el.shadow.y)) : 0;
  return Math.round(20 + slant + shadow);
}

/** Keyframes from hidden to resting, and the transform origin they need. */
function moveFrames(move: Move, el: LowerThirdElement): { from: Keyframe; to: Keyframe; origin: string } {
  const o = el.opacity ?? 1;
  const p = wipePad(el);
  const d = Math.round(Math.min(240, Math.max(60, el.w * 0.25)));
  switch (move) {
    case "wipe":
      return { from: { clipPath: `inset(${-p}px ${el.w + p}px ${-p}px ${-p}px)` }, to: { clipPath: `inset(${-p}px ${-p}px ${-p}px ${-p}px)` }, origin: "center" };
    case "wipe-r":
      return { from: { clipPath: `inset(${-p}px ${-p}px ${-p}px ${el.w + p}px)` }, to: { clipPath: `inset(${-p}px ${-p}px ${-p}px ${-p}px)` }, origin: "center" };
    case "stretch":
      return { from: { transform: "scaleX(0)", opacity: 0 }, to: { transform: "scaleX(1)", opacity: o }, origin: "center" };
    case "pop":
      return { from: { transform: "scale(0.2)", opacity: 0 }, to: { transform: "scale(1)", opacity: o }, origin: "center" };
    case "slide":
      return { from: { transform: `translateX(${-d}px)`, opacity: 0 }, to: { transform: "translateX(0px)", opacity: o }, origin: "center" };
    case "slide-r":
      return { from: { transform: `translateX(${d}px)`, opacity: 0 }, to: { transform: "translateX(0px)", opacity: o }, origin: "center" };
    case "drop":
      return { from: { transform: "translateY(-70px)", opacity: 0 }, to: { transform: "translateY(0px)", opacity: o }, origin: "center" };
    case "rise":
      return { from: { transform: "translateY(40px) scaleY(0.4)", opacity: 0 }, to: { transform: "translateY(0px) scaleY(1)", opacity: o }, origin: "center bottom" };
    case "flip":
      return { from: { transform: "perspective(900px) rotateY(-95deg)", opacity: 0 }, to: { transform: "perspective(900px) rotateY(0deg)", opacity: o }, origin: "center" };
    case "slam":
      return { from: { transform: `translateX(${-Math.round(el.x + el.w + 60)}px)` }, to: { transform: "translateX(0px)" }, origin: "center" };
    default:
      return { from: { opacity: 0 }, to: { opacity: o }, origin: "center" };
  }
}

export interface ElementMotion {
  keyframes: Keyframe[];
  delay: number;
  duration: number;
  easing: string;
  origin: string;
}

export interface DesignMotion {
  in: Record<string, ElementMotion>;
  out: Record<string, ElementMotion>;
  /** Until the last element has built on. */
  inMs: number;
  outMs: number;
}

/**
 * Each design's own build: bundled packs have their own moves (Slant Blue slides in along its
 * slant, Citrus Pill pills stretch from the middle, Breaking Red slams in, ...); other designs
 * wipe their bars on and pop their badges. Elements start one after another across the design,
 * text and logos after the shapes they sit on. The build off is the same in reverse, faster.
 * Text elements are left to the text effect.
 */
export function designMotion(data: Pick<LowerThirdData, "elements" | "pack">): DesignMotion {
  const preset = PRESETS[data.pack?.id ?? ""] ?? GENERIC;
  const els = data.elements.filter((e) => roleOf(e) !== "text");
  const res: DesignMotion = { in: {}, out: {}, inMs: 0, outMs: 0 };
  if (!els.length) return res;
  const minX = Math.min(...els.map((e) => e.x));
  const maxX = Math.max(...els.map((e) => e.x + e.w));
  const width = Math.max(1, maxX - minX);
  const mid = (minX + maxX) / 2;
  const plan = els.map((el) => {
    const c = el.x + el.w / 2;
    const t = preset.from === "left" ? (c - minX) / width : preset.from === "right" ? (maxX - c) / width : Math.abs(c - mid) / (width / 2);
    const role = roleOf(el);
    const late = role === "image" ? preset.dur * 0.35 : 0; // logos land on their badge
    const dur = role === "round" || role === "image" ? Math.round(preset.dur * 0.9) : preset.dur;
    return { el, role, delay: Math.round(Math.min(1, Math.max(0, t)) * preset.spread + late), dur };
  });
  const lastStart = Math.max(...plan.map((p) => p.delay));
  for (const { el, role, delay, dur } of plan) {
    const f = moveFrames(preset[role as Exclude<Role, "text">], el);
    res.in[el.id] = { keyframes: [f.from, f.to], delay, duration: dur, easing: preset.ease, origin: f.origin };
    const outDelay = Math.round((lastStart - delay) * 0.5);
    const outDur = Math.round(dur * 0.65);
    res.out[el.id] = { keyframes: [f.to, f.from], delay: outDelay, duration: outDur, easing: preset.ease === SNAP ? SNAP : IN, origin: f.origin };
    res.inMs = Math.max(res.inMs, delay + dur);
    res.outMs = Math.max(res.outMs, outDelay + outDur);
  }
  return res;
}

/** Text starts once the shapes it sits on are mostly built. */
export const textDelayAfter = (design: DesignMotion | undefined, enter: boolean) => (enter && design ? Math.round(design.inMs * 0.55) : 0);

/* ---------------- Timeline ---------------- */

/** on: built on (playing its entrance if `enter`); clear: text clearing; out: building off; gone
 *  (for good, or for a moment before a loop builds it on again). */
export type LtPhase = "on" | "clear" | "out" | "gone";

/** A looping lower third stays off this long between building off and building on again. */
export const LT_LOOP_GAP_MS = 1000;

export interface LtTimeline {
  phase: LtPhase;
  /** Play the build on and text entrance (first show, retrigger, a new design, every loop). */
  enter: boolean;
  motion: LowerThirdMotion;
  /** ms before the text starts coming in. */
  textDelay: number;
  /** Per-element build; absent when the design builds as a whole (template Cut/Fade/Slide). */
  design?: DesignMotion;
  /** Changes on every retrigger and every loop, so entrances replay. */
  run: string;
}

/** The lower-third timeline of a slide, shared by its artwork, band and text blocks. */
export const LtTimelineContext = React.createContext<LtTimeline | null>(null);

/**
 * Build on, hold, clear the text, build off. With `loop` it then builds on again after a short
 * pause, over and over, until it is taken off (`leaving`). `cycle` counts the loops (0 = the first
 * showing); a loop always plays the entrance, so it may hold for a different time (`loopClearAt`).
 */
export function useLtTimeline({
  active,
  run,
  leaving,
  clearAt,
  loopClearAt = clearAt,
  loop = false,
  restartKey = "",
  textOutMs,
  outMs,
  onGone,
  onBack,
}: {
  /** Off: stays "on" (thumbnails, Preview). */
  active: boolean;
  run: number;
  /** Taken off (hidden, or Live moved on): clear the text and build off now. */
  leaving?: boolean;
  /** ms after building on to start clearing; 0 = never. */
  clearAt: number;
  /** The same for a loop's later showings. */
  loopClearAt?: number;
  /** Build on again after going off, instead of staying off. */
  loop?: boolean;
  /** Restarts the hold when it changes (new text on an overlay that is up). */
  restartKey?: string;
  textOutMs: number;
  outMs: number;
  /** Gone: for good, or for a loop's pause. */
  onGone?: () => void;
  /** A loop building on again after its pause. */
  onBack?: () => void;
}): { phase: LtPhase; cycle: number } {
  const [state, setState] = React.useState<{ phase: LtPhase; run: number; cycle: number }>({ phase: "on", run, cycle: 0 });
  if (state.run !== run) setState({ phase: "on", run, cycle: 0 });
  const phase = state.run === run ? state.phase : "on";
  const cycle = state.run === run ? state.cycle : 0;
  const gone = React.useRef(onGone);
  gone.current = onGone;
  const back = React.useRef(onBack);
  back.current = onBack;
  const hold = cycle > 0 ? loopClearAt : clearAt;
  React.useEffect(() => {
    if (!active) {
      if (leaving) gone.current?.();
      return;
    }
    const go = (p: LtPhase, ms: number) => {
      const t = setTimeout(() => setState((s) => (s.run === run ? { ...s, phase: p } : s)), Math.max(0, ms));
      return () => clearTimeout(t);
    };
    if (phase === "on") {
      if (leaving) return go("clear", 0);
      if (hold > 0) return go("clear", hold);
      return;
    }
    if (phase === "clear") return go("out", textOutMs);
    if (phase === "out") return go("gone", outMs);
    gone.current?.();
    if (!loop || leaving) return;
    const t = setTimeout(() => {
      back.current?.();
      setState((s) => (s.run === run && s.phase === "gone" ? { ...s, phase: "on", cycle: s.cycle + 1 } : s));
    }, LT_LOOP_GAP_MS);
    return () => clearTimeout(t);
  }, [active, phase, leaving, hold, loop, restartKey, textOutMs, outMs, run]);
  return { phase, cycle };
}

/** Text an overlay's text element shows, for timing (fields resolved). */
export function overlayTexts(data: LowerThirdData) {
  return data.elements
    .filter((e) => e.type === "text")
    .map((e) => (e.text ?? "").replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => data.fields.find((f) => f.key === k)?.value ?? ""))
    .filter((t) => t.trim());
}

/** Build-on and text timings of a lower third: when its text has fully come in, and how long the clear and build off take. */
export function ltTimings(texts: string[], motion: LowerThirdMotion, design: DesignMotion | undefined, enter: boolean, wholeOutMs = 0) {
  if (!motion.enabled) return { textDelay: 0, revealMs: 0, textOutMs: 0, outMs: 0 };
  const textDelay = textDelayAfter(design, enter);
  const textIn = Math.max(0, ...texts.map((t) => textInTiming(motion.text, t, motion.speed).total));
  const textOutMs = Math.max(0, ...texts.map((t) => textOutTiming(motion.text, t, motion.speed).total));
  const revealMs = Math.max(design && enter ? design.inMs : 0, textDelay + textIn);
  return { textDelay, revealMs, textOutMs, outMs: design ? design.outMs : wholeOutMs };
}

/**
 * When a lower third clears, from Settings' clear time: it holds that long once its text is in,
 * then clears, builds off and loops back on. A loop always plays the entrance, so its text comes
 * in later than a first showing carried over from the slide before. Not animated: it stays up.
 */
export function ltSchedule(texts: string[], motion: LowerThirdMotion, design: DesignMotion | undefined, enter: boolean, wholeOutMs = 0) {
  const first = ltTimings(texts, motion, design, enter, wholeOutMs);
  const again = ltTimings(texts, motion, design, true, wholeOutMs);
  const loop = motion.enabled && motion.clearAfterSec > 0;
  const hold = motion.clearAfterSec * 1000;
  return { first, again, loop, clearAt: loop ? first.revealMs + hold : 0, loopClearAt: loop ? again.revealMs + hold : 0 };
}

const FADE_IN: ElementMotion = { keyframes: [{ opacity: 0 }, { opacity: 1 }], delay: 0, duration: 300, easing: OUT, origin: "center" };
const FADE_OUT: ElementMotion = { keyframes: [{ opacity: 1 }, { opacity: 0 }], delay: 0, duration: 300, easing: IN, origin: "center" };

/** Plays an element's build on (phase "on" with `enter`) or off (phase "out"). Without a per-element
 *  build, `fade` elements fade in and out instead (the plain band with design motion off). */
export function useElementMotion(ref: React.RefObject<HTMLElement | null>, id: string, t: LtTimeline | null, fade = false) {
  const m = t?.design;
  const phase = t?.phase;
  const enter = !!t?.enter;
  const run = t?.run ?? "";
  const whole = !m && fade && !!t?.motion.enabled;
  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node || (!m && !whole)) return;
    const spec = m ? (phase === "on" && enter ? m.in[id] : phase === "out" ? m.out[id] : undefined) : phase === "on" && enter ? FADE_IN : phase === "out" ? FADE_OUT : undefined;
    if (!spec || typeof node.animate !== "function") return;
    node.style.transformOrigin = spec.origin;
    const a = node.animate(spec.keyframes, { delay: spec.delay, duration: spec.duration, easing: spec.easing, fill: phase === "out" ? "forwards" : "backwards" });
    return () => a.cancel();
  }, [ref, m, whole, id, phase, enter, run]);
}
