/* Slide, prayer and sermon editor: headings, teaching points, prayers with their scripture, references, private notes,
 * images and text boxes over any background, with object order, duplication and undo (FR12). */
import * as React from "react";
import { ArrowDown, ArrowUp, BringToFront, Copy, Image as ImageIcon, Plus, SendToBack, Trash2, Type } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Field, Label, ScrollArea, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { Tip } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import { buildSearchText } from "@/lib/search";
import type { EditableSlide, MarqueeSettings, PresentationData, PresentationSubtype, Resource, ScheduleItem, SlideObject, SlideRegion } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { buildItemSlides, DEFAULT_LT_MAX_CHARS } from "@/render/layout";
import { defaultMarquee } from "@/render/defaults";
import { SlideView } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { notifyLibraryChanged } from "../resources/SongsPanel";
import { fail, warnEmpty } from "@/lib/alerts";
import { RemoveBackgroundButton } from "./RemoveBackground";
import { AssetPicker, BackgroundPicker, ColorInput, EditorShell, FONT_WEIGHTS, FontChoiceFields, Section, Segmented, TITLE_FIELD_ID, fontOptions, useDraft } from "./shared";
import { ThemeSelect } from "./SongEditor";
import { PresentationLayoutSection, REGION_PRESETS, RegionFields } from "./PresentationLayoutControls";

export interface Draft {
  title: string;
  data: PresentationData;
}

const KIND_OPTIONS: Record<PresentationSubtype, { value: EditableSlide["kind"]; label: string }[]> = {
  prayer: [
    { value: "title", label: "Title" },
    { value: "prayer", label: "Prayer" },
    { value: "scripture", label: "Scripture quote" },
    { value: "free", label: "Free slide" },
  ],
  sermon: [
    { value: "title", label: "Title" },
    { value: "point", label: "Teaching point" },
    { value: "scripture", label: "Scripture quote" },
    { value: "free", label: "Free slide" },
  ],
  slides: [
    { value: "title", label: "Title" },
    { value: "point", label: "Heading & text" },
    { value: "free", label: "Free slide" },
  ],
  announcement: [
    { value: "point", label: "Announcement" },
    { value: "title", label: "Title only" },
    { value: "free", label: "Picture / free slide" },
  ],
};

const SUBTYPE_TITLE: Record<PresentationSubtype, string> = { prayer: "Prayer", sermon: "The Word", slides: "Slides", announcement: "Announcement" };
const SUBTYPE_NOUN: Record<PresentationSubtype, string> = { prayer: "prayer", sermon: "message", slides: "slides", announcement: "announcements" };

