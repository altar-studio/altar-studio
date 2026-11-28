import { describe, expect, it } from "vitest";
import { referenceRuns } from "../bible";
import { generate, proposeRoles, type ReviewBlock } from "../docparse";
import type { EditableSlide, PresentationData } from "../types";
import { segmentPoint, stripDates } from "./winners";

const blocks = (rows: [ReviewBlock["kind"], string][]): ReviewBlock[] =>
  rows.map(([kind, text], i) => ({ id: String(i), text, role: "body", level: kind === "list" ? 1 : 0, locator: `p${i + 1}`, kind, refs: [] }));

const slidesOf = (rows: [ReviewBlock["kind"], string][], target: "word" | "prayer") => {
  const g = generate(proposeRoles(blocks(rows), target), target, { filename: "doc.docx", hash: "h" })[0];
  return { title: g.title, slides: (g.data as PresentationData).slides, refs: g.pendingRefs };
};

const pick = (s: EditableSlide) => ({ kind: s.kind, heading: s.heading, body: s.body, scripture: s.scripture, reference: s.reference });

describe("reference runs", () => {
  it("finds abbreviated, joined and continued references", () => {
    expect(referenceRuns("heard us –1Jhn.5:14-15").map((r) => r.refs)).toEqual([["1Jhn 5:14-15"]]);
    expect(referenceRuns("x – Gal. 3:29/   Isa. 51:1-3").map((r) => r.refs)).toEqual([["Gal 3:29", "Isa 51:1-3"]]);
    expect(referenceRuns("x – Isa. 38:1-5/ 19-20").map((r) => r.refs)).toEqual([["Isa 38:1-5", "Isa 38:19-20"]]);
    expect(referenceRuns("x – Phil.4:6; Matt.6:9-13").map((r) => r.refs)).toEqual([["Phil 4:6", "Matt 6:9-13"]]);
    expect(referenceRuns("x – 1 Thes. 5:18/ Heb, 10:36")[0].refs).toEqual(["1 Thes 5:18", "Heb 10:36"]);
    expect(referenceRuns("x – Isa. 53:4-5/ 1 Pet. 2:24")[0].refs).toEqual(["Isa 53:4-5", "1 Pet 2:24"]);
    expect(referenceRuns("Mak. 10:27")[0].refs).toEqual(["Mak 10:27"]);
  });
  it("ignores lowercase prose", () => {
    expect(referenceRuns("the meeting is 5:30 today")).toEqual([]);
  });
});

describe("dates", () => {
  it("removes dates from headings", () => {
    expect(stripDates("WEEK 1 (Saturday. 7th November 2026): UNDERSTANDING WHO WE ARE – Part 1")).toBe("WEEK 1: UNDERSTANDING WHO WE ARE – Part 1");
    expect(stripDates("Mon. Nov. 16. 2026 | Taking Advantage of this Season – Psa. 65:11")).toBe("Taking Advantage of this Season – Psa. 65:11");
    expect(stripDates("Monday, 16th - Saturday 21st November 2026")).toBe("");
    expect(stripDates("Thur. Nov. 19. 2026| Answers to Your Prayers")).toBe("Answers to Your Prayers");
  });
});

describe("segmenting points", () => {
  it("ends a slide at its references and never starts one with them", () => {
    expect(segmentPoint("Faith overcomes – 1 Jn. 5:4. Love never fails – 1 Cor. 13:8")).toEqual([
      { text: "Faith overcomes", scripture: "1 Jn. 5:4", refs: ["1 Jn 5:4"] },
      { text: "Love never fails", scripture: "1 Cor. 13:8", refs: ["1 Cor 13:8"] },
    ]);
    expect(segmentPoint("Gal. 3:29")[0]).toMatchObject({ text: "", scripture: "Gal. 3:29" });
    // A reference inside a sentence stays in the text.
    expect(segmentPoint("As John 3:16 says, God loves the world")).toEqual([{ text: "As John 3:16 says, God loves the world", scripture: "", refs: [] }]);
  });
});

