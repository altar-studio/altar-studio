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
    expect(f.tick(52_000)).toMatchObject({ kind: "suggest", itemId: WORD, index: 1 });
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

describe("suggesting The Word's next slide", () => {
  /** The sample sermon's shape: numbered points. */
  const points: ItemText = {
    itemId: "word-2",
    kind: "sermon",
    title: "Love Never Fails",
    sourceRevision: 1,
    slides: [
      { label: "Love Never Fails", section: "Love Never Fails", text: "Love Never Fails", verse: null },
      { label: "1. Love is patient", section: null, text: "1. Love is patient\nLove waits without resentment and gives others room to grow.", verse: null },
      { label: "2. Love is kind", section: null, text: "2. Love is kind\nKindness turns patience into action.", verse: null },
      { label: "3. Love endures", section: null, text: "3. Love endures\nLove bears, believes, hopes and endures all things.", verse: null },
    ],
  };
  const at = (index: number): LiveInfo => ({ ...wordAt(index), itemId: "word-2", count: 4 });
  function onPoint(index: number) {
    const f = new Follower();
    f.setTypes({ word: "suggest", songs: "off" }, false);
    f.setItem(points);
    f.setLive(at(index), 0);
    return f;
  }

  it("suggests the next point when its number is spoken", () => {
    expect(onPoint(1).hear(1, "and secondly we see that", true, 1000)).toMatchObject({ kind: "suggest", itemId: "word-2", index: 2 });
    expect(onPoint(2).hear(1, "which brings me to point number three", true, 1000)).toMatchObject({ kind: "suggest", index: 3 });
  });

  it("moves to the next point Live once The Word's slides have earned it (Phase 4)", () => {
    const f = onPoint(1);
    f.setTypes({ word: "auto", songs: "off" }, false);
    f.setAuto({ hymns: false, songs: false, word: true });
    expect(f.hear(1, "and secondly we see that", true, 1000)).toMatchObject({ kind: "step" });
    // In Auto without having earned it: a suggestion.
    const g = onPoint(1);
    g.setTypes({ word: "auto", songs: "off" }, false);
    expect(g.hear(1, "and secondly we see that", true, 1000)).toMatchObject({ kind: "suggest", index: 2 });
  });

  it("suggests the next point when its heading is said", () => {
    expect(onPoint(1).hear(1, "you see love is kind", true, 1000)).toMatchObject({ kind: "suggest", index: 2 });
  });

  it("suggests each slide once, and nothing past the last", () => {
    const f = onPoint(1);
    expect(f.hear(1, "secondly", true, 1000)).not.toBeNull();
    expect(f.hear(2, "secondly", true, 5000)).toBeNull();
    expect(onPoint(3).hear(1, "point number four", true, 1000)).toBeNull();
  });

  it("does not suggest on ordinary talk", () => {
    expect(onPoint(1).hear(1, "think about the people you live with every day", true, 1000)).toBeNull();
  });

  it("suggests even while the operator is acting, since it only fills Preview", () => {
    const f = onPoint(1);
    f.setHold(10_000);
    expect(f.hear(1, "secondly", true, 1000)).toMatchObject({ kind: "suggest", index: 2 });
  });
});

