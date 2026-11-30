/* Main View: staged slides of the selected group, item or typed scripture range, with item
 * separators, readiness and clear Staged/Preview/Live markers (SCH02–SCH04, FR18). */
import * as React from "react";
import { AlertTriangle, ArrowLeft, BookOpen, Columns2, Eye, History, LayoutGrid, SquareSplitHorizontal, Pause, Pencil, Play, Repeat, Send, SkipBack, Square, StickyNote, Timer, Trash2, Video, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, EmptyState, ScrollArea, Slider } from "@/components/ui/misc";
import { Tip } from "@/components/ui/overlay";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger, SimpleSelect } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { findNode, KIND_LABEL } from "@/lib/items";
import type { RenderSlide, ScheduleGroup, ScheduleItem, SplitLayout } from "@/lib/types";
import { cn } from "@/lib/utils";
import { SlideView } from "@/render/SlideRenderer";
import { ResizableGroup, ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { isScriptureStaged, usePresent, type Staged, type StagedEntry } from "@/state/present";
import { useService } from "@/state/service";
import { slideshowOf, useSlideshow } from "@/state/slideshow";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { PanelShell } from "./PresentPage";
import { KIND_ICON } from "./ScheduleTree";

export function MainView() {
  const staged = usePresent((s) => s.staged);
  const quickLive = !useUI((s) => s.liveDetailsOpen);
  usePresent((s) => s.selection); // re-render the footer's staged target when the selection moves
  const previousStaged = usePresent((s) => s.previousStaged);
  const live = usePresent((s) => s.live);
  const armed = usePresent((s) => s.armed);
  const [size, setSize] = React.useState(() => Number(localStorage.getItem("mainview.size") ?? 200));
  const splitOn = useWorkspace((s) => !!s.settings.scriptureSplitView);
  const lastView = usePresent((s) => s.lastView);
  const lastScripture = usePresent((s) => s.lastScripture);
  // Split view: the current view on the left and scripture on the right, one of them active.
  const split = splitOn && staged && lastView && lastScripture && (staged === lastView || staged === lastScripture) ? { view: lastView, scripture: lastScripture } : null;

  const target = usePresent.getState().currentTarget();
  const targetSlide = target?.slides[target.index];
  const singleItem = staged?.entries.length === 1 ? staged.entries[0] : null;

  return (
    <PanelShell
      title={
        <span className="flex items-center gap-2 normal-case">
          <span className="tracking-wider uppercase">Main View</span>
          {staged && (
            <>
              <span className="text-hairline-strong">/</span>
              <span className="truncate font-display text-[12.5px] tracking-normal text-foreground normal-case">{staged.title}</span>
            </>
          )}
        </span>
      }
      icon={<LayoutGrid />}
      actions={
        <>
          <LiveHistoryButtons />
          {staged?.source === "group" && staged.nodeId && <SlideshowControls groupId={staged.nodeId} />}
          <SplitToggle on={splitOn} />
          {previousStaged && !split && (
            <Tip label={`Back to ${previousStaged.title}`}>
              <Button variant="ghost" size="xs" onClick={() => usePresent.getState().goBack()}>
                <ArrowLeft /> Back
              </Button>
            </Tip>
          )}
          {singleItem && <LayoutSelector entry={singleItem} source={staged!.source} />}
          {singleItem && staged?.source === "item" && (
            <Tip label="Edit item">
              <Button variant="ghost" size="icon-xs" onClick={() => useUI.getState().openEditor({ kind: "scheduleItem", itemId: singleItem.item.id })}>
                <Pencil />
              </Button>
            </Tip>
          )}
          <div className="ml-1 hidden w-24 items-center lg:flex" title="Thumbnail size">
            <Slider
              min={120}
              max={360}
              step={10}
              value={[size]}
              onValueChange={([v]) => {
                setSize(v);
                localStorage.setItem("mainview.size", String(v));
              }}
              aria-label="Thumbnail size"
            />
          </div>
        </>
      }
    >
      {!staged ? (
        <EmptyState
          icon={<LayoutGrid />}
          title="Nothing staged"
          description="Click a schedule item or group, or type a scripture reference. Staging never changes the audience output."
        />
      ) : (
        <div className="flex h-full flex-col">
          {split ? (
            <ResizableGroup orientation="horizontal" id="mainview-split" className="min-h-0 flex-1" onLayoutChanged={(l) => l.view && saveSplit(l.view)}>
              <ResizablePanel id="view" defaultSize={String(loadSplit())} minSize="25">
                <StagedPane pane={split.view} active={staged === split.view} size={size} live={live} label={split.view.title} icon={<LayoutGrid />} />
              </ResizablePanel>
              <ResizableHandle className="before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-hairline" aria-label="Resize the scripture split" />
              <ResizablePanel id="scripture" minSize="25">
                <StagedPane pane={split.scripture} active={staged === split.scripture} size={size} live={live} label={split.scripture.title} icon={<BookOpen />} />
              </ResizablePanel>
            </ResizableGroup>
          ) : (
            <StagedPane pane={staged} active size={size} live={live} />
          )}
          <footer className="flex h-10 shrink-0 items-center gap-2 border-t border-hairline px-3">
            {targetSlide ? (
              <>
                <Badge>Staged</Badge>
                <span className="min-w-0 truncate text-xs">
                  <span className="font-medium">{target!.title}</span>
                  <span className="text-muted-foreground"> · {targetSlide.label} ({target!.index + 1}/{target!.slides.length})</span>
                </span>
                {!targetSlide.ready && (
                  <span className="flex items-center gap-1 text-xs text-destructive">
                    <AlertTriangle className="size-3.5" /> {targetSlide.notReadyReason}
                  </span>
                )}
                {armed && !quickLive && <span className="animate-pulse text-[11px] font-semibold text-preview">Enter again to go live</span>}
                <div className="ml-auto flex items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => void usePresent.getState().sendPreview()} disabled={!targetSlide.ready}>
                    <Eye /> Preview {!quickLive && <kbd className="ml-1 font-mono text-[10px] opacity-60">Enter</kbd>}
                  </Button>
                  <Button size="sm" variant="live" onClick={() => void usePresent.getState().goLive()} disabled={!targetSlide.ready}>
                    <Send /> Go Live <kbd className="ml-1 font-mono text-[10px] opacity-70">{quickLive ? "Click / Enter" : "Ctrl+Enter"}</kbd>
                  </Button>
                </div>
              </>
            ) : (
              <span className="text-xs text-muted-foreground">Select a slide to prepare it</span>
            )}
          </footer>
        </div>
      )}
    </PanelShell>
  );
}

/** Width of the current view in the scripture split, in percent, remembered on this computer. */
function loadSplit(): number {
  try {
    const v = Number(localStorage.getItem("mainview.split"));
    return v >= 25 && v <= 75 ? v : 50;
  } catch {
    return 50;
  }
}
function saveSplit(v: number) {
  try {
    localStorage.setItem("mainview.split", String(Math.round(v)));
  } catch {
    /* storage unavailable: keep the default next time */
  }
}

function SplitToggle({ on }: { on: boolean }) {
  const label = on ? "Scripture split view on: scripture shows beside the current view" : "Show scripture beside the current view";
  return (
    <Tip label={label}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-pressed={on}
        aria-label="Scripture split view"
        className={on ? "bg-primary/15 text-foreground" : "text-muted-foreground"}
        onClick={() => void useWorkspace.getState().updateSettings({ scriptureSplitView: !on })}
      >
        <SquareSplitHorizontal />
      </Button>
    </Tip>
  );
}

type LiveSnapshot = ReturnType<typeof usePresent.getState>["live"];

/** One staged set of slides. In the split view the inactive pane is dimmed; clicking it makes it active. */
function StagedPane({
  pane,
  active,
  size,
  live,
  label,
  icon,
}: {
  pane: Staged;
  active: boolean;
  size: number;
  live: LiveSnapshot;
  label?: string;
  icon?: React.ReactNode;
}) {
  const selection = usePresent((s) => s.selection);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const [cols, setCols] = React.useState(4);

  React.useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCols(Math.max(1, Math.floor((el.clientWidth + 8) / (size + 8)))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [size, pane]);

  // Keep the selected thumbnail in view.
  React.useEffect(() => {
    if (!selection || !active) return;
    gridRef.current?.querySelector(`[data-slide="${selection.itemId}:${selection.index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selection, active]);

  const scripture = isScriptureStaged(pane);
  return (
    <div className={cn("flex h-full min-w-0 flex-col", label && !active && "opacity-75 transition-opacity hover:opacity-100")}>
      {label && (
        <button
          className={cn(
            "flex h-7 shrink-0 items-center gap-1.5 border-b px-3 text-left text-[11px] [&_svg]:size-3.5",
            active ? "border-primary/40 bg-primary/10 text-foreground" : "border-hairline text-muted-foreground hover:text-foreground",
          )}
          onClick={() => usePresent.getState().activate(pane, null)}
          aria-pressed={active}
        >
          {icon}
          <span className="font-semibold tracking-wider uppercase">{scripture ? "Scripture" : "Current view"}</span>
          <span className="min-w-0 truncate font-display text-[12px]">{label}</span>
          {active && <Badge className="ml-auto">Active</Badge>}
        </button>
      )}
      <ScrollArea className="min-h-0 flex-1">
        <div
          ref={gridRef}
          data-mainview
          data-cols={cols}
          data-gesture-context="main"
          tabIndex={0}
          onFocus={() => !active && usePresent.getState().activate(pane, null)}
          className="flex flex-col gap-4 p-3 outline-none"
          aria-label="Staged slides. Arrow keys move selection, Enter previews, Enter twice goes live."
        >
          {pane.entries.map((entry) => (
            <EntryBlock
              key={entry.item.id}
              entry={entry}
              pane={pane}
              active={active}
              size={size}
              showHeader={pane.entries.length > 1 || pane.source === "group"}
              liveItemId={live?.live?.itemId}
              liveIndex={live?.live?.index}
              previewItemId={live?.preview?.itemId}
              previewIndex={live?.preview?.index}
            />
          ))}
        </div>
      </ScrollArea>
    </div>
  );
}

function EntryBlock({
  entry,
  pane,
  active,
  size,
  showHeader,
  liveItemId,
  liveIndex,
  previewItemId,
  previewIndex,
}: {
  entry: StagedEntry;
  pane: Staged;
  active: boolean;
  size: number;
  showHeader: boolean;
  liveItemId?: string;
  liveIndex?: number;
  previewItemId?: string;
  previewIndex?: number;
}) {
  const selection = usePresent((s) => s.selection);
  const Icon = KIND_ICON[entry.item.kind];
  return (
    <div className="flex flex-col gap-2">
      {showHeader && (
        <div className="flex items-center gap-2 border-b border-hairline pb-1.5">
          <Icon className="size-3.5 text-muted-foreground" />
          <span className="truncate text-[12px] font-semibold">{entry.item.title}</span>
          <span className="text-[10.5px] text-muted-foreground">{KIND_LABEL[entry.item.kind]}</span>
          {entry.renderable && <span className="text-[10.5px] text-muted-foreground">· {entry.slides.length} slides</span>}
          {liveItemId === entry.item.id && <Badge variant="live">Live</Badge>}
        </div>
      )}
      {!entry.renderable ? (
        <NonVisualCard item={entry.item} />
      ) : entry.slides.length === 0 ? (
        <div className="rounded-lg border border-dashed border-hairline-strong p-4 text-xs text-muted-foreground">This item has no slides yet. Edit it to add content.</div>
      ) : (
        <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${size}px, 1fr))` }}>
          {entry.slides.map((slide, i) => (
            <Thumb
              key={slide.id}
              slide={slide}
              entryId={entry.item.id}
              index={i}
              selected={active && selection?.itemId === entry.item.id && selection.index === i}
              isLive={liveItemId === entry.item.id && liveIndex === i}
              isPreview={previewItemId === entry.item.id && previewIndex === i}
              onSelect={() => {
                const sel = { itemId: entry.item.id, index: i };
                if (active) usePresent.getState().select(sel);
                else usePresent.getState().activate(pane, sel);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function Thumb({
  slide,
  entryId,
  index,
  selected,
  isLive,
  isPreview,
  onSelect,
}: {
  slide: RenderSlide;
  /** Staged entry the slide belongs to (a group shown as one item holds slides of several items). */
  entryId: string;
  index: number;
  selected: boolean;
  isLive: boolean;
  isPreview: boolean;
  onSelect: () => void;
}) {
  // With the live item slides closed, Main View works as the live slide list: one click goes Live.
  const quickLive = !useUI((s) => s.liveDetailsOpen);
  return (
    <button
      data-slide={`${entryId}:${index}`}
      data-enter-gesture="true"
      onClick={() => {
        onSelect();
        if (quickLive) void usePresent.getState().goLive();
      }}
      onDoubleClick={() => {
        if (quickLive) return; // the single click already sent it Live
        // Double-click sends this slide Live (the first click already selected it).
        onSelect();
        void usePresent.getState().goLive();
      }}
      className={cn(
        "group relative flex flex-col overflow-hidden rounded-lg border-2 bg-panel-sunken text-left transition-[border-color,box-shadow] outline-none",
        isLive ? "border-live" : isPreview ? "border-preview" : selected ? "border-primary" : "border-transparent hover:border-hairline-strong",
        selected && "shadow-[0_0_0_3px_rgba(71,120,255,0.25)]",
      )}
      aria-pressed={selected}
      aria-label={`Slide ${index + 1}${slide.label ? `, ${slide.label}` : ""}${isLive ? ", live" : ""}${isPreview ? ", in preview" : ""}`}
    >
      <SlideView slide={slide} className="aspect-video w-full" showOverflow />
      <div className="flex h-6 items-center gap-1.5 px-1.5 text-[10.5px]">
        <span className="font-mono text-muted-foreground">{index + 1}</span>
        <span className="min-w-0 flex-1 truncate font-semibold">{slide.label}</span>
        {slide.background.type === "video" && <Play className="size-3 text-muted-foreground" aria-label="Video background" />}
        {slide.media && <Play className="size-3 text-brand" aria-label="Video" />}
        {(slide.layout === "split" || slide.layout === "camera") && <Video className="size-3 text-muted-foreground" aria-label="Camera" />}
        {!slide.ready ? (
          <AlertTriangle className="size-3 text-destructive" aria-label="Not ready" />
        ) : slide.warnings.length ? (
          <AlertTriangle className="size-3 text-warning" aria-label="Warning" />
        ) : null}
      </div>
      {(isLive || isPreview || selected) && (
        <span
          className={cn(
            "absolute top-1 left-1 rounded px-1 py-px text-[9px] font-bold tracking-wider uppercase",
            isLive ? "bg-live text-white" : isPreview ? "bg-preview text-black" : "bg-primary text-white",
          )}
        >
          {isLive ? "Live" : isPreview ? "Preview" : "Staged"}
        </span>
      )}
      {slide.warnings.length > 0 && (
        <span className="pointer-events-none absolute inset-x-1 top-6 hidden rounded bg-black/80 p-1 text-[10px] text-warning group-hover:block">
          {slide.warnings.join(" · ")}
        </span>
      )}
    </button>
  );
}

/** Previous live (send the item that was live before this one Live again) and a dropdown of
 *  everything sent Live this session. */
/** Play a staged group as a timed slideshow: Live moves to the next slide every few seconds. */
function SlideshowControls({ groupId }: { groupId: string }) {
  const group = useService((s) => {
    const f = s.current ? findNode(s.current.data.items, groupId) : null;
    return f?.node.type === "group" ? (f.node as ScheduleGroup) : null;
  });
  const playing = useSlideshow((s) => s.groupId === groupId);
  const paused = useSlideshow((s) => s.paused);
  const nextAt = useSlideshow((s) => s.nextAt);
  const [, tick] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    if (!playing) return;
    const t = setInterval(tick, 250);
    return () => clearInterval(t);
  }, [playing]);
  if (!group) return null;
  const show = slideshowOf(group);
  const seconds = Math.round(show.intervalMs / 100) / 10;
  const setShow = (patch: Partial<typeof show>) => useService.getState().updateGroup(groupId, { slideshow: { ...show, ...patch } });
  const left = playing && !paused ? Math.max(0, Math.ceil((nextAt - Date.now()) / 1000)) : null;
  return (
    <div className={cn("flex items-center gap-1 rounded-md px-1", playing && "bg-live/10")}>
      {playing ? (
        <>
          <Tip label="Stop the slideshow">
            <Button variant="ghost" size="xs" onClick={() => useSlideshow.getState().stop()}>
              <Square /> Stop
            </Button>
          </Tip>
          <Tip label={paused ? "Resume" : "Pause"}>
            <Button variant="ghost" size="icon-xs" onClick={() => useSlideshow.getState().togglePause()} aria-label={paused ? "Resume slideshow" : "Pause slideshow"}>
              {paused ? <Play /> : <Pause />}
            </Button>
          </Tip>
          <span className="w-10 text-[11px] text-muted-foreground tabular-nums">{paused ? "Paused" : `${left}s`}</span>
        </>
      ) : (
        <Tip label="Send the group Live and move to the next slide automatically">
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              if (!group.slideshow?.enabled) setShow({ enabled: true });
              const sel = usePresent.getState().selection;
              void useSlideshow.getState().start(groupId, sel);
            }}
          >
            <Timer /> Slideshow
          </Button>
        </Tip>
      )}
      <Tip label="Seconds per slide">
        <Input
          type="number"
          min={1}
          max={600}
          step={0.5}
          value={seconds}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (v > 0) setShow({ intervalMs: Math.round(Math.min(600, Math.max(1, v)) * 1000) });
          }}
          className="h-6 w-14 px-1.5 text-[11.5px]"
          aria-label="Seconds per slide"
        />
      </Tip>
      <Tip label={show.loop ? "Starts over after the last slide (click to stop at the end)" : "Stops at the last slide (click to loop)"}>
        <Button variant="ghost" size="icon-xs" onClick={() => setShow({ loop: !show.loop })} aria-label="Loop slideshow" className={show.loop ? "text-foreground" : "text-muted-foreground/50"}>
          <Repeat />
        </Button>
      </Tip>
    </div>
  );
}

function LiveHistoryButtons() {
  const history = usePresent((s) => s.history);
  const cursor = usePresent((s) => s.historyCursor);
  const liveItemId = usePresent((s) => s.live?.live?.itemId);
  let prev = cursor + 1;
  while (prev < history.length && history[prev].target.itemId === liveItemId) prev++;
  const previous = history[prev];
  return (
    <>
      <Tip label={previous ? `Send “${previous.target.title}” Live again` : "No earlier live item"}>
        <span>
          <Button variant="ghost" size="xs" disabled={!previous} onClick={() => void usePresent.getState().goLivePrevious()} aria-label="Previous live item">
            <SkipBack /> <span className="hidden xl:inline">Previous live</span>
          </Button>
        </span>
      </Tip>
      <DropdownMenu>
        <Tip label="Live history">
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" aria-label="Live history" disabled={!history.length}>
              <History />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
        <DropdownMenuContent align="end" className="max-h-[60vh] w-80 overflow-y-auto">
          <DropdownMenuLabel>Sent live · click to send again</DropdownMenuLabel>
          {history.map((h, i) => {
            const Icon = KIND_ICON[h.target.kind];
            const slide = h.target.slides[h.target.index];
            const onScreen = h.target.itemId === liveItemId && i === cursor;
            return (
              <DropdownMenuItem key={h.id} onSelect={() => void usePresent.getState().goLiveFromHistory(i)} className="gap-2">
                <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[12.5px] font-medium">{h.target.title}</span>
                  <span className="truncate text-[10.5px] text-muted-foreground">
                    {KIND_LABEL[h.target.kind]}
                    {h.target.slides.length > 1 && slide ? ` · ${slide.label || `slide ${h.target.index + 1}`} (${h.target.index + 1}/${h.target.slides.length})` : ""}
                  </span>
                </span>
                {onScreen ? (
                  <Badge variant="live">Live</Badge>
                ) : (
                  <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
                    {new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </span>
                )}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => usePresent.getState().clearHistory()} className="text-muted-foreground">
            <Trash2 /> Clear history
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}

/** Notes and audio-only cues are labeled controls, never blank audience slides (SCH03). */
function NonVisualCard({ item }: { item: ScheduleItem }) {
  if (item.kind === "note") {
    return (
      <div className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/5 p-3 text-xs">
        <StickyNote className="mt-0.5 size-4 text-warning" />
        <div>
          <div className="font-semibold text-warning">Private note — never projected</div>
          <div className="mt-1 whitespace-pre-wrap text-muted-foreground">{item.notes || (item.snapshot as { text?: string }).text || "(empty)"}</div>
        </div>
      </div>
    );
  }
  return <AudioCue item={item} />;
}

function AudioCue({ item }: { item: ScheduleItem }) {
  const snap = item.snapshot as { assetHash: string; name: string };
  const asset = useWorkspace((s) => s.assets[snap.assetHash]);
  const ref = React.useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = React.useState(false);
  const src = asset ? (asset.path.startsWith("data:") || asset.path.startsWith("blob:") ? asset.path : undefined) : undefined;
  const [url, setUrl] = React.useState<string | undefined>(src);
  React.useEffect(() => {
    import("@/lib/api").then(({ assetUrl }) => setUrl(assetUrl(asset?.path)));
  }, [asset?.path]);
  return (
    <div className="flex items-center gap-3 rounded-lg border border-hairline bg-panel-sunken p-3 text-xs">
      <Volume2 className="size-4 text-brand" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold">Audio cue — {snap.name}</div>
        <div className="text-muted-foreground">Separate from visual items. Plays from this computer’s audio output.</div>
      </div>
      {url ? (
        <>
          <audio ref={ref} src={url} onEnded={() => setPlaying(false)} />
          <Button
            size="xs"
            variant={playing ? "secondary" : "default"}
            onClick={() => {
              const a = ref.current!;
              if (playing) {
                a.pause();
                a.currentTime = 0;
                setPlaying(false);
              } else {
                void a.play();
                setPlaying(true);
              }
            }}
          >
            {playing ? "Stop" : "Play"}
          </Button>
        </>
      ) : (
        <Badge variant="destructive">Missing file</Badge>
      )}
    </div>
  );
}

/** Layout selector for full / camera / split, prepared in staging and committed explicitly (LAY04). */
function LayoutSelector({ entry, source }: { entry: StagedEntry; source: string }) {
  const feeds = useWorkspace((s) => s.feeds);
  const item = entry.item;
  if (!["scripture", "song", "hymn", "prayer", "sermon", "slides"].includes(item.kind)) return null;
  const layout: SplitLayout = item.layout ?? { mode: "full", cameraSide: "left", ratio: 0.4 };
  const feedList = Object.values(feeds);
  const apply = (patch: Partial<SplitLayout>) => {
    const next = { ...layout, ...patch };
    if (next.mode !== "full" && !next.feedId) next.feedId = feedList[0]?.id;
    if (entry.members) {
      // A verse range shown as one item: every verse takes the layout.
      for (const m of entry.members) useService.getState().updateItem(m.id, { layout: next });
      usePresent.getState().restageCurrent();
    } else if (source === "item") {
      useService.getState().updateItem(item.id, { layout: next });
      usePresent.getState().restageCurrent();
    } else {
      usePresent.getState().stageItem({ ...item, layout: next }, source as "scripture" | "library");
    }
  };
  return (
    <div className="flex items-center gap-1">
      <Columns2 className="size-3.5 text-muted-foreground" />
      <SimpleSelect
        size="sm"
        className="h-6 w-[118px] text-[11px]"
        value={layout.mode === "split" ? `split-${layout.cameraSide}-${layout.ratio}` : layout.mode}
        onChange={(v) => {
          if (v === "full" || v === "camera") apply({ mode: v });
          else {
            const [, side, ratio] = v.split("-");
            apply({ mode: "split", cameraSide: side as "left" | "right", ratio: Number(ratio) });
          }
        }}
        options={[
          { value: "full", label: "Full content" },
          { value: "camera", label: "Full camera" },
          { value: "split-left-0.5", label: "Camera left 50:50" },
          { value: "split-left-0.4", label: "Camera left 40:60" },
          { value: "split-right-0.5", label: "Camera right 50:50" },
          { value: "split-right-0.4", label: "Camera right 40:60" },
        ]}
      />
      {layout.mode !== "full" && feedList.length > 1 && (
        <SimpleSelect
          size="sm"
          className="h-6 w-[110px] text-[11px]"
          value={layout.feedId}
          onChange={(v) => apply({ feedId: v })}
          options={feedList.map((f) => ({ value: f.id, label: f.title }))}
        />
      )}
      {layout.mode !== "full" && feedList.length === 0 && (
        <span className="text-[10.5px] text-warning">Add a camera in Feeds</span>
      )}
    </div>
  );
}

export { api };
