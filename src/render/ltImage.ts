/* A picked image (a logo) in its lower-third slot: where it sits once scaled, moved, cropped,
 * turned and recoloured (the field's `adjust`). Pure layout and CSS, shared by the renderer and
 * the logo picker. Values are checked here, so a hand-edited or imported template can't break
 * the drawing. */
import type { LowerThirdData, LowerThirdElement, LtImageAdjust } from "../lib/types";

/** Badge text ("Badge text (no logo)") stands in for the logo: a text element showing only the
 *  `badge` field is left out while the `logo` image field has an image, so the two never overlap. */
export function hiddenByLogo(el: LowerThirdElement, data: LowerThirdData) {
  if (el.type !== "text" || !/^\s*\{\{\s*badge\s*\}\}\s*$/.test(el.text ?? "")) return false;
  const logo = data.fields.find((f) => f.key === "logo");
  return logo?.type === "image" && !!logo.value;
}

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Slot {
  w: number;
  h: number;
  fit?: "contain" | "cover";
}

const num = (v: unknown, lo: number, hi: number, dflt: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : dflt);
const round = (n: number) => Math.round(n * 100) / 100 || 0; // never -0

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 6;
/** At least this much of the image stays after cropping, each way. */
const KEEP = 0.05;

/** A fresh adjustment: the whole image, fitted and centred. */
export function defaultAdjust(src: { w: number; h: number }): LtImageAdjust {
  return { src: { w: src.w, h: src.h }, zoom: 1, x: 0, y: 0, crop: [0, 0, 0, 0], rotate: 0, opacity: 1 };
}

/** The adjustment with every value in range (and defaults for anything missing). */
export function cleanAdjust(a: Partial<LtImageAdjust> | undefined): LtImageAdjust {
  const src = { w: num(a?.src?.w, 1, 100000, 1), h: num(a?.src?.h, 1, 100000, 1) };
  const c = Array.isArray(a?.crop) ? a.crop : [0, 0, 0, 0];
  let [t, r, b, l] = [0, 1, 2, 3].map((i) => num(c[i], 0, 1 - KEEP, 0));
  // Opposite edges can't trim more than the whole image between them.
  const fitPair = (p: number, q: number) => (p + q > 1 - KEEP ? [(p / (p + q)) * (1 - KEEP), (q / (p + q)) * (1 - KEEP)] : [p, q]);
  [l, r] = fitPair(l, r);
  [t, b] = fitPair(t, b);
  const color = a?.color && ["tint", "solid", "mono"].includes(a.color.mode) && typeof a.color.value === "string" ? { mode: a.color.mode, value: a.color.value, amount: num(a.color.amount, 0, 1, 1) } : undefined;
  return {
    src,
    zoom: num(a?.zoom, ZOOM_MIN, ZOOM_MAX, 1),
    x: num(a?.x, -2, 2, 0),
    y: num(a?.y, -2, 2, 0),
    fit: a?.fit === "cover" || a?.fit === "contain" ? a.fit : undefined,
    crop: [t, r, b, l],
    rotate: num(a?.rotate, -360, 360, 0),
    flipX: !!a?.flipX,
    flipY: !!a?.flipY,
    opacity: num(a?.opacity, 0, 1, 1),
    ...(color ? { color } : {}),
  };
}

/**
 * Where an adjusted image goes in a w×h slot. `view` is the visible (cropped) part, in slot px
 * before turning; `img` is the whole image inside it, so `view` clips away the crop. The fitted
 * size takes the turn into account, so a turned logo still fits the slot at zoom 1.
 */
