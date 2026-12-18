import { describe, expect, it } from "vitest";
import type { RenderSlide } from "@/lib/types";
import { sungTextLine } from "./sungLine";

const slide = (lines: string[]) => ({ text: { lines } }) as unknown as RenderSlide;

describe("the sung line on screen", () => {
  it("counts only lines with text, as Autopilot does", () => {
    const s = slide(["Amazing grace how sweet the sound", "", "That saved a wretch like me"]);
    expect(sungTextLine(s, 0)).toBe(0);
    expect(sungTextLine(s, 1)).toBe(2);
    expect(sungTextLine(s, 2)).toBeNull();
    expect(sungTextLine(slide([]), 0)).toBeNull();
    expect(sungTextLine({} as RenderSlide, 0)).toBeNull();
  });
});
