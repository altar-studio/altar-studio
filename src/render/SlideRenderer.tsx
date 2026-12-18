/* Shared slide/scene renderer used by thumbnails, Preview, Live and the audience window. */
import * as React from "react";
import { CameraOff, Film, Video } from "lucide-react";
import type { FeedData, LowerThirdData, LowerThirdElement, LowerThirdMotion, LtImageAdjust, LtTextEffect, OverlayCue, RenderMarquee, RenderSlide, RenderText, ResolvedBackground, SlideObject, TextStyle } from "@/lib/types";
import { shapeStyles, textureCss } from "./ltShapes";
import { cleanAdjust, colorLayers, hiddenByLogo, imageLayout, type Box, type Slot } from "./ltImage";
import { AnimatedText, designMotion, ltSchedule, LtTimelineContext, overlayTexts, useElementMotion, useLtTimeline, type LtTimeline, type TextAnimMode } from "./ltMotion";
import { DEFAULT_LT_MOTION } from "./defaults";
import { assetUrl } from "@/lib/api";
import { cn } from "@/lib/utils";
import { acquireCamera, markTally, releaseCamera } from "./camera";
import { KeyedVideo } from "./keyer";
import { SungLineContext, sungTextLine } from "./sungLine";

export type RenderMode = "thumb" | "preview" | "live" | "audience";

/* ---------------- Scaled canvas ---------------- */

