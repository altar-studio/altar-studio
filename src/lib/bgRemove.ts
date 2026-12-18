/* "Remove background" for logos and graphics on a plain background, run on the image's pixels in
 * the webview: no model and no download, on every platform. Photos use the subject mask instead
 * (`subjectMask` in api.ts; Apple Vision on macOS) and `applyMask` here.
 *
 * 1. The background colour is the median of the image's outer border.
 * 2. A flood fill from the border follows pixels close to a slowly *drifting* reference colour, so
 *    gradients, paper grain and JPEG noise are followed, but a logo's edge stops it.
 * 3. Background-coloured areas the logo encloses (inside letters, inside an outline) stay unless
 *    `enclosed` is on: colour cannot tell them from white parts of the logo (a white cross on a blue
 *    disc), so that is the user's call, and so are clicks that clear or restore one area.
 * 4. Edge pixels get partial alpha by placing their colour between the local background and the
 *    nearby logo colour, then the background's tint is taken back out of them, so the logo shows no
 *    white fringe on a dark slide. */

export type Rgb = [number, number, number];

/** A click on the image: clear the area there, or bring a cleared area back. x, y are 0..1. */
export interface CutoutEdit {
  x: number;
  y: number;
  mode: "clear" | "keep";
}

export interface CutoutOptions {
  /** How far (0..1) a colour may be from the background's and still count as background. */
  tolerance?: number;
  /** Also clear background-coloured areas the logo encloses. */
  enclosed?: boolean;
  /** Clicks, applied in order. */
  edits?: CutoutEdit[];
}

export interface BackgroundInfo {
  /** Median colour of the outer border. */
  color: Rgb;
  /** Share of the border close to that colour: ~1 for a logo on a plain background, low for a photo. */
  borderMatch: number;
}

export const DEFAULT_TOLERANCE = 0.11;
/** Border match from which an image counts as a graphic on a plain background. */
export const PLAIN_BACKGROUND_MIN = 0.9;

const DRIFT = 0.15; // how fast the flood's reference colour follows the pixels it crosses
const BAND = 2; // edge band (px) that gets partial alpha
const OPAQUE = 128; // source alpha below this is already background

/** Squared colour distance threshold for a tolerance (distance = RMS over the 3 channels, 0..255). */
const tol2 = (t: number) => (t * 255) ** 2 * 3;

function borderIndices(w: number, h: number): number[] {
  const out: number[] = [];
  for (let x = 0; x < w; x++) out.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y++) out.push(y * w, y * w + w - 1);
  return h === 1 ? out.slice(0, w) : out;
}

export function analyzeBackground(px: Uint8ClampedArray, w: number, h: number, tolerance = DEFAULT_TOLERANCE): BackgroundInfo {
  const border = borderIndices(w, h);
  const opaque = border.filter((i) => px[i * 4 + 3] >= OPAQUE);
  const median = (k: number) => {
    const v = opaque.map((i) => px[i * 4 + k]).sort((a, b) => a - b);
    return v.length ? v[v.length >> 1] : 255;
  };
  const color: Rgb = [median(0), median(1), median(2)];
  const t = tol2(tolerance) * 2.25;
  let match = 0;
  for (const i of border) {
    const o = i * 4;
    if (px[o + 3] < OPAQUE) match++;
    else if ((px[o] - color[0]) ** 2 + (px[o + 1] - color[1]) ** 2 + (px[o + 2] - color[2]) ** 2 < t) match++;
  }
  return { color, borderMatch: border.length ? match / border.length : 0 };
}

