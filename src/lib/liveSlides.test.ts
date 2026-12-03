import { describe, expect, it } from "vitest";
import type { LiveState, LiveTarget, RenderSlide } from "./types";
import { resolveLiveSlides } from "./liveSlides";

const slides = (n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ id: `${tag}:${i}` }) as unknown as RenderSlide);

function target(slidesRev: number, s: RenderSlide[] | undefined, index = 0): LiveTarget {
  return { itemId: `item-${slidesRev}`, title: "Love Never Fails", kind: "sermon", sourceRevision: 1, index, slidesRev, slides: s as RenderSlide[] };
}

function state(preview: LiveTarget | null, live: LiveTarget | null, revision = 1): LiveState {
  return { revision, previewRevision: revision, preview, live } as LiveState;
}

describe("resolveLiveSlides (live:state events without repeated slides)", () => {
  it("fills slides an event left out from ones received earlier, as the same array", () => {
    const word = slides(4, "w");
    // First event: the coordinator sends the slides once, under preview.
    const first = resolveLiveSlides(state(target(101, word), target(101, undefined)), null)!;
    expect(first.preview!.slides).toBe(word);
    expect(first.live!.slides).toBe(word);

    // A step: no slides in the event.
    const second = resolveLiveSlides(state(target(101, undefined), target(101, undefined, 1), 2), first)!;
    expect(second.live!.slides).toBe(word);
    expect(second.live!.index).toBe(1);
  });

  it("keeps an unchanged target as the same object so its views do not redraw", () => {
    const s = slides(2, "k");
    const first = resolveLiveSlides(state(null, target(102, s)), null)!;
    const second = resolveLiveSlides(state(null, target(102, undefined), 2), first)!;
    expect(second.live).toBe(first.live);
  });

  it("returns null when slides were never received, so the full state is fetched", () => {
    expect(resolveLiveSlides(state(null, target(103, undefined)), null)).toBeNull();
  });

  it("passes through targets without a slidesRev (browser preview backend)", () => {
    const s = slides(1, "m");
    const t = { ...target(0, s), slidesRev: undefined };
    expect(resolveLiveSlides(state(t, null), null)!.preview!.slides).toBe(s);
  });
});
