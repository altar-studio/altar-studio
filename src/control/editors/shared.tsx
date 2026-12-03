/* Shared editor building blocks. */
import * as React from "react";
import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Film, Image as ImageIcon, Plus, Redo2, Undo2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Popover, PopoverContent, PopoverTrigger, Tip } from "@/components/ui/overlay";
import { Field, Label, ScrollArea, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { assetUrl } from "@/lib/api";
import { VideoFrame } from "@/render/SlideRenderer";
import { frameFromState } from "@/lib/frame";
import type { Asset, BackgroundRef, FontChoice, FontStyle, HAlign, TextStyle, VAlign } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AUDIENCE_FONTS } from "@/render/defaults";
import { canvasFor } from "@/render/layout";
import { SceneView } from "@/render/SceneView";
import { usePresent } from "@/state/present";
import { useWorkspace } from "@/state/workspace";
import { ensureVideoThumb, importMedia } from "../resources/media";

/* ---------------- Undo history for editor drafts (FR12, FR16) ---------------- */

export function useDraft<T>(initial: T) {
  const [state, setState] = React.useState({ past: [] as T[], present: initial, future: [] as T[] });
  const set = React.useCallback((updater: T | ((d: T) => T), opts?: { merge?: boolean }) => {
    setState((s) => {
      const next = typeof updater === "function" ? (updater as (d: T) => T)(s.present) : updater;
      if (next === s.present) return s;
      return { past: opts?.merge ? s.past : [...s.past.slice(-99), s.present], present: next, future: [] };
    });
  }, []);
  const undo = React.useCallback(() => setState((s) => (s.past.length ? { past: s.past.slice(0, -1), present: s.past[s.past.length - 1], future: [s.present, ...s.future] } : s)), []);
  const redo = React.useCallback(() => setState((s) => (s.future.length ? { past: [...s.past, s.present], present: s.future[0], future: s.future.slice(1) } : s)), []);
  const reset = React.useCallback((v: T) => setState({ past: [], present: v, future: [] }), []);
  return { draft: state.present, set, undo, redo, reset, canUndo: state.past.length > 0, canRedo: state.future.length > 0, dirty: state.past.length > 0 };
}

/* ---------------- Editor shell ---------------- */

/** id of an editor's title or name input, so an empty-name warning can focus it. */
export const TITLE_FIELD_ID = "editor-title";

export function EditorShell({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
  history,
  wide = true,
}: {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  footer: React.ReactNode;
  history?: { undo: () => void; redo: () => void; canUndo: boolean; canRedo: boolean };
  wide?: boolean;
}) {
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!history) return;
    const target = e.target as HTMLElement;
    // Native text undo inside fields; editor undo elsewhere.
    if (target.tagName === "INPUT" || target.tagName === "TEXTAREA") return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
      e.preventDefault();
      history.undo();
    } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.shiftKey && e.key.toLowerCase() === "z"))) {
      e.preventDefault();
      history.redo();
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        showClose={false}
        className={cn("flex h-[88vh] flex-col gap-0 overflow-hidden p-0", wide ? "max-w-[min(1320px,96vw)]" : "max-w-3xl")}
        onKeyDown={onKeyDown}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader className="flex-row items-center gap-3 border-b border-hairline px-5 py-3 pr-5">
          <div className="min-w-0 flex-1">
            <DialogTitle className="truncate">{title}</DialogTitle>
            {subtitle ? <DialogDescription className="truncate">{subtitle}</DialogDescription> : <DialogDescription className="sr-only">Editor</DialogDescription>}
          </div>
          {history && (
            <div className="flex items-center">
              <Tip label="Undo" shortcut="Ctrl+Z">
                <Button variant="ghost" size="icon-sm" onClick={history.undo} disabled={!history.canUndo} aria-label="Undo">
                  <Undo2 />
                </Button>
              </Tip>
              <Tip label="Redo" shortcut="Ctrl+Y">
                <Button variant="ghost" size="icon-sm" onClick={history.redo} disabled={!history.canRedo} aria-label="Redo">
                  <Redo2 />
                </Button>
              </Tip>
            </div>
          )}
          <LiveMini />
        </DialogHeader>
        <div className="min-h-0 flex-1">{children}</div>
        <div className="flex items-center justify-end gap-2 border-t border-hairline px-5 py-3">{footer}</div>
      </DialogContent>
    </Dialog>
  );
}

