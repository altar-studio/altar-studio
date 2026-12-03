/* Preview and Live monitors with explicit labels (never color alone), live stepping, transition
 * status, media transport and the active overlay stack (FR17–FR22, LTH04). */
import * as React from "react";
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  Eye,
  Layers,
  MessageSquareText,
  PanelBottomClose,
  PanelBottomOpen,
  Pause,
  Play,
  RotateCcw,
  Send,
  SkipForward,
  Square,
  Timer,
  Volume2,
  VolumeX,
  X,
  Radio,
} from "lucide-react";
import { type Layout, usePanelRef } from "react-resizable-panels";
import { Button } from "@/components/ui/button";
import { ResizableGroup, ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { Input } from "@/components/ui/input";
import { Badge, ScrollArea, Slider } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger, Tip } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { frameFromState } from "@/lib/frame";
import type { RenderSlide } from "@/lib/types";
import { uid, cn } from "@/lib/utils";
import { SceneView } from "@/render/SceneView";
import { LazySlideView, SlideView } from "@/render/SlideRenderer";
import { canvasFor } from "@/render/layout";
import { usePresent } from "@/state/present";
import { useAutopilot } from "@/state/autopilot";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";

export function LivePanel() {
  const live = usePresent((s) => s.live);
  const ack = usePresent((s) => s.ack);
  const aspect = useWorkspace((s) => s.settings.aspect);
  const canvas = canvasFor(aspect);
  const ratio = canvas.w / canvas.h;
  const frame = React.useMemo(() => (live ? frameFromState(live) : null), [live]);
  const preview = live?.preview;
  const previewSlide = preview?.slides[preview.index];
  const details = usePanelRef();
  const detailsOpen = useUI((s) => s.liveDetailsOpen);
  const setDetailsOpen = useUI((s) => s.setLiveDetailsOpen);
  const defaultLayout = React.useMemo(loadLiveLayout, []);
  const detailsRequest = useUI((s) => s.liveDetailsRequest);
  React.useEffect(() => {
    const p = details.current;
    if (!detailsRequest.n || !p) return;
    if (detailsRequest.open && p.isCollapsed()) p.expand();
    else if (!detailsRequest.open && !p.isCollapsed()) p.collapse();
  }, [detailsRequest, details]);
  const detailsLabel = detailsOpen ? "Hide live item slides and stage display" : "Show live item slides and stage display";

  const toggleDetails = () => {
    const p = details.current;
    if (!p) return;
    if (p.isCollapsed()) p.expand();
    else p.collapse();
  };

  return (
    <ResizableGroup orientation="vertical" id="live-column" defaultLayout={defaultLayout} onLayoutChanged={saveLiveLayout}>
      {/* Preview */}
      <ResizablePanel id="preview" minSize={150}>
        <section className="flex h-full flex-col overflow-hidden rounded-xl border border-hairline bg-panel" aria-label="Preview">
          <MonitorHeader kind="preview" title={preview?.title} detail={previewSlide ? `${previewSlide.label} · ${preview!.index + 1}/${preview!.slides.length}` : undefined} />
          <Monitor ratio={ratio}>
            {previewSlide ? (
              <SlideView slide={previewSlide} mode="preview" className="h-full w-full" showOverflow />
            ) : (
              <div className="flex h-full w-full items-center justify-center p-2 text-center text-xs text-white/40">Press Enter to preview the staged slide</div>
            )}
          </Monitor>
          <div className="flex shrink-0 items-center gap-1.5 p-1.5">
            <Button
              variant="live"
              className="h-9 flex-1 text-[13px]"
              disabled={!previewSlide?.ready}
              data-enter-gesture="true"
              onClick={() => preview && void usePresent.getState().goLive(preview)}
            >
              <Send /> GO LIVE
            </Button>
            <Tip label="Preview staged slide" shortcut="Enter">
              <Button variant="secondary" size="icon" onClick={() => void usePresent.getState().sendPreview()} aria-label="Preview staged slide">
                <Eye />
              </Button>
            </Tip>
          </div>
        </section>
      </ResizablePanel>
      <ResizableHandle aria-label="Resize Preview and Live" />

      {/* Live */}
      <ResizablePanel id="live" minSize={170}>
        <section className="flex h-full flex-col overflow-hidden rounded-xl border border-live/40 bg-panel" aria-label="Live output">
          <MonitorHeader
            kind="live"
            title={frame?.transition ? `Transition → ${frame.transition.queuedTitle}` : (live?.live?.title ?? undefined)}
            detail={live?.live ? `${live.live.slides[live.live.index]?.label ?? ""} · ${live.live.index + 1}/${live.live.slides.length}` : undefined}
            mode={live?.mode}
            clearText={live?.clearText}
          />
          <Monitor ratio={ratio}>
            {frame && <SceneView frame={frame} mode="live" canvas={canvas} className="h-full w-full" />}
            {ack && Date.now() - ack.at < 1800 && <AckToast key={ack.at} ack={ack} />}
          </Monitor>
          <TransitionBar />
          <AutopilotHears />
          <div className="flex shrink-0 items-center gap-1 p-1.5">
            <Tip label="Previous live slide" shortcut="PageUp">
              <Button variant="secondary" size="sm" className="flex-1" onClick={() => void usePresent.getState().liveStep(-1)} disabled={!live?.live}>
                <ChevronLeft /> Prev
              </Button>
            </Tip>
            <Tip label="Next live slide" shortcut="PageDown">
              <Button variant="secondary" size="sm" className="flex-1" onClick={() => void usePresent.getState().liveStep(1)} disabled={!live?.live}>
                Next <ChevronRight />
              </Button>
            </Tip>
            <ScriptureSplitToggle />
            <Tip label={detailsLabel}>
              <Button variant={detailsOpen ? "ghost" : "secondary"} size="icon-sm" onClick={toggleDetails} aria-label={detailsLabel} aria-expanded={detailsOpen}>
                {detailsOpen ? <PanelBottomClose /> : <PanelBottomOpen />}
              </Button>
            </Tip>
          </div>
        </section>
      </ResizablePanel>
      <ResizableHandle aria-label="Resize live item slides and stage display" />

      {/* Live item slides, media, lower thirds and stage display */}
      <ResizablePanel id="details" panelRef={details} collapsible collapsedSize={0} minSize={90} onResize={(size) => setDetailsOpen(size.inPixels > 0)}>
        <section className="flex h-full flex-col overflow-hidden rounded-xl border border-hairline bg-panel" aria-label="Live item slides and stage display">
          <ScrollArea className="min-h-0 flex-1">
            <LiveStrip />
            <MediaTransport />
            <OverlayStackPanel />
            <StagePanel />
          </ScrollArea>
        </section>
      </ResizablePanel>
    </ResizableGroup>
  );
}

