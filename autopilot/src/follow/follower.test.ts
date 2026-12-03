import { describe, expect, it } from "vitest";
import type { ItemText, LiveInfo } from "../api";
import { Follower, passageFromId, type Action } from "./follower";
import { align, words } from "./text";

/* A sermon with John 3:16-18 and 1 Corinthians 13:4-7 planned (KJV, public domain). */

const WORD = "word-1";
const JOHN = "scripture:kjv:JHN:3:16-18";

const sermon: ItemText = {
  itemId: WORD,
  kind: "sermon",
  title: "Love Never Fails",
  sourceRevision: 1,
  slides: [
    { label: "1", section: null, text: "Love Never Fails — a study in First Corinthians thirteen", verse: null },
    { label: "2", section: null, text: "Love gives. He gave what was most precious, without holding anything back. For God so loved the world", verse: null },
    { label: "3", section: null, text: "Love is patient and kind. Patience waits; kindness acts; neither keeps a record of wrongs", verse: null },
    { label: "4", section: null, text: "Love never fails. Prophecies will cease, tongues will be stilled, knowledge will pass away", verse: null },
  ],
};

const VERSES: Record<number, string> = {
  16: "For God so loved the world, that he gave his only begotten Son, that whosoever believeth in him should not perish, but have everlasting life.",
  17: "For God sent not his Son into the world to condemn the world; but that the world through him might be saved.",
  18: "He that believeth on him is not condemned: but he that believeth not is condemned already, because he hath not believed in the name of the only begotten Son of God.",
};

const john: ItemText = {
  itemId: JOHN,
  kind: "scripture",
  title: "John 3:16-18 (KJV)",
  sourceRevision: 1,
  slides: [16, 17, 18].map((v) => ({ label: `3:${v}`, section: "John 3", text: `John 3:${v} — ${VERSES[v]}`, verse: v })),
};

const PLANNED = [
  { passage: { book: "JHN", chapter: 3, verses: [[16, 18]] as [number, number][] }, text: "John 3:16-18" },
  { passage: { book: "1CO", chapter: 13, verses: [[4, 7]] as [number, number][] }, text: "1 Corinthians 13:4-7" },
];

let revision = 10;
const wordAt = (index: number): LiveInfo => ({ revision: ++revision, itemId: WORD, kind: "sermon", title: sermon.title, index, count: 4, output: "content", clearText: false, transition: false, word: null });
const johnAt = (index: number, from = 1): LiveInfo => ({
  revision: ++revision,
  itemId: JOHN,
  kind: "scripture",
  title: john.title,
  index,
  count: 3,
  output: "content",
  clearText: false,
  transition: false,
  word: { itemId: WORD, index: from },
});

/** A follower on Word slide 2 (index 1), The Word in Auto. */
function setup(mode: "auto" | "suggest" = "auto") {
  const f = new Follower();
  f.setTypes({ word: mode, songs: "off" }, false);
  f.setItem(sermon);
  f.setItem(john);
  f.setPlanned(WORD, PLANNED);
  f.setLive(wordAt(1), 0);
  return f;
}

/** Speak the text as final transcripts, one utterance each; the first action. */
let utterance = 1;
function say(f: Follower, text: string, at: number): Action | null {
  return f.hear(utterance++, text, true, at);
}

describe("matching", () => {
  it("aligns speech in order, leaning on uncommon words", () => {
    const passage = words(VERSES[16]);
    const a = align(words("for god so loved the world that he gave"), passage);
    expect(a.count).toBe(9);
    expect(a.strong).toBeGreaterThanOrEqual(3);
    expect(align(words("the and of"), passage).strong).toBe(0);
  });

  it("reads passage ids", () => {
    expect(passageFromId("scripture:kjv:JHN:3:16-18")).toEqual({ book: "JHN", chapter: 3, verses: [[16, 18]] });
    expect(passageFromId("scripture:web:1CO:13:4-7,13-13")).toEqual({ book: "1CO", chapter: 13, verses: [[4, 7], [13, 13]] });
    expect(passageFromId("group-123")).toBeNull();
  });
});

