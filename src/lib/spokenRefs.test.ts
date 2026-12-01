import { describe, expect, it } from "vitest";
import { validateReference } from "./bible";
import { findSpokenReferences } from "./spokenRefs";
import type { BiblePack } from "./types";

const texts = (s: string) => findSpokenReferences(s).refs.map((r) => r.text);

describe("spoken references: numbers and books", () => {
  it("reads digits as speech-to-text writes them", () => {
    expect(texts("For God so loved the world, John 3:16.")).toEqual(["John 3:16"]);
    expect(texts("Turn with me to John 3.16")).toEqual(["John 3:16"]);
    expect(texts("John 3, 16")).toEqual(["John 3:16"]);
    expect(texts("john 3 16")).toEqual(["John 3:16"]);
  });

  it("reads number words", () => {
    expect(texts("john three sixteen")).toEqual(["John 3:16"]);
    expect(texts("romans eight twenty eight")).toEqual(["Romans 8:28"]);
    expect(texts("genesis one twenty-six")).toEqual(["Genesis 1:26"]);
    expect(texts("psalm one hundred and nineteen verse one hundred and five")).toEqual(["Psalms 119:105"]);
  });

  it("reads chapter and verse keywords and filler", () => {
    expect(texts("John chapter 3 verse 16")).toEqual(["John 3:16"]);
    expect(texts("john chapter three and verse sixteen")).toEqual(["John 3:16"]);
    expect(texts("Romans, chapter 8, from verse 28")).toEqual(["Romans 8:28"]);
    expect(texts("Luke 2 beginning at verse 8")).toEqual(["Luke 2:8"]);
  });

  it("reads numbered books however the number is said", () => {
    expect(texts("first corinthians thirteen four")).toEqual(["1 Corinthians 13:4"]);
    expect(texts("1st Corinthians 13:4")).toEqual(["1 Corinthians 13:4"]);
    expect(texts("Second Timothy 3:16")).toEqual(["2 Timothy 3:16"]);
    expect(texts("II Kings 2:11")).toEqual(["2 Kings 2:11"]);
    expect(texts("third john verse four")).toEqual([]); // one-chapter book, no chapter said
    expect(texts("third john one four")).toEqual(["3 John 1:4"]);
  });

  it("reads multi-word names and common misspellings", () => {
    expect(texts("Song of Solomon 2:4")).toEqual(["Song of Solomon 2:4"]);
    expect(texts("song of songs two four")).toEqual(["Song of Solomon 2:4"]);
    expect(texts("Acts of the Apostles 2:38")).toEqual(["Acts 2:38"]);
    expect(texts("Phillipians 4:13 and Revelations 3:20")).toEqual(["Philippians 4:13", "Revelation 3:20"]);
    expect(texts("the gospel of John chapter 1 verse 1")).toEqual(["John 1:1"]);
  });
});

describe("spoken references: verse lists and ranges", () => {
  it("reads ranges", () => {
    expect(texts("John 3:16-18")).toEqual(["John 3:16-18"]);
    expect(texts("verses sixteen to eighteen of John three")).toEqual(["John 3:16-18"]);
    expect(texts("verse 2 of Romans chapter 12")).toEqual(["Romans 12:2"]);
    expect(texts("John 3 verses sixteen through eighteen")).toEqual(["John 3:16-18"]);
    expect(texts("John 3 verse 16 to verse 18")).toEqual(["John 3:16-18"]);
  });

  it("reads lists and merges them", () => {
    expect(texts("Psalm 23 verses 1, 4 and 6")).toEqual(["Psalms 23:1, 4, 6"]);
    expect(texts("Romans 8:28 and 29")).toEqual(["Romans 8:28-29"]);
    expect(texts("Psalm 23 verse 1 and verse 3")).toEqual(["Psalms 23:1, 3"]);
  });

  it("does not swallow the next numbered book or unrelated numbers", () => {
    expect(texts("John 3:16, 1 John 4:8")).toEqual(["John 3:16", "1 John 4:8"]);
    expect(texts("Philippians 4:13 2 Corinthians 5:17")).toEqual(["Philippians 4:13", "2 Corinthians 5:17"]);
    expect(texts("Romans 8:28 and one more thing")).toEqual(["Romans 8:28"]);
    expect(texts("John 3:16 to understand love")).toEqual(["John 3:16"]);
  });

  it("stops at a sentence end", () => {
    const r = findSpokenReferences("Open to Romans 8. 28 people came forward.").refs;
    expect(r.map((x) => x.text)).toEqual(["Romans 8"]);
  });
});