/** Quick on/off for sharing the Live output between scripture and the slide on screen. */
function ScriptureSplitToggle() {
  const on = useWorkspace((s) => !!s.settings.scriptureSplitView);
  const label = on ? "Scripture split on: scripture shares the screen with the live slide (click to turn off)" : "Scripture split off: scripture fills the screen (click to turn on)";
  return (
    <Tip label={label}>
      <Button
        variant={on ? "secondary" : "ghost"}
        size="icon-sm"
        aria-pressed={on}
        aria-label="Scripture split on the Live output"
        className={on ? "text-brand" : "text-muted-foreground"}
        onClick={() => void useWorkspace.getState().updateSettings({ scriptureSplitView: !on })}
      >
        <Columns2 />
      </Button>
    </Tip>
  );
}

/** Black monitor area that keeps the output's shape while its panel is resized. */
function Monitor({ ratio, children }: { ratio: number; children: React.ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center bg-panel-sunken" style={{ containerType: "size" }}>
      <div className="relative overflow-hidden bg-black" style={{ width: `min(100cqw, calc(100cqh * ${ratio}))`, aspectRatio: String(ratio) }}>
        {children}
      </div>
    </div>
  );
}

/** Heights of Preview, Live and the details below, remembered on this computer. */
function loadLiveLayout(): Layout {
  try {
    const v = JSON.parse(localStorage.getItem("live.layout") ?? "null") as Layout | null;
    if (v && typeof v.preview === "number" && typeof v.live === "number" && typeof v.details === "number") return v;
  } catch {
    /* fall through to the default */
  }
  return { preview: 34, live: 40, details: 26 };
}
function saveLiveLayout(layout: Layout) {
  try {
    localStorage.setItem("live.layout", JSON.stringify(layout));
  } catch {
    /* storage unavailable: keep the default next time */
  }
}

