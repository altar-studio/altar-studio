import { describe, expect, it } from "vitest";
import { cleanAdjust, colorLayers, defaultAdjust, hiddenByLogo, imageLayout, trimCrop } from "./ltImage";
import type { LowerThirdData } from "../lib/types";

const wide = defaultAdjust({ w: 400, h: 200 });

describe("logo layout in its slot", () => {
  it("fits the whole image, centred, by default", () => {
    const { view, img, transform } = imageLayout(wide, { w: 100, h: 100 });
    expect(view).toEqual({ left: 0, top: 25, width: 100, height: 50 });
    expect(img).toEqual({ left: 0, top: 0, width: 100, height: 50 });
    expect(transform).toBeUndefined();
  });

  it("fills the slot when set to cover", () => {
    const { view } = imageLayout({ ...wide, fit: "cover" }, { w: 100, h: 100 });
    expect(view).toEqual({ left: -50, top: 0, width: 200, height: 100 });
  });

  it("zooms and moves relative to the slot", () => {
    const { view } = imageLayout({ ...wide, zoom: 2, x: 0.1, y: -0.2 }, { w: 100, h: 100 });
    expect(view.width).toBe(200);
    expect(view.left).toBe(-50 + 10);
    expect(view.top).toBe(0 - 20);
  });

  it("crops to the kept part and offsets the whole image inside it", () => {
    // Keep the right half: the kept part (200×200) fits the 100×100 slot at half size.
    const { view, img } = imageLayout({ ...wide, crop: [0, 0, 0, 0.5] }, { w: 100, h: 100 });
    expect(view).toEqual({ left: 0, top: 0, width: 100, height: 100 });
    expect(img).toEqual({ left: -100, top: 0, width: 200, height: 100 });
  });

  it("still fits when turned a quarter", () => {
    const { view, transform } = imageLayout({ ...wide, rotate: 90 }, { w: 100, h: 100 });
    // Turned, the 400×200 image stands 200 wide and 400 tall, so it fits by height at a quarter
    // size: 100×50 before the turn, 50 wide and 100 tall on screen.
    expect(view.width).toBe(100);
    expect(view.height).toBe(50);
    expect(transform).toBe("rotate(90deg)");
    expect(imageLayout({ ...wide, flipX: true }, { w: 100, h: 100 }).transform).toBe("scale(-1, 1)");
  });
});

describe("checking adjustments", () => {
  it("keeps values in range and fills in what is missing", () => {
    const a = cleanAdjust({ zoom: 99, x: Number.NaN, crop: [0.7, 0.7, 2, -1] as never, opacity: 4, color: { mode: "glow", value: "#fff", amount: 1 } as never });
    expect(a.zoom).toBe(6);
    expect(a.x).toBe(0);
    expect(a.opacity).toBe(1);
    expect(a.color).toBeUndefined();
    // Opposite edges never trim the whole image away.
    expect(a.crop[1] + a.crop[3]).toBeLessThan(1);
    expect(a.crop[0] + a.crop[2]).toBeLessThan(1);
    expect(a.src).toEqual({ w: 1, h: 1 });
  });

  it("recolours with a filter or a colour layer in the image's shape", () => {
    expect(colorLayers({ ...wide, color: { mode: "mono", value: "", amount: 1 } }, "x.png").filter).toBe("grayscale(1)");
    const tint = colorLayers({ ...wide, color: { mode: "tint", value: "#ff0000", amount: 0.5 } }, "x.png").overlay!;
    expect(tint.mixBlendMode).toBe("color");
    expect(tint.opacity).toBe(0.5);
    expect(tint.maskImage).toBe('url("x.png")');
    expect(colorLayers({ ...wide, color: { mode: "solid", value: "#fff", amount: 1 } }, "x.png").overlay!.mixBlendMode).toBe("normal");
    expect(colorLayers(wide, "x.png")).toEqual({});
  });
});

describe("trimming empty edges", () => {
  const image = (w: number, h: number, fill: (x: number, y: number) => [number, number, number, number]) => {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(fill(x, y), (y * w + x) * 4);
    return px;
  };

  it("cuts transparent margins around a logo", () => {
    // 100×50, with the logo at x 20–79, y 10–39.
    const px = image(100, 50, (x, y) => (x >= 20 && x < 80 && y >= 10 && y < 40 ? [255, 0, 0, 255] : [0, 0, 0, 0]));
    const [t, r, b, l] = trimCrop(px, 100, 50);
    expect(l).toBeCloseTo(0.19, 2);
    expect(r).toBeCloseTo(0.19, 2);
    expect(t).toBeCloseTo(0.18, 2);
    expect(b).toBeCloseTo(0.18, 2);
  });

  it("cuts a plain background when the image has no transparency", () => {
    const px = image(60, 60, (x, y) => (x >= 30 && y >= 30 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
    const [t, , , l] = trimCrop(px, 60, 60);
    expect(t).toBeGreaterThan(0.45);
    expect(l).toBeGreaterThan(0.45);
  });

  it("leaves a blank image alone", () => {
    expect(trimCrop(image(10, 10, () => [0, 0, 0, 0]), 10, 10)).toEqual([0, 0, 0, 0]);
  });
});

describe("badge text and the logo", () => {
  const badge = { id: "b", type: "text" as const, x: 0, y: 0, w: 10, h: 10, text: "{{badge}}" };
  const headline = { ...badge, id: "h", text: "{{headline}}" };
  const data = (logo: string) => ({
    elements: [badge, headline],
    fields: [
      { key: "headline", label: "Headline", value: "Pastor" },
      { key: "badge", label: "Badge text (no logo)", value: "Grace" },
      { key: "logo", label: "Logo (optional)", value: logo, type: "image" as const },
    ],
  }) as unknown as LowerThirdData;

  it("shows the badge text while no logo is picked", () => {
    expect(hiddenByLogo(badge, data(""))).toBe(false);
  });

  it("hides the badge text once a logo is picked, and nothing else", () => {
    expect(hiddenByLogo(badge, data("abc123"))).toBe(true);
    expect(hiddenByLogo(headline, data("abc123"))).toBe(false);
    expect(hiddenByLogo({ ...badge, text: "{{badge}} · {{headline}}" }, data("abc123"))).toBe(false);
  });
});
