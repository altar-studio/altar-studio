/* Logo picker for lower-third image fields: choose an image, then size, move, crop, turn and
 * recolour it to sit in its slot, seeing what the slot shows (the rest of the image is dimmed).
 * The result is the field's `adjust`: the original image is untouched and can be adjusted again. */
import * as React from "react";
import { Crop, FlipHorizontal2, FlipVertical2, Image as ImageIcon, LocateFixed, RotateCcw, RotateCw, SlidersHorizontal, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Slider } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import type { LowerThirdData, LowerThirdField, LtImageAdjust } from "@/lib/types";
import { cn } from "@/lib/utils";
import { OVERLAY_PREVIEW_BG } from "@/render/defaults";
import { cleanAdjust, defaultAdjust, trimCrop, ZOOM_MAX, ZOOM_MIN } from "@/render/ltImage";
import { AdjustedImageView, LowerThirdLayer, ScaledCanvas, useAssetSrc } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { assetBytes } from "../services/ltPacks";
import { RemoveBackgroundButton } from "./RemoveBackground";
import { AssetPicker, ColorInput, Segmented } from "./shared";

type ImagePatch = Pick<LowerThirdField, "value" | "adjust">;

/** Logo / image field: choose an image (then adjust it to its slot), adjust it again, or clear it. */
export function ImageFieldInput({ field, data, onChange }: { field: LowerThirdField; data: LowerThirdData; onChange: (patch: ImagePatch) => void }) {
  const [picking, setPicking] = React.useState(false);
  const [editing, setEditing] = React.useState<string | null>(null);
  const asset = useWorkspace((s) => (field.value ? s.assets[field.value] : undefined));
  const thumb = useAssetSrc(field.value || undefined);
  return (
    <div className="flex items-center gap-1.5">
      <Button size="xs" variant="secondary" className="min-w-0 flex-1 justify-start" onClick={() => (field.value ? setEditing(field.value) : setPicking(true))} title={field.value ? "Adjust size, crop and colour" : undefined}>
        {thumb ? <img src={thumb} alt="" className="checkerboard size-4 shrink-0 rounded-sm object-contain" draggable={false} /> : <ImageIcon />}
        <span className="truncate">{field.value ? (asset?.name ?? "Image") : "Choose image…"}</span>
      </Button>
      {field.value && (
        <Button size="icon-xs" variant="ghost" aria-label="Adjust image" title="Adjust size, crop and colour" onClick={() => setEditing(field.value)}>
          <SlidersHorizontal />
        </Button>
      )}
      {field.value && (
        <Button size="icon-xs" variant="ghost" aria-label="Clear image" onClick={() => onChange({ value: "", adjust: undefined })}>
          <X />
        </Button>
      )}
      <AssetPicker open={picking} onOpenChange={setPicking} kinds={["image"]} onPick={(a) => setEditing(a.hash)} />
      {editing && (
        <LogoAdjustDialog
          key={editing}
          hash={editing}
          field={field}
          data={data}
          onClose={() => setEditing(null)}
          onChangeImage={() => {
            setEditing(null);
            setPicking(true);
          }}
          onSave={(adjust, hash) => {
            onChange({ value: hash, adjust });
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

type ColorMode = "original" | NonNullable<LtImageAdjust["color"]>["mode"];

function LogoAdjustDialog({
  hash: picked,
  field,
  data,
  onSave,
  onClose,
  onChangeImage,
}: {
  hash: string;
  field: LowerThirdField;
  data: LowerThirdData;
  onSave: (adjust: LtImageAdjust, hash: string) => void;
  onClose: () => void;
  onChangeImage: () => void;
}) {
  // The image being adjusted: the picked one, or its copy with the background removed.
  const [hash, setHash] = React.useState(picked);
  const src = useAssetSrc(hash);
  const asset = useWorkspace((s) => s.assets[hash]);
  const known = asset?.meta?.width && asset?.meta?.height ? { w: asset.meta.width, h: asset.meta.height } : null;
  const [measured, setMeasured] = React.useState<{ w: number; h: number } | null>(null);
  React.useEffect(() => {
    if (!src) return;
    const img = new Image();
    img.onload = () => setMeasured({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
    img.src = src;
  }, [src]);
  const natural = measured ?? known;

  // Start from the field's adjustment when it is for this image; a new image keeps the colour and opacity.
  const [draft, setDraft] = React.useState<Partial<LtImageAdjust> | null>(() =>
    field.adjust ? (field.value === picked ? field.adjust : { color: field.adjust.color, opacity: field.adjust.opacity }) : null,
  );
  const adj: LtImageAdjust | null = natural ? cleanAdjust({ ...defaultAdjust(natural), ...draft, src: natural }) : null;
  const set = (p: Partial<LtImageAdjust>) => setDraft((d) => ({ ...d, ...p }));

  const slotEl = data.elements.find((e) => e.type === "image" && e.field === field.key);
  const slot = slotEl ? { x: slotEl.x, y: slotEl.y, w: slotEl.w, h: slotEl.h, fit: slotEl.fit } : { x: 760, y: 340, w: 400, h: 400, fit: "contain" as const };
  const preview = React.useMemo<LowerThirdData>(() => ({ ...data, fields: data.fields.map((f) => (f.key === field.key ? { ...f, value: hash, adjust: adj ?? undefined } : f)) }), [data, field.key, hash, adj]);

  const [trimming, setTrimming] = React.useState(false);
  const trim = async () => {
    setTrimming(true);
    try {
      const crop = await trimmedEdges(hash);
      if (!crop) throw new Error("The image could not be read");
      if (crop.every((v) => v === 0)) toast.info("No empty edges to trim");
      set({ crop });
    } catch (e) {
      toast.error("Could not trim this image", { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setTrimming(false);
    }
  };

  const fit = adj?.fit ?? slot.fit ?? "contain";
  const colorMode: ColorMode = adj?.color?.mode ?? "original";
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  const turn = (deg: number) => {
    let r = ((adj?.rotate ?? 0) + deg) % 360;
    if (r > 180) r -= 360;
    if (r < -180) r += 360;
    set({ rotate: r });
  };
  const cropSide = (i: number, v: number) => {
    const c = [...(adj?.crop ?? [0, 0, 0, 0])] as LtImageAdjust["crop"];
    c[i] = v;
    set({ crop: c });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-[min(960px,96vw)]">
        <DialogHeader>
          <DialogTitle>{field.label || "Logo"}</DialogTitle>
          <DialogDescription>Drag the image to move it and scroll to zoom. The bright area is what the lower third shows; the dimmed part is cut off.</DialogDescription>
        </DialogHeader>
        <div className="grid min-h-0 gap-4 overflow-y-auto md:grid-cols-[1fr_280px]">
          <div className="flex min-w-0 flex-col gap-3">
            {adj && src ? (
              <Stage data={preview} slot={slot} adjust={adj} src={src} onMove={(dx, dy) => set({ x: adj.x + dx, y: adj.y + dy })} onZoom={(f) => set({ zoom: adj.zoom * f })} />
            ) : (
              <div className="checkerboard flex aspect-[23/15] items-center justify-center rounded-md text-xs text-muted-foreground">Loading image…</div>
            )}
            <div className="checkerboard relative overflow-hidden rounded-md">
              <ScaledCanvas canvas={{ w: 1920, h: 1080 }} className="aspect-video w-full" background={OVERLAY_PREVIEW_BG}>
                <LowerThirdLayer cue={{ id: "logo-preview", data: preview }} mode="thumb" canvas={{ w: 1920, h: 1080 }} />
              </ScaledCanvas>
              <span className="absolute top-1.5 left-1.5 rounded bg-preview px-1 text-[9.5px] font-bold text-black uppercase">Preview</span>
            </div>
          </div>

          {adj && (
            <div className="flex flex-col gap-4 text-[12px]">
              <Group title="Background">
                <RemoveBackgroundButton hash={hash} onReplace={(a) => setHash(a.hash)} />
              </Group>

              <Group title="Size">
                <div className="flex items-center gap-2">
                  <Segmented<"contain" | "cover">
                    value={fit}
                    onChange={(v) => set({ fit: v, zoom: 1, x: 0, y: 0 })}
                    options={[
                      { value: "contain", label: "Fit" },
                      { value: "cover", label: "Fill" },
                    ]}
                  />
                  <Button size="xs" variant="ghost" onClick={() => set({ x: 0, y: 0 })} title="Centre in the slot">
                    <LocateFixed /> Centre
                  </Button>
                </div>
                <Row label={`Zoom ${pct(adj.zoom)}`}>
                  <Slider min={Math.round(ZOOM_MIN * 100)} max={Math.round(ZOOM_MAX * 100)} value={[Math.round(adj.zoom * 100)]} onValueChange={([v]) => set({ zoom: v / 100 })} />
                </Row>
                <div className="grid grid-cols-2 gap-2">
                  <Row label={`Left–right ${pct(adj.x)}`}>
                    <Slider min={-100} max={100} value={[Math.round(adj.x * 100)]} onValueChange={([v]) => set({ x: v / 100 })} />
                  </Row>
                  <Row label={`Up–down ${pct(adj.y)}`}>
                    <Slider min={-100} max={100} value={[Math.round(adj.y * 100)]} onValueChange={([v]) => set({ y: v / 100 })} />
                  </Row>
                </div>
              </Group>

              <Group
                title="Crop"
                action={
                  <Button size="xs" variant="ghost" disabled={trimming} onClick={() => void trim()} title="Cut away transparent or plain-background edges">
                    <Crop /> {trimming ? "Trimming…" : "Trim edges"}
                  </Button>
                }
              >
                <div className="grid grid-cols-2 gap-2">
                  {(["Top", "Right", "Bottom", "Left"] as const).map((side, i) => (
                    <Row key={side} label={`${side} ${pct(adj.crop[i])}`}>
                      <Slider min={0} max={90} value={[Math.round(adj.crop[i] * 100)]} onValueChange={([v]) => cropSide(i, v / 100)} />
                    </Row>
                  ))}
                </div>
              </Group>

              <Group title="Turn">
                <Row label={`Rotate ${Math.round(adj.rotate)}°`}>
                  <Slider min={-180} max={180} value={[Math.round(adj.rotate)]} onValueChange={([v]) => set({ rotate: v })} />
                </Row>
                <div className="flex flex-wrap gap-1">
                  <Button size="icon-xs" variant="secondary" aria-label="Turn left 90°" title="Turn left 90°" onClick={() => turn(-90)}>
                    <RotateCcw />
                  </Button>
                  <Button size="icon-xs" variant="secondary" aria-label="Turn right 90°" title="Turn right 90°" onClick={() => turn(90)}>
                    <RotateCw />
                  </Button>
                  <Toggle on={!!adj.flipX} onClick={() => set({ flipX: !adj.flipX })} label="Flip left to right">
                    <FlipHorizontal2 />
                  </Toggle>
                  <Toggle on={!!adj.flipY} onClick={() => set({ flipY: !adj.flipY })} label="Flip upside down">
                    <FlipVertical2 />
                  </Toggle>
                </div>
              </Group>

              <Group title="Colour">
                <Segmented<ColorMode>
                  value={colorMode}
                  onChange={(m) => set({ color: m === "original" ? undefined : { mode: m, value: adj.color?.value ?? "#ffffff", amount: adj.color?.amount ?? 1 } })}
                  options={[
                    { value: "original", label: "Original" },
                    { value: "tint", label: "Tint" },
                    { value: "solid", label: "One colour" },
                    { value: "mono", label: "Black & white" },
                  ]}
                />
                {adj.color && adj.color.mode !== "mono" && <ColorInput value={adj.color.value} onChange={(value) => set({ color: { ...adj.color!, value } })} />}
                {adj.color && (
                  <Row label={`Strength ${pct(adj.color.amount)}`}>
                    <Slider min={0} max={100} value={[Math.round(adj.color.amount * 100)]} onValueChange={([v]) => set({ color: { ...adj.color!, amount: v / 100 } })} />
                  </Row>
                )}
                <Row label={`Opacity ${pct(adj.opacity)}`}>
                  <Slider min={0} max={100} value={[Math.round(adj.opacity * 100)]} onValueChange={([v]) => set({ opacity: v / 100 })} />
                </Row>
              </Group>
            </div>
          )}
        </div>
        <DialogFooter className="items-center sm:justify-between">
          <div className="flex gap-1.5">
            <Button size="sm" variant="ghost" onClick={onChangeImage}>
              <ImageIcon /> Change image…
            </Button>
            <Button size="sm" variant="ghost" disabled={!adj} onClick={() => setDraft(null)}>
              <Undo2 /> Reset
            </Button>
          </div>
          <div className="flex gap-1.5">
            <Button size="sm" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button size="sm" disabled={!adj} onClick={() => adj && onSave(adj, hash)}>
              Save
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STAGE = { w: 460, h: 300 };

/**
 * The slot, zoomed in: the lower third around it as it will look, the image's parts outside the
 * slot dimmed, the slot outlined and any round badge it sits on traced. Drag moves, wheel zooms.
 */
function Stage({
  data,
  slot,
  adjust,
  src,
  onMove,
  onZoom,
}: {
  data: LowerThirdData;
  slot: { x: number; y: number; w: number; h: number; fit?: "contain" | "cover" };
  adjust: LtImageAdjust;
  src: string;
  onMove: (dx: number, dy: number) => void;
  onZoom: (factor: number) => void;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const pad = Math.max(slot.w, slot.h) * 0.55;
  const k = Math.min(STAGE.w / (slot.w + pad * 2), STAGE.h / (slot.h + pad * 2));
  const box = { left: (STAGE.w - slot.w * k) / 2, top: (STAGE.h - slot.h * k) / 2, width: slot.w * k, height: slot.h * k };
  const cx = slot.x + slot.w / 2;
  const cy = slot.y + slot.h / 2;
  const badges = data.elements.filter((e) => e.type === "rect" && e.shape === "ellipse" && e.x <= cx && cx <= e.x + e.w && e.y <= cy && cy <= e.y + e.h && e.w >= slot.w * 0.8);

  // Wheel zoom needs a non-passive listener to keep the dialog from scrolling.
  const zoom = React.useRef(onZoom);
  zoom.current = onZoom;
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom.current(Math.exp(-e.deltaY * 0.0015));
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, []);

  const drag = React.useRef<{ x: number; y: number } | null>(null);
  return (
    <div
      ref={ref}
      className="checkerboard relative mx-auto shrink-0 cursor-grab touch-none overflow-hidden rounded-md select-none active:cursor-grabbing"
      style={{ width: STAGE.w, height: STAGE.h, background: OVERLAY_PREVIEW_BG }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, y: e.clientY };
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = e.clientX - drag.current.x;
        const dy = e.clientY - drag.current.y;
        drag.current = { x: e.clientX, y: e.clientY };
        if (dx || dy) onMove(dx / box.width, dy / box.height);
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      <div className="pointer-events-none absolute top-0 left-0 origin-top-left" style={{ width: 1920, height: 1080, transform: `translate(${box.left - slot.x * k}px, ${box.top - slot.y * k}px) scale(${k})` }}>
        <LowerThirdLayer cue={{ id: "logo-stage", data }} mode="thumb" canvas={{ w: 1920, h: 1080 }} />
      </div>
      {/* The image beyond the slot: cut off, shown dimmed so you can place it. */}
      <div className="pointer-events-none absolute" style={{ ...box, opacity: 0.32 }}>
        <AdjustedImageView src={src} adjust={adjust} slot={{ w: box.width, h: box.height, fit: slot.fit }} />
      </div>
      {badges.map((b) => (
        <div
          key={b.id}
          className="pointer-events-none absolute rounded-full border border-dashed border-white/45"
          style={{ left: box.left + (b.x - slot.x) * k, top: box.top + (b.y - slot.y) * k, width: b.w * k, height: b.h * k }}
        />
      ))}
      <div className="pointer-events-none absolute border border-dashed border-white shadow-[0_0_0_1px_rgba(0,0,0,0.45)]" style={box} />
      <span className="pointer-events-none absolute rounded bg-black/60 px-1 text-[9.5px] text-white" style={{ left: box.left, top: box.top + box.height + 4 }}>
        Visible area
      </span>
    </div>
  );
}

function Group({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex h-6 items-center gap-2">
        <h3 className="flex-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <Field label={<span className="text-[11px] font-normal text-muted-foreground">{label}</span>} className="gap-1">
      {children}
    </Field>
  );
}

function Toggle({ on, onClick, label, children }: { on: boolean; onClick: () => void; label: string; children: React.ReactNode }) {
  return (
    <Button size="icon-xs" variant={on ? "default" : "secondary"} aria-label={label} aria-pressed={on} title={label} onClick={onClick} className={cn(!on && "text-foreground")}>
      {children}
    </Button>
  );
}

/** Crop that cuts an image's empty edges (transparent, or a plain background), read from its pixels. */
async function trimmedEdges(hash: string): Promise<LtImageAdjust["crop"] | null> {
  const b = await assetBytes(hash);
  if (!b) return null;
  const bmp = await createImageBitmap(new Blob([b.bytes as BlobPart]));
  const s = Math.min(1, 640 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * s));
  const h = Math.max(1, Math.round(bmp.height * s));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  if (!g) return null;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return trimCrop(g.getImageData(0, 0, w, h).data, w, h);
}
