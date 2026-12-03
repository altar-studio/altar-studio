import { describe, expect, it } from "vitest";
import { documentReferences, passageItem, passageNode, passageRef, slideForVerse } from "./scriptureRefs";
import type { BiblePack, PresentationData, ScriptureSnapshot } from "./types";

const pack: BiblePack = {
  id: "test",
  name: "Test",
  abbreviation: "TST",
  language: "en",
  version: "1",
  rights: { attribution: "TST" },
  installedAt: 0,
  structure: {
    books: [
      { id: "GEN", name: "Genesis", verses: [31, 25, 24] },
      { id: "JHN", name: "John", verses: [51, 25, 36] },
      { id: "ROM", name: "Romans", verses: [32, 29, 31, 25, 21, 23, 25, 39] },
    ],
  },
};

const snap = (start: number, end: number): ScriptureSnapshot => ({
  translation: "test",
  translationName: "Test",
  book: "JHN",
  bookName: "John",
  chapter: 3,
  start,
  end,
  verses: Array.from({ length: end - start + 1 }, (_, i) => ({ verse: start + i, text: `v${start + i}` })),
  attribution: "TST",
});

describe("scripture drag into the schedule", () => {
  it("makes one verse an item and a range a group of verses", () => {
    const one = passageNode(snap(16, 16));
    expect(one.type).toBe("item");
    expect(one.type === "item" && one.title).toBe("John 3:16 (TST)");

    const range = passageNode(snap(16, 18));
    expect(range.type).toBe("group");
    if (range.type !== "group") return;
    expect(range.name).toBe("John 3:16-18 (TST)");
    expect(range.children.map((c) => c.title)).toEqual(["John 3:16 (TST)", "John 3:17 (TST)", "John 3:18 (TST)"]);
    expect(range.children.map((c) => (c.snapshot as ScriptureSnapshot).verses.length)).toEqual([1, 1, 1]);
  });

  it("turns a comma list into a group of just those verses", () => {
    const list: ScriptureSnapshot = { ...snap(1, 6), ranges: [[1, 2], [4, 4], [6, 6]] };
    list.verses = list.verses.filter((v) => [1, 2, 4, 6].includes(v.verse));
    const g = passageNode(list);
    expect(g.type === "group" && g.name).toBe("John 3:1-2, 4, 6 (TST)");
    expect(g.type === "group" && g.children.map((c) => c.title)).toEqual(["John 3:1 (TST)", "John 3:2 (TST)", "John 3:4 (TST)", "John 3:6 (TST)"]);
    expect(passageItem(list).id).toBe("scripture:test:JHN:3:1-2,4-4,6-6");
    expect(passageItem(list).title).toBe("John 3:1-2, 4, 6 (TST)");
  });

  it("uses the reference field's stable ID for a passage", () => {
    expect(passageItem(snap(16, 18)).id).toBe("scripture:test:JHN:3:16-18");
  });
});

describe("references in a sermon", () => {
  const doc: PresentationData = {
    subtype: "sermon",
    slides: [
      { id: "1", kind: "title", heading: "Grace", body: "Read Romans 8:28 and John 3:16-17 together." },
      { id: "2", kind: "scripture", heading: "John 3:16", reference: "John 3:16", body: "For God so loved…" },
      { id: "3", kind: "point", heading: "Point", body: "As in john 3 : 16-17, and Genesis 1:1" },
      { id: "4", kind: "free", objects: [{ id: "o", type: "text", x: 0, y: 0, w: 10, h: 10, text: "See Romans 99:1" }] },
    ],
    references: ["Genesis 1:1"],
  };

  it("lists each passage once, in document order", () => {
    const refs = documentReferences([doc], pack);
    expect(refs.map((r) => r.canonical ?? r.text)).toEqual(["Romans 8:28", "John 3:16-17", "John 3:16", "Genesis 1:1", "Romans 99:1"]);
  });

  it("flags references the Bible cannot resolve", () => {
    const refs = documentReferences([doc], pack);
    const bad = refs.find((r) => r.text === "Romans 99:1");
    expect(bad?.ref).toBeUndefined();
    expect(bad?.problem).toBeTruthy();
    expect(refs.filter((r) => r.problem)).toHaveLength(1);
  });
});

describe("passages Autopilot asks for", () => {
  it("reads a link passage as a reference, ranges merged", () => {
    expect(passageRef("kjv", { book: "JHN", chapter: 3, verses: [[16, 18]] })).toEqual({ translation: "kjv", book: "JHN", chapter: 3, start: 16, end: 18, ranges: undefined });
    expect(passageRef("kjv", { book: "ROM", chapter: 8, verses: [[1, 2], [3, 4], [28, 28]] })).toEqual({
      translation: "kjv",
      book: "ROM",
      chapter: 8,
      start: 1,
      end: 28,
      ranges: [
        [1, 4],
        [28, 28],
      ],
    });
  });

  it("finds the slide to resume an unfinished reading at", () => {
    const t = { slides: ["3:16", "3:17a", "3:17b", "3:18"].map((label) => ({ label })) };
    expect(slideForVerse(t, 17)).toBe(1);
    expect(slideForVerse(t, 18)).toBe(3);
    expect(slideForVerse(t, 16)).toBe(0);
    // A verse not in the passage: the next one shown, else the start.
    expect(slideForVerse(t, 99)).toBe(0);
  });
});
