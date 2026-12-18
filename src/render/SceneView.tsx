/* Composited live scene: background (with playback continuity), panes, text, lower thirds,
 * then Black/Logo overrides on top (LTH06 layer rules).
 *
 * Every background in use is a "scene" (its background, foreground media and text) kept in one
 * keyed list, so a scene's DOM, and the video or camera in it, lives on while it changes role:
 *
 *  pending   the next scene, mounted out of sight while its video or camera gets a first picture.
 *            The switch is held (at most HOLD_MS) until it has one, so Live never shows a black
 *            background, or a lower third on black, while a camera starts.
 *  content   the scene on screen.
 *  insert    a timed transition insert (breaker) over the retained content (BKG05, BRK06).
 *  leaving   the scene Live moved away from, animated away with the incoming slide's effect. It is
 *            the same element that was on screen, so its video keeps playing (no poster jump).
 *
 * Text within one scene changes by crossfading the old text out over the new. */
import * as React from "react";
import type { FxSettings, Frame, RenderSlide } from "@/lib/types";
import { FX, FX_EASING } from "./fx";
import { BackgroundLayer, ForegroundVideo, OverlayStack, ScaledCanvas, SlideContent, SplitSide, splitKey, type RenderMode } from "./SlideRenderer";
import { SungLineContext, useSungLine } from "./sungLine";

/** Longest a switch waits for the incoming background's first picture. */
const HOLD_MS = 1500;
/** Crossfade of text within a scene when no effect applies. */
const TEXT_XFADE_MS = 150;

type AnimatedFx = FxSettings & { type: Exclude<FxSettings["type"], "cut"> };

/** The scene leaving the screen. */
interface Leaving {
  n: number;
  key: string;
  slide: RenderSlide;
  textKey: string;
  fx: AnimatedFx;
  /** The scene coming in (animated with the effect's `in` keyframes). */
  toKey: string;
}

/** Text leaving within a scene that stays. `fx` null = a short crossfade. */
interface TextOut {
  n: number;
  key: string;
  slide: RenderSlide;
  textKey: string;
  fx: AnimatedFx | null;
}

/** An insert coming in over the content it retains. */
interface Enter {
  n: number;
  key: string;
  fx: AnimatedFx;
}

type Role = "pending" | "content" | "insert" | "leaving";

let fxSeq = 0;
let ltSeq = 0;

/** Scene identity: slides sharing one keep the same background, media and split-view side (its
 *  camera) on screen, so stepping through verses in a split only changes the text. */
const sceneKey = (s: RenderSlide) => `${s.background.key}#${s.media?.key ?? ""}#${splitKey(s)}`;

