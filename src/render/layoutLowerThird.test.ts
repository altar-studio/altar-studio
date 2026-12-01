import { beforeAll, describe, expect, it, vi } from "vitest";
import type { LowerThirdData, ScheduleItem, TextStyle } from "@/lib/types";
import { lowerThirdPackDesigns } from "@/lowerthirds/packs";
import { buildItemSlides, fitText, type LayoutContext } from "./layout";

// No DOM here: a stand-in canvas where every character is half the font size wide.
beforeAll(() => {
  const ctx = {
    font: "",
    measureText(s: string) {
      return { width: s.length * parseFloat(/(\d+(\.\d+)?)px/.exec(this.font)?.[1] ?? "10") * 0.5 };
    },
  };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => ctx }) });
});

const lc: LayoutContext = {
  canvas: { w: 1920, h: 1080 },
  theme: () => undefined,
  defaults: {},
  asset: () => undefined,
  feed: () => undefined,
  minFontSize: 30,
  breaker: () => undefined,
};

const red = lowerThirdPackDesigns().find((p) => p.id === "altar.faceted-badge")!.templates[0].data;

function slide(body: string, opts: { reference?: string; heading?: string; showHeading?: boolean; design?: LowerThirdData } = {}) {
  const item = {
    type: "item",
    id: "i",
    kind: "slides",
    title: "t",
    snapshot: {
      subtype: "custom",
      layout: {
        mode: "lowerthird",
        lowerThird: { position: "bottom", height: 26, inset: 5, offset: 4, fill: "#000", opacity: 1, radius: 0, fontSize: 50, headingSize: 32, showHeading: !!opts.showHeading, align: "left", design: { id: "d", title: "d", revision: 1, data: opts.design ?? red } },
      },
      slides: [{ id: "s", kind: "point", body, reference: opts.reference, heading: opts.heading }],
    },
  } as unknown as ScheduleItem;
  return buildItemSlides(item, lc)[0];
}
const banner = (s: ReturnType<typeof slide>) => s.ltDesign!.data.elements.find((e) => e.name === "Banner")!;
const style: TextStyle = {
  fontFamily: "Inter Variable",
  fontWeight: 500,
  color: "#fff",
  align: "left",
  valign: "top",
  lineHeight: 1,
  fontSize: 40,
  shadow: { enabled: false, color: "", blur: 0, x: 0, y: 0 },
  outline: { enabled: false, color: "", width: 0 },
};

describe("lower-third text", () => {
  it("counts a blank line as part of a line", () => {
    const paras = ["one", "", "two"];
    expect(fitText(paras, style, { w: 1000, h: 96 }, 40).overflow).toBe(true);
    expect(fitText(paras, style, { w: 1000, h: 96 }, 40, 0.4).overflow).toBe(false);
  });

  it("drops blank lines at the ends and keeps one between paragraphs", () => {
    const s = slide("\n\nMain text\n\n\n\nPhil. 4:13\n\n");
    expect(s.text!.lines).toEqual(["MAIN TEXT", "", "PHIL. 4:13"]);
    expect(s.text!.blankLine).toBe(0.4);
  });

  it("uses the empty sub line under the body before the design grows", () => {
    // Two lines in the headline box alone would make the banner taller.
    const s = slide("Grace and peace to you\n\nPhil. 1:2");
    const sub = red.elements.find((e) => e.name === "Sub text")!;
    expect(s.text!.overflow).toBe(false);
    expect(s.text!.box.y + s.text!.box.h).toBe(sub.y + sub.h);
    expect(banner(s).h).toBe(150);
  });

  it("leaves the sub line alone when the slide's heading goes there", () => {
    const s = slide("Short text", { heading: "A heading", showHeading: true });
    const headline = red.elements.find((e) => e.name === "Headline")!;
    expect(s.text!.box.h).toBe(headline.h);
    expect(s.heading?.lines.join(" ")).toBe("A HEADING");
  });

  it("sets long text smaller before making the design taller", () => {
    const long = "I must start thinking as a commander of angels and that would boost my confidence in the battlefield of life\n\nHeb. 1:14 / Eccl. 9:16 / Matt. 26:53";
    const s = slide(long);
    const headline = red.elements.find((e) => e.name === "Headline")!;
    // Down to 45% of the template's 96 px before growing.
    expect(s.text!.fontSize).toBeLessThan(headline.style!.fontSize! * 0.5);
    expect(s.text!.overflow).toBe(false);
  });
});
