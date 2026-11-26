/* Schedule item settings: title, private notes, duration, theme/background overrides, camera layout,
 * timed transition, and editing the service copy of the content (FR10, FR11, BRK02, LAY01). */
import * as React from "react";
import { Pencil, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Field, Label, ScrollArea, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { findNode, KIND_LABEL } from "@/lib/items";
import type { FxType, PresentationData, ScheduleItem, SongData, SplitLayout } from "@/lib/types";
import { FX_OPTIONS, fxLabel } from "@/render/fx";
import { buildItemSlides } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { BackgroundPicker, EditorShell, Section } from "./shared";
import { SongEditor, ThemeSelect } from "./SongEditor";
import { PresentationEditor } from "./PresentationEditor";

export function ItemEditor({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const svc = useService((s) => s.current);
  const found = svc ? findNode(svc.data.items, itemId) : null;
  const [item, setItem] = React.useState<ScheduleItem | null>(found?.node.type === "item" ? structuredClone(found.node) : null);
  const [contentEditor, setContentEditor] = React.useState(false);
  const breakers = useWorkspace((s) => s.breakers);
  const feeds = useWorkspace((s) => s.feeds);
  const lc = useWorkspace((s) => s.layout)();
  const groupFx = svc && found?.parent?.type === "group" ? found.parent.fx : undefined;
  const appFx = useWorkspace((s) => s.settings.itemTransition);
  const defaultFx = groupFx ?? appFx;

  const slides = React.useMemo(() => (item ? buildItemSlides(item, lc) : []), [item, lc]);
  if (!item) return null;
  const patch = (p: Partial<ScheduleItem>) => setItem((x) => (x ? { ...x, ...p } : x));
  const themeKind = item.kind === "song" || item.kind === "hymn" ? "song" : item.kind === "scripture" ? "scripture" : "presentation";
  const hasLook = ["song", "hymn", "scripture", "prayer", "sermon", "slides"].includes(item.kind);
  const layout: SplitLayout = item.layout ?? { mode: "full", cameraSide: "left", ratio: 0.4 };

  const apply = () => {
    useService.getState().updateItem(item.id, item);
    usePresent.getState().restageCurrent();
    onClose();
  };

  if (contentEditor && (item.kind === "song" || item.kind === "hymn")) {
    return (
      <SongEditor
        onClose={() => setContentEditor(false)}
        snapshot={{ title: item.title, data: item.snapshot as SongData }}
        onSaveSnapshot={(d) => patch({ title: d.title, snapshot: d.data })}
      />
    );
  }
  if (contentEditor && (item.kind === "prayer" || item.kind === "sermon" || item.kind === "slides")) {
    return (
      <PresentationEditor
        onClose={() => setContentEditor(false)}
        initial={{ title: item.title, data: item.snapshot as PresentationData }}
        onSaveSnapshot={(d) => patch({ title: d.title, snapshot: d.data })}
      />
    );
  }

  return (
    <EditorShell
      open
      onClose={onClose}
      title={`${KIND_LABEL[item.kind]} · ${item.title}`}
      subtitle="Changes apply to this service only. The library copy is unchanged, and Live updates only when you go live again."
      footer={
        <>
          {item.sourceRevision && <span className="mr-auto text-xs text-muted-foreground">Service snapshot of library revision {item.sourceRevision}</span>}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={apply}>Apply</Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[1fr_380px]">
        <ScrollArea className="bg-panel-sunken/40">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2 p-4">
            {slides.map((s, i) => (
              <div key={s.id} className="overflow-hidden rounded-md border border-hairline">
                <SlideView slide={s} className="aspect-video w-full" showOverflow />
                <div className="flex items-center gap-1.5 px-2 py-1 text-[10.5px]">
                  <span className="font-mono text-muted-foreground">{i + 1}</span>
                  <span className="truncate font-semibold">{s.label}</span>
                  {!s.ready && <Badge variant="destructive">Not ready</Badge>}
                </div>
              </div>
            ))}
            {slides.length === 0 && <div className="p-6 text-sm text-muted-foreground">This item has no audience slides (notes and audio cues are never projected).</div>}
          </div>
        </ScrollArea>
        <ScrollArea className="border-l border-hairline">
          <Section title="Item">
            <Field label="Title in schedule">
              <Input value={item.title} onChange={(e) => patch({ title: e.target.value })} />
            </Field>
            {(item.kind === "song" || item.kind === "hymn" || item.kind === "prayer" || item.kind === "sermon" || item.kind === "slides") && (
              <Button variant="secondary" onClick={() => setContentEditor(true)}>
                <Pencil /> Edit this service’s copy of the content…
              </Button>
            )}
            <Field label="Private notes (never projected)">
              <Textarea value={item.notes ?? ""} onChange={(e) => patch({ notes: e.target.value, ...(item.kind === "note" ? { snapshot: { text: e.target.value } } : {}) })} className="min-h-20" />
            </Field>
            <Field label="Planned duration (minutes)">
              <Input type="number" min={0} value={item.durationSec ? Math.round(item.durationSec / 60) : ""} onChange={(e) => patch({ durationSec: e.target.value ? Number(e.target.value) * 60 : undefined })} />
            </Field>
          </Section>
          {hasLook && (
            <Section title="Look">
              <ThemeSelect value={item.themeId} onChange={(v) => patch({ themeId: v })} kind={themeKind} />
              <Field label="Background override">
                <BackgroundPicker value={item.background} onChange={(b) => patch({ background: b })} allowNone allowCamera />
              </Field>
            </Section>
          )}
          {hasLook && (
            <Section title="Camera layout">
              <SimpleSelect
                size="default"
                value={layout.mode}
                onChange={(v) => patch({ layout: { ...layout, mode: v, feedId: layout.feedId ?? Object.keys(feeds)[0] } })}
                options={[
                  { value: "full", label: "Full content" },
                  { value: "split", label: "Camera and content side by side" },
                  { value: "camera", label: "Full camera" },
                ]}
              />
              {layout.mode !== "full" && (
                <>
                  <Field label="Camera">
                    <SimpleSelect size="sm" value={layout.feedId} placeholder="Choose a feed" onChange={(v) => patch({ layout: { ...layout, feedId: v } })} options={Object.values(feeds).map((f) => ({ value: f.id, label: f.title }))} />
                  </Field>
                  {layout.mode === "split" && (
                    <>
                      <Field label="Camera side">
                        <SimpleSelect size="sm" value={layout.cameraSide} onChange={(v) => patch({ layout: { ...layout, cameraSide: v } })} options={[{ value: "left", label: "Camera left, content right" }, { value: "right", label: "Content left, camera right" }]} />
                      </Field>
                      <Field label={`Camera share ${Math.round(layout.ratio * 100)}%`} hint="Presets: 50:50 and 40:60. Text reflows to the pane width.">
                        <Slider min={30} max={70} value={[Math.round(layout.ratio * 100)]} onValueChange={([v]) => patch({ layout: { ...layout, ratio: v / 100 } })} />
                      </Field>
                    </>
                  )}
                </>
              )}
            </Section>
          )}
          {item.kind !== "note" && item.kind !== "audio" && (
            <Section title="Transition effect into this item">
              <SimpleSelect
                size="default"
                value={item.fx?.type ?? "__default"}
                onChange={(v) => patch({ fx: v === "__default" ? undefined : { type: v as FxType, durationMs: item.fx?.durationMs ?? defaultFx.durationMs, betweenSlides: item.fx?.betweenSlides } })}
                options={[{ value: "__default", label: `Default (${fxLabel(defaultFx)})` }, ...FX_OPTIONS]}
              />
              {item.fx && item.fx.type !== "cut" && (
                <>
                  <Field label={`Duration ${item.fx.durationMs} ms`}>
                    <Slider min={150} max={2000} step={50} value={[item.fx.durationMs]} onValueChange={([v]) => patch({ fx: { ...item.fx!, durationMs: v } })} />
                  </Field>
                  <Label className="gap-2">
                    <Switch checked={!!item.fx.betweenSlides} onCheckedChange={(v) => patch({ fx: { ...item.fx!, betweenSlides: v } })} /> Also between this item’s slides
                  </Label>
                </>
              )}
            </Section>
          )}
          {item.kind !== "note" && item.kind !== "audio" && (
            <Section title="Timed transition before this item">
              <Label className="gap-2">
                <Switch checked={!!item.transition?.enabled} onCheckedChange={(v) => patch({ transition: { ...item.transition, enabled: v } })} />
                <Timer className="size-3.5" /> Show a breaker first when this item goes live
              </Label>
              {item.transition?.enabled && (
                <>
                  <Field label="Breaker template">
                    <SimpleSelect
                      size="sm"
                      value={item.transition.breakerId ?? "__default"}
                      onChange={(v) => patch({ transition: { ...item.transition!, breakerId: v === "__default" ? undefined : v } })}
                      options={[{ value: "__default", label: "Church default transition" }, ...Object.values(breakers).map((b) => ({ value: b.id, label: b.title }))]}
                    />
                  </Field>
                  <Field label="Duration (ms)">
                    <Input type="number" min={100} step={100} value={item.transition.durationMs ?? ""} placeholder="Template default" onChange={(e) => patch({ transition: { ...item.transition!, durationMs: e.target.value ? Number(e.target.value) : undefined } })} />
                  </Field>
                </>
              )}
            </Section>
          )}
        </ScrollArea>
      </div>
    </EditorShell>
  );
}
