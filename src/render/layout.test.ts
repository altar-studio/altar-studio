import { describe, expect, it } from "vitest";
import type { Asset, BreakerData } from "@/lib/types";
import { breakerSlide, ltBodySizeCap, type LayoutContext } from "./layout";

function asset(hash: string, kind: Asset["kind"], meta: Asset["meta"] = {}): Asset {
  return { hash, name: hash, ext: "", kind, mime: "", size: 1, path: `/assets/${hash}`, meta, archived: false, createdAt: 0 };
}

const assets: Record<string, Asset> = {
  img: asset("img", "image", { width: 800, height: 400, thumb: "img-thumb" }),
  vid: asset("vid", "video", { width: 1280, height: 720, thumb: "vid-thumb" }),
  "vid-thumb": asset("vid-thumb", "image"),
  bare: asset("bare", "video"),
};

const lc: LayoutContext = {
  canvas: { w: 1920, h: 1080 },
  theme: () => undefined,
  defaults: {},
  asset: (h) => (h ? assets[h] : undefined),
  feed: () => undefined,
  minFontSize: 30,
  breaker: () => undefined,
};

const data = (logoHash?: string): BreakerData => ({
  mode: "held",
  durationMs: 0,
  logoHash,
  logoScale: 45,
  background: { type: "color", color: "#000", fit: "fill", dim: 0, loop: false, muted: true },
});

describe("breakerSlide logo", () => {
  it("keeps an image logo exactly as before", () => {
    const s = breakerSlide("b", "Logo", data("img"), lc);
    expect(s.ready).toBe(true);
    expect(s.breaker).toStrictEqual({ logoSrc: "/assets/img", logoScale: 45, title: undefined, subtitle: undefined, titleColor: undefined });
  });

  it("marks a video logo with its poster frame and natural height", () => {
    const s = breakerSlide("b", "Logo", data("vid"), lc);
    expect(s.ready).toBe(true);
    expect(s.breaker).toMatchObject({ logoSrc: "/assets/vid", logoKind: "video", logoPoster: "/assets/vid-thumb", logoHeight: 720, logoScale: 45 });
  });

  it("plays a video logo that has not been probed yet", () => {
    const s = breakerSlide("b", "Logo", data("bare"), lc);
    expect(s.ready).toBe(true);
    expect(s.breaker).toMatchObject({ logoSrc: "/assets/bare", logoKind: "video", logoPoster: undefined, logoHeight: undefined });
  });

  it("is not ready when the logo file is missing", () => {
    const s = breakerSlide("b", "Logo", data("gone"), lc);
    expect(s.ready).toBe(false);
    expect(s.notReadyReason).toBe("Logo file is missing");
  });
});

describe("lower-third text size by length", () => {
  it("gets progressively smaller as the text gets longer", () => {
    const sizes = [60, 100, 200, 300, 400].map(ltBodySizeCap);
    for (let i = 1; i < sizes.length; i++) expect(sizes[i]).toBeLessThan(sizes[i - 1]);
    expect(ltBodySizeCap(100)).toBeCloseTo(70, 0);
    expect(ltBodySizeCap(200)).toBeCloseTo(49.5, 0);
    expect(ltBodySizeCap(300)).toBeCloseTo(40.4, 0);
  });

  it("leaves short lines effectively uncapped", () => {
    expect(ltBodySizeCap(0)).toBe(700);
    expect(ltBodySizeCap(20)).toBeGreaterThan(150);
  });
});