function MonitorHeader({
  kind,
  title,
  detail,
  mode,
  clearText,
}: {
  kind: "preview" | "live";
  title?: string;
  detail?: string;
  mode?: string;
  clearText?: boolean;
}) {
  const live = usePresent((s) => s.live);
  const audience = live?.audience;
  return (
    <header className="flex h-8 items-center gap-2 border-b border-hairline px-2">
      {kind === "live" ? (
        <Badge variant="live" className="gap-1">
          <span className="size-1.5 animate-live-pulse rounded-full bg-white" /> Live
        </Badge>
      ) : (
        <Badge variant="preview">Preview</Badge>
      )}
      <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{title ?? <span className="text-muted-foreground">—</span>}</span>
      {detail && <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">{detail}</span>}
      {kind === "live" && mode === "black" && <Badge variant="outline" className="border-white/40 text-white">Black</Badge>}
      {kind === "live" && mode === "logo" && <Badge>Logo</Badge>}
      {kind === "live" && clearText && <Badge variant="warning">Text cleared</Badge>}
      {kind === "live" && (
        <span className="font-mono text-[10px] text-muted-foreground" title="Scene revision / audience acknowledged revision">
          r{live?.revision ?? 0}
          {audience ? (audience.ackRevision >= (live?.revision ?? 0) ? " ✓" : ` · ack ${audience.ackRevision}`) : ""}
        </span>
      )}
    </header>
  );
}

function AckToast({ ack }: { ack: { message: string; kind: string } }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center animate-in fade-in-0 slide-in-from-bottom-1">
      <span
        className={cn(
          "rounded-md px-2.5 py-1 text-[11px] font-semibold shadow-lg",
          ack.kind === "live" ? "bg-live text-white" : ack.kind === "preview" ? "bg-preview text-black" : "bg-destructive text-white",
        )}
        role="status"
      >
        {ack.message}
      </span>
    </div>
  );
}

