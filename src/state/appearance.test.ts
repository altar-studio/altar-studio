import { describe, expect, it } from "vitest";
import { DEFAULT_INTERFACE, interfaceFontStacks, parseInterfacePrefs, UI_FONTS, UI_HEADING_FONTS } from "./appearance";

describe("parseInterfacePrefs", () => {
  it("uses the defaults when nothing is stored", () => {
    expect(parseInterfacePrefs(null)).toEqual(DEFAULT_INTERFACE);
  });

  it("keeps valid choices", () => {
    expect(parseInterfacePrefs(JSON.stringify({ font: "system", headingFont: "match", scale: 1.25 }))).toEqual({ font: "system", headingFont: "match", scale: 1.25 });
  });

  it("falls back per field on unknown or corrupt values", () => {
    expect(parseInterfacePrefs(JSON.stringify({ font: "comic-sans", headingFont: "playfair", scale: 3 }))).toEqual({ font: "inter", headingFont: "playfair", scale: 1 });
    expect(parseInterfacePrefs("{not json")).toEqual(DEFAULT_INTERFACE);
    expect(parseInterfacePrefs(JSON.stringify({ font: "toString" }))).toEqual(DEFAULT_INTERFACE);
  });
});

describe("interfaceFontStacks", () => {
  it("uses the body font for headings when set to match", () => {
    const s = interfaceFontStacks({ font: "merriweather", headingFont: "match", scale: 1 });
    expect(s.display).toBe(UI_FONTS.merriweather.stack);
  });

  it("uses the chosen heading font otherwise", () => {
    const s = interfaceFontStacks({ font: "inter", headingFont: "playfair", scale: 1 });
    expect(s.sans).toBe(UI_FONTS.inter.stack);
    expect(s.display).toBe(UI_HEADING_FONTS.playfair.stack);
  });
});