export function ScaledCanvas({
  canvas,
  className,
  children,
  background = "#000",
}: {
  canvas: { w: number; h: number };
  className?: string;
  children: React.ReactNode;
  background?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [box, setBox] = React.useState({ scale: 0, w: 0, h: 0 });
  React.useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const scale = Math.min(r.width / canvas.w, r.height / canvas.h);
      setBox({ scale, w: canvas.w * scale, h: canvas.h * scale });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [canvas.w, canvas.h]);
  return (
    <div ref={ref} className={cn("relative flex items-center justify-center overflow-hidden", className)}>
      {box.scale > 0 && (
        <div className="relative overflow-hidden" style={{ width: box.w, height: box.h, background }}>
          <div
            className="absolute top-0 left-0 origin-top-left"
            // Pinned so slide content never inherits the control window's interface font.
            style={{ width: canvas.w, height: canvas.h, transform: `scale(${box.scale})`, fontFamily: '"Inter Variable", sans-serif' }}
          >
            {children}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Text ---------------- */

export function textCss(style: TextStyle, fontSize: number): React.CSSProperties {
  const shadow = style.shadow?.enabled
    ? `${style.shadow.x}px ${style.shadow.y}px ${style.shadow.blur}px ${style.shadow.color}`
    : undefined;
  return {
    fontFamily: `"${style.fontFamily}", "Inter Variable", sans-serif`,
    fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.italic ? "italic" : undefined,
    color: style.color,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing ? `${style.letterSpacing}em` : undefined,
    textAlign: style.align,
    textTransform: style.uppercase ? "uppercase" : undefined,
    textShadow: shadow,
    WebkitTextStroke: style.outline?.enabled ? `${style.outline.width}px ${style.outline.color}` : undefined,
    paintOrder: "stroke fill",
  };
}

const justify = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

/** How a lower-third text block animates right now; "hidden" once the lower third builds off. */
export type TextAnim = { mode: TextAnimMode; effect: LtTextEffect; delay: number; speed: number } | "hidden";

function textAnimOf(t: LtTimeline | null): TextAnim | undefined {
  if (!t) return undefined;
  if (t.phase === "out" || t.phase === "gone") return "hidden";
  if (!t.motion.enabled) return undefined;
  if (t.phase === "clear") return { mode: "out", effect: t.motion.text, delay: 0, speed: t.motion.speed };
  return { mode: "in", effect: t.motion.text, delay: t.textDelay, speed: t.motion.speed };
}

export function TextBlock({ text, showOverflow, anim, sung }: { text: RenderText; showOverflow?: boolean; anim?: TextAnim; sung?: { line: number; color: string } | null }) {
  if (anim === "hidden") return null;
  // A shortened blank line, as the layout measured it.
  const blankEm = text.blankLine !== undefined ? text.blankLine * text.style.lineHeight : undefined;
  const verse = (i: number) => {
    const vn = text.verseNumbers?.find((v) => v.line === i);
    return vn ? <sup style={{ fontSize: "0.5em", opacity: 0.75, marginRight: "0.25em", fontWeight: 600 }}>{vn.n}</sup> : null;
  };
  return (
    <div
      className="absolute flex flex-col"
      style={{
        left: text.box.x,
        top: text.box.y,
        width: text.box.w,
        height: text.box.h,
        justifyContent: justify[text.style.valign],
        outline: showOverflow && text.overflow ? "6px dashed rgba(239,100,100,0.9)" : undefined,
      }}
    >
      <div style={textCss(text.style, text.fontSize)}>
        {anim ? (
          <AnimatedText lines={text.lines} effect={anim.effect} mode={anim.mode} delay={anim.delay} speed={anim.speed} nowrap prefix={verse} blankLineEm={blankEm} />
        ) : (
          text.lines.map((l, i) => (
            <div
              key={i}
              style={
                blankEm !== undefined && !l.trim()
                  ? { height: `${blankEm}em` }
                  : // The line being sung takes the color; the others fade back as the singer moves on.
                    { whiteSpace: "pre-wrap", minHeight: "1em", transition: "color 250ms ease-out", ...(sung?.line === i && { color: sung.color }) }
              }
            >
              {verse(i)}
              {l}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/* ---------------- Backgrounds ---------------- */

/** Calls `onReady` once: when a background has its first picture (or has failed, so there is nothing
 *  to wait for). SceneView holds a switch until the incoming background is ready. */
function useReadyOnce(onReady?: () => void) {
  const done = React.useRef(false);
  const cb = React.useRef(onReady);
  cb.current = onReady;
  return React.useCallback(() => {
    if (done.current) return;
    done.current = true;
    cb.current?.();
  }, []);
}

function CameraView({ feed, fit, mode, className, onReady }: { feed?: FeedData; fit: "fill" | "fit"; mode: RenderMode; className?: string; onReady?: () => void }) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [status, setStatus] = React.useState<"connecting" | "live" | "offline" | "denied" | "unsupported">("connecting");
  const active = mode !== "thumb";
  const ready = useReadyOnce(onReady);
  React.useEffect(() => {
    if (!active || !feed || (status !== "connecting" && status !== "live")) ready();
  }, [active, feed, status, ready]);
  React.useEffect(() => {
    if (!active || !feed) return;
    const acq = acquireCamera(feed);
    if (!acq) {
      setStatus("unsupported");
      return;
    }
    const onStatus = (s: typeof status) => {
      setStatus(s);
      // A phone or network camera that reconnected comes back on a new stream.
      const v = videoRef.current;
      if (s === "live" && v && acq.session.live && v.srcObject !== acq.session.live) {
        v.srcObject = acq.session.live;
        v.play().catch(() => {});
      }
    };
    acq.session.listeners.add(onStatus);
    const untally = markTally(feed, mode);
    setStatus(acq.session.status);
    let cancelled = false;
    // A camera already running (kept warm, or shown elsewhere) is attached at once, not a tick later.
    const attached = acq.session.live;
    if (attached && videoRef.current) {
      videoRef.current.srcObject = attached;
      videoRef.current.play().catch(() => {});
    }
    acq.session.stream
      .then((s) => {
        if (!cancelled && videoRef.current && videoRef.current.srcObject !== s) {
          videoRef.current.srcObject = s;
          videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {});
    // No-frame detection: 2 s without a new frame marks the feed offline (FEED05).
    let lastTime = -1;
    let stalls = 0;
    const iv = setInterval(() => {
      const v = videoRef.current;
      if (!v || !v.srcObject) return;
      if (v.currentTime === lastTime) {
        stalls++;
        if (stalls >= 4) setStatus("offline");
      } else {
        stalls = 0;
        if (acq.session.status === "live") setStatus("live");
      }
      lastTime = v.currentTime;
    }, 500);
    return () => {
      cancelled = true;
      clearInterval(iv);
      acq.session.listeners.delete(onStatus);
      untally();
      releaseCamera(acq.key);
    };
  }, [active, mode, feed?.deviceId, feed?.type, feed?.url, feed?.width, feed?.height]);

  const fallback = feed?.fallback?.type === "image" && feed.fallback.assetHash ? feed.fallback.assetHash : null;
  const showFallback = !active || !feed || status !== "live";
  return (
    <div className={cn("absolute inset-0", className)}>
      {active && feed && (
        <video
          ref={videoRef}
          muted
          playsInline
          onLoadedData={ready}
          className="absolute inset-0 h-full w-full"
          style={{ objectFit: fit === "fit" ? "contain" : "cover", transform: feed.mirror ? "scaleX(-1)" : undefined, opacity: status === "live" ? 1 : 0 }}
        />
      )}
      {showFallback && mode !== "audience" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-gradient-to-br from-[#14161f] to-[#22263a] text-white/60">
          {fallback ? null : status === "offline" || status === "denied" || status === "unsupported" ? (
            <CameraOff style={{ width: 120, height: 120 }} strokeWidth={1.2} />
          ) : (
            <Video style={{ width: 120, height: 120 }} strokeWidth={1.2} />
          )}
          <div style={{ fontSize: 44, fontWeight: 600 }}>
            {!feed
              ? "Camera not mapped"
              : !active
                ? feed.deviceLabel || "Camera"
                : status === "connecting"
                  ? "Connecting…"
                  : status === "denied"
                    ? "Camera permission denied"
                    : status === "unsupported"
                      ? feed.type === "phone"
                        ? "Phone not chosen"
                        : feed.type === "ip"
                          ? "Network address missing"
                          : "Camera not available"
                      : status === "offline"
                        ? feed.type === "phone"
                          ? "Phone not connected"
                          : "Camera offline"
                        : ""}
          </div>
        </div>
      )}
      {showFallback && mode === "audience" && fallback && <FallbackImage hash={fallback} />}
    </div>
  );
}

function FallbackImage({ hash }: { hash: string }) {
  const [src, setSrc] = React.useState<string>();
  React.useEffect(() => {
    import("@/lib/api").then(({ api }) => api.assetGet(hash).then((a) => setSrc(assetUrl(a?.path))));
  }, [hash]);
  return src ? <img src={src} className="absolute inset-0 h-full w-full object-cover" /> : null;
}

/**
 * Keeps a video playing while it should be. WebView2 (Windows) may pause a muted video, or not start
 * it, when it decides the output window is in the background; on macOS this never happens. Resumes
 * on becoming visible, after an unexpected pause, and on a periodic check. A video that ended on
 * its own (no loop) is left alone.
 */
function useKeepPlaying(ref: React.RefObject<HTMLVideoElement | null>, want: boolean, loop: boolean) {
  React.useEffect(() => {
    if (!want) return;
    const resume = () => {
      const v = ref.current;
      if (!v || !v.paused || v.seeking || (v.ended && !loop) || !v.src) return;
      if (v.ended) v.currentTime = 0;
      v.play().catch(() => {});
    };
    const v = ref.current;
    v?.addEventListener("pause", resume);
    // A loop that ends instead of wrapping (seen with streamed files) starts again.
    v?.addEventListener("ended", resume);
    document.addEventListener("visibilitychange", resume);
    const iv = setInterval(resume, 1000);
    return () => {
      v?.removeEventListener("pause", resume);
      v?.removeEventListener("ended", resume);
      document.removeEventListener("visibilitychange", resume);
      clearInterval(iv);
    };
  }, [ref, want, loop]);
}

export function BackgroundLayer({
  bg,
  mode,
  playing = true,
  restartNonce = 0,
  muted = true,
  volume = 1,
  onReady,
}: {
  bg: ResolvedBackground;
  mode: RenderMode;
  playing?: boolean;
  restartNonce?: number;
  muted?: boolean;
  volume?: number;
  /** Called once, when the background has its first picture (see useReadyOnce). */
  onReady?: () => void;
}) {
  const vref = React.useRef<HTMLVideoElement>(null);
  const ready = useReadyOnce(onReady);
  // Colours, gradients and missing media have nothing to load.
  const waits = mode !== "thumb" && !!bg.src && (bg.type === "image" || bg.type === "video");
  React.useEffect(() => {
    if (!waits && bg.type !== "camera") ready();
  }, [waits, bg.type, ready]);
  React.useEffect(() => {
    const v = vref.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing]);
  useKeepPlaying(vref, playing && mode !== "thumb" && bg.type === "video" && !!bg.src, bg.loop);
  // Restart only when the nonce changes after mount: a scene prepared ahead of a switch must not
  // jump back to its first frame when it goes on screen.
  const mountNonce = React.useRef(restartNonce);
  React.useEffect(() => {
    const v = vref.current;
    if (v && restartNonce && restartNonce !== mountNonce.current) {
      v.currentTime = 0;
      v.play().catch(() => {});
    }
  }, [restartNonce]);
  React.useEffect(() => {
    if (vref.current) vref.current.volume = volume;
  }, [volume]);

  const objectFit = bg.fit === "fit" ? "contain" : "cover";
  const objectPosition = bg.position ? `${bg.position.x}% ${bg.position.y}%` : undefined;
  let content: React.ReactNode = null;
  if (bg.type === "color" || bg.type === "none") content = null;
  else if (bg.type === "gradient") content = <div className="absolute inset-0" style={{ background: bg.gradient }} />;
  else if (bg.type === "image")
    content = bg.src ? (
      <img
        src={bg.src}
        draggable={false}
        // Decoded before it counts as ready, so it never paints blank for a frame.
        onLoad={(e) => e.currentTarget.decode().then(ready, ready)}
        onError={ready}
        className="absolute inset-0 h-full w-full"
        style={{ objectFit, objectPosition, filter: bg.blur ? `blur(${bg.blur}px)` : undefined }}
      />
    ) : null;
  else if (bg.type === "video") {
    if (mode === "thumb") {
      content = bg.poster ? (
        <img src={bg.poster} className="absolute inset-0 h-full w-full" style={{ objectFit, objectPosition }} />
      ) : bg.src ? (
        <VideoFrame src={bg.src} className="absolute inset-0 h-full w-full" style={{ objectFit, objectPosition }} />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#1d2033] to-[#0c0d14] text-white/30">
          <Film style={{ width: 160, height: 160 }} strokeWidth={1} />
        </div>
      );
    } else if (bg.src) {
      content = (
        <video
          ref={vref}
          src={bg.src}
          poster={bg.poster}
          autoPlay
          loop={bg.loop}
          muted={mode !== "audience" || muted || bg.muted}
          playsInline
          onLoadedData={ready}
          onError={ready}
          className="absolute inset-0 h-full w-full"
          style={{ objectFit, objectPosition }}
        />
      );
    }
  } else if (bg.type === "camera") content = <CameraView feed={bg.feed} fit={bg.fit} mode={mode} onReady={ready} />;
  return (
    <div className="absolute inset-0" style={{ background: bg.color }}>
      {content}
      {bg.dim > 0 && <div className="absolute inset-0" style={{ background: `rgba(0,0,0,${bg.dim})` }} />}
    </div>
  );
}

/* ---------------- Foreground media ---------------- */

/**
 * A video shown by its own pictures: a still frame a little way in (thumbnails of videos that have no
 * poster image yet), or, with `playing`, a muted loop (hover previews). Never audible.
 */
export function VideoFrame({ src, playing, className, style }: { src: string; playing?: boolean; className?: string; style?: React.CSSProperties }) {
  if (playing) return <video key="loop" src={src} autoPlay muted loop playsInline draggable={false} className={className} style={style} />;
  return (
    <video
      key="still"
      src={src}
      muted
      playsInline
      preload="metadata"
      draggable={false}
      // Seeking past the (often black) first frame also makes every engine decode and show it.
      onLoadedMetadata={(e) => {
        const v = e.currentTarget;
        v.currentTime = Math.min(1, (Number.isFinite(v.duration) && v.duration > 0 ? v.duration : 3) / 3);
      }}
      className={className}
      style={style}
    />
  );
}

function ForegroundVideo({
  media,
  mode,
  playing,
  restartNonce,
  muted,
  volume,
  poster,
  className = "absolute inset-0 h-full w-full",
  style,
  onReady,
}: {
  media: NonNullable<RenderSlide["media"]>;
  mode: RenderMode;
  playing: boolean;
  restartNonce: number;
  muted: boolean;
  volume: number;
  poster?: string;
  /** Defaults to filling the canvas; a breaker logo sizes it like its image. */
  className?: string;
  style?: React.CSSProperties;
  /** Called once, when the first frame is decoded (or the file failed). */
  onReady?: () => void;
}) {
  const ref = React.useRef<HTMLVideoElement>(null);
  const ready = useReadyOnce(onReady);
  React.useEffect(() => {
    if (mode === "thumb") ready();
  }, [mode, ready]);
  React.useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing]);
  useKeepPlaying(ref, playing && mode !== "thumb", !!media.loop);
  // As in BackgroundLayer: a video prepared ahead of a switch waits at its first frame.
  const mountNonce = React.useRef(restartNonce);
  React.useEffect(() => {
    const v = ref.current;
    if (v && restartNonce && restartNonce !== mountNonce.current) {
      v.currentTime = 0;
      v.play().catch(() => {});
    }
  }, [restartNonce]);
  React.useEffect(() => {
    if (ref.current) ref.current.volume = (media.volume ?? 1) * volume;
  }, [volume, media.volume]);
  if (mode === "thumb") return null;
  return (
    <video
      ref={ref}
      src={media.src}
      poster={poster}
      autoPlay={playing}
      loop={media.loop}
      // Preview is muted; only the audience output owns audible playback (FR20).
      muted={mode !== "audience" || muted}
      playsInline
      preload="auto"
      onLoadedData={ready}
      onError={ready}
      className={className}
      style={{ objectFit: media.fit === "fit" ? "contain" : "cover", ...style }}
    />
  );
}

/* ---------------- Breaker logo ---------------- */

/** A breaker's logo: an image, or a video playing as a muted loop. Thumbnails, and a scene that is
 *  animating away (`still`), show a video's poster frame instead of starting it again. */
function BreakerLogo({ logo, mode, still }: { logo: NonNullable<RenderSlide["breaker"]>; mode: RenderMode; still?: boolean }) {
  if (!logo.logoSrc) return null;
  if (logo.logoKind !== "video")
    return <img src={logo.logoSrc} draggable={false} style={{ maxHeight: `${logo.logoScale}%`, maxWidth: "80%", objectFit: "contain" }} />;
  // A video logo fills the whole screen, cropped to it, with no border around it.
  const size: React.CSSProperties = { position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" };
  if (mode === "thumb" || still)
    return logo.logoPoster ? (
      <img src={logo.logoPoster} draggable={false} style={size} />
    ) : mode === "thumb" ? (
      <VideoFrame src={logo.logoSrc} style={size} />
    ) : (
      <div className="flex items-center justify-center bg-white/5 text-white/30" style={size}>
        <Film style={{ width: 120, height: 120 }} strokeWidth={1} />
      </div>
    );
  return (
    <ForegroundVideo
      key={logo.logoSrc}
      media={{ src: logo.logoSrc, kind: "video", loop: true, fit: "fill", key: logo.logoSrc }}
      mode={mode}
      playing
      restartNonce={0}
      muted
      volume={0}
      poster={logo.logoPoster}
      className=""
      style={size}
    />
  );
}

/* ---------------- Slide content (everything above the background) ---------------- */

/** Pseudo design for the plain lower-third band (its rects are slide objects in % of the canvas). */
function bandDesign(slide: RenderSlide): Pick<LowerThirdData, "elements"> {
  const { w, h } = slide.canvas;
  const elements: LowerThirdElement[] = (slide.objects ?? [])
    .filter((o) => o.id.startsWith("lt-"))
    .map((o) => ({ id: o.id, type: "rect", x: (o.x / 100) * w, y: (o.y / 100) * h, w: (o.w / 100) * w, h: (o.h / 100) * h }));
  return { elements };
}

/** The lower-third timeline of a slide on Live: build on, text in, clear after the set time, build
 *  off, and back on again after a pause, until Live moves on. */
function useSlideLtTimeline(
  slide: RenderSlide,
  mode: RenderMode,
  still: boolean,
  enter: boolean,
  leaving: boolean | undefined,
  onGone: (() => void) | undefined,
  onBack: (() => void) | undefined,
): LtTimeline | null {
  const motion = slide.ltMotion?.motion ?? DEFAULT_LT_MOTION;
  const active = !!slide.ltMotion && (mode === "live" || mode === "audience") && !still;
  const built = active && motion.enabled && motion.designMotion;
  // Frames arrive as fresh objects: key the build by content so it is not replayed on every update.
  const designKey = built ? JSON.stringify(slide.ltDesign ? [slide.ltDesign.data.elements, slide.ltDesign.data.pack?.id] : bandDesign(slide).elements) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const design = React.useMemo(() => (built ? designMotion(slide.ltDesign?.data ?? bandDesign(slide)) : undefined), [designKey]);
  const texts = [slide.heading?.lines.join(" "), slide.text?.lines.join(" "), slide.footer?.text].filter((t): t is string => !!t?.trim());
  const enterFirst = active && enter && motion.enabled;
  const anim = slide.ltDesign?.data.animation;
  const wholeOut = slide.ltDesign ? (anim && anim.out !== "cut" ? anim.durationMs : 0) : 300;
  const sc = ltSchedule(texts, motion, design, enterFirst, wholeOut);
  const { phase, cycle } = useLtTimeline({
    active,
    run: 0,
    leaving,
    clearAt: sc.clearAt,
    loopClearAt: sc.loopClearAt,
    loop: sc.loop,
    restartKey: texts.join("\n"),
    textOutMs: sc.first.textOutMs,
    outMs: sc.first.outMs,
    onGone,
    onBack,
  });
  // Every loop builds on again with its entrance, even when the first showing was carried over.
  const enterNow = enterFirst || cycle > 0;
  const textDelay = cycle > 0 ? sc.again.textDelay : sc.first.textDelay;
  const motionKey = JSON.stringify(motion);
  return React.useMemo(
    () => (active ? { phase, enter: enterNow, motion, textDelay, design, run: String(cycle) } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, phase, enterNow, motionKey, textDelay, design, cycle],
  );
}

export function SlideContent({
  slide,
  mode,
  clearText,
  showOverflow,
  still,
  lt,
  ltEnter = true,
  ltLeaving,
  onLtGone,
  onLtBack,
  split = "draw",
}: {
  slide: RenderSlide;
  mode: RenderMode;
  clearText?: boolean;
  showOverflow?: boolean;
  /** "skip" leaves a split view's side out: Live draws it once per scene (SplitSide), so it is not
   *  rebuilt, and its camera never blinks, when only the text changes. */
  split?: "draw" | "skip";
  /** Show video logos as their poster frame (a scene being animated away). */
  still?: boolean;
  /** "skip" leaves the lower third out (it builds off on its own); "only" draws just the lower third. */
  lt?: "skip" | "only";
  /** Build the lower third on; false when the slide before had the same one on screen. */
  ltEnter?: boolean;
  /** Clear the text and build the lower third off now. */
  ltLeaving?: boolean;
  /** The lower third has gone off: for good, or for a loop's pause. */
  onLtGone?: () => void;
  /** A looping lower third is building on again. */
  onLtBack?: () => void;
}) {
  const timeline = useSlideLtTimeline(slide, mode, !!still, ltEnter, ltLeaving, onLtGone, onLtBack);
  // Heading, text and reference of a lower-third slide belong to the lower third.
  const isLt = !!slide.ltMotion;
  const showLt = lt !== "skip" && timeline?.phase !== "gone";
  const showRest = lt !== "only";
  const showText = isLt ? showLt : showRest;
  const textAnim = textAnimOf(timeline);
  // The line being sung, when this is the live slide Autopilot follows (an option).
  const sungCtx = React.useContext(SungLineContext);
  const sungAt = sungCtx && sungCtx.slideId === slide.id && mode !== "thumb" ? sungTextLine(slide, sungCtx.line) : null;
  const sung = sungAt !== null && sungCtx ? { line: sungAt, color: sungCtx.color } : null;
  return (
    <LtTimelineContext.Provider value={timeline}>
      {showRest && split === "draw" && <SplitSide slide={slide} mode={mode} clearText={clearText} />}
      {showLt && slide.ltDesign && (
        <div className="absolute" style={{ left: slide.ltDesign.box.x, top: slide.ltDesign.box.y, width: slide.ltDesign.box.w, height: slide.ltDesign.box.h }}>
          <LowerThirdLayer cue={{ id: "slide-lt", data: slide.ltDesign.data }} mode="thumb" canvas={{ w: slide.ltDesign.box.w, h: slide.ltDesign.box.h }} clearText={clearText} />
        </div>
      )}
      {slide.objects?.map((o) => {
        const band = isLt && o.id.startsWith("lt-");
        return (band ? showLt : showRest) && <SlideObjectView key={o.id} o={o} clearText={clearText} timeline={band ? timeline : null} />;
      })}
      {showRest && slide.breaker && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-8">
          {slide.breaker.logoSrc && <BreakerLogo logo={slide.breaker} mode={mode} still={still} />}
          {!clearText && slide.breaker.title && (
            <div className="relative" style={{ fontFamily: '"Outfit Variable"', fontSize: 96, fontWeight: 700, color: slide.breaker.titleColor ?? "#fff", textAlign: "center", textShadow: "0 4px 18px rgba(0,0,0,0.5)" }}>
              {slide.breaker.title}
            </div>
          )}
          {!clearText && slide.breaker.subtitle && (
            <div className="relative" style={{ fontFamily: '"Inter Variable"', fontSize: 48, fontWeight: 500, color: slide.breaker.titleColor ?? "#fff", opacity: 0.8, textAlign: "center" }}>
              {slide.breaker.subtitle}
            </div>
          )}
        </div>
      )}
      {showRest && slide.marquee && <Marquee marquee={slide.marquee} animate={mode !== "thumb" && !still} hideText={clearText} />}
      {showText && !clearText && slide.heading && <TextBlock text={slide.heading} showOverflow={showOverflow} anim={textAnim} />}
      {showText && !clearText && slide.text && <TextBlock text={slide.text} showOverflow={showOverflow} anim={textAnim} sung={sung} />}
      {showText && !clearText && slide.footer && textAnim !== "hidden" && (
        <div
          className="absolute flex items-end"
          style={{
            left: slide.footer.box.x,
            top: slide.footer.box.y,
            width: slide.footer.box.w,
            height: slide.footer.box.h,
            justifyContent: slide.footer.align === "left" ? "flex-start" : slide.footer.align === "right" ? "flex-end" : "center",
            fontFamily: slide.footer.font ? `"${slide.footer.font.family}", "Inter Variable", sans-serif` : '"Inter Variable", sans-serif',
            fontSize: slide.footer.fontSize,
            color: slide.footer.color,
            fontWeight: slide.footer.font?.weight ?? 500,
            fontStyle: slide.footer.font?.italic ? "italic" : undefined,
            textTransform: slide.footer.font?.uppercase ? "uppercase" : undefined,
            letterSpacing: slide.footer.font?.letterSpacing ? `${slide.footer.font.letterSpacing}em` : undefined,
            textShadow: "0 2px 8px rgba(0,0,0,0.6)",
            whiteSpace: "nowrap",
            overflow: "hidden",
          }}
        >
          {textAnim ? <AnimatedText text={slide.footer.text} effect={textAnim.effect} mode={textAnim.mode} delay={textAnim.delay} speed={textAnim.speed} nowrap /> : slide.footer.text}
        </div>
      )}
    </LtTimelineContext.Provider>
  );
}

/** A shape, image or text box placed on a slide. The plain lower-third band's rects build on and
 *  off with its lower third. */
function SlideObjectView({ o, clearText, timeline }: { o: SlideObject & { src?: string }; clearText?: boolean; timeline: LtTimeline | null }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useElementMotion(ref, o.id, timeline, true);
  return (
    <div
      ref={ref}
      className="absolute overflow-hidden"
      style={{
        left: `${o.x}%`,
        top: `${o.y}%`,
        width: `${o.w}%`,
        height: `${o.h}%`,
        background: o.type === "rect" ? o.fill : undefined,
        opacity: o.opacity ?? 1,
        borderRadius: o.radius,
      }}
    >
      {o.type === "image" && o.src && <img src={o.src} draggable={false} className="h-full w-full" style={{ objectFit: o.fit === "fit" ? "contain" : "cover" }} />}
      {o.type === "text" && !clearText && o.style && (
        <div className="h-full w-full" style={{ ...textCss({ ...(o.style as TextStyle), shadow: o.style.shadow ?? { enabled: false, color: "", blur: 0, x: 0, y: 0 }, outline: o.style.outline ?? { enabled: false, color: "", width: 0 } }, o.style.fontSize ?? 40), whiteSpace: "pre-wrap" }}>
          {o.text}
        </div>
      )}
    </div>
  );
}

/* ---------------- Scripture split companion ---------------- */

/** The slide that was live, kept in its part of the screen while scripture takes the other part:
 *  its background fills the pane and the whole slide is scaled to fit the pane's width. A camera
 *  fills the pane like a camera split. */
/** A camera or video background placed in a split's side: "fill" crops it to the side; "fit" keeps
 *  its whole picture over nothing, so the slide's own background shows around it. */
function sourceBg(bg: ResolvedBackground, fit: "fill" | "fit"): ResolvedBackground {
  return fit === "fill" ? { ...bg, fit: "fill" } : { ...bg, fit: "fit", color: "transparent", dim: 0 };
}

/** What a split view's side shows: slides with the same key share one side, kept on screen while
 *  only their text changes. "" = no side. */
export function splitKey(slide: RenderSlide): string {
  const sp = slide.layout === "split" ? slide.split : undefined;
  if (!sp) return "";
  const what = sp.companion ? `companion:${sp.companion.id}:${sp.companion.background.key}#${sp.companion.media?.key ?? ""}` : `camera:${sp.camera.key}`;
  return `${what}|${sp.cameraSide}|${sp.ratio}|${sp.cameraFit ?? "fill"}`;
}

/** A split view's side (the camera, or the slide that was live), with `onReady` once it has a picture. */
export function SplitSide({ slide, mode, clearText, onReady }: { slide: RenderSlide; mode: RenderMode; clearText?: boolean; onReady?: () => void }) {
  const ready = useReadyOnce(onReady);
  const sp = slide.layout === "split" ? slide.split : undefined;
  React.useEffect(() => {
    if (!sp) ready();
  }, [sp, ready]);
  if (!sp) return null;
  if (sp.companion) return <CompanionPane split={sp} companion={sp.companion} mode={mode} clearText={clearText} onReady={ready} />;
  return (
    <div
      className="absolute top-0 bottom-0 overflow-hidden"
      style={{
        left: sp.cameraSide === "left" ? 0 : `${(1 - sp.ratio) * 100}%`,
        width: `${sp.ratio * 100}%`,
      }}
    >
      <BackgroundLayer bg={sp.cameraFit === "framed" ? sp.camera : sourceBg(sp.camera, sp.cameraFit ?? "fill")} mode={mode} onReady={ready} />
    </div>
  );
}

function CompanionPane({
  split,
  companion: c,
  mode,
  clearText,
  onReady,
}: {
  split: NonNullable<RenderSlide["split"]>;
  companion: RenderSlide;
  mode: RenderMode;
  clearText?: boolean;
  onReady?: () => void;
}) {
  const paneW = c.canvas.w * split.ratio;
  const left = split.cameraSide === "left" ? 0 : c.canvas.w - paneW;
  // A live source (a camera, a video background or a video item) sits in the side on its own, as
  // Settings → Presentation says (fill or fit). "framed", and any other slide, shows a framed copy
  // of the whole slide over its own background.
  const videoItem = c.media?.kind === "video" ? c.media : undefined;
  const source = c.layout === "camera" || c.background.type === "camera" || c.background.type === "video" || !!videoItem;
  const fit = source ? (split.cameraFit ?? "fill") : "framed";
  const scale = Math.min(paneW / c.canvas.w, 1);
  if (fit !== "framed")
    return (
      <div className="absolute top-0 bottom-0 overflow-hidden" style={{ left, width: paneW }}>
        {/* "fit" keeps the whole picture with the slide's own background around it. */}
        {!(videoItem && fit === "fit") && <BackgroundLayer bg={sourceBg(c.background, fit)} mode={mode} onReady={videoItem ? undefined : onReady} />}
        {videoItem && <ForegroundVideo media={{ ...videoItem, fit }} mode={mode} playing restartNonce={0} muted volume={0} onReady={onReady} />}
      </div>
    );
  const camera = c.layout === "camera";
  return (
    <div className="absolute top-0 bottom-0 overflow-hidden" style={{ left, width: paneW }}>
      <BackgroundLayer bg={c.background} mode={mode} onReady={onReady} />
      {!camera && (
        <div
          className="absolute overflow-hidden"
          style={{
            left: (paneW - c.canvas.w * scale) / 2,
            top: (c.canvas.h - c.canvas.h * scale) / 2,
            width: c.canvas.w * scale,
            height: c.canvas.h * scale,
            boxShadow: "0 0 40px rgba(0,0,0,0.35)",
          }}
        >
          <div className="absolute top-0 left-0 origin-top-left" style={{ width: c.canvas.w, height: c.canvas.h, transform: `scale(${scale})` }}>
            <BackgroundLayer bg={c.background} mode={mode} />
            {c.media && c.background.poster && <img src={c.background.poster} className="absolute inset-0 h-full w-full object-cover" />}
            <SlideContent slide={c} mode={mode} clearText={clearText} still />
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Marquee ---------------- */

/** A ticker band: the text repeats end to end and scrolls at a steady speed, in either direction. */
function Marquee({ marquee: m, animate, hideText }: { marquee: RenderMarquee; animate: boolean; hideText?: boolean }) {
  const unitRef = React.useRef<HTMLSpanElement>(null);
  const trackRef = React.useRef<HTMLDivElement>(null);
  const [unit, setUnit] = React.useState(0);
  React.useLayoutEffect(() => {
    // offsetWidth is in canvas pixels: the scaled canvas transform does not affect it.
    const measure = () => setUnit(unitRef.current?.offsetWidth ?? 0);
    measure();
    void document.fonts?.ready.then(measure);
  }, [m.text, m.fontSize, m.fontFamily, m.fontWeight]);
  React.useEffect(() => {
    const el = trackRef.current;
    if (!el || !animate || !unit) return;
    const from = m.direction === "rtl" ? 0 : -unit;
    const to = m.direction === "rtl" ? -unit : 0;
    const anim = el.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], {
      duration: (unit / m.speed) * 1000,
      iterations: Infinity,
      easing: "linear",
    });
    return () => anim.cancel();
  }, [animate, unit, m.direction, m.speed]);
  // Enough copies to cover the band plus one unit of travel.
  const copies = unit ? Math.max(2, Math.ceil(m.box.w / unit) + 1) : 2;
  const item = (key: number, ref?: React.Ref<HTMLSpanElement>) => (
    <span key={key} ref={ref} className="inline-block shrink-0" style={{ paddingRight: m.fontSize * 2 }}>
      {m.text}
    </span>
  );
  return (
    <div className="absolute overflow-hidden" style={{ left: m.box.x, top: m.box.y, width: m.box.w, height: m.box.h }}>
      <div className="absolute inset-0" style={{ background: m.fill, opacity: m.opacity }} />
      {!hideText && (
        <div
          ref={trackRef}
          className="absolute top-0 left-0 flex h-full items-center whitespace-nowrap"
          style={{ fontFamily: `"${m.fontFamily}", sans-serif`, fontSize: m.fontSize, fontWeight: m.fontWeight, color: m.color, textShadow: "0 2px 8px rgba(0,0,0,0.45)", willChange: "transform" }}
        >
          {Array.from({ length: copies }, (_, i) => item(i, i === 0 ? unitRef : undefined))}
        </div>
      )}
    </div>
  );
}

const MARQUEE_BUILD_MS = 450;

/** An announcement marquee on air as an overlay: the band slides in from its edge of the screen,
 *  scrolls until it is taken off air, then slides back out. */
function MarqueeLayer({
  cue,
  mode,
  canvas,
  clearText,
  leaving,
  onGone,
}: {
  cue: OverlayCue & { marquee: NonNullable<OverlayCue["marquee"]> };
  mode: RenderMode;
  canvas: { w: number; h: number };
  clearText?: boolean;
  leaving?: boolean;
  onGone?: () => void;
}) {
  const m = cue.marquee;
  const animates = mode === "live" || mode === "audience";
  const [shown, setShown] = React.useState(!animates);
  React.useEffect(() => {
    if (!animates) return;
    setShown(false);
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    return () => cancelAnimationFrame(r);
  }, [cue.nonce, animates]);
  React.useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(() => onGone?.(), MARQUEE_BUILD_MS + 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving]);
  const hidden = !shown || !!leaving;
  const fromTop = m.box.y + m.box.h / 2 < m.canvas.h / 2;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      <div className="absolute top-0 left-0 origin-top-left" style={{ width: m.canvas.w, height: m.canvas.h, transform: `scale(${canvas.w / m.canvas.w}, ${canvas.h / m.canvas.h})` }}>
        <div
          className="absolute inset-0"
          style={{
            opacity: hidden ? 0 : 1,
            transform: hidden ? `translateY(${fromTop ? -m.box.h : m.box.h}px)` : "translateY(0)",
            transition: animates ? `opacity ${MARQUEE_BUILD_MS}ms ease, transform ${MARQUEE_BUILD_MS}ms cubic-bezier(.2,.8,.2,1)` : undefined,
          }}
        >
          <Marquee marquee={m} animate={animates} hideText={clearText} />
        </div>
      </div>
    </div>
  );
}

/* ---------------- Static slide (thumbnails, editors, preview) ---------------- */

export function SlideView({
  slide,
  mode = "thumb",
  className,
  clearText,
  showOverflow,
}: {
  slide: RenderSlide;
  mode?: RenderMode;
  className?: string;
  clearText?: boolean;
  showOverflow?: boolean;
}) {
  return (
    <ScaledCanvas canvas={slide.canvas} className={className}>
      <BackgroundLayer bg={slide.background} mode={mode} />
      {slide.media && mode !== "thumb" && <ForegroundVideo media={slide.media} mode={mode} playing restartNonce={0} muted volume={1} />}
      {slide.media?.kind === "video" && mode === "thumb" &&
        (slide.background.poster ? (
          <img src={slide.background.poster} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <VideoFrame src={slide.media.src} className="absolute inset-0 h-full w-full object-cover" />
        ))}
      <SlideContent slide={slide} mode={mode} clearText={clearText} showOverflow={showOverflow} />
    </ScaledCanvas>
  );
}

/** Nearest ancestor that scrolls, so a thumbnail can start drawing a little before it scrolls in. */
function scrollParent(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    if (/(auto|scroll|overlay)/.test(getComputedStyle(p).overflowY)) return p;
  }
  return null;
}

/** A thumbnail SlideView that draws its slide only once it comes near view, and then keeps it.
 *  Each slide is a full-size scene scaled down, and a sermon can have a hundred of them: drawing
 *  them all at once when an item is staged stalls the interface. The placeholder takes the same
 *  box (give it a size through `className`, e.g. `aspect-video w-full`). */
export function LazySlideView(props: React.ComponentProps<typeof SlideView>) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [near, setNear] = React.useState(() => typeof IntersectionObserver === "undefined");
  React.useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setNear(true);
          io.disconnect();
        }
      },
      { root: scrollParent(el), rootMargin: "400px 0px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [near]);
  if (near) return <SlideView {...props} />;
  return <div ref={ref} className={cn("bg-black", props.className)} />;
}

/* ---------------- Lower thirds ---------------- */

export function resolveFieldText(text: string, data: LowerThirdData) {
  return text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => data.fields.find((f) => f.key === k)?.value ?? "");
}

/** Current time as HH:MM, ticking only while some field is bound to the clock. */
function useClockText(enabled: boolean) {
  const fmt = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  const [now, setNow] = React.useState(fmt);
  React.useEffect(() => {
    if (!enabled) return;
    setNow(fmt());
    const t = setInterval(() => setNow(fmt()), 1000);
    return () => clearInterval(t);
  }, [enabled]);
  return now;
}

const LT_TEXT_BASE: TextStyle = {
  fontFamily: "Inter Variable",
  fontWeight: 500,
  color: "#fff",
  align: "left",
  valign: "top",
  lineHeight: 1.2,
  fontSize: 40,
  shadow: { enabled: false, color: "", blur: 0, x: 0, y: 0 },
  outline: { enabled: false, color: "", width: 0 },
};

const isClockText = (el: LowerThirdElement, data: LowerThirdData) =>
  [...(el.text ?? "").matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].some((m) => data.fields.find((f) => f.key === m[1])?.binding === "clock.time");

/** One native lower-third element on the 1920×1080 overlay canvas. */
export function LowerThirdElementView({ el, data, timeline = null }: { el: LowerThirdElement; data: LowerThirdData; timeline?: LtTimeline | null }) {
  const ref = React.useRef<HTMLDivElement>(null);
  useElementMotion(ref, el.id, timeline);
  const { outer, inner } = shapeStyles(el);
  const imageField = el.type === "image" && el.field ? data.fields.find((f) => f.key === el.field) : undefined;
  const image = el.type === "image" ? imageField?.value || el.assetHash : undefined;
  // The field's adjustment applies to the image picked for it, not to the element's own image.
  const adjust = imageField?.value ? imageField.adjust : undefined;
  // An image slot with nothing chosen draws nothing (not even its backing fill).
  if (el.type === "image" && !image) return null;
  if (hiddenByLogo(el, data)) return null;
  const content = el.type === "text" ? resolveFieldText(el.text ?? "", data) : "";
  let text: React.ReactNode = content;
  if (timeline && el.type === "text" && timeline.motion.enabled) {
    const { phase, motion } = timeline;
    if (phase === "out" || phase === "gone") text = null;
    else if (phase === "clear") text = <AnimatedText key="out" text={content} effect={motion.text} mode="out" speed={motion.speed} />;
    else if (timeline.enter || !isClockText(el, data))
      // New text (an updated field) comes in again; a clock just ticks.
      text = <AnimatedText key={isClockText(el, data) ? `clock${timeline.run}` : `${timeline.run}:${content}`} text={content} effect={motion.text} mode="in" delay={timeline.textDelay} speed={motion.speed} />;
  }
  return (
    <div ref={ref} className="absolute" style={outer as React.CSSProperties}>
      <div className="absolute inset-0 overflow-hidden" style={inner as React.CSSProperties}>
        {el.texture && el.type !== "text" && <div className="absolute inset-0" style={{ background: textureCss(el.texture, el.w, el.h) }} />}
        {el.type === "text" && el.style && (
          <div className="flex h-full w-full flex-col" style={{ justifyContent: justify[el.style.valign ?? "top"] }}>
            <div style={{ ...textCss({ ...LT_TEXT_BASE, ...el.style } as TextStyle, el.style.fontSize ?? 40), whiteSpace: "pre-wrap" }}>{text}</div>
          </div>
        )}
        {image && (adjust ? <AdjustedImage hash={image} adjust={adjust} slot={{ w: el.w, h: el.h, fit: el.fit }} /> : <AssetImg hash={image} className="relative h-full w-full" style={{ objectFit: el.fit ?? "contain" }} />)}
      </div>
    </div>
  );
}

/**
 * A lower third over the scene: an overlay cue, or the artwork of a lower-third slide (which takes
 * its timeline from the slide). On Live and the outputs a cue sent with `motion` builds on with its
 * design's own animation and its text effect, and builds off when `leaving`; otherwise (thumbnails,
 * older cues, design motion off) the whole layer uses the template's Cut/Fade/Slide.
 */
export function LowerThirdLayer({
  cue,
  mode,
  canvas,
  clearText,
  visible = true,
  leaving,
  onGone,
  holdMs,
}: {
  cue: { id: string; data: LowerThirdData; nonce?: number; motion?: LowerThirdMotion };
  mode: RenderMode;
  canvas: { w: number; h: number };
  clearText?: boolean;
  visible?: boolean;
  /** Taken off air: clear the text and build off, then call `onGone`. */
  leaving?: boolean;
  onGone?: () => void;
  /** Hold this long instead of Settings' clear time before clearing and looping (the Settings preview). */
  holdMs?: number;
}) {
  const anim = cue.data.animation;
  const slide = React.useContext(LtTimelineContext);
  const sent = cue.motion ?? DEFAULT_LT_MOTION;
  const motion = cue.data.still ? { ...sent, enabled: false } : sent;
  const own = !slide && !!cue.motion && (mode === "live" || mode === "audience");
  const built = own && motion.enabled && motion.designMotion && cue.data.source !== "imported";
  // Frames arrive as fresh objects: key the build by content so updates don't replay it.
  const designKey = built ? JSON.stringify([cue.data.elements, cue.data.pack?.id]) : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const design = React.useMemo(() => (built ? designMotion(cue.data) : undefined), [designKey]);
  const enter = own && motion.enabled;
  const wholeOut = !motion.enabled || anim.out === "cut" ? 0 : anim.durationMs;
  // Overlays loop on their own after Settings' clear time; "keep visible" and auto-hide overlays
  // are sent with no clear time, so they stay up until taken off.
  const timed = holdMs === undefined ? motion : { ...motion, clearAfterSec: holdMs / 1000 };
  const sc = ltSchedule(own ? overlayTexts(cue.data) : [], timed, design, enter, wholeOut);
  const run = cue.nonce ?? 0;
  // New text on an overlay that is up starts its hold again; a ticking clock does not.
  const restartKey = own ? JSON.stringify(cue.data.fields.filter((f) => f.binding !== "clock.time").map((f) => f.value)) : "";
  const { phase, cycle } = useLtTimeline({
    active: own,
    run,
    leaving,
    clearAt: own ? sc.clearAt : 0,
    loopClearAt: own ? sc.loopClearAt : 0,
    loop: own && sc.loop,
    restartKey,
    textOutMs: sc.first.textOutMs,
    outMs: sc.first.outMs,
    onGone,
  });
  const motionKey = JSON.stringify(motion);
  const ownTimeline = React.useMemo<LtTimeline | null>(
    () => (own ? { phase, enter, motion, textDelay: sc.first.textDelay, design, run: `${run}.${cycle}` } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [own, phase, enter, motionKey, sc.first.textDelay, design, run, cycle],
  );
  const timeline = slide ?? ownTimeline;

  // The whole layer animates (template Cut/Fade/Slide) unless its elements build one by one.
  const whole = timeline ? !timeline.design && timeline.motion.enabled : mode !== "thumb";
  const wholeEnter = timeline ? timeline.enter : true;
  // Starts hidden for each showing (Show, Retrigger, every loop) and transitions in two frames later.
  const instant = !whole || !wholeEnter;
  const showing = `${cue.nonce ?? 0}|${mode}|${timeline?.run ?? ""}`;
  const [shownFor, setShownFor] = React.useState<string | null>(instant ? showing : null);
  const shown = instant || shownFor === showing;
  React.useEffect(() => {
    if (instant) return;
    const t = requestAnimationFrame(() => requestAnimationFrame(() => setShownFor(showing)));
    return () => cancelAnimationFrame(t);
  }, [instant, showing]);
  const off = timeline ? timeline.phase === "out" || timeline.phase === "gone" : !visible;

  // Fields bound to the clock show the current time wherever the overlay is drawn.
  const hasClock = cue.data.fields.some((f) => f.binding === "clock.time");
  const clock = useClockText(hasClock);
  const d = React.useMemo(
    () => (hasClock ? { ...cue.data, fields: cue.data.fields.map((f) => (f.binding === "clock.time" ? { ...f, value: clock } : f)) } : cue.data),
    [cue.data, hasClock, clock],
  );
  if (timeline?.phase === "gone") return null;
  const dur = anim.durationMs;
  const kind = off ? anim.out : anim.in;
  const hidden = !shown || off;
  const style: React.CSSProperties = !whole
    ? {}
    : kind === "cut"
      ? { opacity: off ? 0 : 1 }
      : kind === "fade"
        ? { opacity: hidden ? 0 : 1, transition: `opacity ${dur}ms ease` }
        : {
            opacity: hidden ? 0 : 1,
            transform: hidden ? "translateY(40px)" : "translateY(0)",
            transition: `opacity ${dur}ms ease, transform ${dur}ms cubic-bezier(.2,.8,.2,1)`,
          };
  const sx = canvas.w / 1920;
  return (
    <div className="pointer-events-none absolute inset-0" style={style}>
      <div className="absolute top-0 left-0 origin-top-left" style={{ width: 1920, height: 1080, transform: `scale(${sx}, ${canvas.h / 1080})` }}>
        {d.source === "imported" && d.imported && (
          // Remounting on a new cue nonce restarts the animation on Show/Retrigger.
          <ImportedOverlay key={cue.nonce ?? 0} imp={d.imported} mode={mode} />
        )}
        {d.elements.map((el) => (el.type === "text" && clearText ? null : <LowerThirdElementView key={el.id} el={el} data={d} timeline={timeline} />))}
      </div>
    </div>
  );
}

function ImportedOverlay({ imp, mode }: { imp: NonNullable<LowerThirdData["imported"]>; mode: RenderMode }) {
  const [asset, setAsset] = React.useState<{ src?: string; kind?: string }>({});
  const [ended, setEnded] = React.useState(false);
  React.useEffect(() => {
    import("@/lib/api").then(({ api }) => api.assetGet(imp.assetHash).then((a) => setAsset({ src: assetUrl(a?.path), kind: a?.kind })));
  }, [imp.assetHash]);
  React.useEffect(() => setEnded(false), [imp.assetHash, imp.loop, imp.end]);
  if (!asset.src) return null;
  const st: React.CSSProperties = { position: "absolute", left: imp.x, top: imp.y, width: imp.w, height: imp.h, objectFit: "contain", opacity: ended ? 0 : 1 };
  if (asset.kind === "video") {
    const live = mode !== "thumb";
    // "Hide" removes a one-shot animation once it finishes; "Hold" keeps its last frame.
    const onEnded = !imp.loop && imp.end === "hide" ? () => setEnded(true) : undefined;
    if (imp.key && imp.key.mode !== "none")
      return <KeyedVideo src={asset.src} keying={imp.key} live={live} loop={imp.loop} onEnded={onEnded} style={st} />;
    return (
      <video
        src={asset.src}
        autoPlay={live}
        muted
        loop={imp.loop}
        playsInline
        preload="auto"
        onEnded={onEnded}
        // Thumbnails show a representative frame; most overlays are empty at 0 s.
        onLoadedMetadata={live ? undefined : (e) => (e.currentTarget.currentTime = Math.min(e.currentTarget.duration * 0.4 || 0, 3))}
        style={st}
      />
    );
  }
  return <img src={asset.src} style={st} draggable={false} />;
}

const assetCache = new Map<string, string | undefined>();
/** URL of an asset by hash (cached across the window). */
export function useAssetSrc(hash?: string) {
  const [src, setSrc] = React.useState<string | undefined>(hash ? assetCache.get(hash) : undefined);
  React.useEffect(() => {
    if (!hash) return;
    if (assetCache.has(hash)) {
      setSrc(assetCache.get(hash));
      return;
    }
    import("@/lib/api").then(({ api }) =>
      api.assetGet(hash).then((a) => {
        const u = assetUrl(a?.path);
        assetCache.set(hash, u);
        setSrc(u);
      }),
    );
  }, [hash]);
  return hash ? src : undefined;
}

export function AssetImg({ hash, className, style }: { hash?: string; className?: string; style?: React.CSSProperties }) {
  const src = useAssetSrc(hash);
  if (!src) return null;
  return <img src={src} className={className} style={style} draggable={false} />;
}

/** An image placed in a w×h slot as its field's adjustment says (size, position, crop, turn, colour). */
export function AdjustedImage({ hash, adjust, slot }: { hash?: string; adjust: LtImageAdjust; slot: Slot }) {
  const src = useAssetSrc(hash);
  if (!src) return null;
  return <AdjustedImageView src={src} adjust={adjust} slot={slot} />;
}

export function AdjustedImageView({ src, adjust, slot, style }: { src: string; adjust: LtImageAdjust; slot: Slot; style?: React.CSSProperties }) {
  const { view, img, transform } = imageLayout(adjust, slot);
  const { filter, overlay } = colorLayers(adjust, src);
  const px = (b: Box) => ({ left: b.left, top: b.top, width: b.width, height: b.height });
  return (
    <div className="absolute overflow-hidden" style={{ ...px(view), transform, isolation: "isolate", opacity: cleanAdjust(adjust).opacity, ...style }}>
      <img src={src} draggable={false} className="absolute" style={{ ...px(img), maxWidth: "none", filter }} />
      {overlay && <div className="absolute" style={{ ...px(img), ...(overlay as React.CSSProperties) }} />}
    </div>
  );
}

/** The overlay cues on air. A cue taken off air stays drawn while it clears its text and builds off. */
export function OverlayStack({ cues, mode, canvas, clearText }: { cues: OverlayCue[]; mode: RenderMode; canvas: { w: number; h: number }; clearText?: boolean }) {
  const animates = mode === "live" || mode === "audience";
  const leaving = React.useRef(new Map<string, OverlayCue>());
  const last = React.useRef<OverlayCue[]>([]);
  const [, redraw] = React.useReducer((n: number) => n + 1, 0);
  // Worked out while rendering, so a removed cue keeps its place (and its state) without a gap.
  if (last.current !== cues) {
    for (const c of last.current) if (animates && (c.motion || c.marquee) && !cues.some((x) => x.id === c.id)) leaving.current.set(c.id, c);
    for (const c of cues) leaving.current.delete(c.id);
    last.current = cues;
  }
  const drop = (id: string) => {
    if (leaving.current.delete(id)) redraw();
  };
  // One list, so a cue moving from on air to leaving keeps its component.
  const all = [...cues.map((c) => ({ c, off: false })), ...[...leaving.current.values()].map((c) => ({ c, off: true }))];
  return (
    <>
      {all.map(({ c, off }) =>
        c.marquee ? (
          <MarqueeLayer key={c.id} cue={{ ...c, marquee: c.marquee }} mode={mode} canvas={canvas} clearText={clearText} leaving={off} onGone={off ? () => drop(c.id) : undefined} />
        ) : c.data ? (
          <LowerThirdLayer key={c.id} cue={{ ...c, data: c.data }} mode={mode} canvas={canvas} clearText={clearText} leaving={off} onGone={off ? () => drop(c.id) : undefined} />
        ) : null,
      )}
    </>
  );
}

export { ForegroundVideo };
