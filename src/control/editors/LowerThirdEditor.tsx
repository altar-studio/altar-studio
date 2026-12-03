/* Native lower-third template editor: rectangles, text with {{fields}}, logos/images, layer order,
 * animation, plus placement of imported transparent artwork (LTH01–LTH05). */
import * as React from "react";
import { ArrowDown, ArrowUp, Image as ImageIcon, Plus, Square, Trash2, Type } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Label, ScrollArea, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { api, errorMessage } from "@/lib/api";
import type { LowerThirdData, LowerThirdElement, LowerThirdField, OverlayKey, OverlayKeyMode, Resource, TextStyle } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { defaultLowerThird, defaultOverlayKey, textStyle } from "@/render/defaults";
import { LowerThirdLayer, ScaledCanvas } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { ImageFieldInput } from "./LogoPicker";
import { ShapeControls } from "./LtShapeControls";
import { fail, warnEmpty } from "@/lib/alerts";
import { RemoveBackgroundButton } from "./RemoveBackground";
import { AssetPicker, ColorInput, EditorShell, Section, TextStyleControls, TITLE_FIELD_ID, useDraft } from "./shared";

export function LowerThirdEditor({ id, subtype, onClose }: { id?: string; subtype?: string; onClose: () => void }) {
  const [loaded, setLoaded] = React.useState<Resource<LowerThirdData> | null>(null);
  const { draft, set, undo, redo, canUndo, canRedo, reset, dirty } = useDraft({
    title: subtype === "scripture" ? "Scripture" : subtype === "announcement" ? "Announcement" : "Speaker",
    data: defaultLowerThird((subtype as "speaker" | "announcement" | "scripture") ?? "speaker"),
  });
  const [sel, setSel] = React.useState<string | null>(null);
  const [pick, setPick] = React.useState(false);
  const [bgLight, setBgLight] = React.useState(false);
  React.useEffect(() => {
    if (!id) return;
    api.libraryGet<LowerThirdData>(id).then((r) => {
      setLoaded(r);
      reset({ title: r.title, data: r.data });
    });
  }, [id, reset]);
  const d = draft.data;
  const setData = (patch: Partial<LowerThirdData>, merge = false) => set((x) => ({ ...x, data: { ...x.data, ...patch } }), { merge });
  const setEl = (eid: string, patch: Partial<LowerThirdElement>, merge = true) => setData({ elements: d.elements.map((e) => (e.id === eid ? { ...e, ...patch } : e)) }, merge);
  const el = d.elements.find((e) => e.id === sel);
  const importedKind = useWorkspace((s) => (d.imported ? s.assets[d.imported.assetHash]?.kind : undefined));

  const addEl = (type: LowerThirdElement["type"]) => {
    const e: LowerThirdElement =
      type === "rect"
        ? { id: uid(), type, x: 120, y: 840, w: 700, h: 140, fill: "rgba(12,14,24,0.85)", radius: 12 }
        : type === "text"
          ? { id: uid(), type, x: 150, y: 860, w: 640, h: 60, text: "{{title}}", style: { fontSize: 44, fontWeight: 700, color: "#ffffff", align: "left", valign: "top", fontFamily: "Outfit Variable" } }
          : { id: uid(), type, x: 1640, y: 840, w: 160, h: 140 };
    setData({ elements: [...d.elements, e] });
    setSel(e.id);
    if (type === "image") setPick(true);
    if (type === "text" && !d.fields.some((f) => f.key === "title")) setData({ elements: [...d.elements, e], fields: [...d.fields, { key: "title", label: "Title", value: "Title", binding: "none" }] });
  };

  const save = async () => {
    if (!draft.title.trim()) return warnEmpty("Name", { description: "Name the lower third, then save again.", focus: TITLE_FIELD_ID });
    try {
      await api.librarySave<LowerThirdData>({ id: loaded?.id ?? uid(), kind: "lowerthird", title: draft.title.trim(), subtitle: d.source === "imported" ? "Imported" : "Native", searchText: draft.title, data: d }, loaded?.revision);
      await useWorkspace.getState().reloadKind("lowerthird");
      toast.success("Lower third saved");
      onClose();
    } catch (e) {
      fail("Could not save", { description: errorMessage(e) });
    }
  };

  // Drag elements on the 1920×1080 canvas.
  const canvasRef = React.useRef<HTMLDivElement>(null);
  const drag = (e: React.PointerEvent, item: LowerThirdElement, mode: "move" | "resize") => {
    e.stopPropagation();
    e.preventDefault();
    setSel(item.id);
    const rect = canvasRef.current!.getBoundingClientRect();
    const scale = 1920 / rect.width;
    const sx = e.clientX;
    const sy = e.clientY;
    const orig = { ...item };
    let first = true;
    const mv = (ev: PointerEvent) => {
      const dx = Math.round((ev.clientX - sx) * scale);
      const dy = Math.round((ev.clientY - sy) * scale);
      setEl(item.id, mode === "move" ? { x: orig.x + dx, y: orig.y + dy } : { w: Math.max(10, orig.w + dx), h: Math.max(10, orig.h + dy) }, !first);
      first = false;
    };
    const up = () => {
      window.removeEventListener("pointermove", mv);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", mv);
    window.addEventListener("pointerup", up);
  };

  return (
    <EditorShell
      open
      onClose={() => (!dirty || window.confirm("Discard unsaved changes?")) && onClose()}
      title={loaded ? `Edit lower third: ${loaded.title}` : "New lower third"}
      subtitle="The canvas stays transparent outside drawn elements. Use {{field}} in text to create editable fields."
      history={{ undo, redo, canUndo, canRedo }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>Save template</Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[1fr_360px]">
        <div className="flex min-h-0 flex-col">
          <div className="flex items-center gap-1 border-b border-hairline px-3 py-1.5">
            {d.source === "native" && (
              <>
                <Button size="xs" variant="ghost" onClick={() => addEl("rect")}>
                  <Square /> Shape
                </Button>
                <Button size="xs" variant="ghost" onClick={() => addEl("text")}>
                  <Type /> Text
                </Button>
                <Button size="xs" variant="ghost" onClick={() => addEl("image")}>
                  <ImageIcon /> Logo / image
                </Button>
              </>
            )}
            <Label className="ml-auto gap-2 text-[11px]">
              <Switch checked={bgLight} onCheckedChange={setBgLight} /> Light test background
            </Label>
          </div>
          <div className="flex min-h-0 flex-1 items-center justify-center p-5">
            <div ref={canvasRef} className="checkerboard relative aspect-video w-full max-w-[920px] overflow-hidden rounded-lg" onPointerDown={() => setSel(null)}>
              <ScaledCanvas canvas={{ w: 1920, h: 1080 }} className="absolute inset-0" background={bgLight ? "linear-gradient(135deg,#f1ede4,#c9d6ef)" : "linear-gradient(135deg,#2b3050,#0f111a)"}>
                {/* Imported video plays in the editor so keying and timing can be judged. */}
                <LowerThirdLayer cue={{ id: "edit", data: d }} mode={importedKind === "video" ? "preview" : "thumb"} canvas={{ w: 1920, h: 1080 }} />
              </ScaledCanvas>
              {d.elements.map((e) => (
                <div
                  key={e.id}
                  onPointerDown={(ev) => drag(ev, e, "move")}
                  className={cn("absolute cursor-move", sel === e.id ? "outline-2 outline-primary" : "hover:outline-1 hover:outline-white/40")}
                  style={{ left: `${(e.x / 1920) * 100}%`, top: `${(e.y / 1080) * 100}%`, width: `${(e.w / 1920) * 100}%`, height: `${(e.h / 1080) * 100}%`, outlineStyle: "solid" }}
                >
                  {sel === e.id && <div onPointerDown={(ev) => drag(ev, e, "resize")} className="absolute -right-1.5 -bottom-1.5 size-3 cursor-se-resize rounded-sm border border-white bg-primary" />}
                </div>
              ))}
            </div>
          </div>
        </div>
        <ScrollArea className="border-l border-hairline">
          <Section title="Template">
            <Field label="Name">
              <Input id={TITLE_FIELD_ID} value={draft.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }), { merge: true })} />
            </Field>
            <Label className="gap-2">
              <Switch checked={!!d.still} onCheckedChange={(v) => setData({ still: v || undefined })} /> Still (never animate)
            </Label>
            <p className="-mt-1 text-[11px] text-muted-foreground">
              {d.still ? "Appears and disappears at once, whatever Settings → Lower thirds says." : "Animates as set in Settings → Lower thirds; Entrance and Exit below apply when a design's own animation is off."}
            </p>
            <div className="grid grid-cols-3 gap-2">
              <Field label="Entrance">
                <SimpleSelect size="sm" value={d.animation.in} onChange={(v) => setData({ animation: { ...d.animation, in: v } })} options={[{ value: "cut", label: "Cut" }, { value: "fade", label: "Fade" }, { value: "slide", label: "Slide" }]} />
              </Field>
              <Field label="Exit">
                <SimpleSelect size="sm" value={d.animation.out} onChange={(v) => setData({ animation: { ...d.animation, out: v } })} options={[{ value: "cut", label: "Cut" }, { value: "fade", label: "Fade" }, { value: "slide", label: "Slide" }]} />
              </Field>
              <Field label="Duration ms">
                <Input type="number" value={d.animation.durationMs} onChange={(e) => setData({ animation: { ...d.animation, durationMs: Number(e.target.value) || 400 } }, true)} className="h-7" />
              </Field>
            </div>
            <Field label="Anchor">
              <SimpleSelect size="sm" value={d.anchor} onChange={(v) => setData({ anchor: v })} options={[{ value: "canvas", label: "Full canvas" }, { value: "camera", label: "Camera pane" }]} />
            </Field>
          </Section>
          {d.source === "imported" && d.imported && (
            <Section title="Imported artwork">
              <div className="grid grid-cols-4 gap-2">
                {(["x", "y", "w", "h"] as const).map((k) => (
                  <Field key={k} label={k.toUpperCase()}>
                    <Input type="number" value={d.imported![k]} onChange={(e) => setData({ imported: { ...d.imported!, [k]: Number(e.target.value) } }, true)} className="h-7" />
                  </Field>
                ))}
              </div>
              <Label className="gap-2">
                <Switch checked={d.imported.loop} onCheckedChange={(v) => setData({ imported: { ...d.imported!, loop: v } })} /> Loop animation
              </Label>
              <Field label="At the end">
                <SimpleSelect size="sm" value={d.imported.end} onChange={(v) => setData({ imported: { ...d.imported!, end: v } })} options={[{ value: "hold", label: "Hold last frame" }, { value: "hide", label: "Hide" }]} />
              </Field>
              <p className="text-[11px] text-muted-foreground">Text baked into imported artwork is not editable; add Altar Studio text fields on top instead.</p>
            </Section>
          )}
          {d.source === "imported" && d.imported && importedKind === "video" && (
            <KeyingSection
              value={d.imported.key ?? defaultOverlayKey("none")}
              onChange={(key, merge) => setData({ imported: { ...d.imported!, key } }, merge)}
            />
          )}
          <Section
            title="Fields"
            action={
              <Button size="xs" variant="ghost" onClick={() => setData({ fields: [...d.fields, { key: `field_${d.fields.length + 1}`, label: "New field", value: "", binding: "none" }] })}>
                <Plus /> Field
              </Button>
            }
          >
            {d.fields.map((f, i) => (
              <FieldRow
                key={i}
                field={f}
                data={d}
                onChange={(patch) => setData({ fields: d.fields.map((x, j) => (j === i ? { ...x, ...patch } : x)) }, true)}
                onRemove={() => setData({ fields: d.fields.filter((_, j) => j !== i) })}
              />
            ))}
          </Section>
          <Section title="Layers">
            {[...d.elements].reverse().map((e) => {
              const idx = d.elements.indexOf(e);
              return (
                <div key={e.id} onClick={() => setSel(e.id)} className={cn("flex items-center gap-2 rounded-md px-2 py-1 text-[12px]", sel === e.id ? "bg-primary/18" : "hover:bg-panel-raised")}>
                  {e.type === "rect" ? <Square className="size-3.5" /> : e.type === "text" ? <Type className="size-3.5" /> : <ImageIcon className="size-3.5" />}
                  <span className="min-w-0 flex-1 truncate">{e.name ?? (e.type === "text" ? e.text : e.type)}</span>
                  <button onClick={(ev) => (ev.stopPropagation(), idx < d.elements.length - 1 && setData({ elements: swap(d.elements, idx, idx + 1) }))} aria-label="Bring forward">
                    <ArrowUp className="size-3" />
                  </button>
                  <button onClick={(ev) => (ev.stopPropagation(), idx > 0 && setData({ elements: swap(d.elements, idx, idx - 1) }))} aria-label="Send backward">
                    <ArrowDown className="size-3" />
                  </button>
                  <button onClick={(ev) => (ev.stopPropagation(), setData({ elements: d.elements.filter((x) => x.id !== e.id) }))} aria-label="Delete">
                    <Trash2 className="size-3" />
                  </button>
                </div>
              );
            })}
          </Section>
          {el && (
            <Section title="Selected element">
              <div className="grid grid-cols-4 gap-2">
                {(["x", "y", "w", "h"] as const).map((k) => (
                  <Field key={k} label={k.toUpperCase()}>
                    <Input type="number" value={el[k]} onChange={(e) => setEl(el.id, { [k]: Number(e.target.value) })} className="h-7" />
                  </Field>
                ))}
              </div>
              <Field label="Layer name">
                <Input value={el.name ?? ""} placeholder={el.type === "text" ? el.text : el.type} onChange={(e) => setEl(el.id, { name: e.target.value || undefined })} className="h-7" />
              </Field>
              {(el.type === "rect" || el.type === "image") && <ShapeControls el={el} fields={d.fields} onChange={(p, merge = true) => setEl(el.id, p, merge)} />}
              {el.type === "text" && (
                <>
                  <Field label="Text" hint="Use {{key}} to insert a field value">
                    <Input value={el.text ?? ""} onChange={(e) => setEl(el.id, { text: e.target.value })} />
                  </Field>
                  <TextStyleControls value={textStyle({ shadow: { enabled: false, color: "#000", blur: 0, x: 0, y: 0 }, ...(el.style as Partial<TextStyle>) })} onChange={(t) => setEl(el.id, { style: t })} />
                </>
              )}
              {el.type === "image" && !el.field && (
                <Button size="xs" variant="secondary" className="self-start" onClick={() => setPick(true)}>
                  Choose image…
                </Button>
              )}
              {el.type === "image" && !el.field && el.assetHash && <RemoveBackgroundButton hash={el.assetHash} onReplace={(a) => setEl(el.id, { assetHash: a.hash }, false)} />}
              <Field label={`Opacity ${Math.round((el.opacity ?? 1) * 100)}%`}>
                <Slider min={0} max={100} value={[Math.round((el.opacity ?? 1) * 100)]} onValueChange={([v]) => setEl(el.id, { opacity: v / 100 })} />
              </Field>
            </Section>
          )}
        </ScrollArea>
      </div>
      <AssetPicker open={pick} onOpenChange={setPick} kinds={["image"]} onPick={(a) => sel && setEl(sel, { assetHash: a.hash }, false)} />
    </EditorShell>
  );
}