describe("opening scriptures from The Word", () => {
  it("opens a planned passage Live when it is announced", () => {
    const f = setup();
    const a = say(f, "turn with me to John chapter three verse sixteen", 1000);
    expect(a).toMatchObject({ kind: "openScripture", live: true, fromVerse: null, passage: { book: "JHN", chapter: 3, verses: [[16, 18]] } });
  });

  it("opens a planned passage at a later verse when that verse is announced", () => {
    const a = say(setup(), "look at John 3 verse 17", 1000);
    expect(a).toMatchObject({ kind: "openScripture", live: true, fromVerse: 17 });
  });

  it("sends an unplanned passage to Preview", () => {
    const a = say(setup(), "Romans 8 verse 28 tells us all things work together", 1000);
    expect(a).toMatchObject({ kind: "openScripture", live: false, passage: { book: "ROM", chapter: 8, verses: [[28, 28]] } });
  });

  it("ignores a passing mention with no verse that is not planned", () => {
    expect(say(setup(), "as Romans 8 says", 1000)).toBeNull();
  });

  it("does not open the same passage twice in a row", () => {
    const f = setup();
    expect(say(f, "John 3:16", 1000)).not.toBeNull();
    f.setLive(wordAt(1), 4000); // refused, Live unchanged: the busy wait ends with a new revision
    expect(say(f, "John 3:16", 5000)).toBeNull();
  });

  it("only suggests in Suggest mode", () => {
    const a = say(setup("suggest"), "John chapter 3 verse 16", 1000);
    expect(a).toMatchObject({ kind: "openScripture", live: false });
  });

  it("holds back while the operator is acting or Autopilot is paused", () => {
    const f = setup();
    f.setHold(5000);
    expect(say(f, "John chapter 3 verse 16", 1000)).toBeNull();
    f.setHold(0);
    f.setTypes({ word: "auto", songs: "off" }, true);
    expect(say(f, "John chapter 3 verse 16", 1000)).toBeNull();
  });
});

describe("following the reading", () => {
  /** John 3:16-18 live from Word slide 2. */
  function reading() {
    const f = setup();
    f.setLive(johnAt(0), 2000);
    return f;
  }

  it("steps to the next verse when the reader starts it, not before", () => {
    const f = reading();
    expect(say(f, "for God so loved the world that he gave his only begotten Son", 3000)).toBeNull();
    expect(say(f, "that whosoever believeth in him should not perish but have everlasting life", 6000)).toBeNull();
    expect(f.view().state).toBe("reading");
    expect(say(f, "for God sent not his Son into the world to condemn the world", 9000)).toMatchObject({ kind: "step" });
  });

  it("keeps the verse on screen during commentary, then reads on", () => {
    const f = reading();
    say(f, "for God so loved the world that he gave his only begotten Son", 3000);
    expect(say(f, "now think about that for a moment, what does it mean to be so generous", 6000)).toBeNull();
    expect(f.view().state).toBe("commenting");
    expect(say(f, "whosoever believeth in him should not perish but have everlasting life", 9000)).toBeNull();
    expect(say(f, "for God sent not his Son into the world", 12000)).toMatchObject({ kind: "step" });
  });

  it("jumps to a verse whose number is spoken", () => {
    const f = reading();
    expect(say(f, "skip down to verse eighteen", 3000)).toMatchObject({ kind: "goto", index: 2 });
  });

  it("follows on from a verse the operator moved to", () => {
    const f = reading();
    f.setLive(johnAt(1), 3000);
    expect(say(f, "he that believeth on him is not condemned", 4000)).toMatchObject({ kind: "step" });
  });
});

