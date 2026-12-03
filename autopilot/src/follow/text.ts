/* Words and matching for following a speaker against known text. Speech-to-text drops punctuation,
 * mishears small words and writes numbers as digits or words, so matching is on lowercased words,
 * in order, with gaps allowed, and leans on the less common words. */

/** Words too common to tell one passage or point from another. */
const STOP = new Set(
  (
    "a an and are as at be been but by for from had has have he her him his i if in into is it its me my no not of on or our " +
    "she so that the their them then there these they this those to was we were what when which who will with you your ye thee " +
    "thou thy unto shall all also do did us out up one said say let just now very can"
  ).split(" "),
);

const SMALL: Record<string, string> = {
  "0": "zero", "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine",
  "10": "ten", "11": "eleven", "12": "twelve", "13": "thirteen", "14": "fourteen", "15": "fifteen", "16": "sixteen",
  "17": "seventeen", "18": "eighteen", "19": "nineteen", "20": "twenty",
};

/** Lowercase words; small numbers as words, so "3" and "three" match. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘`]/g, "'")
    .replace(/'s\b/g, "")
    .replace(/'/g, "")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
    .map((w) => SMALL[w] ?? w);
}

export const isStop = (w: string) => STOP.has(w) || w.length < 3;

/** The words of a slide's text, without the reference a scripture slide starts with ("John 3:16 — "). */
export function slideWords(text: string): string[] {
  const dash = text.indexOf(" — ");
  return words(dash >= 0 && dash < 40 ? text.slice(dash + 3) : text);
}

export interface Alignment {
  /** Matched words in `heard`. */
  count: number;
  /** Matched words that are not common ones. */
  strong: number;
  /** Positions in `text` that matched, in order. */
  at: number[];
}

/**
 * The longest in-order match of `heard` inside `text[from..to)` (gaps allowed on both sides), by
 * dynamic programming. Small inputs: the last dozen words heard against a window of the text.
 */
export function align(heard: string[], text: string[], from = 0, to = text.length): Alignment {
  const lo = Math.max(0, from);
  const hi = Math.min(text.length, to);
  const n = heard.length;
  const m = hi - lo;
  if (!n || m <= 0) return { count: 0, strong: 0, at: [] };
  // score[i][j]: best (count, strong) for heard[..i] against text[lo..lo+j].
  const cnt: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  const str: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  const better = (c1: number, s1: number, c2: number, s2: number) => s1 > s2 || (s1 === s2 && c1 > c2);
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      let c = cnt[i - 1][j];
      let s = str[i - 1][j];
      if (better(cnt[i][j - 1], str[i][j - 1], c, s)) {
        c = cnt[i][j - 1];
        s = str[i][j - 1];
      }
      if (heard[i - 1] === text[lo + j - 1]) {
        const c2 = cnt[i - 1][j - 1] + 1;
        const s2 = str[i - 1][j - 1] + (isStop(heard[i - 1]) ? 0 : 1);
        if (better(c2, s2, c, s)) {
          c = c2;
          s = s2;
        }
      }
      cnt[i][j] = c;
      str[i][j] = s;
    }
  }
  // Walk back to the matched positions, taking the earliest place in the text that keeps the best
  // score: a reader moves forward, so "Son" just read is this verse's, not one three verses on.
  const at: number[] = [];
  let i = n;
  let j = m;
  const earliest = () => {
    while (j > 0 && cnt[i][j - 1] === cnt[i][j] && str[i][j - 1] === str[i][j]) j--;
  };
  earliest();
  while (i > 0 && j > 0) {
    if (heard[i - 1] === text[lo + j - 1] && cnt[i][j] === cnt[i - 1][j - 1] + 1 && str[i][j] === str[i - 1][j - 1] + (isStop(heard[i - 1]) ? 0 : 1)) {
      at.push(lo + j - 1);
      i--;
      j--;
      earliest();
    } else if (cnt[i - 1][j] === cnt[i][j] && str[i - 1][j] === str[i][j]) i--;
    else j--;
  }
  return { count: cnt[n][m], strong: str[n][m], at: at.reverse() };
}

/** How many of the distinct uncommon words in `heard` are in `set`. */
export function overlap(heard: string[], set: Set<string>): number {
  let n = 0;
  for (const w of new Set(heard)) if (!isStop(w) && set.has(w)) n++;
  return n;
}
