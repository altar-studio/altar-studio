import { describe, expect, it } from "vitest";
import { lowerThirdPackDesigns } from "@/lowerthirds/packs";
import { borderRadiusCss, clipPathFor, gradientCss } from "@/render/ltShapes";
import { compareVersions, LT_PACK_FORMAT, packTemplateId, readLtPack, remapAssets, writeLtPack } from "./ltpack";
import type { LowerThirdData } from "./types";

describe("bundled lower-third packs", () => {
  const packs = lowerThirdPackDesigns();

  it("has 7 packs with 3 templates each and unique ids", () => {
    expect(packs).toHaveLength(7);
    expect(new Set(packs.map((p) => p.id)).size).toBe(7);
    for (const p of packs) {
      expect(p.templates).toHaveLength(3);
      expect(new Set(p.templates.map((t) => t.key)).size).toBe(3);
    }
  });

  it("only references fields that exist and keeps elements on the canvas", () => {
    for (const p of packs)
      for (const t of p.templates) {
        const keys = new Set(t.data.fields.map((f) => f.key));
        expect(new Set(t.data.elements.map((e) => e.id)).size, `${t.title} element ids`).toBe(t.data.elements.length);
        for (const el of t.data.elements) {
          for (const m of (el.text ?? "").matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)) expect(keys.has(m[1]), `${t.title}: {{${m[1]}}}`).toBe(true);
          if (el.field) expect(t.data.fields.find((f) => f.key === el.field)?.type, `${t.title}: image field ${el.field}`).toBe("image");
          expect(el.x).toBeGreaterThanOrEqual(0);
          expect(el.y).toBeGreaterThanOrEqual(0);
          expect(el.x + el.w, `${t.title} ${el.name} right edge`).toBeLessThanOrEqual(1920);
          expect(el.y + el.h, `${t.title} ${el.name} bottom edge`).toBeLessThanOrEqual(1080);
        }
        // Every editable field is shown somewhere.
        for (const f of t.data.fields) {
          const used = t.data.elements.some((el) => el.field === f.key || (el.text ?? "").includes(`{{${f.key}}}`));
          expect(used, `${t.title}: field ${f.key} unused`).toBe(true);
        }
      }
  });

  it("round-trips through the .altarlt zip format", async () => {
    const p = packs[0];
    const bytes = await writeLtPack({
      manifest: { format: LT_PACK_FORMAT, id: p.id, name: p.name, version: p.version, templates: [] },
      templates: p.templates,
      assets: { abc123: { name: "abc123.png", bytes: new Uint8Array([1, 2, 3]) } },
    });
    const back = await readLtPack(bytes);
    expect(back.manifest.id).toBe(p.id);
    expect(back.manifest.templates.map((t) => t.key)).toEqual(p.templates.map((t) => t.key));
    expect(back.templates[1].data).toEqual(p.templates[1].data);
    expect([...back.assets.abc123.bytes]).toEqual([1, 2, 3]);
    // Deterministic output for regenerated website downloads.
    const again = await writeLtPack({ manifest: { format: LT_PACK_FORMAT, id: p.id, name: p.name, version: p.version, templates: [] }, templates: p.templates, assets: { abc123: { name: "abc123.png", bytes: new Uint8Array([1, 2, 3]) } } });
    expect(Buffer.from(again).equals(Buffer.from(bytes))).toBe(true);
  });

  it("rejects files that are not packs", async () => {
    await expect(readLtPack(new TextEncoder().encode("hello"))).rejects.toThrow(/not a lower-third pack/);
  });
});

describe("pack helpers", () => {
  it("gives installed templates stable ids", () => {
    expect(packTemplateId("altar.slant-blue", "name")).toBe("ltpack:altar.slant-blue:name");
  });
  it("compares versions numerically", () => {
    expect(compareVersions("1.10.0", "1.9.3")).toBe(1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.9", "1.0.0")).toBe(-1);
  });
  it("remaps embedded asset hashes", () => {
    const d: LowerThirdData = {
      source: "native",
      anchor: "canvas",
      animation: { in: "cut", out: "cut", durationMs: 0 },
      fields: [{ key: "logo", label: "Logo", value: "old", type: "image" }],
      elements: [{ id: "i", type: "image", x: 0, y: 0, w: 10, h: 10, assetHash: "old" }],
    };
    const r = remapAssets(d, { old: "new" });
    expect(r.fields[0].value).toBe("new");
    expect(r.elements[0].assetHash).toBe("new");
  });
});

describe("lower-third shapes", () => {
  it("leaves plain rects untouched", () => {
    expect(clipPathFor({ w: 100, h: 50 })).toBeUndefined();
    expect(borderRadiusCss({ radius: 12 })).toBe(12);
  });
  it("slants a rect into a parallelogram", () => {
    expect(clipPathFor({ w: 400, h: 100, skew: 45 })).toBe("polygon(100px 0, 100% 0, calc(100% - 100px) 100%, 0 100%)");
    expect(clipPathFor({ w: 400, h: 100, skew: -45 })).toBe("polygon(0 0, calc(100% - 100px) 0, 100% 100%, 100px 100%)");
  });
  it("draws polygons, ellipses and elliptical corners", () => {
    expect(clipPathFor({ w: 1, h: 1, shape: "polygon", points: [[0, 0], [100, 0], [50, 100]] })).toBe("polygon(0% 0%, 100% 0%, 50% 100%)");
    expect(borderRadiusCss({ shape: "ellipse" })).toBe("50%");
    expect(borderRadiusCss({ corners: [10, 0, 10, 0], cornerAspect: 2 })).toBe("20px 0px 20px 0px / 10px 0px 10px 0px");
  });
  it("builds gradients", () => {
    expect(gradientCss({ angle: 90, stops: [{ color: "#fff", at: 100 }, { color: "#000", at: 0 }] })).toBe("linear-gradient(90deg, #000 0%, #fff 100%)");
    expect(gradientCss({ type: "radial", stops: [{ color: "red", at: 0 }, { color: "blue", at: 100 }] })).toMatch(/^radial-gradient/);
  });
});
