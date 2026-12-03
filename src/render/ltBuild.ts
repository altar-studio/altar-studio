/* Each lower-third design's own build on and off: which move each shape makes, in what order and
 * at what pace. Kept free of React and path aliases so the pack generator can use it too (it
 * writes each template's build into the website catalog, which plays it on the pack cards). */
import type { LowerThirdData, LowerThirdElement, LtBuild, LtMove } from "../lib/types";

export type Role = "bar" | "block" | "round" | "image" | "text";

const EASES = {
  out: "cubic-bezier(.16,.84,.3,1)",
  back: "cubic-bezier(.34,1.45,.64,1)",
  snap: "cubic-bezier(.8,0,.2,1)",
} as const;
const IN = "cubic-bezier(.55,0,.8,.3)";

const MOVES: readonly LtMove[] = ["wipe", "wipe-r", "wipe-up", "wipe-down", "wipe-c", "grow", "grow-r", "stretch", "pop", "spin", "slide", "slide-r", "drop", "rise", "swing", "flip", "slam", "fade"];
const isMove = (m: unknown): m is LtMove => MOVES.includes(m as LtMove);

export const GENERIC_BUILD: LtBuild = { bar: "wipe", block: "slide", round: "pop", image: "pop", from: "left", spread: 260, dur: 520, ease: "out" };

/** Packs from before templates carried their build (0.2.10 and earlier), by pack id. */
const PACK_BUILDS: Record<string, LtBuild> = {
  "altar.slant-blue": { bar: "slide", block: "slide", round: "pop", image: "pop", from: "left", spread: 320, dur: 520, ease: "out" },
  "altar.citrus-pill": { bar: "stretch", block: "pop", round: "pop", image: "pop", from: "center", spread: 200, dur: 560, ease: "back" },
  "altar.faceted-badge": { bar: "wipe", block: "flip", round: "flip", image: "flip", from: "left", spread: 340, dur: 560, ease: "out" },
  "altar.news-ribbon": { bar: "wipe", block: "drop", round: "pop", image: "pop", from: "left", spread: 380, dur: 480, ease: "out" },
  "altar.breaking-red": { bar: "slam", block: "slam", round: "pop", image: "fade", from: "left", spread: 140, dur: 320, ease: "snap" },
  "altar.carbon-red": { bar: "wipe-r", block: "slide-r", round: "pop", image: "fade", from: "right", spread: 260, dur: 460, ease: "out" },
  "altar.magenta-wave": { bar: "rise", block: "rise", round: "pop", image: "pop", from: "center", spread: 220, dur: 650, ease: "out" },
};

const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);

/** The build a design uses: its own (packs carry one), its pack's, or the generic one. Pack data is
 *  checked here, so a bad value falls back instead of breaking the animation. */
