import { describe, expect, it } from "vitest";
import type { Asset, BreakerData, FeedData } from "@/lib/types";
import { lowerThirdPackDesigns } from "@/lowerthirds/packs";
import { breakerSlide, designTextSlots, growDesign, growRoom, ltBodySizeCap, type LayoutContext } from "./layout";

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

describe("camera background readiness", () => {
  const feed = (f: Partial<FeedData>): FeedData => ({ type: "local", mirror: false, fit: "fill", fallback: { type: "black" }, ...f });
  const camera = (f: FeedData | undefined) =>
    breakerSlide("b", "Camera", { ...data(), background: { type: "camera", feedId: "f", fit: "fill", dim: 0, loop: false, muted: true } }, { ...lc, feed: () => f });

  it("is ready for a paired phone and an RTSP camera", () => {
    expect(camera(feed({ type: "phone", deviceId: "952de7ba" })).ready).toBe(true);
    expect(camera(feed({ type: "ip", url: "rtsp://192.168.1.20:554/stream1" })).ready).toBe(true);
    expect(camera(feed({ type: "local", deviceId: "cam" })).ready).toBe(true);
  });

  it("is not ready when the feed has no source", () => {
    expect(camera(feed({ type: "phone" })).notReadyReason).toBe("Choose a phone for this camera feed");
    expect(camera(feed({ type: "ip", url: "http://x" })).notReadyReason).toBe("Network camera needs an rtsp:// address");
    expect(camera(undefined).notReadyReason).toBe("Camera feed is not mapped on this computer");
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

describe("lower-third growth for long text", () => {
  const height = (els: { y: number; h: number }[]) => Math.max(...els.map((e) => e.y + e.h)) - Math.min(...els.map((e) => e.y));

  it("lets a bar beside a tall badge grow until the whole design reaches the limit", () => {
    const red = lowerThirdPackDesigns().find((p) => p.id === "altar.faceted-badge")!.templates[0].data;
    const body = designTextSlots(red).body!;
    expect(height(red.elements)).toBe(300);
    // The badge used to take up almost all the room: only 67 px was left for the bar.
    const grow = growRoom(red.elements, body, 400);
    expect(grow).toBeGreaterThan(150);
    expect(height(growDesign(red.elements, body, grow))).toBeLessThanOrEqual(1080 * 0.34);
    expect(height(growDesign(red.elements, body, grow + 10))).toBeGreaterThan(1080 * 0.34);
  });

  it("grows a plain bar only up to the limit", () => {
    const bar = { id: "bar", type: "rect" as const, x: 100, y: 850, w: 1200, h: 150 };
    const text = { id: "t", type: "text" as const, x: 140, y: 860, w: 1100, h: 130 };
    expect(growRoom([bar, text], text, 500)).toBeLessThanOrEqual(Math.round(1080 * 0.34) - 150);
    expect(growRoom([bar, text], text, 50)).toBe(50);
  });
});