const reversed = (k: Keyframe[]) => [...k].reverse().map((f) => (f.offset == null ? f : { ...f, offset: 1 - (f.offset as number) }));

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
  const media = frame.media;
  const playing = media.state === "playing";
  const stopped = media.state === "stopped";
  const audible = mode === "audience" && !media.muted;
  const overridden = frame.mode !== "content";

  /* ---- what Live asks for ---- */
  // Remember the last committed content slide so a retained background keeps playing behind a
  // timed transition insert (BKG05, BRK06).
  const lastContent = React.useRef<RenderSlide | null>(null);
  if (!frame.transition) lastContent.current = frame.slide;
  const target = { content: frame.transition ? lastContent.current : frame.slide, insert: frame.transition ? frame.slide : null };

  /* ---- readiness: hold the switch until the incoming backgrounds have a picture ---- */
  const ready = React.useRef(new Set<string>());
  const [, bump] = React.useReducer((n: number) => n + 1, 0);
  const markReady = React.useCallback((flag: string) => {
    if (ready.current.has(flag)) return;
    ready.current.add(flag);
    bump();
  }, []);
  const isReady = (s: RenderSlide, asContent: boolean) => {
    const k = sceneKey(s);
    return (
      ready.current.has(`${k}:bg`) &&
      (!s.media || (asContent && stopped) || ready.current.has(`${k}:media`)) &&
      (!splitKey(s) || ready.current.has(`${k}:split`))
    );
  };
  const sig = [target.content, target.insert].map((s) => (s ? `${s.id}@${sceneKey(s)}` : "-")).join("|");
  const [forced, setForced] = React.useState<string | null>(null);
  const targetReady =
    forced === sig || ((!target.content || isReady(target.content, true)) && (!target.insert || isReady(target.insert, false)));
  React.useEffect(() => {
    if (targetReady) return;
    const t = setTimeout(() => setForced(sig), HOLD_MS);
    return () => clearTimeout(t);
  }, [sig, targetReady]);
  const viewRef = React.useRef<{ content: RenderSlide | null; insert: RenderSlide | null } | null>(null);
  const view = targetReady || !viewRef.current ? target : viewRef.current;
  viewRef.current = view;
  // Leaving Black or Logo keeps that cover up while the switch is held for the incoming scene's
  // picture, so the item that was live before the cover never shows again in between. A timed
  // transition taken from the cover plays over it (the cover stays in place of the retained
  // content), and the cover goes once the new item behind the transition is ready.
  const cover = React.useRef<{ mode: Frame["mode"]; logo: Frame["logo"] } | null>(null);
  if (overridden) cover.current = { mode: frame.mode, logo: frame.logo };
  else if (targetReady && !frame.transition) cover.current = null;
  const covered = cover.current !== null;
  const coverUnderInsert = covered && !overridden && !!view.insert;
  const coverMode = cover.current?.mode;
  const coverLogo = cover.current?.logo ?? null;
  const content = view.content;
  const insert = view.insert;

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
    if (!prev || covered || prev.run.gone || !prev.slide.ltMotion?.motion.enabled) return;
    if (prev.run.key === content?.ltMotion?.key) return;
    setLtOut({ n: ++ltSeq, slide: prev.slide });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [content?.id]);

  /* ---- scene elements ---- */
  const wraps = React.useRef(new Map<string, HTMLDivElement>());
  const inners = React.useRef(new Map<string, HTMLDivElement>());
  const texts = React.useRef(new Map<string, HTMLDivElement>());
  const textOutEl = React.useRef<HTMLDivElement | null>(null);
  const setEl = (map: Map<string, HTMLDivElement>, key: string) => (el: HTMLDivElement | null) => {
    if (el) map.set(key, el);
    else if (map.get(key) && !map.get(key)!.isConnected) map.delete(key);
  };
  // The key of each scene's on-screen text element, so a scene that leaves keeps the same element.
  const contentTextKey = content ? `${content.id}:${run.epoch}` : "";
  const textKeyOf = (s: RenderSlide, role: "content" | "insert") => (role === "content" ? contentTextKey : `ins:${s.id}`);

  /* ---- transitions ---- */
  const visible = insert ?? content;
  const prevVisible = React.useRef<{ slide: RenderSlide; textKey: string } | null>(null);
  const [leaving, setLeaving] = React.useState<Leaving | null>(null);
  const [textOut, setTextOut] = React.useState<TextOut | null>(null);
  const [enter, setEnter] = React.useState<Enter | null>(null);

  React.useLayoutEffect(() => {
    const prev = prevVisible.current;
    // Black and Logo are hard cuts; returning from them never animates stale content.
    prevVisible.current = covered || !visible ? null : { slide: visible, textKey: textKeyOf(visible, insert ? "insert" : "content") };
    if (covered || !prev || !visible || prev.slide.id === visible.id) return;
    const fx = visible.fx;
    const animated = !!fx && fx.type !== "cut" && fx.durationMs >= 50 && !(prev.slide.itemId === visible.itemId && !fx.betweenSlides);
    const prevKey = sceneKey(prev.slide);
    const key = sceneKey(visible);
    const n = ++fxSeq;
    if (prevKey === key) {
      // Same background: only the text changes.
      setLeaving(null);
      setEnter(null);
      const lt = !!(prev.slide.ltMotion?.motion.enabled || visible.ltMotion?.motion.enabled);
      if (animated || !lt) setTextOut({ n, key, slide: prev.slide, textKey: prev.textKey, fx: animated ? (fx as AnimatedFx) : null });
      else setTextOut(null);
      return;
    }
    setTextOut(null);
    if (!animated) {
      // A cut: the incoming scene is ready, so the old one simply goes. Its text fades in (a lower
      // third brings its own animation).
      setLeaving(null);
      setEnter(null);
      if (!insert && !visible.ltMotion?.motion.enabled)
        texts.current.get(key)?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: TEXT_XFADE_MS, easing: "ease-out" });
      return;
    }
    const stays = [content, insert].some((s) => s && sceneKey(s) === prevKey);
    if (stays) {
      // An insert coming in over the content it keeps playing.
      setLeaving(null);
      setEnter({ n, key, fx: fx as AnimatedFx });
      return;
    }
    setEnter(null);
    setLeaving({ n, key: prevKey, slide: prev.slide, textKey: prev.textKey, fx: fx as AnimatedFx, toKey: key });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible?.id, covered]);

  // The leaving scene animates away on top; the incoming one animates in underneath.
  React.useLayoutEffect(() => {
    if (!leaving) return;
    const k = FX[leaving.fx.type];
    const opts: KeyframeAnimationOptions = { duration: leaving.fx.durationMs, easing: FX_EASING, fill: "both" };
    const anims: Animation[] = [];
    const wrap = wraps.current.get(leaving.key);
    const inner = inners.current.get(leaving.key);
    const incoming = wraps.current.get(leaving.toKey);
    if (wrap) anims.push(wrap.animate(k.out, opts));
    if (k.outInner && inner) anims.push(inner.animate(k.outInner, opts));
    if (k.in && incoming) anims.push(incoming.animate(k.in, opts));
    const n = leaving.n;
    const timer = setTimeout(() => setLeaving((o) => (o?.n === n ? null : o)), leaving.fx.durationMs + 50);
    return () => {
      clearTimeout(timer);
      anims.forEach((a) => a.cancel());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leaving?.n]);

  // An insert comes in on top: its effect played in reverse (a push slides it in).
  React.useLayoutEffect(() => {
    if (!enter) return;
    const k = FX[enter.fx.type];
    const opts: KeyframeAnimationOptions = { duration: enter.fx.durationMs, easing: FX_EASING, fill: "both" };
    const anims: Animation[] = [];
    const wrap = wraps.current.get(enter.key);
    const inner = inners.current.get(enter.key);
    if (wrap) anims.push(wrap.animate(k.in && k.needsBackground && !k.black ? k.in : reversed(k.out), opts));
    if (k.outInner && inner) anims.push(inner.animate(reversed(k.outInner), opts));
    const n = enter.n;
    const timer = setTimeout(() => setEnter((o) => (o?.n === n ? null : o)), enter.fx.durationMs + 50);
    return () => {
      clearTimeout(timer);
      anims.forEach((a) => a.cancel());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enter?.n]);

  // Text within a scene: the old text leaves over the new (the background never moves).
  React.useLayoutEffect(() => {
    if (!textOut) return;
    const old = textOutEl.current;
    const incoming = texts.current.get(textOut.key);
    const anims: Animation[] = [];
    let duration = TEXT_XFADE_MS;
    if (!textOut.fx) {
      const opts: KeyframeAnimationOptions = { duration, easing: "ease-out", fill: "both" };
      if (old) anims.push(old.animate([{ opacity: 1 }, { opacity: 0 }], opts));
      if (incoming) anims.push(incoming.animate([{ opacity: 0 }, { opacity: 1 }], opts));
    } else {
      duration = textOut.fx.durationMs;
      const opts: KeyframeAnimationOptions = { duration, easing: FX_EASING, fill: "both" };
      const k = FX[textOut.fx.type];
      if (k.black) {
        // Dip with a background that stays: the text dips out, then the new text in.
        if (old) anims.push(old.animate([{ opacity: 1 }, { opacity: 0, offset: 0.5 }, { opacity: 0 }], opts));
        if (incoming) anims.push(incoming.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], opts));
      } else {
        if (old) anims.push(old.animate(k.out, opts));
        if (k.in && incoming) anims.push(incoming.animate(k.in, opts));
      }
    }
    const n = textOut.n;
    const timer = setTimeout(() => setTextOut((o) => (o?.n === n ? null : o)), duration + 50);
    return () => {
      clearTimeout(timer);
      anims.forEach((a) => a.cancel());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [textOut?.n]);

  /* ---- the scenes to mount ---- */
  const scenes = new Map<string, { slide: RenderSlide; role: Role }>();
  if (content) scenes.set(sceneKey(content), { slide: content, role: "content" });
  if (insert && !scenes.has(sceneKey(insert))) scenes.set(sceneKey(insert), { slide: insert, role: "insert" });
  if (leaving && !scenes.has(leaving.key)) scenes.set(leaving.key, { slide: leaving.slide, role: "leaving" });
  for (const s of [target.content, target.insert]) if (s && !scenes.has(sceneKey(s))) scenes.set(sceneKey(s), { slide: s, role: "pending" });
  // A stable order, so React never moves a scene's element (that could interrupt its video).
  const order = React.useRef<string[]>([]);
  order.current = [...order.current.filter((k) => scenes.has(k)), ...[...scenes.keys()].filter((k) => !order.current.includes(k))];
  // Forget readiness of scenes that are gone: one that comes back waits for a picture again.
  React.useLayoutEffect(() => {
    for (const flag of [...ready.current]) if (!scenes.has(flag.slice(0, flag.lastIndexOf(":")))) ready.current.delete(flag);
  });

  const leavingFx = leaving ? FX[leaving.fx.type] : null;
  const enterFx = enter ? FX[enter.fx.type] : null;

  const renderScene = (key: string, slide: RenderSlide, role: Role) => {
    const live = role === "content";
    const z = role === "pending" ? 1 : role === "content" ? 10 : role === "insert" ? 40 : insert ? 45 : 20;
    const black = (role === "leaving" && leavingFx?.black) || (enter?.key === key && enterFx?.black);
    const showMedia = slide.media && (!live || !stopped);
    const ownTextKey = role === "leaving" ? leaving!.textKey : role === "pending" ? "" : textKeyOf(slide, role);
    const out = textOut && textOut.key === key && textOut.textKey !== ownTextKey ? textOut : null;
    // Text elements in a stable order: the old one (if leaving) keeps its place, on top of the new.
    const textEls: React.ReactNode[] = [];
    if (out)
      textEls.push(
        <div key={out.textKey} ref={(el) => void (textOutEl.current = el)} className="pointer-events-none absolute inset-0" style={{ zIndex: 2 }}>
          <SlideContent slide={out.slide} mode={mode} clearText={frame.clearText} lt={out.slide.ltMotion?.motion.enabled ? "skip" : undefined} split="skip" />
        </div>,
      );
    if (role === "content")
      textEls.push(
        <div
          key={ownTextKey}
          ref={setEl(texts.current, key)}
          className="absolute inset-0"
          style={{ zIndex: 1 }}
        >
          <SlideContent
            slide={slide}
            mode={mode}
            clearText={frame.clearText}
            ltEnter={run.slideId === slide.id ? run.enter : true}
            onLtGone={() => markLtGone(slide.id)}
            onLtBack={() => markLtGone(slide.id, false)}
            split="skip"
          />
        </div>,
      );
    else if (role === "insert")
      textEls.push(
        <div key={ownTextKey} ref={setEl(texts.current, key)} className="absolute inset-0" style={{ zIndex: 1 }}>
          <SlideContent slide={slide} mode={mode} split="skip" />
        </div>,
      );
    else if (role === "leaving")
      textEls.push(
        <div key={ownTextKey} className="pointer-events-none absolute inset-0" style={{ zIndex: 1 }}>
          {/* The same element as on screen (its lower third builds off on its own, below). */}
          <SlideContent slide={slide} mode={mode} clearText={frame.clearText} lt={slide.ltMotion?.motion.enabled ? "skip" : undefined} split="skip" />
        </div>,
      );
    return (
      <div
        key={key}
        ref={setEl(wraps.current, key)}
        className="absolute inset-0"
        style={{
          zIndex: z,
          // Pending scenes are mounted (so their video decodes) but never seen.
          opacity: role === "pending" ? 0 : undefined,
          background: black ? "#000" : undefined,
          pointerEvents: role === "content" || role === "insert" ? undefined : "none",
        }}
      >
        <div ref={setEl(inners.current, key)} className="absolute inset-0">
          <BackgroundLayer
            key={slide.background.key}
            bg={slide.background}
            mode={mode}
            playing={live ? playing && !stopped : true}
            restartNonce={live || role === "pending" ? media.restartNonce : 0}
            muted={live ? !audible : true}
            volume={media.volume}
            onReady={() => markReady(`${key}:bg`)}
          />
          {showMedia && slide.media && (
            <ForegroundVideo
              key={slide.media.key}
              media={slide.media}
              mode={mode}
              // A prepared video waits at its first frame until it goes on screen.
              playing={live ? playing : role === "leaving"}
              restartNonce={live || role === "pending" ? media.restartNonce : 0}
              muted={live ? !audible : true}
              volume={media.volume}
              onReady={() => markReady(`${key}:media`)}
            />
          )}
          {/* A split view's side, once per scene: under the text, kept while only the text changes. */}
          {splitKey(slide) && <SplitSide slide={slide} mode={mode} clearText={frame.clearText} onReady={() => markReady(`${key}:split`)} />}
          {textEls}
        </div>
      </div>
    );
  };

  const ltOutLayer = ltOut && !covered && (
    <div key={`lt-${ltOut.n}`} className="pointer-events-none absolute inset-0" style={{ zIndex: 25 }}>
      <SlideContent slide={ltOut.slide} mode={mode} lt="only" ltEnter={false} ltLeaving onLtGone={() => setLtOut((o) => (o?.n === ltOut.n ? null : o))} />
    </div>
  );

  return (
    <SungLineContext.Provider value={sung}>
      <ScaledCanvas canvas={canvas} className={className}>
        {order.current.map((k) => {
          const s = scenes.get(k)!;
          return renderScene(k, s.slide, s.role);
        })}
        {ltOutLayer}
        {!frame.hideOverlays && !stopped && (
          <div className="pointer-events-none absolute inset-0" style={{ zIndex: 30 }}>
            <OverlayStack cues={frame.overlays} mode={mode} canvas={canvas} clearText={frame.clearText} />
          </div>
        )}
        {covered && coverMode === "logo" && coverLogo && (
          <div className="absolute inset-0" style={{ zIndex: coverUnderInsert ? 35 : 50 }}>
            <BackgroundLayer bg={coverLogo.background} mode={mode} muted />
            <SlideContent slide={coverLogo} mode={mode} />
          </div>
        )}
        {covered && (coverMode === "black" || !coverLogo) && <div className="absolute inset-0 bg-black" style={{ zIndex: coverUnderInsert ? 36 : 51 }} />}
      </ScaledCanvas>
    </SungLineContext.Provider>
  );
}