/** Editing preserves a view of Live (spec "Control workspace"). */
export function LiveMini() {
  const live = usePresent((s) => s.live);
  const aspect = useWorkspace((s) => s.settings.aspect);
  const frame = React.useMemo(() => (live ? frameFromState(live) : null), [live]);
  if (!frame) return null;
  return (
    <div className="flex items-center gap-2">
      <div className="flex flex-col items-end text-[10px] leading-tight">
        <span className="font-bold tracking-wider text-live uppercase">Live</span>
        <span className="max-w-32 truncate text-muted-foreground">{live?.live?.title ?? "—"}</span>
      </div>
      <div className="w-28 overflow-hidden rounded border border-live/50">
        <SceneView frame={frame} mode="live" canvas={canvasFor(aspect)} className="aspect-video w-full" />
      </div>
    </div>
  );
}

/* ---------------- Asset picker ---------------- */

export function AssetPicker({
  open,
  onOpenChange,
  kinds,
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  kinds: Asset["kind"][];
  onPick: (a: Asset) => void;
}) {
  const assets = useWorkspace((s) => s.assets);
  const thumbs = new Set(Object.values(assets).map((a) => a.meta?.thumb).filter(Boolean) as string[]);
  const list = Object.values(assets)
    .filter((a) => !a.archived && kinds.includes(a.kind) && !thumbs.has(a.hash) && !a.name.startsWith("thumb-"))
    .sort((a, b) => b.createdAt - a.createdAt);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Choose media</DialogTitle>
          <DialogDescription>Supported: PNG and JPEG images, H.264 MP4 video; WebM/MOV with alpha for overlays.</DialogDescription>
        </DialogHeader>
        <ScrollArea className="h-[50vh]">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 pr-2">
            <button
              onClick={async () => {
                const added = await importMedia();
                const first = added.find((a) => kinds.includes(a.kind));
                if (first) {
                  onPick(first);
                  onOpenChange(false);
                }
              }}
              className="flex aspect-video flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-hairline-strong text-xs text-muted-foreground hover:border-primary hover:text-foreground"
            >
              <Plus className="size-5" /> Import…
            </button>
            {list.map((a) => (
              <PickerTile
                key={a.hash}
                asset={a}
                onClick={() => {
                  onPick(a);
                  onOpenChange(false);
                }}
              />
            ))}
          </div>
        </ScrollArea>
      </DialogContent>
    </Dialog>
  );
}

/** A picker tile; hovering a video plays a muted preview. */
function PickerTile({ asset, onClick }: { asset: Asset; onClick: () => void }) {
  const [hover, setHover] = React.useState(false);
  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      className="flex flex-col overflow-hidden rounded-lg border-2 border-transparent bg-panel-sunken text-left hover:border-primary"
    >
      <AssetThumb asset={asset} playing={hover} className="aspect-video w-full" />
      <span className="truncate px-1.5 py-1 text-[11px]">{asset.name}</span>
    </button>
  );
}