export function buildOf(data: Pick<LowerThirdData, "build" | "pack">): LtBuild {
  const base = PACK_BUILDS[data.pack?.id ?? ""] ?? GENERIC_BUILD;
  const b = data.build;
  if (!b || typeof b !== "object") return base;
  return {
    bar: isMove(b.bar) ? b.bar : base.bar,
    block: isMove(b.block) ? b.block : base.block,
    round: isMove(b.round) ? b.round : base.round,
    image: isMove(b.image) ? b.image : base.image,
    from: b.from === "left" || b.from === "right" || b.from === "center" ? b.from : base.from,
    spread: num(b.spread, 0, 1500, base.spread),
    dur: num(b.dur, 120, 1500, base.dur),
    ease: b.ease in EASES ? b.ease : base.ease,
  };
}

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
function moveFrames(move: LtMove, el: LowerThirdElement): { from: Keyframe; to: Keyframe; origin: string } {
  const o = el.opacity ?? 1;
  const p = wipePad(el);
  const d = Math.round(Math.min(240, Math.max(60, el.w * 0.25)));
  const open = `inset(${-p}px ${-p}px ${-p}px ${-p}px)`;
  const clip = (from: string) => ({ from: { clipPath: from }, to: { clipPath: open }, origin: "center" });
  switch (move) {
    case "wipe":
      return clip(`inset(${-p}px ${el.w + p}px ${-p}px ${-p}px)`);
    case "wipe-r":
      return clip(`inset(${-p}px ${-p}px ${-p}px ${el.w + p}px)`);
    case "wipe-up":
      return clip(`inset(${el.h + p}px ${-p}px ${-p}px ${-p}px)`);
    case "wipe-down":
      return clip(`inset(${-p}px ${-p}px ${el.h + p}px ${-p}px)`);
    case "wipe-c":
      return clip(`inset(${-p}px ${Math.round(el.w / 2)}px ${-p}px ${Math.round(el.w / 2)}px)`);
    case "grow":
      return { from: { transform: "scaleX(0)", opacity: o }, to: { transform: "scaleX(1)", opacity: o }, origin: "left center" };
    case "grow-r":
      return { from: { transform: "scaleX(0)", opacity: o }, to: { transform: "scaleX(1)", opacity: o }, origin: "right center" };
    case "stretch":
      return { from: { transform: "scaleX(0)", opacity: 0 }, to: { transform: "scaleX(1)", opacity: o }, origin: "center" };
    case "pop":
      return { from: { transform: "scale(0.2)", opacity: 0 }, to: { transform: "scale(1)", opacity: o }, origin: "center" };
    case "spin":
      return { from: { transform: "rotate(-200deg) scale(0.2)", opacity: 0 }, to: { transform: "rotate(0deg) scale(1)", opacity: o }, origin: "center" };
    case "slide":
      return { from: { transform: `translateX(${-d}px)`, opacity: 0 }, to: { transform: "translateX(0px)", opacity: o }, origin: "center" };
    case "slide-r":
      return { from: { transform: `translateX(${d}px)`, opacity: 0 }, to: { transform: "translateX(0px)", opacity: o }, origin: "center" };
    case "drop":
      return { from: { transform: "translateY(-70px)", opacity: 0 }, to: { transform: "translateY(0px)", opacity: o }, origin: "center" };
    case "rise":
      return { from: { transform: "translateY(40px) scaleY(0.4)", opacity: 0 }, to: { transform: "translateY(0px) scaleY(1)", opacity: o }, origin: "center bottom" };
    case "swing":
      return { from: { transform: "perspective(900px) rotateX(-92deg)", opacity: 0 }, to: { transform: "perspective(900px) rotateX(0deg)", opacity: o }, origin: "center top" };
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
 * Each design's own build: packs have their own moves (Slant Blue slides in along its slant,
 * Citrus Pill pills stretch from the middle, Breaking Red slams in, ...); other designs wipe their
 * bars on and pop their badges. Elements start one after another across the design (or when their
 * `build.at` says), logos after the badge they sit on. The build off is the same in reverse,
 * faster. Text elements are left to the text effect.
 */
export function designMotion(data: Pick<LowerThirdData, "elements" | "pack" | "build">): DesignMotion {
  const b = buildOf(data);
  const ease = EASES[b.ease];
  const els = data.elements.filter((e) => roleOf(e) !== "text");
  const res: DesignMotion = { in: {}, out: {}, inMs: 0, outMs: 0 };
  if (!els.length) return res;
  const minX = Math.min(...els.map((e) => e.x));
  const maxX = Math.max(...els.map((e) => e.x + e.w));
  const width = Math.max(1, maxX - minX);
  const mid = (minX + maxX) / 2;
  const plan = els.map((el) => {
    const c = el.x + el.w / 2;
    const placed = b.from === "left" ? (c - minX) / width : b.from === "right" ? (maxX - c) / width : Math.abs(c - mid) / (width / 2);
    const t = num(el.build?.at, 0, 1, Math.min(1, Math.max(0, placed)));
    const role = roleOf(el) as Exclude<Role, "text">;
    const late = role === "image" && el.build?.at === undefined ? b.dur * 0.35 : 0; // logos land on their badge
    const dur = role === "round" || role === "image" ? Math.round(b.dur * 0.9) : b.dur;
    const move = isMove(el.build?.move) ? el.build.move : b[role];
    return { el, move, delay: Math.round(t * b.spread + late), dur };
  });
  const lastStart = Math.max(...plan.map((p) => p.delay));
  for (const { el, move, delay, dur } of plan) {
    const f = moveFrames(move, el);
    res.in[el.id] = { keyframes: [f.from, f.to], delay, duration: dur, easing: ease, origin: f.origin };
    const outDelay = Math.round((lastStart - delay) * 0.5);
    const outDur = Math.round(dur * 0.65);
    res.out[el.id] = { keyframes: [f.to, f.from], delay: outDelay, duration: outDur, easing: b.ease === "snap" ? ease : IN, origin: f.origin };
    res.inMs = Math.max(res.inMs, delay + dur);
    res.outMs = Math.max(res.outMs, outDelay + outDur);
  }
  return res;
}
