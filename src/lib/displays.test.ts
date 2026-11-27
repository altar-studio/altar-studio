import { describe, expect, it } from "vitest";
import { layoutDisplays, type MapBox } from "./displays";

const overlaps = (a: MapBox, b: MapBox) =>
  a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;

describe("display arrangement map (FR23)", () => {
  // macOS: Retina laptop (1512×982 pt @2x) with a 1920×1080 display to its right, tops aligned.
  const mac = [
    { key: "Monitor #41039@0,0", bounds: { x: 0, y: 0, width: 1512, height: 982 } },
    { key: "Monitor #14931@1512,0", bounds: { x: 1512, y: 0, width: 1920, height: 1080 } },
  ];

  it("draws displays side by side in their real arrangement", () => {
    const map = layoutDisplays(mac, 560, 150);
    const [laptop, external] = map.boxes;
    expect(overlaps(laptop, external)).toBe(false);
    expect(laptop.left).toBe(0);
    expect(external.left).toBeCloseTo(laptop.width);
    expect(laptop.top).toBe(0);
    expect(external.top).toBe(0);
    // Proportions survive scaling: the external display is wider and taller.
    expect(external.width / laptop.width).toBeCloseTo(1920 / 1512);
    expect(external.height / laptop.height).toBeCloseTo(1080 / 982);
  });

  it("fits the whole arrangement in the box", () => {
    const map = layoutDisplays(mac, 560, 150);
    expect(map.width).toBeLessThanOrEqual(560 + 1e-9);
    expect(map.height).toBeLessThanOrEqual(150 + 1e-9);
    expect(Math.max(map.width / 560, map.height / 150)).toBeCloseTo(1);
    for (const b of map.boxes) {
      expect(b.left + b.width).toBeLessThanOrEqual(map.width + 1e-9);
      expect(b.top + b.height).toBeLessThanOrEqual(map.height + 1e-9);
    }
  });

  it("handles displays left of and above the main one", () => {
    const map = layoutDisplays(
      [
        { key: "main", bounds: { x: 0, y: 0, width: 1920, height: 1080 } },
        { key: "left", bounds: { x: -1280, y: -300, width: 1280, height: 1024 } },
      ],
      560,
      150,
    );
    const [main, left] = map.boxes;
    expect(left.left).toBe(0);
    expect(left.top).toBe(0);
    expect(main.left).toBeCloseTo(left.width);
    expect(main.top).toBeGreaterThan(0);
    expect(overlaps(main, left)).toBe(false);
  });

  it("returns an empty map without displays", () => {
    expect(layoutDisplays([], 560, 150)).toEqual({ width: 0, height: 0, boxes: [] });
  });
});