/** An asset's thumbnail. A video without a poster image shows its own frame; `playing` plays it muted. */
export function AssetThumb({ asset, className, playing }: { asset?: Asset; className?: string; playing?: boolean }) {
  const thumb = useWorkspace((s) => (asset?.meta?.thumb ? s.assets[asset.meta.thumb as string] : undefined));
  React.useEffect(() => ensureVideoThumb(asset), [asset]);
  if (!asset) return <div className={cn("flex items-center justify-center bg-black text-muted-foreground", className)}><ImageIcon className="size-5" /></div>;
  const src = asset.kind === "image" ? assetUrl(asset.path) : assetUrl(thumb?.path);
  const video = asset.kind === "video" ? assetUrl(asset.path) : undefined;
  return (
    <div className={cn("relative flex items-center justify-center overflow-hidden", asset.meta?.hasAlpha ? "checkerboard" : "bg-black", className)}>
      {src ? (
        <img src={src} className="h-full w-full object-cover" draggable={false} />
      ) : video ? (
        <VideoFrame src={video} className="h-full w-full object-cover" />
      ) : asset.kind === "video" ? (
        <Film className="size-5 text-muted-foreground" />
      ) : (
        <ImageIcon className="size-5 text-muted-foreground" />
      )}
      {video && playing && <VideoFrame src={video} playing className="absolute inset-0 h-full w-full object-cover" />}
    </div>
  );
}

/* ---------------- Color input ---------------- */

