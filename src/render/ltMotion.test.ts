import { describe, expect, it } from "vitest";
import type { LowerThirdElement, LtBuild } from "@/lib/types";
import { lowerThirdPackDesigns } from "@/lowerthirds/packs";
import { DEFAULT_LT_MOTION } from "./defaults";
import { designMotion, ltSchedule, ltTimings, overlayTexts, roleOf, textInTiming, textOutTiming } from "./ltMotion";

const el = (id: string, x: number, w: number, h: number, extra: Partial<LowerThirdElement> = {}): LowerThirdElement => ({ id, type: "rect", x, y: 800, w, h, ...extra });

describe("lower-third text timing", () => {
  it("types one character after another", () => {
    const t = textInTiming("type", "Hello world", 1);
    expect(t.unit).toBe("char");
    expect(t.total).toBeGreaterThan(150);
  });

  it("never takes more than about 3 s to come in, however long the text", () => {
    const long = "word ".repeat(120);
    for (const e of ["type", "fade", "rise", "fall", "fly"] as const) expect(textInTiming(e, long, 1).total).toBeLessThan(3300);
  });

  it("is quicker when faster", () => {
    expect(textInTiming("fade", "one two three four", 1.6).total).toBeLessThan(textInTiming("fade", "one two three four", 1).total);
  });

  it("clears word by word", () => {
    const t = textOutTiming("type", "one two three four five", 1);
    expect(t.unit).toBe("word");
    expect(t.step).toBeGreaterThan(0);
    expect(textOutTiming("none", "one two", 1).unit).toBe("block");
  });
});

describe("each design's own build", () => {
  it("tells bars, badges and logos apart", () => {
    expect(roleOf(el("a", 0, 900, 120))).toBe("bar");
    expect(roleOf(el("b", 0, 200, 150))).toBe("block");
    expect(roleOf(el("c", 0, 150, 150, { shape: "ellipse" }))).toBe("round");
    expect(roleOf({ type: "image", w: 100, h: 100 })).toBe("image");
    expect(roleOf({ type: "text", w: 900, h: 100 })).toBe("text");
  });

  it("builds shapes one after another from the left and leaves text to the text effect", () => {
    const m = designMotion({ elements: [el("left", 100, 300, 120), el("right", 1200, 300, 120), { ...el("t", 150, 800, 100), type: "text" }] });
    expect(m.in.left.delay).toBeLessThan(m.in.right.delay);
    expect(m.in.t).toBeUndefined();
    // Builds off in reverse: the last one on is the first one off.
    expect(m.out.right.delay).toBeLessThan(m.out.left.delay);
    expect(m.inMs).toBeGreaterThan(0);
    expect(m.outMs).toBeLessThan(m.inMs);
  });

  it("gives every bundled design an animation for each of its shapes", () => {
    for (const p of lowerThirdPackDesigns())
      for (const t of p.templates) {
        const m = designMotion({ ...t.data, pack: { id: p.id, name: p.name, version: p.version, key: t.key } });
        const shapes = t.data.elements.filter((e) => e.type !== "text");
        for (const s of shapes) expect(m.in[s.id]?.keyframes.length, `${t.title} ${s.name}`).toBe(2);
        expect(m.inMs).toBeLessThan(1500);
      }
  });

  it("builds differently per pack", () => {
    const [slant, citrus] = lowerThirdPackDesigns();
    const first = (p: typeof slant) => {
      const t = p.templates[0];
      const m = designMotion({ ...t.data, pack: { id: p.id, name: p.name, version: p.version, key: t.key } });
      const bar = t.data.elements.find((e) => roleOf(e) === "bar")!;
      return m.in[bar.id].keyframes[0];
    };
    expect(first(slant)).not.toEqual(first(citrus));
  });
});