describe("going back to The Word", () => {
  function reading() {
    const f = setup();
    f.setLive(johnAt(0), 2000);
    say(f, "for God so loved the world that he gave his only begotten Son", 3000);
    say(f, "that whosoever believeth in him should not perish but have everlasting life", 6000);
    return f;
  }

  it("returns to the slide it left when The Word is heard again, though the passage is unfinished", () => {
    const f = reading();
    const a = say(f, "love gives, he gave what was most precious without holding anything back", 9000);
    expect(a).toMatchObject({ kind: "returnToWord", itemId: WORD, index: 1 });
  });

  it("returns to the next Word slide only when that one is clearly heard", () => {
    const f = reading();
    const a = say(f, "love is patient and kind; patience waits, kindness acts and keeps no record of wrongs", 9000);
    expect(a).toMatchObject({ kind: "returnToWord", index: 2 });
  });

  it("does not take the passage quoted on a Word slide for The Word", () => {
    const f = setup();
    f.setLive(johnAt(0), 2000);
    // "For God so loved the world" is on Word slide 2 too: it is reading, not a return.
    expect(say(f, "for God so loved the world that he gave", 3000)).toBeNull();
    expect(f.view().state).toBe("reading");
  });

  it("returns on a cue", () => {
    const f = reading();
    expect(say(f, "so as I was saying", 9000)).toMatchObject({ kind: "returnToWord", index: 1 });
  });

  it("returns after the last verse once the speaker moves on", () => {
    const f = setup();
    f.setLive(johnAt(2), 2000);
    expect(say(f, "he that believeth on him is not condemned but he that believeth not is condemned already", 3000)).toBeNull();
    expect(say(f, "because he hath not believed in the name of the only begotten Son of God", 6000)).toBeNull();
    expect(f.view().state).toBe("finished");
    expect(say(f, "and that is the heart of the gospel", 9000)).toMatchObject({ kind: "returnToWord", index: 1 });
  });

  it("suggests the Word slide in Preview after a long commentary, once", () => {
    const f = reading();
    expect(f.tick(30_000)).toBeNull();
    expect(f.tick(52_000)).toMatchObject({ kind: "suggestWord", itemId: WORD, index: 1 });
    expect(f.tick(120_000)).toBeNull();
  });
});

describe("unfinished readings", () => {
  /** Read verse 16, then back on Word slide 2: John 3 is remembered at verse 17. */
  function leftUnfinished() {
    const f = setup();
    f.setLive(johnAt(0), 2000);
    say(f, "for God so loved the world that he gave his only begotten Son", 3000);
    say(f, "that whosoever believeth in him should not perish but have everlasting life", 6000);
    f.setLive(wordAt(1), 9000);
    return f;
  }

  it("remembers where an unfinished passage resumes", () => {
    const f = leftUnfinished();
    expect(f.view().remembered).toEqual([{ title: "John 3:16-18 (KJV)", nextVerse: 17 }]);
  });

  it("resumes at the next unread verse when the reader reads on", () => {
    const f = leftUnfinished();
    expect(say(f, "for God sent not his Son into the world to condemn the world", 12000)).toMatchObject({ kind: "openScripture", live: true, fromVerse: 17 });
  });

  it("resumes on “let's continue reading”", () => {
    const f = leftUnfinished();
    expect(say(f, "alright let's continue reading", 12000)).toMatchObject({ kind: "openScripture", live: true, fromVerse: 17 });
  });

  it("resumes at a verse whose number is spoken, Live because it was opened before", () => {
    const f = leftUnfinished();
    expect(say(f, "John 3 verse 18", 12000)).toMatchObject({ kind: "openScripture", live: true, fromVerse: 18 });
  });

  it("forgets it once The Word leaves Live", () => {
    const f = leftUnfinished();
    f.setLive({ ...wordAt(0), itemId: "song-1", kind: "song" }, 12000);
    f.setLive(wordAt(1), 13000);
    expect(f.view().remembered).toEqual([]);
  });

  it("does not remember a passage read to the end", () => {
    const f = setup();
    f.setLive(johnAt(2), 2000);
    say(f, "he that believeth on him is not condemned but he that believeth not is condemned already", 3000);
    say(f, "because he hath not believed in the name of the only begotten Son of God", 6000);
    f.setLive(wordAt(1), 9000);
    expect(f.view().remembered).toEqual([]);
  });
});