export function ColorInput({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const hex = toHex(value);
  return (
    <div className={cn("flex h-8 items-center gap-1.5 rounded-md border border-input bg-panel-sunken/60 pr-1 pl-1", className)}>
      <label className="relative size-6 shrink-0 overflow-hidden rounded border border-hairline-strong" style={{ background: value }}>
        <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Pick colour" />
      </label>
      <input value={value} onChange={(e) => onChange(e.target.value)} className="h-full min-w-0 flex-1 bg-transparent font-mono text-[11.5px] outline-none" spellCheck={false} />
    </div>
  );
}

function toHex(v: string) {
  if (/^#[0-9a-f]{6}$/i.test(v)) return v;
  if (/^#[0-9a-f]{3}$/i.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`;
  const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, "0")).join("")}`;
  return "#000000";
}

/* ---------------- Background picker (BKG01–BKG04) ---------------- */

export const GRADIENTS = [
  "linear-gradient(135deg, #10131f 0%, #1b2347 55%, #2a3a7a 100%)",
  "linear-gradient(160deg, #0f1115 0%, #1d1f2b 60%, #2b2233 100%)",
  "linear-gradient(160deg, #3a1c27 0%, #7a3b2e 45%, #e09f3e 100%)",
  "linear-gradient(135deg, #0b3d3a 0%, #13615b 50%, #2fa37f 100%)",
  "linear-gradient(135deg, #2b0f45 0%, #5b2a86 50%, #b05cc9 100%)",
  "radial-gradient(circle at 30% 20%, #2d3b74 0%, #0c0e18 70%)",
  "linear-gradient(180deg, #000000 0%, #1a1a1a 100%)",
  "linear-gradient(135deg, #f6f1e7 0%, #e8dcc4 100%)",
];

export function BackgroundPicker({ value, onChange, allowNone, allowCamera }: { value: BackgroundRef | undefined; onChange: (b: BackgroundRef | undefined) => void; allowNone?: boolean; allowCamera?: boolean }) {
  const [pick, setPick] = React.useState(false);
  const asset = useWorkspace((s) => (value?.assetHash ? s.assets[value.assetHash] : undefined));
  const feeds = useWorkspace((s) => s.feeds);
  const bg: BackgroundRef = value ?? { type: "color", color: "#000000", fit: "fill", dim: 0, loop: true, muted: true };
  const set = (patch: Partial<BackgroundRef>) => onChange({ ...bg, ...patch });
  const type = value ? bg.type : "inherit";
  return (
    <div className="flex flex-col gap-3">
      <SimpleSelect
        size="default"
        value={type}
        onChange={(v) => {
          if (v === "inherit") onChange(undefined);
          else if (v === "image" || v === "video") {
            set({ type: v });
            setPick(true);
          } else if (v === "gradient") set({ type: "gradient", gradient: bg.gradient ?? GRADIENTS[0] });
          else if (v === "camera") set({ type: "camera", feedId: bg.feedId ?? Object.keys(feeds)[0] });
          else set({ type: v as BackgroundRef["type"] });
        }}
        options={[
          ...(allowNone ? [{ value: "inherit", label: "Use theme background" }] : []),
          { value: "color", label: "Solid colour" },
          { value: "gradient", label: "Gradient" },
          { value: "image", label: "Image" },
          { value: "video", label: "Looping video" },
          ...(allowCamera ? [{ value: "camera", label: "Camera feed" }] : []),
        ]}
      />
      {value && bg.type === "color" && <ColorInput value={bg.color ?? "#000000"} onChange={(c) => set({ color: c })} />}
      {value && bg.type === "gradient" && (
        <div className="grid grid-cols-4 gap-1.5">
          {GRADIENTS.map((g) => (
            <button key={g} onClick={() => set({ gradient: g })} className={cn("aspect-video rounded-md border-2", bg.gradient === g ? "border-primary" : "border-transparent")} style={{ background: g }} aria-label="Gradient preset" />
          ))}
        </div>
      )}
      {value && (bg.type === "image" || bg.type === "video") && (
        <div className="flex items-center gap-2">
          <AssetThumb asset={asset} className="aspect-video w-28 rounded-md" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate text-xs">{asset?.name ?? "No file chosen"}</span>
            <Button size="xs" variant="secondary" onClick={() => setPick(true)}>
              Choose…
            </Button>
          </div>
        </div>
      )}
      {value && bg.type === "camera" && (
        <SimpleSelect
          size="default"
          value={bg.feedId}
          onChange={(v) => set({ feedId: v })}
          placeholder="Choose a camera"
          options={Object.values(feeds).map((f) => ({ value: f.id, label: f.title }))}
        />
      )}
      {value && (bg.type === "image" || bg.type === "video" || bg.type === "camera") && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="Fit">
            <SimpleSelect size="sm" value={bg.fit} onChange={(v) => set({ fit: v })} options={[{ value: "fill", label: "Fill (crop)" }, { value: "fit", label: "Fit (letterbox)" }]} />
          </Field>
          {bg.type === "video" && (
            <Label className="mt-5 gap-2">
              <Switch checked={bg.loop} onCheckedChange={(v) => set({ loop: v })} /> Loop
            </Label>
          )}
        </div>
      )}
      {value && bg.type !== "none" && (
        <Field label={`Darken ${Math.round((bg.dim ?? 0) * 100)}%`} hint="A darkening overlay keeps text readable.">
          <Slider min={0} max={90} step={5} value={[Math.round((bg.dim ?? 0) * 100)]} onValueChange={([v]) => set({ dim: v / 100 })} />
        </Field>
      )}
      <AssetPicker open={pick} onOpenChange={setPick} kinds={bg.type === "video" ? ["video"] : ["image"]} onPick={(a) => onChange({ ...bg, type: a.kind === "video" ? "video" : "image", assetHash: a.hash, loop: true, muted: true })} />
    </div>
  );
}

/* ---------------- Text style controls ---------------- */

export function TextStyleControls({ value, onChange, compact }: { value: TextStyle; onChange: (t: TextStyle) => void; compact?: boolean }) {
  const set = (patch: Partial<TextStyle>) => onChange({ ...value, ...patch });
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-[1fr_84px] gap-2">
        <Field label="Font">
          <SimpleSelect size="sm" value={value.fontFamily} onChange={(v) => set({ fontFamily: v })} options={fontOptions()} />
        </Field>
        <Field label="Size">
          <Input type="number" min={12} max={300} value={value.fontSize} onChange={(e) => set({ fontSize: Number(e.target.value) || value.fontSize })} className="h-7" />
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_1fr] gap-2">
        <Field label="Weight">
          <SimpleSelect size="sm" value={String(value.fontWeight)} onChange={(v) => set({ fontWeight: Number(v) })} options={FONT_WEIGHTS} />
        </Field>
        <Field label="Colour">
          <ColorInput value={value.color} onChange={(c) => set({ color: c })} className="h-7" />
        </Field>
      </div>
      <div className="flex items-center gap-3">
        <Segmented<HAlign>
          value={value.align}
          onChange={(v) => set({ align: v })}
          options={[
            { value: "left", icon: <AlignLeft />, label: "Left" },
            { value: "center", icon: <AlignCenter />, label: "Centre" },
            { value: "right", icon: <AlignRight />, label: "Right" },
          ]}
        />
        <Segmented<VAlign>
          value={value.valign}
          onChange={(v) => set({ valign: v })}
          options={[
            { value: "top", icon: <AlignVerticalJustifyStart />, label: "Top" },
            { value: "middle", icon: <AlignVerticalJustifyCenter />, label: "Middle" },
            { value: "bottom", icon: <AlignVerticalJustifyEnd />, label: "Bottom" },
          ]}
        />
      </div>
      {!compact && (
        <>
          <Field label={`Line height ${value.lineHeight.toFixed(2)}`}>
            <Slider min={90} max={200} step={2} value={[Math.round(value.lineHeight * 100)]} onValueChange={([v]) => set({ lineHeight: v / 100 })} />
          </Field>
          <div className="flex flex-wrap items-center gap-4">
            <Label className="gap-2">
              <Switch checked={!!value.uppercase} onCheckedChange={(v) => set({ uppercase: v })} /> Uppercase
            </Label>
            <Label className="gap-2">
              <Switch checked={!!value.italic} onCheckedChange={(v) => set({ italic: v })} /> Italic
            </Label>
            <Label className="gap-2">
              <Switch checked={value.shadow.enabled} onCheckedChange={(v) => set({ shadow: { ...value.shadow, enabled: v } })} /> Shadow
            </Label>
            <Popover>
              <PopoverTrigger asChild>
                <Label className="gap-2">
                  <Switch checked={value.outline.enabled} onCheckedChange={(v) => set({ outline: { ...value.outline, enabled: v } })} /> Outline
                </Label>
              </PopoverTrigger>
              {value.outline.enabled && (
                <PopoverContent className="w-56">
                  <div className="flex flex-col gap-2">
                    <Field label="Outline colour">
                      <ColorInput value={value.outline.color} onChange={(c) => set({ outline: { ...value.outline, color: c } })} />
                    </Field>
                    <Field label={`Width ${value.outline.width}px`}>
                      <Slider min={1} max={12} value={[value.outline.width]} onValueChange={([w]) => set({ outline: { ...value.outline, width: w } })} />
                    </Field>
                  </div>
                </PopoverContent>
              )}
            </Popover>
          </div>
        </>
      )}
    </div>
  );
}

/* ---------------- Font style (app settings and presentations) ---------------- */

const INHERIT = "__inherit";
export const FONT_WEIGHTS = [
  { value: "300", label: "Light" },
  { value: "400", label: "Regular" },
  { value: "500", label: "Medium" },
  { value: "600", label: "Semibold" },
  { value: "700", label: "Bold" },
  { value: "800", label: "Extra bold" },
  { value: "900", label: "Black" },
];

export const fontOptions = (inherit?: string) => [
  ...(inherit ? [{ value: INHERIT, label: <span className="text-muted-foreground">{inherit}</span> }] : []),
  ...AUDIENCE_FONTS.map((f) => ({ value: f, label: <span style={{ fontFamily: `"${f}"` }}>{f.replace(" Variable", "")}</span> })),
];

/** Drop unset fields; undefined when nothing is chosen. */
function cleanFont(f: FontStyle): FontStyle | undefined {
  const out = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as FontStyle;
  return Object.keys(out).length ? out : undefined;
}

/** Font family, weight, italic and case; every field can be left to the theme (`inherit`). */
export function FontStyleFields({ value, onChange, inherit = "Theme" }: { value: FontStyle | undefined; onChange: (f: FontStyle | undefined) => void; inherit?: string }) {
  const v = value ?? {};
  const set = (patch: Partial<FontStyle>) => onChange(cleanFont({ ...v, ...patch }));
  const tri = (b: boolean | undefined) => (b === undefined ? INHERIT : b ? "on" : "off");
  const fromTri = (s: string) => (s === INHERIT ? undefined : s === "on");
  return (
    <div className="grid grid-cols-2 gap-2">
      <Field label="Font">
        <SimpleSelect size="sm" value={v.fontFamily ?? INHERIT} onChange={(f) => set({ fontFamily: f === INHERIT ? undefined : f })} options={fontOptions(`${inherit} font`)} />
      </Field>
      <Field label="Weight">
        <SimpleSelect
          size="sm"
          value={v.fontWeight ? String(v.fontWeight) : INHERIT}
          onChange={(w) => set({ fontWeight: w === INHERIT ? undefined : Number(w) })}
          options={[{ value: INHERIT, label: <span className="text-muted-foreground">{`${inherit} weight`}</span> }, ...FONT_WEIGHTS]}
        />
      </Field>
      <Field label="Style">
        <SimpleSelect
          size="sm"
          value={tri(v.italic)}
          onChange={(x) => set({ italic: fromTri(x) })}
          options={[
            { value: INHERIT, label: <span className="text-muted-foreground">{inherit}</span> },
            { value: "off", label: "Normal" },
            { value: "on", label: <i>Italic</i> },
          ]}
        />
      </Field>
      <Field label="Case">
        <SimpleSelect
          size="sm"
          value={tri(v.uppercase)}
          onChange={(x) => set({ uppercase: fromTri(x) })}
          options={[
            { value: INHERIT, label: <span className="text-muted-foreground">{inherit}</span> },
            { value: "off", label: "As typed" },
            { value: "on", label: "UPPERCASE" },
          ]}
        />
      </Field>
    </div>
  );
}

/** A line of sample text in the chosen font, over the given fallback. */
export function FontSample({ font, fallback, text }: { font: FontStyle | undefined; fallback: string; text: string }) {
  return (
    <div
      className="truncate rounded-md bg-black px-3 py-2 text-[18px] text-white"
      style={{
        fontFamily: `"${font?.fontFamily ?? fallback}", "Inter Variable", sans-serif`,
        fontWeight: font?.fontWeight,
        fontStyle: font?.italic ? "italic" : undefined,
        textTransform: font?.uppercase ? "uppercase" : undefined,
      }}
    >
      {text}
    </div>
  );
}

/** Body text and heading fonts with a sample of each. */
export function FontChoiceFields({
  value,
  onChange,
  inherit = "Theme",
  heading = true,
  samples = { text: "The Lord is my shepherd; I shall not want.", heading: "Sunday Service" },
  fallback = { text: "Inter Variable", heading: "Outfit Variable" },
}: {
  value: FontChoice | undefined;
  onChange: (f: FontChoice | undefined) => void;
  inherit?: string;
  heading?: boolean;
  samples?: { text: string; heading: string };
  fallback?: { text: string; heading: string };
}) {
  const set = (patch: Partial<FontChoice>) => {
    const next = { ...(value ?? {}), ...patch };
    onChange(next.text || next.heading ? next : undefined);
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        {heading && <div className="text-[11px] font-semibold text-muted-foreground">Body text</div>}
        <FontStyleFields value={value?.text} onChange={(text) => set({ text })} inherit={inherit} />
        <FontSample font={value?.text} fallback={fallback.text} text={samples.text} />
      </div>
      {heading && (
        <div className="flex flex-col gap-2">
          <div className="text-[11px] font-semibold text-muted-foreground">Headings</div>
          <FontStyleFields value={value?.heading} onChange={(h) => set({ heading: h })} inherit={inherit} />
          <FontSample font={value?.heading} fallback={fallback.heading} text={samples.heading} />
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { value: T; icon?: React.ReactNode; label: string }[] }) {
  return (
    <div className="inline-flex rounded-md bg-panel-sunken p-0.5" role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.label}
          title={o.label}
          onClick={() => onChange(o.value)}
          className={cn("flex h-6 items-center gap-1 rounded px-1.5 text-[11px] [&_svg]:size-3.5", value === o.value ? "bg-panel-raised text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}
        >
          {o.icon}
          {!o.icon && o.label}
        </button>
      ))}
    </div>
  );
}

export function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-3 border-b border-hairline p-4 last:border-b-0">
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export { Video };