export function PresentationEditor({ id, subtype, onClose, initial, onSaveSnapshot }: { id?: string; subtype?: PresentationSubtype; onClose: () => void; initial?: Draft; onSaveSnapshot?: (d: Draft) => void }) {
  const [loaded, setLoaded] = React.useState<Resource<PresentationData> | null>(null);
  const st: PresentationSubtype = (subtype as PresentationSubtype) ?? "slides";
  const { draft, set, undo, redo, canUndo, canRedo, reset, dirty } = useDraft<Draft>(
    initial ?? { title: "", data: { subtype: st, slides: [{ id: uid(), kind: st === "announcement" ? "point" : "title", heading: "" }] } },
  );
  const [activeId, setActiveId] = React.useState<string | null>(null);
  const [selObj, setSelObj] = React.useState<string | null>(null);
  const [pickImage, setPickImage] = React.useState(false);

  React.useEffect(() => {
    if (!id) return;
    api.libraryGet<PresentationData>(id).then((r) => {
      setLoaded(r);
      reset({ title: r.title, data: r.data });
    });
  }, [id, reset]);

  const d = draft.data;
  const active = d.slides.find((s) => s.id === activeId) ?? d.slides[0];
  const setData = (patch: Partial<PresentationData>, merge = false) => set((x) => ({ ...x, data: { ...x.data, ...patch } }), { merge });
  const setSlide = (sid: string, patch: Partial<EditableSlide>, merge = true) =>
    setData({ slides: d.slides.map((s) => (s.id === sid ? { ...s, ...patch } : s)) }, merge);
  const setObj = (oid: string, patch: Partial<SlideObject>, merge = true) =>
    active && setSlide(active.id, { objects: (active.objects ?? []).map((o) => (o.id === oid ? { ...o, ...patch } : o)) }, merge);

  const lc = useWorkspace((s) => s.layout)();
  const slides = React.useMemo(() => {
    const kind = d.subtype === "prayer" ? "prayer" : d.subtype === "sermon" ? "sermon" : "slides";
    const item: ScheduleItem = { type: "item", id: "pres-preview", kind, title: draft.title, snapshot: d };
    return buildItemSlides(item, lc);
  }, [d, draft.title, lc]);
  const activeIndex = Math.max(0, d.slides.findIndex((s) => s.id === active?.id));

  const addSlide = (kind: EditableSlide["kind"]) => {
    const s: EditableSlide = { id: uid(), kind, heading: kind === "prayer" ? `Prayer ${d.slides.filter((x) => x.kind === "prayer").length + 1}` : "" };
    const i = activeIndex + 1;
    const slidesNext = [...d.slides];
    slidesNext.splice(i, 0, s);
    setData({ slides: slidesNext });
    setActiveId(s.id);
  };

  const save = async () => {
    if (!draft.title.trim()) return warnEmpty("Title", { description: "Give the presentation a title, then save again.", focus: TITLE_FIELD_ID });
    if (onSaveSnapshot) {
      onSaveSnapshot({ title: draft.title.trim(), data: d });
      onClose();
      return;
    }
    try {
      await api.librarySave<PresentationData>(
        {
          id: loaded?.id ?? uid(),
          kind: "presentation",
          title: draft.title.trim(),
          subtitle: SUBTYPE_TITLE[d.subtype] ?? "Slides",
          searchText: buildSearchText("presentation", draft.title, d),
          data: d,
        },
        loaded?.revision,
      );
      notifyLibraryChanged();
      toast.success("Saved");
      onClose();
    } catch (e) {
      fail("Could not save", { description: errorMessage(e) });
    }
  };

  const obj = active?.objects?.find((o) => o.id === selObj);
  const fullLayout = (d.layout?.mode ?? "full") === "full";
  // Body text limit when the slides are shown in a library lower third.
  const ltLimit = d.layout?.mode === "lowerthird" && d.layout.lowerThird?.design ? (d.layout.lowerThird.design.maxChars ?? DEFAULT_LT_MAX_CHARS) : 0;
  // The dashed text-area box edits the slide's own position when it has one, else the presentation's.
  const region = fullLayout ? (active?.region ?? d.layout?.region) : undefined;
  const setRegion = (r: SlideRegion, merge: boolean) => {
    if (!active) return;
    if (active.region) setSlide(active.id, { region: r }, merge);
    else setData({ layout: { ...(d.layout ?? { mode: "full" }), region: r } }, merge);
  };
  const label = SUBTYPE_NOUN[d.subtype] ?? "slides";
  const announcement = d.subtype === "announcement";
  const marquee = announcement && d.format === "marquee";
  const mq = defaultMarquee(d.marquee);
  const setMq = (patch: Partial<MarqueeSettings>, merge = true) => setData({ marquee: { ...mq, ...patch } }, merge);

  return (
    <EditorShell
      open
      onClose={() => (!dirty || window.confirm("Discard unsaved changes?")) && onClose()}
      title={onSaveSnapshot ? `Edit service copy: ${draft.title}` : loaded ? `Edit ${label}: ${loaded.title}` : `New ${label}`}
      subtitle="Private notes are never projected. Changes stay in the library until you add or update the item in a service."
      history={{ undo, redo, canUndo, canRedo }}
      footer={
        <>
          <span className="mr-auto text-xs text-muted-foreground">{d.slides.length} slides</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>{onSaveSnapshot ? "Apply to service item" : "Save"}</Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[200px_1fr_340px]">
        <ScrollArea className="border-r border-hairline">
          <div className="flex flex-col gap-2 p-2">
            {marquee &&
              d.slides.map((es, i) => (
                <button
                  key={es.id}
                  onClick={() => setActiveId(es.id)}
                  className={cn("rounded-md border-2 px-2 py-1.5 text-left text-[11.5px]", i === activeIndex ? "border-primary bg-primary/10" : "border-hairline hover:border-hairline-strong")}
                >
                  <div className="truncate font-semibold">
                    {i + 1}. {es.heading?.trim() || "Untitled"}
                  </div>
                  <div className="truncate text-[10.5px] text-muted-foreground">{es.body?.trim().split(/\r?\n/).join(" · ") || "No details"}</div>
                </button>
              ))}
            {!marquee && slides.map((s, i) => (
              <button key={s.id} onClick={() => setActiveId(d.slides[i].id)} className={cn("overflow-hidden rounded-md border-2 text-left", i === activeIndex ? "border-primary" : "border-transparent hover:border-hairline-strong")}>
                <SlideView slide={s} className="aspect-video w-full" />
                <div className="truncate px-1.5 py-0.5 text-[10.5px] text-muted-foreground">
                  {i + 1}. {s.label}
                </div>
              </button>
            ))}
            <SimpleSelect<EditableSlide["kind"]> size="sm" value={undefined} placeholder="+ Add slide" onChange={addSlide} options={KIND_OPTIONS[d.subtype]} />
          </div>
        </ScrollArea>

        <div className="flex min-h-0 flex-col bg-panel-sunken/40">
          <div className={cn("flex items-center gap-1 border-b border-hairline px-3 py-1.5", marquee && "hidden")}>
            <Tip label="Add image">
              <Button size="xs" variant="ghost" onClick={() => setPickImage(true)} disabled={!active}>
                <ImageIcon /> Image
              </Button>
            </Tip>
            <Tip label="Add text box">
              <Button
                size="xs"
                variant="ghost"
                disabled={!active}
                onClick={() => {
                  const o: SlideObject = { id: uid(), type: "text", x: 10, y: 70, w: 80, h: 15, text: "Text", style: { fontSize: 56, fontWeight: 600, color: "#ffffff", align: "center", valign: "middle", fontFamily: "Inter Variable", lineHeight: 1.2 } };
                  setSlide(active!.id, { objects: [...(active!.objects ?? []), o] }, false);
                  setSelObj(o.id);
                }}
              >
                <Type /> Text box
              </Button>
            </Tip>
            <div className="mx-1 h-4 w-px bg-hairline" />
            <Tip label="Duplicate slide">
              <Button
                size="icon-xs"
                variant="ghost"
                onClick={() => {
                  if (!active) return;
                  const copy = { ...structuredClone(active), id: uid() };
                  const next = [...d.slides];
                  next.splice(activeIndex + 1, 0, copy);
                  setData({ slides: next });
                  setActiveId(copy.id);
                }}
              >
                <Copy />
              </Button>
            </Tip>
            <Tip label="Move slide up">
              <Button size="icon-xs" variant="ghost" disabled={activeIndex === 0} onClick={() => setData({ slides: move(d.slides, activeIndex, activeIndex - 1) })}>
                <ArrowUp />
              </Button>
            </Tip>
            <Tip label="Move slide down">
              <Button size="icon-xs" variant="ghost" disabled={activeIndex >= d.slides.length - 1} onClick={() => setData({ slides: move(d.slides, activeIndex, activeIndex + 1) })}>
                <ArrowDown />
              </Button>
            </Tip>
            <Tip label="Delete slide">
              <Button
                size="icon-xs"
                variant="ghost"
                disabled={d.slides.length < 2}
                onClick={() => {
                  setData({ slides: d.slides.filter((s) => s.id !== active?.id) });
                  setActiveId(null);
                }}
              >
                <Trash2 />
              </Button>
            </Tip>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-5">
            {marquee && slides[0] && (
              <div className="flex w-full max-w-[960px] flex-col gap-2">
                <SlideView slide={slides[0]} mode="preview" className="aspect-video w-full rounded-md" />
                <p className="text-center text-[11px] text-muted-foreground">Every announcement scrolls in one band, one after another, over whatever is on Live. Add or edit them on the left.</p>
              </div>
            )}
            {!marquee && slides[activeIndex] && (
              <ObjectCanvas slide={slides[activeIndex]} objects={active?.objects ?? []} selected={selObj} onSelect={setSelObj} onChange={(oid, patch, merge) => setObj(oid, patch, merge)} region={region} onRegionChange={setRegion} />
            )}
          </div>
        </div>

        <ScrollArea className="border-l border-hairline">
          <Section title="Presentation">
            <Field label="Title">
              <Input id={TITLE_FIELD_ID} value={draft.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }), { merge: true })} autoFocus={!id} />
            </Field>
            <ThemeSelect value={d.themeId} onChange={(v) => setData({ themeId: v })} kind="presentation" />
            {!marquee && (
              <Field label="Background (all slides)" hint="Overrides the theme. Slides can still set their own.">
                <BackgroundPicker value={d.background} onChange={(b) => setData({ background: b })} allowNone allowCamera />
              </Field>
            )}
          </Section>
          {announcement && (
            <Section title="Format">
              <div className="flex rounded-md bg-panel-sunken p-0.5" role="radiogroup" aria-label="Announcement format">
                {(["slides", "marquee"] as const).map((f) => (
                  <button
                    key={f}
                    role="radio"
                    aria-checked={(d.format ?? "slides") === f}
                    onClick={() => setData({ format: f, marquee: f === "marquee" ? mq : d.marquee })}
                    className={cn(
                      "flex-1 rounded px-2 py-1 text-[12px] font-medium",
                      (d.format ?? "slides") === f ? "bg-panel-raised text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {f === "slides" ? "Slides" : "Marquee (scrolling)"}
                  </button>
                ))}
              </div>
              {marquee && (
                <>
                  <Field label="Direction">
                    <SimpleSelect<MarqueeSettings["direction"]>
                      size="sm"
                      value={mq.direction}
                      onChange={(v) => setMq({ direction: v }, false)}
                      options={[
                        { value: "rtl", label: "Right to left ←" },
                        { value: "ltr", label: "Left to right →" },
                      ]}
                    />
                  </Field>
                  <Field label={`Speed ${mq.speed} px/s`}>
                    <Slider min={40} max={600} step={10} value={[mq.speed]} onValueChange={([v]) => setMq({ speed: v })} />
                  </Field>
                  <Field label="Position">
                    <Segmented<MarqueeSettings["position"]>
                      value={mq.position}
                      onChange={(v) => setMq({ position: v }, false)}
                      options={[
                        { value: "bottom", label: "Bottom" },
                        { value: "top", label: "Top" },
                      ]}
                    />
                  </Field>
                  <Field label={`Band height ${mq.height}%`}>
                    <Slider min={5} max={30} step={1} value={[mq.height]} onValueChange={([v]) => setMq({ height: v })} />
                  </Field>
                  <Field label={`Text size ${mq.fontSize}px`}>
                    <Slider min={24} max={140} step={2} value={[mq.fontSize]} onValueChange={([v]) => setMq({ fontSize: v })} />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Text colour">
                      <ColorInput value={mq.color} onChange={(v) => setMq({ color: v })} />
                    </Field>
                    <Field label="Band colour">
                      <ColorInput value={mq.fill} onChange={(v) => setMq({ fill: v })} />
                    </Field>
                  </div>
                  <Field label={`Band opacity ${Math.round(mq.opacity * 100)}%`}>
                    <Slider min={0} max={100} step={5} value={[Math.round(mq.opacity * 100)]} onValueChange={([v]) => setMq({ opacity: v / 100 })} />
                  </Field>
                  <p className="text-[11px] text-muted-foreground">On Live the marquee is an overlay, like a lower third: it runs over whatever is on screen (a camera, a song, a slide) and keeps running across items until you hide it from the Overlays list under Live.</p>
                </>
              )}
            </Section>
          )}
          {!marquee && <PresentationLayoutSection value={d.layout} onChange={(l, merge) => setData({ layout: l }, merge)} />}
          <Section
            title="Font style"
            action={
              d.font ? (
                <Button size="xs" variant="ghost" onClick={() => setData({ font: undefined })}>
                  Reset
                </Button>
              ) : undefined
            }
          >
            <p className="-mt-1 text-[11px] text-muted-foreground">Applies to every slide of this {label}. Unset choices follow the theme and Settings → Appearance.</p>
            <FontChoiceFields
              value={d.font}
              onChange={(f) => setData({ font: f })}
              inherit="Default"
              samples={{ text: active?.body?.split(/\r?\n/).find((l) => l.trim()) || "Slide text", heading: active?.heading?.trim() || draft.title || "Heading" }}
            />
          </Section>
          {active && (
            <Section title={`Slide ${activeIndex + 1}`}>
              <Field label="Slide type">
                <SimpleSelect size="sm" value={active.kind} onChange={(v) => setSlide(active.id, { kind: v }, false)} options={KIND_OPTIONS[d.subtype]} />
              </Field>
              <Field
                label={active.kind === "prayer" ? "Header" : "Heading"}
                hint={active.kind === "prayer" ? "e.g. Prayer 1 or Intercession 1" : announcement ? "e.g. Youth Camp, Harvest Thanksgiving, Midweek Service" : undefined}
              >
                <Input value={active.heading ?? ""} onChange={(e) => setSlide(active.id, { heading: e.target.value })} />
              </Field>
              {active.kind !== "title" && (
                <Field
                  label={active.kind === "prayer" ? "Prayer" : active.kind === "scripture" ? "Quoted text" : announcement ? "Details" : "Body"}
                  hint={announcement ? "One detail per line, e.g. date, time, venue and who to contact." : undefined}
                >
                  <Textarea
                    // Older prayers kept a separate congregational response; editing folds it into the text.
                    value={[active.body, active.response].filter(Boolean).join("\n")}
                    onChange={(e) => setSlide(active.id, { body: e.target.value, response: undefined })}
                    className="min-h-24"
                  />
                  {ltLimit > 0 && <CharCount count={bodyChars(active)} max={ltLimit} />}
                </Field>
              )}
              {(active.kind === "prayer" || active.kind === "point" || active.scripture) && (
                <Field label="Scripture" hint="Shown after the text: references, and the passage if you want it on the slide.">
                  <Textarea value={active.scripture ?? ""} onChange={(e) => setSlide(active.id, { scripture: e.target.value || undefined })} className="min-h-16" placeholder="e.g. Phil. 4:6 / Matt. 6:9-13" />
                </Field>
              )}
              {!announcement && (
                <Field label="Reference" hint={active.kind === "scripture" ? "Quoted text is shown as written; it is not replaced from a Bible pack." : undefined}>
                  <Input value={active.reference ?? ""} onChange={(e) => setSlide(active.id, { reference: e.target.value })} placeholder="e.g. Psalm 95:6" />
                </Field>
              )}
              {fullLayout && (
                <Field label="Text position">
                  <Label className="gap-2">
                    <Switch
                      checked={!!active.region}
                      onCheckedChange={(on) => setSlide(active.id, { region: on ? (d.layout?.region ?? REGION_PRESETS[1].region) : undefined }, false)}
                    />
                    Custom position for this slide
                  </Label>
                  {active.region && <RegionFields value={active.region} allowTheme={false} onChange={(r, merge) => setSlide(active.id, { region: r }, merge ?? false)} />}
                </Field>
              )}
              <Field label="Private notes (never projected)">
                <Textarea value={active.notes ?? ""} onChange={(e) => setSlide(active.id, { notes: e.target.value })} className="min-h-14 border-warning/30" />
              </Field>
              <Field label="Background override">
                <BackgroundPicker value={active.background} onChange={(b) => setSlide(active.id, { background: b }, false)} allowNone allowCamera />
              </Field>
            </Section>
          )}
          {obj && active && (
            <Section
              title={obj.type === "image" ? "Image" : "Text box"}
              action={
                <div className="flex">
                  <Tip label="Bring forward">
                    <Button size="icon-xs" variant="ghost" onClick={() => setSlide(active.id, { objects: reorder(active.objects!, obj.id, 1) }, false)}>
                      <BringToFront />
                    </Button>
                  </Tip>
                  <Tip label="Send backward">
                    <Button size="icon-xs" variant="ghost" onClick={() => setSlide(active.id, { objects: reorder(active.objects!, obj.id, -1) }, false)}>
                      <SendToBack />
                    </Button>
                  </Tip>
                  <Tip label="Duplicate">
                    <Button size="icon-xs" variant="ghost" onClick={() => setSlide(active.id, { objects: [...active.objects!, { ...obj, id: uid(), x: obj.x + 3, y: obj.y + 3 }] }, false)}>
                      <Plus />
                    </Button>
                  </Tip>
                  <Tip label="Delete">
                    <Button size="icon-xs" variant="ghost" onClick={() => (setSlide(active.id, { objects: active.objects!.filter((o) => o.id !== obj.id) }, false), setSelObj(null))}>
                      <Trash2 />
                    </Button>
                  </Tip>
                </div>
              }
            >
              <div className="grid grid-cols-4 gap-2">
                {(["x", "y", "w", "h"] as const).map((k) => (
                  <Field key={k} label={k.toUpperCase() + " %"}>
                    <Input type="number" value={Math.round(obj[k] * 10) / 10} onChange={(e) => setObj(obj.id, { [k]: Number(e.target.value) })} className="h-7" />
                  </Field>
                ))}
              </div>
              {obj.type === "image" && (
                <Field label="Fit">
                  <SimpleSelect size="sm" value={obj.fit ?? "fit"} onChange={(v) => setObj(obj.id, { fit: v }, false)} options={[{ value: "fit", label: "Fit" }, { value: "fill", label: "Fill (crop)" }]} />
                </Field>
              )}
              {obj.type === "image" && obj.assetHash && (
                <Field label="Background">
                  <RemoveBackgroundButton hash={obj.assetHash} onReplace={(a) => setObj(obj.id, { assetHash: a.hash }, false)} />
                </Field>
              )}
              {obj.type === "text" && (
                <>
                  <Field label="Text">
                    <Textarea value={obj.text ?? ""} onChange={(e) => setObj(obj.id, { text: e.target.value })} />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Font">
                      <SimpleSelect size="sm" value={obj.style?.fontFamily ?? "Inter Variable"} onChange={(f) => setObj(obj.id, { style: { ...obj.style, fontFamily: f } }, false)} options={fontOptions()} />
                    </Field>
                    <Field label="Weight">
                      <SimpleSelect size="sm" value={String(obj.style?.fontWeight ?? 600)} onChange={(w) => setObj(obj.id, { style: { ...obj.style, fontWeight: Number(w) } }, false)} options={FONT_WEIGHTS} />
                    </Field>
                  </div>
                  <div className="flex flex-wrap items-center gap-4">
                    <Label className="gap-2">
                      <Switch checked={!!obj.style?.italic} onCheckedChange={(v) => setObj(obj.id, { style: { ...obj.style, italic: v } }, false)} /> Italic
                    </Label>
                    <Label className="gap-2">
                      <Switch checked={!!obj.style?.uppercase} onCheckedChange={(v) => setObj(obj.id, { style: { ...obj.style, uppercase: v } }, false)} /> Uppercase
                    </Label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Size">
                      <Input type="number" value={obj.style?.fontSize ?? 48} onChange={(e) => setObj(obj.id, { style: { ...obj.style, fontSize: Number(e.target.value) } })} className="h-7" />
                    </Field>
                    <Field label="Colour">
                      <ColorInput value={obj.style?.color ?? "#ffffff"} onChange={(c) => setObj(obj.id, { style: { ...obj.style, color: c } })} className="h-7" />
                    </Field>
                  </div>
                </>
              )}
              <Field label={`Opacity ${Math.round((obj.opacity ?? 1) * 100)}%`}>
                <Slider min={0} max={100} value={[Math.round((obj.opacity ?? 1) * 100)]} onValueChange={([v]) => setObj(obj.id, { opacity: v / 100 })} />
              </Field>
            </Section>
          )}
        </ScrollArea>
      </div>
      <AssetPicker
        open={pickImage}
        onOpenChange={setPickImage}
        kinds={["image"]}
        onPick={(a) => {
          if (!active) return;
          const ratio = a.meta?.width && a.meta?.height ? a.meta.height / a.meta.width : 0.5625;
          const w = 40;
          const o: SlideObject = { id: uid(), type: "image", x: 30, y: 20, w, h: Math.min(80, w * ratio * (16 / 9)), assetHash: a.hash, fit: "fit" };
          setSlide(active.id, { objects: [...(active.objects ?? []), o] }, false);
          setSelObj(o.id);
        }}
      />
    </EditorShell>
  );
}

