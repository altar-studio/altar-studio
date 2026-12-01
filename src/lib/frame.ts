import type { Frame, LiveState } from "./types";

/** Same projection as the Rust coordinator's `frame()`; used by the control window's Live monitor. */
export function frameFromState(s: LiveState): Frame {
  const l = s.live;
  const t = s.transition;
  return {
    revision: s.revision,
    take: s.take,
    mode: s.mode,
    clearText: s.clearText,
    hideOverlays: s.hideOverlays,
    slide: t ? t.slide : l ? (l.slides[l.index] ?? null) : null,
    nextSlide: l ? (l.slides[l.index + 1] ?? null) : null,
    itemId: l?.itemId ?? null,
    itemTitle: l?.title ?? null,
    index: l?.index ?? 0,
    count: l?.slides.length ?? 0,
    overlays: s.overlays,
    logo: s.logo,
    transition: t,
    media: s.media,
    countdownEnd: s.countdownEnd,
    message: s.message,
  };
}
