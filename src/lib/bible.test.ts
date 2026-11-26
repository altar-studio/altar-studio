import { describe, expect, it } from "vitest";
import { matchBooks, parseReference, resolveBook, validateReference, findReferences } from "./bible";
import type { BiblePack } from "./types";

const pack: BiblePack = {
  id: "test",
  name: "Test",
  abbreviation: "TST",
  language: "en",
  version: "1",
  rights: {},
  installedAt: 0,
  structure: {
    books: [
      { id: "GEN", name: "Genesis", verses: [31, 25, 24] },
      { id: "1SA", name: "1 Samuel", verses: [28, 36] },
      { id: "JHN", name: "John", verses: [51, 25, 36] },
      { id: "JON", name: "Jonah", verses: [17] },
      { id: "SNG", name: "Song of Solomon", verses: [17] },
    ],
  },
};

describe("book matching (REF01)", () => {
  it("accepts abbreviations case-insensitively", () => {
    expect(resolveBook("gen", pack)?.id).toBe("GEN");
    expect(resolveBook("GEN", pack)?.id).toBe("GEN");
  });
  it("keeps numbered names intact", () => {
    expect(resolveBook("1 Samuel", pack)?.id).toBe("1SA");
    expect(resolveBook("1sam", pack)?.id).toBe("1SA");
  });
  it("never resolves an ambiguous prefix silently", () => {
    expect(resolveBook("jo", pack)).toBeNull();
    expect(matchBooks("jo", pack).map((m) => m.book.id)).toEqual(expect.arrayContaining(["JHN", "JON"]));
  });
});

describe("reference parsing (REF03, REF04)", () => {
  it("parses spaces around colon and hyphen", () => {
    const r = parseReference("Genesis 3: 4-5");
    expect(r).toMatchObject({ bookText: "Genesis", chapter: 3, start: 4, end: 5 });
  });
  it("Genesis 3:4-5 is complete", () => {
    const s = validateReference("Genesis 3: 4-5", pack);
    expect(s.state).toBe("complete");
    if (s.state === "complete") expect([s.chapter, s.start, s.end]).toEqual([3, 4, 5]);
  });
  it("Genesis 3:4- is incomplete", () => {
    expect(validateReference("Genesis 3:4-", pack).state).toBe("incomplete");
  });
  it("Genesis 3:5-4 is a reversed range error", () => {
    const s = validateReference("Genesis 3:5-4", pack);
    expect(s.state).toBe("invalid");
    if (s.state === "invalid") expect(s.message).toMatch(/before/);
  });
  it("1 Samuel 2:1 stages the numbered book", () => {
    const s = validateReference("1 Samuel 2:1", pack);
    expect(s.state).toBe("complete");
    if (s.state === "complete") expect(s.book.id).toBe("1SA");
  });
  it("rejects verses beyond the chapter", () => {
    expect(validateReference("Genesis 3:30", pack).state).toBe("invalid");
    expect(validateReference("Genesis 9:1", pack).state).toBe("invalid");
  });
  it("multiword books", () => {
    expect(validateReference("Song of Solomon 1:2", pack).state).toBe("complete");
  });
});

describe("findReferences (DOC03)", () => {
  it("detects references in prose", () => {
    expect(findReferences("As John 3:16 says, and also Gen 1:1-3.")).toEqual(["John 3:16", "Gen 1:1-3"]);
  });
});