function move<T>(arr: T[], from: number, to: number) {
  const a = [...arr];
  const [m] = a.splice(from, 1);
  a.splice(to, 0, m);
  return a;
}

function reorder(objs: SlideObject[], id: string, dir: 1 | -1) {
  const i = objs.findIndex((o) => o.id === id);
  const j = i + dir;
  if (j < 0 || j >= objs.length) return objs;
  return move(objs, i, j);
}

/** Slide preview with draggable / resizable objects (positions in canvas percent). */
function ObjectCanvas({
  slide,
  objects,
  selected,
  onSelect,
  onChange,
  region,
  onRegionChange,
}: {
  slide: import("@/lib/types").RenderSlide;
  objects: SlideObject[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onChange: (id: string, patch: Partial<SlideObject>, merge?: boolean) => void;
  region?: SlideRegion;
  onRegionChange?: (r: SlideRegion, merge: boolean) => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const start = (e: React.PointerEvent, o: SlideObject, mode: "move" | "resize") => {
    e.stopPropagation();
    e.preventDefault();
    onSelect(o.id);
    const rect = ref.current!.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    const orig = { ...o };
    let first = true;
    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - sx) / rect.width) * 100;
      const dy = ((ev.clientY - sy) / rect.height) * 100;
      const patch = mode === "move" ? { x: round(orig.x + dx), y: round(orig.y + dy) } : { w: Math.max(3, round(orig.w + dx)), h: Math.max(3, round(orig.h + dy)) };
      onChange(o.id, patch, !first);
      first = false;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  const startRegion = (e: React.PointerEvent, r: SlideRegion, mode: "move" | "resize") => {
    e.stopPropagation();
    e.preventDefault();
    onSelect(null);
    const rect = ref.current!.getBoundingClientRect();
    const sx = e.clientX;
    const sy = e.clientY;
    let first = true;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    const onMove = (ev: PointerEvent) => {
      const dx = ((ev.clientX - sx) / rect.width) * 100;
      const dy = ((ev.clientY - sy) / rect.height) * 100;
      const next =
        mode === "move"
          ? { ...r, x: round(clamp(r.x + dx, 0, 100 - r.w)), y: round(clamp(r.y + dy, 0, 100 - r.h)) }
          : { ...r, w: round(clamp(r.w + dx, 8, 100 - r.x)), h: round(clamp(r.h + dy, 8, 100 - r.y)) };
      onRegionChange?.(next, !first);
      first = false;
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };
  return (
    <div ref={ref} className="relative aspect-video w-full max-w-[900px] overflow-hidden rounded-lg shadow-2xl shadow-black/50" onPointerDown={() => onSelect(null)}>
      <SlideView slide={slide} mode="preview" className="absolute inset-0" showOverflow />
      {/* Safe-area guide */}
      <div className="pointer-events-none absolute inset-[5%] rounded border border-dashed border-white/15" />
      {region && onRegionChange && (
        <div
          onPointerDown={(e) => startRegion(e, region, "move")}
          className="absolute cursor-move rounded border-2 border-dashed border-[#e9c46a]/80 bg-[#e9c46a]/5 hover:bg-[#e9c46a]/10"
          style={{ left: `${region.x}%`, top: `${region.y}%`, width: `${region.w}%`, height: `${region.h}%` }}
          title="Text area — drag to move, corner to resize"
        >
          <span className="pointer-events-none absolute top-1 left-1 rounded bg-[#e9c46a] px-1 text-[9.5px] font-bold text-black uppercase">Text area</span>
          <div onPointerDown={(e) => startRegion(e, region, "resize")} className="absolute -right-1.5 -bottom-1.5 size-3 cursor-se-resize rounded-sm border border-white bg-[#e9c46a]" />
        </div>
      )}
      {objects.map((o) => (
        <div
          key={o.id}
          onPointerDown={(e) => start(e, o, "move")}
          className={cn("absolute cursor-move", selected === o.id ? "outline-2 outline-primary" : "outline-1 outline-white/0 hover:outline-white/40")}
          style={{ left: `${o.x}%`, top: `${o.y}%`, width: `${o.w}%`, height: `${o.h}%`, outlineStyle: "solid" }}
        >
          {selected === o.id && <div onPointerDown={(e) => start(e, o, "resize")} className="absolute -right-1.5 -bottom-1.5 size-3 cursor-se-resize rounded-sm border border-white bg-primary" />}
        </div>
      ))}
    </div>
  );
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Characters of body text as the lower third counts them (body, response and quoted scripture). */
function bodyChars(es: EditableSlide) {
  return [es.body, es.response, es.scripture].filter(Boolean).join(" ").replace(/\s+/g, " ").trim().length;
}

function CharCount({ count, max }: { count: number; max: number }) {
  const over = count > max;
  return (
    <div className={cn("mt-1 text-right text-[11px] tabular-nums", over ? "font-medium text-destructive" : count > max * 0.9 ? "text-warning" : "text-muted-foreground")}>
      {count} / {max} characters{over ? " — split this slide" : ""}
    </div>
  );
}
