/* Live and preview slides kept by `slidesRev` (see `LiveState::state_event` in coordinator.rs). */
import type { LiveState, LiveTarget, RenderSlide } from "./types";

/** Slides received from the coordinator, by `slidesRev`. `live:state` events carry a target's
 *  slides only the first time; later events are filled in from here with the same array, so views
 *  of the live and preview slides do not redraw when only the mode, an overlay or an output changes. */
const liveSlides = new Map<number, RenderSlide[]>();
/** More than the coordinator's own window of sent slides, so a resent target is always found here. */
const LIVE_SLIDES_KEEP = 16;

/** The other fields of a target are equal (slides compare by `slidesRev`). */
function sameTarget(a: LiveTarget, b: LiveTarget) {
  return (
    a.slidesRev === b.slidesRev &&
    a.index === b.index &&
    a.itemId === b.itemId &&
    a.title === b.title &&
    a.kind === b.kind &&
    a.sourceRevision === b.sourceRevision &&
    a.serviceId === b.serviceId &&
    a.sectionId === b.sectionId
  );
}

/** Fill in the slides a `live:state` event left out, keeping unchanged targets as the same objects.
 *  Returns null when slides are missing here (an event was missed): fetch the full state instead. */
export function resolveLiveSlides(state: LiveState, prev: LiveState | null): LiveState | null {
  for (const t of [state.preview, state.live]) {
    if (t?.slidesRev && t.slides && !liveSlides.has(t.slidesRev)) {
      liveSlides.set(t.slidesRev, t.slides);
      while (liveSlides.size > LIVE_SLIDES_KEEP) liveSlides.delete(liveSlides.keys().next().value!);
    }
  }
  const fill = (t: LiveTarget | null, before: LiveTarget | null | undefined): LiveTarget | null | undefined => {
    if (!t?.slidesRev) return t; // targets without a number always carry their slides
    const slides = liveSlides.get(t.slidesRev);
    if (!slides) return undefined;
    if (before && sameTarget(before, t) && before.slides === slides) return before;
    return { ...t, slides };
  };
  const preview = fill(state.preview, prev?.preview);
  const live = fill(state.live, prev?.live);
  if (preview === undefined || live === undefined) return null;
  return { ...state, preview, live };
}