export function imageLayout(adjust: Partial<LtImageAdjust> | undefined, slot: Slot): { view: Box; img: Box; transform?: string } {
  const a = cleanAdjust(adjust);
  const [t, r, b, l] = a.crop;
  const W = a.src.w;
  const H = a.src.h;
  const cw = W * (1 - l - r);
  const ch = H * (1 - t - b);
  const rad = (a.rotate * Math.PI) / 180;
  const bw = Math.abs(cw * Math.cos(rad)) + Math.abs(ch * Math.sin(rad));
  const bh = Math.abs(cw * Math.sin(rad)) + Math.abs(ch * Math.cos(rad));
  const fit = a.fit ?? slot.fit ?? "contain";
  const s0 = fit === "cover" ? Math.max(slot.w / bw, slot.h / bh) : Math.min(slot.w / bw, slot.h / bh);
  const s = s0 * a.zoom;
  const vw = cw * s;
  const vh = ch * s;
  const box = (left: number, top: number, width: number, height: number): Box => ({ left: round(left), top: round(top), width: round(width), height: round(height) });
  const parts: string[] = [];
  if (a.rotate) parts.push(`rotate(${round(a.rotate)}deg)`);
  if (a.flipX || a.flipY) parts.push(`scale(${a.flipX ? -1 : 1}, ${a.flipY ? -1 : 1})`);
  return {
    view: box((slot.w - vw) / 2 + a.x * slot.w, (slot.h - vh) / 2 + a.y * slot.h, vw, vh),
    img: box(-l * W * s, -t * H * s, W * s, H * s),
    transform: parts.length ? parts.join(" ") : undefined,
  };
}

/** Recolouring: a filter on the image, and a colour layer in the image's shape over it. */
export function colorLayers(adjust: Partial<LtImageAdjust> | undefined, src: string): { filter?: string; overlay?: Record<string, string | number> } {
  const c = cleanAdjust(adjust).color;
  if (!c || c.amount <= 0) return {};
  if (c.mode === "mono") return { filter: `grayscale(${round(c.amount)})` };
  const url = `url("${src.replace(/"/g, '\\"')}")`;
  return {
    overlay: {
      background: c.value,
      opacity: round(c.amount),
      // Tint keeps the logo's light and shade and takes the colour's hue; solid fills its shape.
      mixBlendMode: c.mode === "tint" ? "color" : "normal",
      maskImage: url,
      WebkitMaskImage: url,
      maskSize: "100% 100%",
      WebkitMaskSize: "100% 100%",
      maskRepeat: "no-repeat",
      WebkitMaskRepeat: "no-repeat",
    },
  };
}

/** Crop that trims an image's empty edges: transparent, or (with no transparency) its plain
 *  background colour, from RGBA pixels. Leaves a hair of margin; none when nothing to trim. */
export function trimCrop(px: Uint8ClampedArray, w: number, h: number): [number, number, number, number] {
  const at = (x: number, y: number) => (y * w + x) * 4;
  let transparent = false;
  for (let i = 3; i < px.length; i += 4)
    if (px[i] < 250) {
      transparent = true;
      break;
    }
  const bg = [px[0], px[1], px[2]];
  const empty = (x: number, y: number) => {
    const i = at(x, y);
    if (transparent) return px[i + 3] < 12;
    return Math.abs(px[i] - bg[0]) + Math.abs(px[i + 1] - bg[1]) + Math.abs(px[i + 2] - bg[2]) < 24;
  };
  let top = 0;
  let bottom = h - 1;
  let left = 0;
  let right = w - 1;
  const rowEmpty = (y: number) => {
    for (let x = 0; x < w; x++) if (!empty(x, y)) return false;
    return true;
  };
  const colEmpty = (x: number) => {
    for (let y = top; y <= bottom; y++) if (!empty(x, y)) return false;
    return true;
  };
  while (top < bottom && rowEmpty(top)) top++;
  while (bottom > top && rowEmpty(bottom)) bottom--;
  while (left < right && colEmpty(left)) left++;
  while (right > left && colEmpty(right)) right--;
  if (top >= bottom || left >= right) return [0, 0, 0, 0];
  const m = Math.round(Math.max(w, h) * 0.01);
  return [Math.max(0, top - m) / h, Math.max(0, w - 1 - right - m) / w, Math.max(0, h - 1 - bottom - m) / h, Math.max(0, left - m) / w].map((v) => Math.round(v * 10000) / 10000) as [number, number, number, number];
}