describe("builds carried by templates", () => {
  it("uses the template's own build before its pack's", () => {
    const els = [el("bar", 100, 900, 120)];
    const own = designMotion({ elements: els, pack: { id: "altar.slant-blue", name: "", version: "", key: "" }, build: { bar: "grow", block: "pop", round: "pop", image: "pop", from: "left", spread: 0, dur: 400, ease: "out" } });
    expect(own.in.bar.origin).toBe("left center");
    expect(own.in.bar.duration).toBe(400);
    const pack = designMotion({ elements: els, pack: { id: "altar.slant-blue", name: "", version: "", key: "" } });
    expect(pack.in.bar.keyframes[0]).toEqual({ transform: "translateX(-225px)", opacity: 0 });
  });

  it("lets a shape choose its own move and start", () => {
    const m = designMotion({ elements: [el("a", 100, 900, 120), el("b", 1200, 300, 60, { build: { move: "swing", at: 0 } })] });
    expect(m.in.b.origin).toBe("center top");
    // The rightmost shape would start last; its `at` makes it start first.
    expect(m.in.b.delay).toBe(0);
    expect(m.in.a.delay).toBeGreaterThan(0);
  });

  it("falls back on bad pack data instead of failing", () => {
    const bad = { bar: "explode", block: 3, from: "up", spread: Number.NaN, dur: -5, ease: "linear(" } as unknown as LtBuild;
    const m = designMotion({ elements: [el("a", 100, 900, 120, { build: { move: "boom" as never, at: Number.POSITIVE_INFINITY } })], build: bad });
    expect(m.in.a.keyframes).toHaveLength(2);
    expect(m.in.a.easing).toMatch(/^cubic-bezier/);
    expect(m.in.a.duration).toBeGreaterThanOrEqual(120);
    expect(Number.isFinite(m.in.a.delay)).toBe(true);
  });

  it("gives every new pack template its own build", () => {
    for (const p of lowerThirdPackDesigns().slice(7)) for (const t of p.templates) expect(t.data.build, t.title).toBeDefined();
  });
});

describe("lower-third timeline timings", () => {
  it("starts the text once the design is mostly built", () => {
    const design = designMotion({ elements: [el("a", 100, 900, 120)] });
    const t = ltTimings(["Hello"], DEFAULT_LT_MOTION, design, true);
    expect(t.textDelay).toBeGreaterThan(0);
    expect(t.textDelay).toBeLessThan(design.inMs);
    expect(ltTimings(["Hello"], DEFAULT_LT_MOTION, design, false).textDelay).toBe(0);
  });

  it("does nothing when animation is off", () => {
    expect(ltTimings(["Hello world"], { ...DEFAULT_LT_MOTION, enabled: false }, undefined, true)).toEqual({ textDelay: 0, revealMs: 0, textOutMs: 0, outMs: 0 });
  });

  it("counts an overlay's reveal from its field text", () => {
    const t = lowerThirdPackDesigns()[0].templates[0];
    expect(overlayTexts(t.data).length).toBeGreaterThan(0);
    expect(ltTimings(overlayTexts(t.data), DEFAULT_LT_MOTION, designMotion(t.data), true).revealMs).toBeGreaterThan(300);
  });
});

describe("lower-third loop", () => {
  const design = designMotion({ elements: [el("a", 100, 900, 120)] });

  it("loops after the clear time, holding that long once the text is in", () => {
    const s = ltSchedule(["Hello world"], DEFAULT_LT_MOTION, design, true);
    expect(s.loop).toBe(true);
    expect(s.clearAt).toBe(s.first.revealMs + DEFAULT_LT_MOTION.clearAfterSec * 1000);
    expect(s.loopClearAt).toBe(s.clearAt);
  });

  it("plays the entrance on every loop, even when the first showing was carried over", () => {
    const s = ltSchedule(["Hello world"], DEFAULT_LT_MOTION, design, false);
    expect(s.first.textDelay).toBe(0);
    expect(s.again.textDelay).toBeGreaterThan(0);
    expect(s.loopClearAt).toBeGreaterThan(s.clearAt);
  });

  it("stays up when the clear time is 0 or animation is off", () => {
    for (const m of [{ ...DEFAULT_LT_MOTION, clearAfterSec: 0 }, { ...DEFAULT_LT_MOTION, enabled: false }]) {
      const s = ltSchedule(["Hello world"], m, design, true);
      expect(s.loop).toBe(false);
      expect(s.clearAt).toBe(0);
      expect(s.loopClearAt).toBe(0);
    }
  });
});