describe("spoken references: context", () => {
  it("resolves a later verse or chapter against the last reference", () => {
    const { refs } = findSpokenReferences("Read John 3:16. Now look at verse 17. And in chapter 4 verse 24 Jesus says");
    expect(refs.map((r) => [r.text, r.inferred])).toEqual([
      ["John 3:16", false],
      ["John 3:17", true],
      ["John 4:24", true],
    ]);
  });

  it("carries context across transcript chunks", () => {
    const first = findSpokenReferences("Turn with me to Romans chapter 8");
    expect(first.refs.map((r) => r.text)).toEqual(["Romans 8"]);
    const next = findSpokenReferences("and look at verses 38 and 39", first.context);
    expect(next.refs.map((r) => r.text)).toEqual(["Romans 8:38-39"]);
    expect(next.context?.book.id).toBe("ROM");
  });

  it("reads a verse of another chapter of the same book", () => {
    const { refs } = findSpokenReferences("John 3:16, and verse 24 of chapter 4");
    expect(refs.map((r) => [r.text, r.inferred])).toEqual([
      ["John 3:16", false],
      ["John 4:24", true],
    ]);
  });

  it("ignores a lone verse with nothing to attach to", () => {
    expect(texts("verse 17 says")).toEqual([]);
    expect(texts("verse 17 of chapter 4")).toEqual([]);
  });

  it("reads another chapter of the same book right after a reference", () => {
    expect(texts("Romans 8:28 and 12:1")).toEqual(["Romans 8:28", "Romans 12:1"]);
    expect(texts("Romans 8:28. The meeting is at 10:30")).toEqual(["Romans 8:28"]);
  });
});

describe("spoken references: ordinals", () => {
  it("reads the Nth Psalm and the Nth chapter of a book", () => {
    expect(texts("the twenty-third Psalm")).toEqual(["Psalms 23"]);
    expect(texts("the 23rd Psalm, verse 4")).toEqual(["Psalms 23:4"]);
    expect(texts("the third chapter of John, verse sixteen")).toEqual(["John 3:16"]);
  });

  it("reads the Nth verse in context", () => {
    expect(texts("Genesis 1, and the twenty-sixth verse")).toEqual(["Genesis 1", "Genesis 1:26"]);
  });
});

describe("spoken references: false positives", () => {
  it("needs a number after the book", () => {
    expect(texts("John came to the church and Mark stayed home")).toEqual([]);
    expect(texts("John's 3 kids")).toEqual([]);
  });

  it("marks a bare chapter as low confidence", () => {
    const [r] = findSpokenReferences("John 3 times asked").refs;
    expect([r.text, r.confidence]).toEqual(["John 3", "low"]);
    expect(findSpokenReferences("Romans chapter 8").refs[0].confidence).toBe("high");
    expect(findSpokenReferences("John 3:16").refs[0].confidence).toBe("high");
  });

  it("treats lowercase everyday words as words in a cased transcript", () => {
    expect(texts("Pick numbers 1 through 10 and the acts 2 people did.")).toEqual([]);
    expect(texts("Numbers 6:24 and Acts 2:38")).toEqual(["Numbers 6:24", "Acts 2:38"]);
  });

  it("needs a verse or the word chapter for those books in an uncased transcript", () => {
    expect(texts("pick numbers 1 through 10")).toEqual([]);
    expect(texts("acts 2")).toEqual([]);
    expect(texts("acts chapter 2")).toEqual(["Acts 2"]);
    expect(texts("acts two thirty eight")).toEqual(["Acts 2:38"]);
  });

  it("does not read the pronoun I as a book number", () => {
    expect(texts("I John 3:16")).toEqual(["John 3:16"]);
  });
});

describe("spoken references: spans and validation", () => {
  it("reports where each reference was spoken", () => {
    const s = "Please read first Corinthians thirteen four to seven today";
    const [r] = findSpokenReferences(s).refs;
    expect(s.slice(r.start, r.end)).toBe("first Corinthians thirteen four to seven");
    expect(r.verses).toEqual([[4, 7]]);
  });

  it("produces text the reference field validates", () => {
    const pack: BiblePack = {
      id: "test",
      name: "Test",
      abbreviation: "TST",
      language: "en",
      version: "1",
      rights: {},
      installedAt: 0,
      structure: { books: [{ id: "PSA", name: "Psalms", verses: Array.from({ length: 150 }, (_, i) => (i === 22 ? 6 : 30)) }] },
    };
    const [ok] = findSpokenReferences("psalm twenty three verses one through four").refs;
    expect(validateReference(ok.text, pack)).toMatchObject({ state: "complete", canonical: "Psalms 23:1-4" });
    const [bad] = findSpokenReferences("psalm twenty three verse nine").refs;
    expect(validateReference(bad.text, pack).state).toBe("invalid");
  });
});