describe("Winner's Style — The Word", () => {
  const outline: [ReviewBlock["kind"], string][] = [
    ["paragraph", "GRACE CHURCH WORLDWIDE, Inc."],
    ["paragraph", "NOVEMBER 2026 SATURDAY TEACHING GUIDE"],
    ["paragraph", "Prophetic Theme: A WONDER TO MY WORLD – Isa. 8:18"],
    ["paragraph", "Teaching Series: WHO WE ARE IN REDEMPTION"],
    ["paragraph", "Introduction:"],
    ["list", "Knowing who we are is vital to the supernatural      – Gen. 13:14-15/ Jn 3:8"],
    ["paragraph", "WEEK 1 (Saturday. 7th November 2026): WHO WE ARE IN REDEMPTION – Part 1"],
    ["list", "I am redeemed a seed of Abraham – Gal. 3:29/ Isa. 51:1-3"],
    ["list", "I am redeemed to be free from curses – Gal. 3:13-14\na) No curse can stand – Num. 23:23"],
    ["paragraph", "Jesus is Lord!"],
  ];

  it("builds the theme slide, section slides and one slide per point and sub point", () => {
    const { title, slides } = slidesOf(outline, "word");
    expect(title).toBe("WHO WE ARE IN REDEMPTION");
    expect(slides.map(pick)).toEqual([
      { kind: "title", heading: undefined, body: "Prophetic Theme: A WONDER TO MY WORLD – Isa. 8:18\nTeaching Series: WHO WE ARE IN REDEMPTION", scripture: undefined, reference: undefined },
      { kind: "point", heading: undefined, body: "Knowing who we are is vital to the supernatural", scripture: "Gen. 13:14-15 / Jn 3:8", reference: undefined },
      { kind: "title", heading: "WEEK 1: WHO WE ARE IN REDEMPTION – Part 1", body: undefined, scripture: undefined, reference: undefined },
      { kind: "point", heading: undefined, body: "I am redeemed a seed of Abraham", scripture: "Gal. 3:29 / Isa. 51:1-3", reference: undefined },
      { kind: "point", heading: undefined, body: "I am redeemed to be free from curses", scripture: "Gal. 3:13-14", reference: undefined },
      { kind: "point", heading: undefined, body: "a) No curse can stand", scripture: "Num. 23:23", reference: undefined },
      { kind: "title", heading: "Jesus is Lord!", body: undefined, scripture: undefined, reference: undefined },
    ]);
  });

  it("ignores lines of fewer than three words", () => {
    const roles = proposeRoles(blocks([["paragraph", "Prophetic Theme: GRACE"], ["list", "Too short"], ["list", "This point is long enough – Rom. 8:28"]]), "word");
    expect(roles.map((b) => b.role)).toEqual(["title", "ignore", "point"]);
  });
});

describe("Winner's Style — prayer", () => {
  const lines: [ReviewBlock["kind"], string][] = [
    ["paragraph", "GRACE CHURCH WORLDWIDE. Inc."],
    ["paragraph", "COVENANT HOUR OF PRAYER"],
    ["paragraph", "EXHORTATION LINES"],
    ["paragraph", "Monday, 16th - Saturday 21st November 2026"],
    ["paragraph", "Mon. Nov. 16. 2026 | Answers to Your Prayers – Psa. 65:11"],
    ["list", "Prayer is a covenant requirement – Deut. 2:24; 1 Tim. 1:18"],
    ["paragraph", "Deut 2:24"],
    ["paragraph", "24 Rise ye up, take your journey."],
    ["paragraph", "1 Tim 1:18"],
    ["paragraph", "18 This charge I commit unto thee."],
    ["list", "Answers to prayers must meet us rejoicing – Joel 1:12."],
    ["paragraph", "Tue. Nov. 17. 2026 | Answers to Your Prayers – Psa. 65:11"],
    ["list", "Our God is not a man that He should lie – Num. 23:19"],
    ["paragraph", "Intercession for the nation:"],
    ["list", "Pray for those in authority over the land – 1 Tim. 2:1-2"],
    ["list", "Pray for the peace of the city – Jer. 29:7"],
  ];

  it("gives each prayer a numbered header, the prayer, then its scripture", () => {
    const { title, slides } = slidesOf(lines, "prayer");
    expect(title).toBe("COVENANT HOUR OF PRAYER");
    expect(slides.map(pick)).toEqual([
      { kind: "title", heading: "Answers to Your Prayers", body: undefined, scripture: undefined, reference: "Psa. 65:11" },
      { kind: "prayer", heading: "Prayer 1", body: "Prayer is a covenant requirement", scripture: "Deut 2:24\n24 Rise ye up, take your journey.\n\n1 Tim 1:18\n18 This charge I commit unto thee.", reference: undefined },
      { kind: "prayer", heading: "Prayer 2", body: "Answers to prayers must meet us rejoicing", scripture: "Joel 1:12", reference: undefined },
      // Tuesday repeats Monday's heading: no second title slide, numbering restarts.
      { kind: "prayer", heading: "Prayer", body: "Our God is not a man that He should lie", scripture: "Num. 23:19", reference: undefined },
      { kind: "title", heading: "Intercession for the nation", body: undefined, scripture: undefined, reference: undefined },
      { kind: "prayer", heading: "Intercession 1", body: "Pray for those in authority over the land", scripture: "1 Tim. 2:1-2", reference: undefined },
      { kind: "prayer", heading: "Intercession 2", body: "Pray for the peace of the city", scripture: "Jer. 29:7", reference: undefined },
    ]);
  });

  it("can leave the quoted passage text off", () => {
    const g = generate(proposeRoles(blocks(lines), "prayer"), "prayer", { filename: "d", hash: "h" }, { options: { scriptureText: false } })[0];
    expect((g.data as PresentationData).slides[1].scripture).toBe("Deut. 2:24; 1 Tim. 1:18");
  });
});