/** RGBA copy of the image with its plain background made transparent. */
export function cutout(px: Uint8ClampedArray, w: number, h: number, opts: CutoutOptions = {}): Uint8ClampedArray {
  const n = w * h;
  const t2 = tol2(opts.tolerance ?? DEFAULT_TOLERANCE);
  const { color: bg } = analyzeBackground(px, w, h, opts.tolerance);
  const isBg = new Uint8Array(n);
  const ref = new Uint8ClampedArray(n * 3); // the flood's reference colour per pixel (bytes: big images)
  const queue = new Int32Array(n);
  const near = (i: number, r0: number, r1: number, r2: number) => {
    const o = i * 4;
    return (px[o] - r0) ** 2 + (px[o + 1] - r1) ** 2 + (px[o + 2] - r2) ** 2 < t2;
  };
  const setRef = (i: number, r0: number, r1: number, r2: number) => {
    ref[i * 3] = r0;
    ref[i * 3 + 1] = r1;
    ref[i * 3 + 2] = r2;
  };

  /** Breadth-first fill from the queued pixels; `take(j)` decides and marks a neighbour. */
  const flood = (head: number, tail: number, take: (j: number, r0: number, r1: number, r2: number) => boolean) => {
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      const r0 = ref[i * 3];
      const r1 = ref[i * 3 + 1];
      const r2 = ref[i * 3 + 2];
      const visit = (j: number) => {
        if (!take(j, r0, r1, r2)) return;
        const o = j * 4;
        setRef(j, r0 + (px[o] - r0) * DRIFT, r1 + (px[o + 1] - r1) * DRIFT, r2 + (px[o + 2] - r2) * DRIFT);
        queue[tail++] = j;
      };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
    }
  };
  const clearFrom = (j: number, r0: number, r1: number, r2: number) => {
    if (isBg[j] || !near(j, r0, r1, r2)) return false;
    isBg[j] = 1;
    return true;
  };

  // Already transparent pixels are background; with `enclosed`, so is every background-coloured pixel.
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (px[o + 3] < OPAQUE || (opts.enclosed && near(i, bg[0], bg[1], bg[2]))) {
      isBg[i] = 1;
      setRef(i, px[o], px[o + 1], px[o + 2]);
    }
  }

  // Flood from the border pixels that look like the background.
  let tail = 0;
  const seedT = t2 * 2.25;
  for (const i of borderIndices(w, h)) {
    const o = i * 4;
    if (isBg[i] && px[o + 3] < OPAQUE) continue;
    if ((px[o] - bg[0]) ** 2 + (px[o + 1] - bg[1]) ** 2 + (px[o + 2] - bg[2]) ** 2 < seedT) {
      isBg[i] = 1;
      setRef(i, px[o], px[o + 1], px[o + 2]);
      queue[tail++] = i;
    }
  }
  flood(0, tail, clearFrom);

  // Clicks: clear the area under a click, or bring a cleared one back.
  for (const e of opts.edits ?? []) {
    const s = Math.min(h - 1, Math.max(0, Math.floor(e.y * h))) * w + Math.min(w - 1, Math.max(0, Math.floor(e.x * w)));
    const o = s * 4;
    setRef(s, px[o], px[o + 1], px[o + 2]);
    queue[0] = s;
    if (e.mode === "clear") {
      if (isBg[s]) continue;
      isBg[s] = 1;
      flood(0, 1, clearFrom);
    } else {
      if (!isBg[s] || px[o + 3] < OPAQUE) continue;
      isBg[s] = 0;
      flood(0, 1, (j, r0, r1, r2) => {
        if (!isBg[j] || px[j * 4 + 3] < OPAQUE || !near(j, r0, r1, r2)) return false;
        isBg[j] = 0;
        return true;
      });
    }
  }

  // Pixels within BAND of the background (separable box dilation of the mask).
  const rowNear = new Uint8Array(n);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      for (let d = -BAND; d <= BAND; d++) {
        const xx = x + d;
        if (xx >= 0 && xx < w && isBg[i + d]) {
          rowNear[i] = 1;
          break;
        }
      }
    }
  const out = new Uint8ClampedArray(px);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      if (isBg[i]) {
        out[o + 3] = 0;
        continue;
      }
      let edge = false;
      for (let d = -BAND; d <= BAND && !edge; d++) {
        const yy = y + d;
        if (yy >= 0 && yy < h && rowNear[i + d * w]) edge = true;
      }
      if (!edge) continue;

      // Local background: mean reference colour of the background pixels around it.
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      let bn = 0;
      for (let dy = -BAND; dy <= BAND; dy++)
        for (let dx = -BAND; dx <= BAND; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (!isBg[j] || px[j * 4 + 3] < OPAQUE) continue;
          b0 += ref[j * 3];
          b1 += ref[j * 3 + 1];
          b2 += ref[j * 3 + 2];
          bn++;
        }
      if (!bn) continue; // only next to already-transparent pixels: keep as is
      b0 /= bn;
      b1 /= bn;
      b2 /= bn;
      // Local logo colour: the nearby logo pixel farthest from that background.
      let f0 = px[o];
      let f1 = px[o + 1];
      let f2 = px[o + 2];
      let fd = (f0 - b0) ** 2 + (f1 - b1) ** 2 + (f2 - b2) ** 2;
      for (let dy = -3; dy <= 3; dy++)
        for (let dx = -3; dx <= 3; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const j = yy * w + xx;
          if (isBg[j]) continue;
          const q = j * 4;
          const d = (px[q] - b0) ** 2 + (px[q + 1] - b1) ** 2 + (px[q + 2] - b2) ** 2;
          if (d > fd) {
            fd = d;
            f0 = px[q];
            f1 = px[q + 1];
            f2 = px[q + 2];
          }
        }
      const len2 = fd;
      const a = len2 < 1 ? 1 : Math.min(1, Math.max(0, ((px[o] - b0) * (f0 - b0) + (px[o + 1] - b1) * (f1 - b1) + (px[o + 2] - b2) * (f2 - b2)) / len2));
      out[o + 3] = Math.round(Math.min(a * 255, px[o + 3]));
      if (a > 0.02) {
        out[o] = (px[o] - (1 - a) * b0) / a;
        out[o + 1] = (px[o + 1] - (1 - a) * b1) / a;
        out[o + 2] = (px[o + 2] - (1 - a) * b2) / a;
      }
    }
  return out;
}

/** RGBA copy of the image with `mask` (0..255 per pixel, same size) as its transparency. */
export function applyMask(px: Uint8ClampedArray, mask: ArrayLike<number>): Uint8ClampedArray {
  const out = new Uint8ClampedArray(px);
  for (let i = 0, o = 3; o < out.length; i++, o += 4) out[o] = Math.min(out[o], mask[i]);
  return out;
}
