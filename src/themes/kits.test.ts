import { describe, expect, it } from "vitest";
import { BUNDLED_FONTS } from "@/render/defaults";
import { worstContrast } from "./contrast";
import { themeKitDesigns } from "./kitDesigns";
import { buildKit, KIT_PARTS, kitProblems, type KitEnv } from "./kits";

const env: KitEnv = { verses: (_b, _c, s, e) => Array.from({ length: e - s + 1 }, (_, i) => `verse ${s + i}`), photo: () => null };

describe("theme kits", () => {
  const kits = themeKitDesigns();

  it("pass the kit rules: bundled fonts, 4.5 : 1 contrast, every breaker role, valid photo slots", () => {
    expect(kits.flatMap((k) => kitProblems(k, BUNDLED_FONTS, worstContrast))).toEqual([]);
  });

  it("have unique ids and slugs", () => {
    expect(new Set(kits.map((k) => k.id)).size).toBe(kits.length);
    expect(new Set(kits.map((k) => k.slug)).size).toBe(kits.length);
  });

  it("build a theme per part, stable library ids and a sample service that uses them", () => {
    for (const k of kits) {
      const b = buildKit(k, env);
      expect(b.themes.map((t) => t.data.appliesTo[0])).toEqual(KIT_PARTS);
      expect(b.themes.every((t) => t.id.startsWith(`kit:${k.id}:`))).toBe(true);
      const json = JSON.stringify(b.service);
      for (const t of b.themes) expect(json).toContain(t.id);
      expect(b.lowerThirds).toHaveLength(4);
      // Deterministic: building twice gives the same output.
      expect(JSON.stringify(buildKit(k, env))).toBe(JSON.stringify(b));
    }
  });

  it("lays a credited photo over the parts that name it, with white text", () => {
    const k = kits.find((x) => x.slug === "night-worship")!;
    const b = buildKit(k, { ...env, photo: (key) => (key === "bokeh" ? { hash: "a".repeat(64) } : null) });
    const song = b.themes.find((t) => t.data.appliesTo[0] === "song")!;
    expect(song.data.background).toMatchObject({ type: "image", assetHash: "a".repeat(64), dim: 0.55 });
    expect(song.data.text.color).toBe("#ffffff");
    expect(b.photosUsed).toEqual(["bokeh"]);
    expect(b.themes.find((t) => t.data.appliesTo[0] === "scripture")!.data.background.type).toBe("gradient");
  });

  it("rejects photos on dark-text themes", () => {
    const k = { ...kits[0], photos: [{ key: "x", brief: "", uses: ["song" as const], dim: 0.4 }] };
    expect(kitProblems(k, BUNDLED_FONTS, worstContrast).join()).toMatch(/light kits keep dark text/);
  });
});
