/* Shared slide/scene renderer used by thumbnails, Preview, Live and the audience window. */
import * as React from "react";
import { CameraOff, Film, Video } from "lucide-react";
import type { FeedData, LowerThirdData, LowerThirdElement, OverlayCue, RenderSlide, RenderText, ResolvedBackground, TextStyle } from "@/lib/types";
import { shapeStyles, textureCss } from "./ltShapes";
import { assetUrl } from "@/lib/api";
import { cn } from "@/lib/utils";
import { acquireCamera, releaseCamera } from "./camera";
import { KeyedVideo } from "./keyer";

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

export function TextBlock({ text, showOverflow }: { text: RenderText; showOverflow?: boolean }) {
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
        {text.lines.map((l, i) => {
          const vn = text.verseNumbers?.find((v) => v.line === i);
          return (
            <div key={i} style={{ whiteSpace: "pre-wrap", minHeight: "1em" }}>
              {vn && (
                <sup style={{ fontSize: "0.5em", opacity: 0.75, marginRight: "0.25em", fontWeight: 600 }}>{vn.n}</sup>
              )}
              {l}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ---------------- Backgrounds ---------------- */

function CameraView({ feed, fit, mode, className }: { feed?: FeedData; fit: "fill" | "fit"; mode: RenderMode; className?: string }) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const [status, setStatus] = React.useState<"connecting" | "live" | "offline" | "denied" | "unsupported">("connecting");
  const active = mode !== "thumb";
  React.useEffect(() => {
    if (!active || !feed) return;
    const acq = acquireCamera(feed);
    if (!acq) {
      setStatus("unsupported");
      return;
    }
    const onStatus = (s: typeof status) => setStatus(s);
    acq.session.listeners.add(onStatus);
    setStatus(acq.session.status);
    let cancelled = false;
    acq.session.stream
      .then((s) => {
        if (!cancelled && videoRef.current) {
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
      releaseCamera(acq.key);
    };
  }, [active, feed?.deviceId, feed?.type, feed?.url, feed?.width, feed?.height]);

  const fallback = feed?.fallback?.type === "image" && feed.fallback.assetHash ? feed.fallback.assetHash : null;
  const showFallback = !active || !feed || status !== "live";
  return (
    <div className={cn("absolute inset-0 bg-black", className)}>
      {active && feed && (
        <video
          ref={videoRef}
          muted
          playsInline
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
                      ? "Source needs the network decoder"
                      : status === "offline"
                        ? "Camera offline"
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

export function BackgroundLayer({
  bg,
  mode,
  playing = true,
  restartNonce = 0,
  muted = true,
  volume = 1,
}: {
  bg: ResolvedBackground;
  mode: RenderMode;
  playing?: boolean;
  restartNonce?: number;
  muted?: boolean;
  volume?: number;
}) {
  const vref = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const v = vref.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing]);
  React.useEffect(() => {
    const v = vref.current;
    if (v && restartNonce) {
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
      <img src={bg.src} draggable={false} className="absolute inset-0 h-full w-full" style={{ objectFit, objectPosition, filter: bg.blur ? `blur(${bg.blur}px)` : undefined }} />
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
          className="absolute inset-0 h-full w-full"
          style={{ objectFit, objectPosition }}
        />
      );
    }
  } else if (bg.type === "camera") content = <CameraView feed={bg.feed} fit={bg.fit} mode={mode} />;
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
}) {
  const ref = React.useRef<HTMLVideoElement>(null);
  React.useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (playing) v.play().catch(() => {});
    else v.pause();
  }, [playing]);
  React.useEffect(() => {
    const v = ref.current;
    if (v && restartNonce) {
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

export function SlideContent({
  slide,
  mode,
  clearText,
  showOverflow,
  still,
}: {
  slide: RenderSlide;
  mode: RenderMode;
  clearText?: boolean;
  showOverflow?: boolean;
  /** Show video logos as their poster frame (a scene being animated away). */
  still?: boolean;
}) {
  return (
    <>
      {slide.layout === "split" && slide.split?.companion && <CompanionPane split={slide.split} companion={slide.split.companion} mode={mode} clearText={clearText} />}
      {slide.layout === "split" && slide.split && !slide.split.companion && (
        <>
          <div
            className="absolute top-0 bottom-0 overflow-hidden"
            style={{
              left: slide.split.cameraSide === "left" ? 0 : `${(1 - slide.split.ratio) * 100}%`,
              width: `${slide.split.ratio * 100}%`,
            }}
          >
            <BackgroundLayer bg={slide.split.camera} mode={mode} />
          </div>
        </>
      )}
      {slide.ltDesign && (
        <div className="absolute" style={{ left: slide.ltDesign.box.x, top: slide.ltDesign.box.y, width: slide.ltDesign.box.w, height: slide.ltDesign.box.h }}>
          <LowerThirdLayer cue={{ id: "slide-lt", data: slide.ltDesign.data }} mode="thumb" canvas={{ w: slide.ltDesign.box.w, h: slide.ltDesign.box.h }} clearText={clearText} />
        </div>
      )}
      {slide.objects?.map((o) => (
        <div
          key={o.id}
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
          {o.type === "image" && o.src && (
            <img src={o.src} draggable={false} className="h-full w-full" style={{ objectFit: o.fit === "fit" ? "contain" : "cover" }} />
          )}
          {o.type === "text" && !clearText && o.style && (
            <div className="h-full w-full" style={{ ...textCss({ ...(o.style as TextStyle), shadow: o.style.shadow ?? { enabled: false, color: "", blur: 0, x: 0, y: 0 }, outline: o.style.outline ?? { enabled: false, color: "", width: 0 } }, o.style.fontSize ?? 40), whiteSpace: "pre-wrap" }}>
              {o.text}
            </div>
          )}
        </div>
      ))}
      {slide.breaker && (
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
      {slide.marquee && <Marquee marquee={slide.marquee} animate={mode !== "thumb" && !still} hideText={clearText} />}
      {!clearText && slide.heading && <TextBlock text={slide.heading} showOverflow={showOverflow} />}
      {!clearText && slide.text && <TextBlock text={slide.text} showOverflow={showOverflow} />}
      {!clearText && slide.footer && (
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
          {slide.footer.text}
        </div>
      )}
    </>
  );
}

/* ---------------- Scripture split companion ---------------- */

/** The slide that was live, kept in its part of the screen while scripture takes the other part:
 *  its background fills the pane and the whole slide is scaled to fit the pane's width. A camera
 *  fills the pane like a camera split. */
function CompanionPane({
  split,
  companion: c,
  mode,
  clearText,
}: {
  split: NonNullable<RenderSlide["split"]>;
  companion: RenderSlide;
  mode: RenderMode;
  clearText?: boolean;
}) {
  const paneW = c.canvas.w * split.ratio;
  const left = split.cameraSide === "left" ? 0 : c.canvas.w - paneW;
  const camera = c.layout === "camera";
  const scale = Math.min(paneW / c.canvas.w, 1);
  return (
    <div className="absolute top-0 bottom-0 overflow-hidden" style={{ left, width: paneW }}>
      <BackgroundLayer bg={c.background} mode={mode} />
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
function Marquee({ marquee: m, animate, hideText }: { marquee: NonNullable<RenderSlide["marquee"]>; animate: boolean; hideText?: boolean }) {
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

/** One native lower-third element on the 1920×1080 overlay canvas. */
export function LowerThirdElementView({ el, data }: { el: LowerThirdElement; data: LowerThirdData }) {
  const { outer, inner } = shapeStyles(el);
  const image = el.type === "image" ? (el.field ? data.fields.find((f) => f.key === el.field)?.value || el.assetHash : el.assetHash) : undefined;
  // An image slot with nothing chosen draws nothing (not even its backing fill).
  if (el.type === "image" && !image) return null;
  return (
    <div className="absolute" style={outer as React.CSSProperties}>
      <div className="absolute inset-0 overflow-hidden" style={inner as React.CSSProperties}>
        {el.texture && el.type !== "text" && <div className="absolute inset-0" style={{ background: textureCss(el.texture, el.w, el.h) }} />}
        {el.type === "text" && el.style && (
          <div className="flex h-full w-full flex-col" style={{ justifyContent: justify[el.style.valign ?? "top"] }}>
            <div style={{ ...textCss({ ...LT_TEXT_BASE, ...el.style } as TextStyle, el.style.fontSize ?? 40), whiteSpace: "pre-wrap" }}>{resolveFieldText(el.text ?? "", data)}</div>
          </div>
        )}
        {image && <AssetImg hash={image} className="relative h-full w-full" style={{ objectFit: el.fit ?? "contain" }} />}
      </div>
    </div>
  );
}

export function LowerThirdLayer({
  cue,
  mode,
  canvas,
  clearText,
  visible = true,
}: {
  cue: { id: string; data: LowerThirdData; nonce?: number };
  mode: RenderMode;
  canvas: { w: number; h: number };
  clearText?: boolean;
  visible?: boolean;
}) {
  const anim = cue.data.animation;
  const [phase, setPhase] = React.useState<"in" | "shown" | "out">(mode === "thumb" ? "shown" : "in");
  React.useEffect(() => {
    if (mode === "thumb") return;
    setPhase("in");
    const t = requestAnimationFrame(() => requestAnimationFrame(() => setPhase("shown")));
    return () => cancelAnimationFrame(t);
  }, [cue.nonce, mode]);
  React.useEffect(() => {
    if (!visible) setPhase("out");
  }, [visible]);
  // Fields bound to the clock show the current time wherever the overlay is drawn.
  const hasClock = cue.data.fields.some((f) => f.binding === "clock.time");
  const clock = useClockText(hasClock);
  const d = React.useMemo(
    () => (hasClock ? { ...cue.data, fields: cue.data.fields.map((f) => (f.binding === "clock.time" ? { ...f, value: clock } : f)) } : cue.data),
    [cue.data, hasClock, clock],
  );
  const dur = anim.durationMs;
  const kind = phase === "out" ? anim.out : anim.in;
  const hidden = phase !== "shown";
  const style: React.CSSProperties =
    kind === "cut" || mode === "thumb"
      ? { opacity: hidden && phase === "out" ? 0 : 1 }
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
        {d.elements.map((el) => (el.type === "text" && clearText ? null : <LowerThirdElementView key={el.id} el={el} data={d} />))}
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
export function AssetImg({ hash, className, style }: { hash?: string; className?: string; style?: React.CSSProperties }) {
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
  if (!src) return null;
  return <img src={src} className={className} style={style} draggable={false} />;
}

export function OverlayStack({ cues, mode, canvas, clearText }: { cues: OverlayCue[]; mode: RenderMode; canvas: { w: number; h: number }; clearText?: boolean }) {
  return (
    <>
      {cues.map((c) => (
        <LowerThirdLayer key={c.id} cue={c} mode={mode} canvas={canvas} clearText={clearText} />
      ))}
    </>
  );
}

export { ForegroundVideo };
