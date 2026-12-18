/* The line of a song being sung, colored on the audience screen while Autopilot follows the singing
 * (Settings → Autopilot, off at first). The control window decides it (it has the setting and
 * Autopilot's state; src/state/sungLine.ts) and tells every window with "live:sung"; the outputs
 * and the Live monitor color that line of the live slide's text. It trails the singer by about a
 * second, the time speech recognition needs. */
import * as React from "react";
import { listen } from "@/lib/api";
import type { RenderSlide } from "@/lib/types";

export interface SungLine {
  itemId: string;
  index: number;
  /** The live slide's id, so only that slide is colored (not one animating in or out). */
  slideId: string;
  /** The line being sung: the n-th line with text, as Autopilot numbers them. */
  line: number;
  color: string;
}

export const SUNG_EVENT = "live:sung";

export const SungLineContext = React.createContext<SungLine | null>(null);

/** The line of the slide's text to color: Autopilot counts only lines with text. */
export function sungTextLine(slide: RenderSlide, line: number): number | null {
  const lines = slide.text?.lines;
  if (!lines || line < 0) return null;
  let n = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trim() && ++n === line) return i;
  }
  return null;
}

/* One listener per window, kept for its lifetime: a view that appears later (the Live monitor
 * after a tab switch) starts from the line already being sung. */
let latest: SungLine | null = null;
let latestKey = "null";
const views = new Set<(s: SungLine | null) => void>();
let listening = false;

function listenOnce() {
  if (listening) return;
  listening = true;
  void listen<SungLine | null>(SUNG_EVENT, (s) => {
    // The control window repeats the line now and then (for windows opened mid-song): only changes count.
    const key = JSON.stringify(s);
    if (key === latestKey) return;
    latestKey = key;
    latest = s;
    views.forEach((set) => set(s));
  });
}

/** The sung line, as the control window last said. */
export function useSungLine(): SungLine | null {
  const [sung, setSung] = React.useState<SungLine | null>(latest);
  React.useEffect(() => {
    listenOnce();
    setSung(latest);
    views.add(setSung);
    return () => void views.delete(setSung);
  }, []);
  return sung;
}
