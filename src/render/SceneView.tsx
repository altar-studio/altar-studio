/* Composited live scene: background (with playback continuity), panes, text, lower thirds,
 * then Black/Logo overrides on top (LTH06 layer rules). */
import * as React from "react";
import type { Frame, RenderSlide } from "@/lib/types";
import { BackgroundLayer, ForegroundVideo, OverlayStack, ScaledCanvas, SlideContent, type RenderMode } from "./SlideRenderer";

export function SceneView({
  frame,
  mode,
  canvas,
  className,
}: {
  frame: Frame;
  mode: Extract<RenderMode, "live" | "audience">;
  canvas: { w: number; h: number };
  className?: string;
}) {
  // Remember the last committed content slide so a retained background keeps playing behind a
  // timed transition insert (BKG05, BRK06).
  const lastContent = React.useRef<RenderSlide | null>(null);
  if (!frame.transition) lastContent.current = frame.slide;
  const content = frame.transition ? lastContent.current : frame.slide;
  const transitionSlide = frame.transition ? frame.slide : null;
  const media = frame.media;
  const playing = media.state === "playing";
  const stopped = media.state === "stopped";
  const audible = mode === "audience" && !media.muted;
  const overridden = frame.mode !== "content";

  return (
    <ScaledCanvas canvas={canvas} className={className}>
      {content && (
        <>
          <BackgroundLayer
            key={content.background.key}
            bg={content.background}
            mode={mode}
            playing={playing && !stopped}
            restartNonce={media.restartNonce}
            muted={!audible}
            volume={media.volume}
          />
          {content.media && !stopped && (
            <ForegroundVideo
              key={content.media.key}
              media={content.media}
              mode={mode}
              playing={playing}
              restartNonce={media.restartNonce}
              muted={!audible}
              volume={media.volume}
            />
          )}
          <div key={content.id} className="absolute inset-0 animate-in fade-in-0 duration-150">
            <SlideContent slide={content} mode={mode} clearText={frame.clearText} />
          </div>
        </>
      )}
      {!frame.hideOverlays && !stopped && <OverlayStack cues={frame.overlays} mode={mode} canvas={canvas} clearText={frame.clearText} />}
      {transitionSlide && (
        <div className="absolute inset-0">
          <BackgroundLayer bg={transitionSlide.background} mode={mode} muted />
          <SlideContent slide={transitionSlide} mode={mode} />
        </div>
      )}
      {overridden && frame.mode === "logo" && frame.logo && (
        <div className="absolute inset-0">
          <BackgroundLayer bg={frame.logo.background} mode={mode} muted />
          <SlideContent slide={frame.logo} mode={mode} />
        </div>
      )}
      {overridden && (frame.mode === "black" || !frame.logo) && <div className="absolute inset-0 bg-black" />}
    </ScaledCanvas>
  );
}
