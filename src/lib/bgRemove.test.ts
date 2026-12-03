import { describe, expect, it } from "vitest";
import { analyzeBackground, applyMask, cutout, PLAIN_BACKGROUND_MIN } from "./bgRemove";

type Px = (x: number, y: number) => [number, number, number, number?];

function image(w: number, h: number, f: Px): Uint8ClampedArray {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b, a = 255] = f(x, y);
      px.set([r, g, b, a], (y * w + x) * 4);
    }
  return px;
}

const alpha = (px: Uint8ClampedArray, w: number, x: number, y: number) => px[(y * w + x) * 4 + 3];
const rgb = (px: Uint8ClampedArray, w: number, x: number, y: number) => Array.from(px.slice((y * w + x) * 4, (y * w + x) * 4 + 3));

const WHITE: [number, number, number] = [255, 255, 255];
const NAVY: [number, number, number] = [20, 30, 90];

/** 40×40 white image with a navy ring (outer 10..30, 4 px thick) around a white hole. */
const ring: Px = (x, y) => {
  const inOuter = x >= 10 && x < 30 && y >= 10 && y < 30;
  const inHole = x >= 14 && x < 26 && y >= 14 && y < 26;
  return inOuter && !inHole ? NAVY : WHITE;
};

describe("analyzeBackground", () => {
  it("finds a plain background", () => {
    const info = analyzeBackground(image(40, 40, ring), 40, 40);
    expect(info.color).toEqual(WHITE);
    expect(info.borderMatch).toBe(1);
  });

  it("does not take a photo-like border for a plain background", () => {
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) % 256);
    const info = analyzeBackground(image(40, 40, () => [rand(), rand(), rand()]), 40, 40);
    expect(info.borderMatch).toBeLessThan(PLAIN_BACKGROUND_MIN);
  });
});

describe("cutout", () => {
  it("clears the background around a logo and keeps the logo", () => {
    const out = cutout(image(40, 40, ring), 40, 40);
    expect(alpha(out, 40, 0, 0)).toBe(0);
    expect(alpha(out, 40, 5, 20)).toBe(0);
    expect(alpha(out, 40, 12, 20)).toBe(255);
    expect(rgb(out, 40, 12, 20)).toEqual(NAVY);
  });

  it("keeps enclosed background-coloured areas unless asked", () => {
    const px = image(40, 40, ring);
    expect(alpha(cutout(px, 40, 40), 40, 20, 20)).toBe(255);
    expect(alpha(cutout(px, 40, 40, { enclosed: true }), 40, 20, 20)).toBe(0);
  });

  it("clears an enclosed area where it is clicked, and brings it back", () => {
    const px = image(40, 40, ring);
    const cleared = cutout(px, 40, 40, { edits: [{ x: 0.5, y: 0.5, mode: "clear" }] });
    expect(alpha(cleared, 40, 20, 20)).toBe(0);
    expect(alpha(cleared, 40, 12, 20)).toBe(255); // the ring is untouched
    const back = cutout(px, 40, 40, { enclosed: true, edits: [{ x: 0.5, y: 0.5, mode: "keep" }] });
    expect(alpha(back, 40, 20, 20)).toBe(255);
    expect(alpha(back, 40, 0, 0)).toBe(0); // outside stays cleared: the ring separates them
  });

  it("follows a gradient background", () => {
    const w = 60;
    const px = image(w, 40, (x, y) => (x >= 25 && x < 35 && y >= 15 && y < 25 ? NAVY : [255 - x * 1.5, 255 - x * 1.5, 255 - x]));
    const out = cutout(px, w, 40);
    for (const x of [0, 20, 40, 59]) expect(alpha(out, w, x, 5)).toBe(0);
    expect(alpha(out, w, 30, 20)).toBe(255);
  });

  it("gives an anti-aliased edge partial alpha and removes the background's tint", () => {
    // A red block whose left edge column is a 50% blend with the white background.
    const RED: [number, number, number] = [200, 20, 20];
    const px = image(40, 40, (x, y) => {
      if (y < 10 || y >= 30 || x < 15 || x >= 30) return WHITE;
      if (x === 15) return [(200 + 255) / 2, (20 + 255) / 2, (20 + 255) / 2];
      return RED;
    });
    const out = cutout(px, 40, 40);
    const a = alpha(out, 40, 15, 20);
    expect(a).toBeGreaterThan(100);
    expect(a).toBeLessThan(155);
    const [r, g, b] = rgb(out, 40, 15, 20);
    expect(r).toBeGreaterThan(185);
    expect(g).toBeLessThan(40);
    expect(b).toBeLessThan(40);
  });

  it("keeps an image's existing transparency", () => {
    const px = image(20, 20, (x, y) => (x < 10 ? [255, 255, 255, 0] : y < 10 ? NAVY : WHITE));
    const out = cutout(px, 20, 20);
    expect(alpha(out, 20, 2, 2)).toBe(0);
    expect(alpha(out, 20, 15, 5)).toBe(255);
  });
});

describe("applyMask", () => {
  it("uses the mask as alpha without raising existing transparency", () => {
    const px = image(2, 1, (x) => [10, 20, 30, x === 0 ? 255 : 40]);
    const out = applyMask(px, [128, 255]);
    expect(Array.from(out)).toEqual([10, 20, 30, 128, 10, 20, 30, 40]);
  });
});