function TransitionBar() {
  const t = usePresent((s) => s.live?.transition);
  const [, force] = React.useReducer((x: number) => x + 1, 0);
  const startRef = React.useRef<{ id: string; at: number } | null>(null);
  if (t && startRef.current?.id !== t.id) startRef.current = { id: t.id, at: performance.now() };
  React.useEffect(() => {
    if (!t) return;
    let raf = 0;
    const loop = () => {
      force();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [t?.id]);
  if (!t) return null;
  const pct = Math.min(100, ((performance.now() - (startRef.current?.at ?? 0)) / t.durationMs) * 100);
  return (
    <div className="flex items-center gap-2 border-b border-hairline bg-primary/10 px-2 py-1.5">
      <Timer className="size-3.5 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[11px] font-medium">Transition · then “{t.queuedTitle}”</div>
        <div className="mt-1 h-1 overflow-hidden rounded bg-foreground/10">
          <div className="h-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <Tip label="Commit the queued item now">
        <Button size="xs" variant="secondary" onClick={() => void api.liveTransition("skip")}>
          <SkipForward /> Skip
        </Button>
      </Tip>
      <Tip label="Hold the breaker on screen">
        <Button size="xs" variant="secondary" onClick={() => void api.liveTransition("stop")}>
          <Square /> Stop
        </Button>
      </Tip>
    </div>
  );
}

/** The line Autopilot hears being sung (or read) on the live slide, highlighted as it goes. */
function AutopilotHears() {
  const live = usePresent((s) => s.live?.live);
  const following = useAutopilot((s) => s.following);
  if (!live || !following || following.itemId !== live.itemId || following.line === null) return null;
  const slide = live.slides[following.slide];
  if (!slide) return null;
  const lines = slide.plain.split("\n").filter((l) => l.trim());
  const ahead = following.slide !== live.index;
  // Under the Live monitor, always in view: the line being sung and its neighbours.
  const from = Math.max(0, Math.min(following.line - 1, lines.length - 3));
  return (
    <div className="shrink-0 border-t border-hairline px-2 pt-1.5" aria-live="polite">
      <div className="mb-0.5 flex items-center gap-1.5 text-[10px] font-semibold tracking-wider text-muted-foreground uppercase">
        <Radio className="size-3 text-brand" /> Autopilot hears
        {ahead && <span className="font-normal normal-case tracking-normal text-brand">slide {following.slide + 1} ({slide.label})</span>}
      </div>
      <div className="flex flex-col text-[12px] leading-snug">
        {lines.slice(from, from + 3).map((l, k) => {
          const i = from + k;
          return (
            <div key={i} className={cn("truncate rounded px-1.5 py-px transition-colors", i === following.line ? "bg-brand/20 font-medium text-foreground" : i < following.line! ? "text-muted-foreground/60" : "text-muted-foreground")}>
              {l}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Memoized: LivePanel re-renders on every live update, and a sermon puts every slide here. */
const LiveStrip = React.memo(function LiveStrip() {
  const live = usePresent((s) => s.live?.live);
  if (!live || live.slides.length < 2) return null;
  return (
    <div className="border-b border-hairline p-2">
      <div className="mb-1.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">Live item slides</div>
      <div className="grid grid-cols-3 gap-1.5">
        {live.slides.map((s, i) => (
          <LiveStripSlide key={s.id} slide={s} itemId={live.itemId} index={i} active={i === live.index} />
        ))}
      </div>
    </div>
  );
});

/** Stepping Live redraws only the two slides whose border changes. */
const LiveStripSlide = React.memo(function LiveStripSlide({ slide, itemId, index, active }: { slide: RenderSlide; itemId: string; index: number; active: boolean }) {
  return (
    <button
      onClick={() => void api.liveGoto(uid(), itemId, index)}
      className={cn("overflow-hidden rounded border-2 text-left", active ? "border-live" : "border-transparent hover:border-hairline-strong")}
      aria-label={`Go to live slide ${index + 1}`}
    >
      <LazySlideView slide={slide} className="aspect-video w-full" />
      <div className="truncate px-1 py-0.5 text-[9.5px] text-muted-foreground">
        {index + 1}. {slide.label}
      </div>
    </button>
  );
});

function MediaTransport() {
  const live = usePresent((s) => s.live);
  const slide = live?.live?.slides[live.live.index];
  const hasMedia = slide && (slide.media || slide.background.type === "video");
  if (!live || !hasMedia) return null;
  const m = live.media;
  return (
    <div className="border-b border-hairline p-2">
      <div className="mb-1.5 flex items-center gap-2 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
        Media
        <Badge variant={m.state === "playing" ? "success" : "secondary"}>{m.state}</Badge>
        {m.muted && <Badge variant="warning">Muted</Badge>}
      </div>
      <div className="flex items-center gap-1">
        <Button size="icon-sm" variant="secondary" onClick={() => void api.liveMedia(m.state === "playing" ? "pause" : "play")} aria-label={m.state === "playing" ? "Pause" : "Play"}>
          {m.state === "playing" ? <Pause /> : <Play />}
        </Button>
        <Button size="icon-sm" variant="secondary" onClick={() => void api.liveMedia("stop")} aria-label="Stop media">
          <Square />
        </Button>
        <Button size="icon-sm" variant="secondary" onClick={() => void api.liveMedia("restart")} aria-label="Restart media">
          <RotateCcw />
        </Button>
        <Button size="icon-sm" variant="ghost" onClick={() => void api.liveMedia("mute")} aria-label={m.muted ? "Unmute" : "Mute"}>
          {m.muted ? <VolumeX /> : <Volume2 />}
        </Button>
        <Slider className="mx-1 flex-1" min={0} max={100} value={[Math.round(m.volume * 100)]} onValueChange={([v]) => void api.liveMedia("volume", v / 100)} aria-label="Master volume" />
      </div>
    </div>
  );
}

function OverlayStackPanel() {
  const overlays = usePresent((s) => s.live?.overlays) ?? NO_OVERLAYS;
  const hidden = usePresent((s) => s.live?.hideOverlays);
  if (!overlays.length) return null;
  return (
    <div className="border-b border-hairline p-2">
      <div className="mb-1.5 flex items-center gap-2 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">
        <Layers className="size-3" /> Overlays
        {hidden && <Badge variant="warning">Hidden</Badge>}
        <Button size="xs" variant="ghost" className="ml-auto h-5" onClick={() => void api.liveOverlay("hideAll")}>
          Hide all
        </Button>
      </div>
      <div className="flex flex-col gap-1">
        {overlays.map((o, i) => (
          <div key={o.id} className="flex items-center gap-1.5 rounded-md bg-panel-sunken px-2 py-1 text-[11.5px]">
            <span className="font-mono text-[10px] text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{o.title}</span>
            <Button size="icon-xs" variant="ghost" onClick={() => void api.liveOverlay("retrigger", o)} aria-label="Retrigger">
              <RotateCcw />
            </Button>
            <Button size="icon-xs" variant="ghost" onClick={() => void api.liveOverlay("hide", { id: o.id })} aria-label="Hide">
              <X />
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
}

function StagePanel() {
  const live = usePresent((s) => s.live);
  const conf = useWorkspace((s) => s.settings.confidence);
  const [msg, setMsg] = React.useState("");
  const [, tick] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    if (!live?.countdownEnd) return;
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [live?.countdownEnd]);
  const remaining = live?.countdownEnd ? Math.max(0, Math.round((live.countdownEnd - Date.now()) / 1000)) : null;
  return (
    <div className="p-2">
      <div className="mb-1.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground uppercase">Stage display</div>
      <div className="flex items-center gap-1">
        <Timer className="size-3.5 text-muted-foreground" />
        {remaining !== null ? (
          <>
            <span className="font-mono text-sm tabular-nums">
              {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
            </span>
            <Button size="xs" variant="ghost" onClick={() => void api.liveCountdown(null)}>
              Clear
            </Button>
          </>
        ) : (
          <Button size="xs" variant="secondary" onClick={() => void api.liveCountdown(conf.countdownMinutes * 60)}>
            Start {conf.countdownMinutes} min countdown
          </Button>
        )}
        <Popover>
          <PopoverTrigger asChild>
            <Button size="xs" variant="secondary" className="ml-auto">
              <MessageSquareText /> {live?.message ? "Message on" : "Message"}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" className="w-72">
            <form
              className="flex flex-col gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void api.liveStageMessage(msg);
              }}
            >
              <div className="text-xs font-medium">Message to the stage display</div>
              <Input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. Wrap up in 2 minutes" />
              <div className="flex justify-end gap-1.5">
                <Button type="button" size="xs" variant="ghost" onClick={() => void api.liveStageMessage(null)}>
                  Clear
                </Button>
                <Button type="submit" size="xs">
                  Show
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}

const NO_OVERLAYS: never[] = [];
