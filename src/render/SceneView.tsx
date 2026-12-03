/* Composited live scene: background (with playback continuity), panes, text, lower thirds,
 * then Black/Logo overrides on top (LTH06 layer rules). When Live changes item, the outgoing
 * scene is kept on top and animated away with the incoming slide's transition effect. */
import * as React from "react";
import type { FxSettings, Frame, RenderSlide } from "@/lib/types";
import { FX, FX_EASING } from "./fx";
import { BackgroundLayer, ForegroundVideo, OverlayStack, ScaledCanvas, SlideContent, type RenderMode } from "./SlideRenderer";
import { SungLineContext, useSungLine } from "./sungLine";

interface Outgoing {
  n: number;
  slide: RenderSlide;
  fx: FxSettings & { type: Exclude<FxSettings["type"], "cut"> };
  /** Same background as the incoming scene: only the text needs to change. */
  sameBg: boolean;
}

let fxSeq = 0;
let ltSeq = 0;

/** The lower third of the slide on screen: whether it built on, and whether it is off for a loop's pause. */
interface LtRun {
  slideId: string;
  key?: string;
  /** Built on with this slide (not carried over from the slide before). */
  enter: boolean;
  /** Off for a loop's pause (Settings' clear time); a re-take builds it on again at once. */
  gone: boolean;
  take: number;
  /** Remounts the slide's content for a re-take. */
  epoch: number;
}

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
  // The line of a song being sung, colored while Autopilot follows it (an option).
  const sung = useSungLine();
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

  /* ---- lower-third slides ---- */
  // A lower third builds on unless the slide before had the same one on screen; one in a loop's
  // pause builds on at once when its slide is taken again. Worked out while rendering so the new
  // slide's first frame already knows.
  const ltRun = React.useRef<LtRun>({ slideId: "", enter: false, gone: true, take: -1, epoch: 0 });
  const ltPrev = React.useRef<{ slide: RenderSlide; run: LtRun } | null>(null);
  const ltLastSlide = React.useRef<RenderSlide | null>(null);
  const take = frame.take ?? 0;
  if (content) {
    const r = ltRun.current;
    if (r.slideId !== content.id) {
      const key = content.ltMotion?.key;
      ltPrev.current = ltLastSlide.current && r.key ? { slide: ltLastSlide.current, run: { ...r } } : null;
      ltRun.current = { slideId: content.id, key, enter: !!key && !(r.key === key && !r.gone), gone: false, take, epoch: r.epoch + 1 };
    } else if (r.take !== take) {
      r.take = take;
      if (r.gone && r.key) ltRun.current = { ...r, enter: true, gone: false, epoch: r.epoch + 1 };
    }
  }
  ltLastSlide.current = content;
  const run = ltRun.current;
  const markLtGone = (id: string, gone = true) => {
    if (ltRun.current.slideId === id) ltRun.current.gone = gone;
  };
  // A lower third that Live moves away from (to another item or design) clears and builds off on its own.
  const [ltOut, setLtOut] = React.useState<{ n: number; slide: RenderSlide } | null>(null);
  React.useLayoutEffect(() => {
    const prev = ltPrev.current;
    ltPrev.current = null;
    if (!prev || overridden || prev.run.gone || !prev.slide.ltMotion?.motion.enabled) return;
    if (prev.run.key === content?.ltMotion?.key) return;
    setLtOut({ n: ++ltSeq, slide: prev.slide });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content?.id]);
  const ltOutLayer = ltOut && !overridden && (
    <div key={`lt-${ltOut.n}`} className="pointer-events-none absolute inset-0">
      <SlideContent slide={ltOut.slide} mode={mode} lt="only" ltEnter={false} ltLeaving onLtGone={() => setLtOut((o) => (o?.n === ltOut.n ? null : o))} />
    </div>
  );

  /* ---- transition effects ---- */
  const visible = transitionSlide ?? content;
  const prevVisible = React.useRef<RenderSlide | null>(null);
  const [out, setOut] = React.useState<Outgoing | null>(null);
  const contentRef = React.useRef<HTMLDivElement>(null);
  const textRef = React.useRef<HTMLDivElement>(null);
  const transRef = React.useRef<HTMLDivElement>(null);
  const outRef = React.useRef<HTMLDivElement>(null);
  const outInnerRef = React.useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const prev = prevVisible.current;
    // Black and Logo are hard cuts; returning from them never animates stale content.
    prevVisible.current = overridden ? null : visible;
    if (overridden || !prev || !visible || prev.id === visible.id) return;
    const fx = visible.fx;
    if (!fx || fx.type === "cut" || fx.durationMs < 50) {
      setOut(null);
      return;
    }
    if (prev.itemId === visible.itemId && !fx.betweenSlides) return;
    const sameBg = prev.background.key === visible.background.key && prev.layout === "full" && visible.layout === "full" && !prev.media && !visible.media;
    setOut({ n: ++fxSeq, slide: prev, fx: fx as Outgoing["fx"], sameBg });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible?.id, overridden]);

  React.useLayoutEffect(() => {
    if (!out) return;
    const k = FX[out.fx.type];
    const opts: KeyframeAnimationOptions = { duration: out.fx.durationMs, easing: FX_EASING, fill: "both" };
    const anims: Animation[] = [];
    if (outRef.current) anims.push(outRef.current.animate(k.out, opts));
    if (k.outInner && outInnerRef.current) anims.push(outInnerRef.current.animate(k.outInner, opts));
    const incoming = transitionSlide ? transRef.current : out.sameBg && !k.needsBackground ? textRef.current : contentRef.current;
    if (k.in && incoming) anims.push(incoming.animate(k.in, opts));
    const n = out.n;
    const done = () => setOut((o) => (o?.n === n ? null : o));
    const timer = setTimeout(done, out.fx.durationMs + 50);
    return () => {
      clearTimeout(timer);
      anims.forEach((a) => a.cancel());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [out?.n]);

  const outFx = out ? FX[out.fx.type] : null;
  const outWithBg = !!out && (!out.sameBg || !!outFx?.needsBackground);
  // Above the incoming scene: below lower thirds for a normal switch, above a breaker insert.
  const outLayer = out && !overridden && (
    <div ref={outRef} key={out.n} className="pointer-events-none absolute inset-0" style={{ background: outFx?.black ? "#000" : undefined }}>
      <div ref={outInnerRef} className="absolute inset-0">
        {outWithBg && <OutgoingBackground slide={out.slide} mode={mode} />}
        <SlideContent slide={out.slide} mode={mode} clearText={frame.clearText} still lt={out.slide.ltMotion?.motion.enabled ? "skip" : undefined} />
      </div>
    </div>
  );

  return (
    <SungLineContext.Provider value={sung}>
      <ScaledCanvas canvas={canvas} className={className}>
        {content && (
          <div ref={contentRef} className="absolute inset-0">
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
            <div
              ref={textRef}
              key={`${content.id}:${run.epoch}`}
              // A lower third brings its own text animation; other slides fade in.
              className={out || content.ltMotion?.motion.enabled ? "absolute inset-0" : "absolute inset-0 animate-in fade-in-0 duration-150"}
            >
              <SlideContent slide={content} mode={mode} clearText={frame.clearText} ltEnter={run.slideId === content.id ? run.enter : true} onLtGone={() => markLtGone(content.id)} onLtBack={() => markLtGone(content.id, false)} />
            </div>
          </div>
        )}
        {!transitionSlide && outLayer}
        {ltOutLayer}
        {!frame.hideOverlays && !stopped && <OverlayStack cues={frame.overlays} mode={mode} canvas={canvas} clearText={frame.clearText} />}
        {transitionSlide && (
          <div ref={transRef} className="absolute inset-0">
            <BackgroundLayer bg={transitionSlide.background} mode={mode} muted />
            <SlideContent slide={transitionSlide} mode={mode} />
          </div>
        )}
        {transitionSlide && outLayer}
        {overridden && frame.mode === "logo" && frame.logo && (
          <div className="absolute inset-0">
            <BackgroundLayer bg={frame.logo.background} mode={mode} muted />
            <SlideContent slide={frame.logo} mode={mode} />
          </div>
        )}
        {overridden && (frame.mode === "black" || !frame.logo) && <div className="absolute inset-0 bg-black" />}
      </ScaledCanvas>
    </SungLineContext.Provider>
  );
}

/** Background of the scene being transitioned away from. Videos show their poster frame rather
 * than restarting from the beginning for the length of the effect. */
function OutgoingBackground({ slide, mode }: { slide: RenderSlide; mode: RenderMode }) {
  const bg = slide.background;
  const poster = bg.poster;
  if (slide.media) {
    return (
      <div className="absolute inset-0 bg-black">
        {poster && <img src={poster} className="absolute inset-0 h-full w-full" style={{ objectFit: slide.media.fit === "fit" ? "contain" : "cover" }} />}
      </div>
    );
  }
  if (bg.type === "video" && poster) {
    return (
      <div className="absolute inset-0" style={{ background: bg.color }}>
        <img src={poster} className="absolute inset-0 h-full w-full" style={{ objectFit: bg.fit === "fit" ? "contain" : "cover" }} />
        {bg.dim > 0 && <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${bg.dim})` }} />}
      </div>
    );
  }
  return <BackgroundLayer bg={bg} mode={mode} muted />;
}