describe("following songs and hymns", () => {
  /* Amazing Grace (John Newton, public domain), two lines a slide, verse 1 sung again at the end. */
  const LINES = [
    ["Amazing grace how sweet the sound", "That saved a wretch like me"],
    ["I once was lost but now am found", "Was blind but now I see"],
    ["'Twas grace that taught my heart to fear", "And grace my fears relieved"],
    ["How precious did that grace appear", "The hour I first believed"],
    ["Amazing grace how sweet the sound", "That saved a wretch like me"],
  ];
  const hymn: ItemText = {
    itemId: "hymn-1",
    kind: "hymn",
    title: "Amazing Grace",
    sourceRevision: 1,
    slides: LINES.map((l, i) => ({ label: ["V1 1/2", "V1 2/2", "V2 1/2", "V2 2/2", "V1 1/2"][i], section: i < 2 || i === 4 ? "Verse 1" : "Verse 2", text: l.join("\n"), verse: null })),
  };
  const at = (index: number): LiveInfo => ({ ...wordAt(index), itemId: "hymn-1", kind: "hymn", title: "Amazing Grace", count: 5 });
  function singing(index: number, songs: "suggest" | "auto" = "suggest") {
    const f = new Follower();
    f.setTypes({ word: "off", songs }, false);
    f.setItem(hymn);
    f.setLive(at(index), 0);
    return f;
  }
  let u = 1;
  const sing = (f: Follower, text: string, t: number, final = false) => f.hear(u++, text, final, t);

  it("follows the line being sung, for the highlight", () => {
    const f = singing(0);
    expect(sing(f, "amazing grace how sweet", 1000)).toBeNull();
    expect(f.view()).toMatchObject({ state: "song", position: { itemId: "hymn-1", slide: 0, line: 0 } });
  });

  it("suggests the next slide as soon as the last line of this one is sung", () => {
    const f = singing(0);
    sing(f, "amazing grace how sweet the sound", 1000);
    expect(sing(f, "that saved a wretch", 4000)).toMatchObject({ kind: "suggest", itemId: "hymn-1", index: 1 });
    expect(f.view().position).toMatchObject({ slide: 0, line: 1 });
  });

  it("copes with a misheard transcript, since only the song's own lines are candidates", () => {
    const f = singing(1);
    // "I once was lost but now am found" heard badly.
    expect(sing(f, "i want was lost but now i'm found", 1000)).toBeNull();
    expect(f.view().position).toMatchObject({ slide: 1, line: 0 });
    expect(sing(f, "was blind but now i see", 4000)).toMatchObject({ kind: "suggest", index: 2 });
  });

  it("recognises a jump to another section and suggests it", () => {
    const f = singing(2);
    // Back to the first verse instead of carrying on: the later repeat (slide 5) is suggested.
    expect(sing(f, "amazing grace how sweet the sound", 1000)).toMatchObject({ kind: "suggest", index: 4 });
  });

  it("does not jump on a couple of common words", () => {
    const f = singing(2);
    expect(sing(f, "and grace", 1000)).toBeNull();
  });

  it("follows on from a slide the operator moved to", () => {
    const f = singing(0);
    f.setLive(at(1), 2000);
    f.setHold(8000);
    expect(sing(f, "was blind but now i see", 3000)).toMatchObject({ kind: "suggest", index: 2 });
  });

  it("does not take words sung before Live moved as a jump to a slide that repeats them", () => {
    const f = singing(0);
    // One long utterance: its partials repeat everything sung since it began.
    const verse1 = "amazing grace how sweet the sound that saved a wretch";
    expect(f.hear(7, verse1, false, 3000)).toBeNull();
    // The operator moves on as "I once was lost" begins; the transcript is still catching up.
    f.setLive(at(1), 4500);
    // Verse 1's first line is still in the last words heard, and slide 5 repeats it: not a jump.
    expect(f.hear(7, `${verse1} like`, false, 5000)).toBeNull();
    expect(f.hear(7, `${verse1} like me i once was lost`, false, 6500)).toBeNull();
    expect(f.view().position).toMatchObject({ slide: 1, line: 0 });
    expect(f.hear(7, `${verse1} like me i once was lost but now am found was blind but now i see`, true, 9000)).toMatchObject({ kind: "suggest", index: 2 });
    // The next utterance is followed whole.
    f.setLive(at(2), 10000);
    expect(f.hear(8, "and grace my fears relieved", false, 13000)).toMatchObject({ kind: "suggest", index: 3 });
  });

  it("follows text that starts again under the same utterance number", () => {
    const f = singing(1);
    expect(f.hear(9, "i once was lost but now am found was blind but now i see", false, 3000)).toMatchObject({ kind: "suggest", index: 2 });
    f.setLive(at(2), 4000);
    // The transcriber started a new stretch without a new number: these are slide 3's words.
    expect(f.hear(9, "twas grace that taught", false, 6000)).toBeNull();
    expect(f.view().position).toMatchObject({ slide: 2, line: 0 });
    expect(f.hear(9, "and grace my fears relieved", false, 9000)).toMatchObject({ kind: "suggest", index: 3 });
  });

  describe("lines spotted by the lyric spotter", () => {
    it("follows a spotted line and suggests the next slide on the last line", () => {
      const f = singing(0);
      expect(f.heardLine("hymn-1", "Amazing grace! how sweet the sound", 1000)).toBeNull();
      expect(f.view().position).toMatchObject({ slide: 0, line: 0 });
      expect(f.heardLine("hymn-1", "That saved a wretch like me!", 4000)).toMatchObject({ kind: "suggest", index: 1, why: expect.stringContaining("(spotted)") });
    });

    it("takes the repeat nearest the singer: this slide first, then later ones", () => {
      const f = singing(0);
      // Verse 1 is slides 1 and 5: on slide 1, its last line is slide 1's.
      expect(f.heardLine("hymn-1", "that saved a wretch like me", 1000)).toMatchObject({ kind: "suggest", index: 1 });
      // From slide 3, the same line is the later repeat: a jump to slide 5.
      const g = singing(2);
      expect(g.heardLine("hymn-1", "that saved a wretch like me", 1000)).toMatchObject({ kind: "suggest", index: 4, why: expect.stringContaining("Jumped") });
    });

    it("works beside the transcript without disturbing it", () => {
      const f = singing(0);
      sing(f, "amazing grace how sweet the sound", 1000);
      expect(f.heardLine("hymn-1", "That saved a wretch like me", 3000)).toMatchObject({ kind: "suggest", index: 1 });
      // The transcript catching up suggests nothing more (already suggested).
      expect(sing(f, "that saved a wretch like me", 3500)).toBeNull();
      f.setLive(at(1), 4000);
      expect(sing(f, "i once was lost but now am found", 6000)).toBeNull();
      expect(f.heardLine("hymn-1", "Was blind, but now I see.", 8000)).toMatchObject({ kind: "suggest", index: 2 });
    });

    it("ignores lines of another item, unknown lines, and songs turned off", () => {
      const f = singing(0);
      expect(f.heardLine("hymn-2", "That saved a wretch like me", 1000)).toBeNull();
      expect(f.heardLine("hymn-1", "Holy, holy, holy", 1000)).toBeNull();
      const off = new Follower();
      off.setTypes({ word: "auto", songs: "off" }, false);
      off.setItem(hymn);
      off.setLive(at(0), 0);
      expect(off.heardLine("hymn-1", "That saved a wretch like me", 1000)).toBeNull();
    });
  });

  it("only suggests, even in Auto, until the kind has earned moving Live", () => {
    const f = singing(0, "auto");
    sing(f, "amazing grace how sweet the sound", 1000);
    expect(sing(f, "that saved a wretch like me", 4000)).toMatchObject({ kind: "suggest" });
    // Songs earned it, but this is a hymn.
    const g = singing(0, "auto");
    g.setAuto({ hymns: false, songs: true, word: false });
    sing(g, "amazing grace how sweet the sound", 1000);
    expect(sing(g, "that saved a wretch like me", 4000)).toMatchObject({ kind: "suggest" });
  });

  describe("Auto, once hymns have earned it (Phase 4)", () => {
    function earned(index: number) {
      const f = singing(index, "auto");
      f.setAuto({ hymns: true, songs: false, word: false });
      return f;
    }

    it("suggests the next slide as the last line starts, and moves it Live as the line ends", () => {
      const f = earned(0);
      sing(f, "amazing grace how sweet the sound", 1000, true);
      expect(sing(f, "that saved a", 3000)).toMatchObject({ kind: "suggest", index: 1 });
      expect(sing(f, "that saved a wretch like", 4000)).toMatchObject({ kind: "step" });
      // Once only.
      expect(sing(f, "that saved a wretch like me", 4300)).toBeNull();
    });

    it("moves on at once when the next slide is already being sung", () => {
      const f = earned(0);
      expect(sing(f, "i once was lost but now", 2000)).toMatchObject({ kind: "step" });
    });

    it("never moves Live for a jump, only suggests it", () => {
      const f = earned(2);
      expect(sing(f, "amazing grace how sweet the sound", 1000, true)).toMatchObject({ kind: "suggest" });
    });

    it("never moves while the operator is acting, but still suggests", () => {
      const f = earned(0);
      f.setHold(10_000);
      sing(f, "amazing grace how sweet the sound", 1000, true);
      expect(sing(f, "that saved a", 3000)).toMatchObject({ kind: "suggest" });
      expect(sing(f, "that saved a wretch like", 4000)).toBeNull();
    });

    it("moves only while songs are in Auto", () => {
      const f = singing(0, "suggest");
      f.setAuto({ hymns: true, songs: true, word: true });
      sing(f, "amazing grace how sweet the sound", 1000, true);
      sing(f, "that saved a", 3000);
      expect(sing(f, "that saved a wretch like", 4000)).toBeNull();
    });
  });

  it("stays idle when songs are off", () => {
    const f = new Follower();
    f.setTypes({ word: "auto", songs: "off" }, false);
    f.setItem(hymn);
    f.setLive(at(0), 0);
    expect(f.hear(1, "that saved a wretch like me", true, 1000)).toBeNull();
  });
});