const KEY_MODES: { value: OverlayKeyMode; label: string }[] = [
  { value: "none", label: "None (video has its own alpha)" },
  { value: "black", label: "Black background (luma / screen)" },
  { value: "chroma", label: "Green / blue screen (chroma)" },
  { value: "matte-right", label: "Alpha matte on the right half" },
  { value: "matte-bottom", label: "Alpha matte on the bottom half" },
];

/** Keying for imported video without alpha (MP4/H.264). */
function KeyingSection({ value, onChange }: { value: OverlayKey; onChange: (k: OverlayKey, merge?: boolean) => void }) {
  const pct = (v: number) => Math.round(v * 100);
  const slider = (label: string, k: "tolerance" | "softness" | "spill", max = 100) => (
    <Field label={`${label} ${pct(value[k])}%`}>
      <Slider min={0} max={max} value={[pct(value[k])]} onValueChange={([v]) => onChange({ ...value, [k]: v / 100 }, true)} />
    </Field>
  );
  return (
    <Section title="Keying">
      <Field label="Make transparent" hint="MP4 files have no alpha channel. Choose how the background is removed.">
        <SimpleSelect
          size="sm"
          value={value.mode}
          onChange={(m) => onChange(m === "chroma" ? defaultOverlayKey(m, value.mode === "chroma" ? value.color : undefined) : defaultOverlayKey(m))}
          options={KEY_MODES}
        />
      </Field>
      {value.mode === "chroma" && (
        <>
          <Field label="Key colour">
            <div className="flex gap-1.5">
              <ColorInput value={value.color} onChange={(c) => onChange({ ...value, color: c }, true)} className="flex-1" />
              <Button size="xs" variant="secondary" onClick={() => onChange({ ...value, color: "#00b140" })}>
                Green
              </Button>
              <Button size="xs" variant="secondary" onClick={() => onChange({ ...value, color: "#0047bb" })}>
                Blue
              </Button>
            </div>
          </Field>
          {slider("Tolerance", "tolerance", 60)}
          {slider("Edge softness", "softness", 40)}
          {slider("Spill suppression", "spill")}
        </>
      )}
      {value.mode === "black" && (
        <>
          {slider("Black level", "tolerance", 40)}
          {slider("Fade range", "softness")}
          <p className="text-[11px] text-muted-foreground">Artwork made on black keeps glows and soft edges; dark colours in the artwork become partly transparent.</p>
        </>
      )}
      {(value.mode === "matte-right" || value.mode === "matte-bottom") && (
        <p className="text-[11px] text-muted-foreground">The frame is split in two: colour in one half, a white-on-black matte in the other. Output is half the source width or height.</p>
      )}
    </Section>
  );
}

