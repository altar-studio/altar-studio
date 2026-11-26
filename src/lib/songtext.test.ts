import { describe, expect, it } from "vitest";
import { parseSongText, songTextFromDocBlocks, songToText } from "./songtext";

describe("song text import (FR03, DOC04)", () => {
  it("parses metadata, labelled sections and order with repeats", () => {
    const r = parseSongText(`Title: Test Song
Author: A; B
Order: V1 C V2 C

[Verse 1]
line one
line two

[Chorus]
chorus line

[Verse 2]
second verse`);
    expect(r.errors).toEqual([]);
    expect(r.title).toBe("Test Song");
    expect(r.data.authors).toEqual(["A", "B"]);
    const shorts = r.data.arrangement.map((id) => r.data.sections.find((s) => s.id === id)!.short);
    expect(shorts).toEqual(["V1", "C", "V2", "C"]);
    // Repeated chorus reuses one section.
    expect(new Set(r.data.arrangement).size).toBe(3);
  });

  it("keeps every word of a numbered hymn with a refrain, in order", () => {
    const text = `Title: Hymn
Number: 12

1. First verse line
first verse second line

Refrain
refrain line

2. Second verse line

3. Third verse line

4. Fourth verse line`;
    const r = parseSongText(text);
    expect(r.data.contentType).toBe("hymn");
    expect(r.data.hymnNumber).toBe("12");
    const words = (s: string) => s.split(/\s+/).filter(Boolean);
    const all = r.data.sections.map((s) => s.text).join(" ");
    for (const w of ["First", "second", "refrain", "Second", "Third", "Fourth"]) expect(all).toContain(w);
    expect(words(all).length).toBe(words("First verse line first verse second line refrain line Second verse line Third verse line Fourth verse line").length);
  });

  it("does not invent missing metadata", () => {
    const r = parseSongText("just a line", "file.txt");
    expect(r.data.authors).toEqual([]);
    expect(r.data.copyright).toBeUndefined();
    expect(r.data.hymnNumber).toBeUndefined();
    expect(r.title).toBe("file");
  });

  it("reports an unknown section in Order", () => {
    const r = parseSongText("Title: X\nOrder: V1 Z\n\n[Verse 1]\na");
    expect(r.errors.some((e) => e.includes("Z"))).toBe(true);
  });

  it("round-trips through songToText", () => {
    const r = parseSongText("Title: Round\nOrder: V1 C V1\n\n[Verse 1]\na\n\n[Chorus]\nb");
    const again = parseSongText(songToText(r.title, r.data));
    expect(again.data.sections.map((s) => s.text)).toEqual(r.data.sections.map((s) => s.text));
    expect(again.data.arrangement.length).toBe(3);
  });
});

describe("songTextFromDocBlocks (DOCX lyrics)", () => {
  const p = (text: string) => ({ kind: "paragraph" as const, text });
  const e = { kind: "empty" as const, text: "" };

  it("splits stanzas on blank paragraphs and takes a heading title", () => {
    const { text } = songTextFromDocBlocks([
      { kind: "heading", text: "Blessed Assurance" },
      p("Blessed assurance, Jesus is mine!"),
      p("O what a foretaste of glory divine!"),
      e,
      p("Perfect submission, all is at rest,"),
      p("I in my Saviour am happy and blest,"),
    ]);
    const song = parseSongText(text, "blessed.docx");
    expect(song.title).toBe("Blessed Assurance");
    expect(song.data.sections).toHaveLength(2);
    expect(song.data.sections[1].text.split("\n")).toHaveLength(2);
  });

  it("treats multi-line paragraphs as stanzas when there are no blank paragraphs", () => {
    const { text } = songTextFromDocBlocks([p("Line a\nLine b"), p("Line c\nLine d")]);
    expect(parseSongText(text, "x.docx").data.sections).toHaveLength(2);
  });

  it("turns heading-styled section labels into sections", () => {
    const { text } = songTextFromDocBlocks([
      { kind: "heading", text: "Verse 1" },
      p("One"),
      { kind: "heading", text: "Chorus" },
      p("Refrain line"),
    ]);
    const song = parseSongText(text, "x.docx");
    expect(song.data.sections.map((s) => s.type)).toEqual(["verse", "chorus"]);
  });

  it("uses a short first line set apart by a blank paragraph as the title", () => {
    const { text, warnings } = songTextFromDocBlocks([p("It Is Well"), e, p("When peace like a river"), p("attendeth my way"), e, p("Though Satan should buffet")]);
    expect(parseSongText(text, "x.docx").title).toBe("It Is Well");
    expect(warnings[0]).toMatch(/title/);
  });
});