function swap<T>(arr: T[], i: number, j: number) {
  const a = [...arr];
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

function FieldRow({ field, data, onChange, onRemove }: { field: LowerThirdField; data: LowerThirdData; onChange: (p: Partial<LowerThirdField>) => void; onRemove: () => void }) {
  return (
    <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-1.5 rounded-md bg-panel-sunken p-2">
      <Field label="Key">
        <Input value={field.key} onChange={(e) => onChange({ key: e.target.value.replace(/[^\w.]/g, "_") })} className="h-7 font-mono text-[11px]" />
      </Field>
      <Field label="Label">
        <Input value={field.label} onChange={(e) => onChange({ label: e.target.value })} className="h-7" />
      </Field>
      <Button size="icon-xs" variant="ghost" onClick={onRemove} aria-label="Remove field">
        <Trash2 />
      </Button>
      <Field label="Default value" className="col-span-2">
        {field.type === "image" ? <ImageFieldInput field={field} data={data} onChange={onChange} /> : <Input value={field.value} onChange={(e) => onChange({ value: e.target.value })} className="h-7" />}
      </Field>
      <Field label="Kind">
        <SimpleSelect size="sm" value={field.type ?? "text"} onChange={(v) => onChange(v === "image" ? { type: v, value: "", binding: "none" } : { type: undefined, value: "" })} options={[{ value: "text", label: "Text" }, { value: "image", label: "Image" }]} />
      </Field>
      {field.type !== "image" && <Field label="Binding" className="col-span-3">
        <SimpleSelect
          size="sm"
          value={field.binding ?? "none"}
          onChange={(v) => onChange({ binding: v })}
          options={[
            { value: "none", label: "Manual value" },
            { value: "scripture.reference", label: "Live scripture reference" },
            { value: "scripture.text", label: "Live verse text" },
            { value: "item.title", label: "Live item title" },
            { value: "clock.time", label: "Current time (HH:MM)" },
          ]}
        />
      </Field>}
    </div>
  );
}
