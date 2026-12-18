/* "Remove background" for a picked image. A logo or graphic on a plain background is keyed out in
 * the webview (src/lib/bgRemove.ts, every platform); a photo's subject is cut out by Apple Vision
 * (macOS 14+). The result is saved as a new PNG image and the original is kept, so the inspector can
 * swap back to it ("Use original"). */
import * as React from "react";
import { Loader2, Undo2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label, Slider, Switch } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { fail } from "@/lib/alerts";
import { api, errorMessage, inTauri } from "@/lib/api";
import { analyzeBackground, applyMask, cutout, DEFAULT_TOLERANCE, PLAIN_BACKGROUND_MIN, type CutoutEdit } from "@/lib/bgRemove";
import type { Asset } from "@/lib/types";
import { cn, isMac } from "@/lib/utils";
import { useWorkspace } from "@/state/workspace";
import { probeAndThumb } from "../resources/media";
import { assetBytes } from "../services/ltPacks";
import { Segmented } from "./shared";

/** Apple Vision is only reachable from the desktop app on a Mac. */
const SUBJECT_AVAILABLE = inTauri && isMac;
const PREVIEW_MAX = 900; // longest side of the live preview's working copy
const FULL_MAX_PIXELS = 12_000_000; // larger images are scaled down for the saved result
const SUBJECT_MAX = 2048; // longest side of the copy given to Vision

type Method = "plain" | "subject";
type Backdrop = "checker" | "dark" | "light";
interface Pixels {
  data: Uint8ClampedArray;
  w: number;
  h: number;
}
interface Mask {
  width: number;
  height: number;
  mask: Uint8Array;
}

const BACKDROP: Record<Backdrop, React.CSSProperties | undefined> = {
  checker: undefined,
  dark: { background: "#1e293b" },
  light: { background: "#ffffff" },
};

/** Inspector buttons: remove an image's background, or swap back to the original it was made from. */
export function RemoveBackgroundButton({ hash, onReplace }: { hash: string; onReplace: (asset: Asset) => void }) {
  const [open, setOpen] = React.useState(false);
  const original = useWorkspace((s) => {
    const from = s.assets[hash]?.meta?.bgRemovedFrom;
    return from ? s.assets[from] : undefined;
  });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="xs" variant="secondary" onClick={() => setOpen(true)}>
        <Wand2 /> Remove background…
      </Button>
      {original && (
        <Button size="xs" variant="ghost" onClick={() => onReplace(original)} title="Go back to the image as it was before its background was removed">
          <Undo2 /> Use original
        </Button>
      )}
      {open && (
        <RemoveBackgroundDialog
          hash={hash}
          onClose={() => setOpen(false)}
          onDone={(a) => {
            setOpen(false);
            onReplace(a);
          }}
        />
      )}
    </div>
  );
}

export function RemoveBackgroundDialog({ hash, onDone, onClose }: { hash: string; onDone: (asset: Asset) => void; onClose: () => void }) {
  const asset = useWorkspace((s) => s.assets[hash]);
  const [img, setImg] = React.useState<{ full: Pixels; work: Pixels; borderMatch: number } | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [method, setMethod] = React.useState<Method>("plain");
  const [tolerance, setTolerance] = React.useState(DEFAULT_TOLERANCE);
  const [enclosed, setEnclosed] = React.useState(false);
  const [edits, setEdits] = React.useState<CutoutEdit[]>([]);
  const [subject, setSubject] = React.useState<{ state: "idle" | "busy" | "ready" | "error"; mask?: Mask; error?: string }>({ state: "idle" });
  const [backdrop, setBackdrop] = React.useState<Backdrop>("checker");
  const [saving, setSaving] = React.useState(false);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  const shown = React.useRef<Uint8ClampedArray | null>(null);

  // Decode once: the full image for saving, a small copy for the live preview.
  React.useEffect(() => {
    let live = true;
    (async () => {
      const b = await assetBytes(hash);
      if (!b) throw new Error("The image could not be read");
      const bmp = await createImageBitmap(new Blob([b.bytes as BlobPart]));
      const full = readPixels(bmp, Math.min(1, Math.sqrt(FULL_MAX_PIXELS / (bmp.width * bmp.height))));
      const work = readPixels(bmp, Math.min(1, PREVIEW_MAX / Math.max(bmp.width, bmp.height)));
      bmp.close();
      const { borderMatch } = analyzeBackground(work.data, work.w, work.h);
      if (!live) return;
      setImg({ full, work, borderMatch });
      // A plain border means a logo or graphic; anything else is treated as a photo where possible.
      setMethod(borderMatch >= PLAIN_BACKGROUND_MIN || !SUBJECT_AVAILABLE ? "plain" : "subject");
    })().catch((e) => live && setLoadError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [hash]);

  // The photo's subject mask, fetched once when the photo method is first used.
  React.useEffect(() => {
    if (method !== "subject" || !img || subject.state !== "idle") return;
    setSubject({ state: "busy" });
    encodeJpeg(img.full, SUBJECT_MAX)
      .then((bytes) => api.subjectMask(bytes))
      .then((mask) => setSubject({ state: "ready", mask }))
      .catch((e) => setSubject({ state: "error", error: errorMessage(e) }));
  }, [method, img, subject.state]);

  // Live preview on the small copy.
  React.useEffect(() => {
    const c = canvasRef.current;
    if (!img || !c) return;
    const { work } = img;
    const out =
      method === "plain"
        ? cutout(work.data, work.w, work.h, { tolerance, enclosed, edits })
        : subject.mask
          ? applyMask(work.data, scaleMask(subject.mask, work.w, work.h))
          : work.data;
    shown.current = out;
    c.width = work.w;
    c.height = work.h;
    c.getContext("2d")?.putImageData(new ImageData(new Uint8ClampedArray(out), work.w, work.h), 0, 0);
  }, [img, method, tolerance, enclosed, edits, subject.mask]);

  // A click clears the solid area under it, or brings a cleared area back.
  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (method !== "plain" || !img || !shown.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    const px = Math.min(img.work.w - 1, Math.max(0, Math.floor(x * img.work.w)));
    const py = Math.min(img.work.h - 1, Math.max(0, Math.floor(y * img.work.h)));
    const a = shown.current[(py * img.work.w + px) * 4 + 3];
    setEdits((list) => [...list, { x, y, mode: a >= 128 ? "clear" : "keep" }]);
  };

  const ready = !!img && (method === "plain" || subject.state === "ready");
  const save = async () => {
    if (!img || !asset || !ready) return;
    setSaving(true);
    try {
      await new Promise((r) => setTimeout(r, 30)); // let "Saving…" show before the full-size pass
      const { full } = img;
      const out = method === "plain" ? cutout(full.data, full.w, full.h, { tolerance, enclosed, edits }) : applyMask(full.data, scaleMask(subject.mask!, full.w, full.h));
      const bytes = await encode({ data: out, w: full.w, h: full.h }, "image/png");
      const made = await api.assetImportBytes(`${asset.name.replace(/\.[^.]+$/, "")} (no background).png`, bytes);
      await api.assetUpdate(made.hash, { meta: { bgRemovedFrom: hash } });
      const result: Asset = { ...made, meta: { ...made.meta, bgRemovedFrom: hash } };
      useWorkspace.getState().upsertAsset(result);
      void probeAndThumb(result);
      toast.success("Background removed", { description: "Saved as a new image. The original is kept." });
      onDone(result);
    } catch (e) {
      fail("Could not remove the background", { description: errorMessage(e) });
      setSaving(false);
    }
  };

  const photoLike = !!img && img.borderMatch < PLAIN_BACKGROUND_MIN;
  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-[min(940px,96vw)]">
        <DialogHeader>
          <DialogTitle>Remove background</DialogTitle>
          <DialogDescription>
            {method === "plain"
              ? "Click the picture to clear an area, such as the inside of a letter, or click a cleared area to bring it back."
              : "macOS finds the main subject of the photo and removes everything around it."}
          </DialogDescription>
        </DialogHeader>

        <div className="grid min-h-0 gap-4 overflow-y-auto md:grid-cols-[1fr_250px]">
          <div className="flex min-w-0 flex-col gap-2">
            <div className={cn("relative flex min-h-[320px] items-center justify-center overflow-hidden rounded-md p-3", backdrop === "checker" && "checkerboard")} style={BACKDROP[backdrop]}>
              {img ? (
                <canvas
                  ref={canvasRef}
                  onClick={pick}
                  aria-label={method === "plain" ? "Preview: click to clear or restore an area" : "Preview"}
                  className={cn("h-auto max-h-[56vh] w-auto max-w-full", method === "plain" && "cursor-crosshair")}
                />
              ) : loadError ? (
                <p className="max-w-xs text-center text-xs text-destructive">{loadError}</p>
              ) : (
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              )}
              {method === "subject" && subject.state === "busy" && (
                <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/45 text-xs text-white">
                  <Loader2 className="size-4 animate-spin" /> Finding the subject…
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Segmented<Backdrop>
                value={backdrop}
                onChange={setBackdrop}
                options={[
                  { value: "checker", label: "Transparent" },
                  { value: "dark", label: "Dark slide" },
                  { value: "light", label: "White" },
                ]}
              />
              <span className="text-[11px] text-muted-foreground">Saved as a new image; the original is kept.</span>
            </div>
          </div>

          <div className="flex flex-col gap-4 text-[12px]">
            {(SUBJECT_AVAILABLE || photoLike) && (
              <Group title="Picture">
                {SUBJECT_AVAILABLE && (
                  <Segmented<Method>
                    value={method}
                    onChange={setMethod}
                    options={[
                      { value: "plain", label: "Logo or graphic" },
                      { value: "subject", label: "Photo" },
                    ]}
                  />
                )}
                {photoLike && method === "plain" && (
                  <Hint>
                    This looks like a photo. Removing a plain background works best on logos and graphics
                    {SUBJECT_AVAILABLE ? "; choose Photo to cut out its subject instead." : ". Cutting out a photo's subject only works in the Mac app for now."}
                  </Hint>
                )}
              </Group>
            )}

            {method === "plain" ? (
              <>
                <Group title="Background">
                  <Label className="flex-col items-stretch gap-1.5">
                    <span className="text-[11px] font-normal">Colour tolerance {Math.round(tolerance * 100)}%</span>
                    <Slider min={2} max={40} value={[Math.round(tolerance * 100)]} onValueChange={([v]) => setTolerance(v / 100)} />
                  </Label>
                  <Hint>Raise it if specks of background are left; lower it if edges of the logo are eaten away.</Hint>
                  <Label className="gap-2 text-foreground">
                    <Switch checked={enclosed} onCheckedChange={setEnclosed} /> Also clear enclosed areas
                  </Label>
                  <Hint>Inside letters and outlines. Turn it off if white parts of the logo disappear.</Hint>
                </Group>
                <Group
                  title="Clicks"
                  action={
                    edits.length > 0 && (
                      <Button size="xs" variant="ghost" onClick={() => setEdits((l) => l.slice(0, -1))}>
                        <Undo2 /> Undo
                      </Button>
                    )
                  }
                >
                  <Hint>
                    {edits.length
                      ? `${edits.length} ${edits.length === 1 ? "area" : "areas"} changed by clicking.`
                      : "Click a solid area of the picture to clear it; click a cleared area to bring it back."}
                  </Hint>
                  {edits.length > 1 && (
                    <Button size="xs" variant="ghost" className="self-start" onClick={() => setEdits([])}>
                      Undo all clicks
                    </Button>
                  )}
                </Group>
              </>
            ) : (
              <Group title="Photo">
                {subject.state === "error" ? <p className="text-destructive">{subject.error}</p> : <Hint>Works best on people, animals and objects that stand out from their surroundings.</Hint>}
              </Group>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button size="sm" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button size="sm" onClick={() => void save()} disabled={!ready || saving}>
            {saving ? <Loader2 className="animate-spin" /> : <Wand2 />} {saving ? "Saving…" : "Save as new image"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-[11px] leading-snug text-muted-foreground">{children}</p>;
}

/* ---------------- Pixels ---------------- */

function readPixels(bmp: ImageBitmap, scale: number): Pixels {
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(bmp, 0, 0, w, h);
  return { data: g.getImageData(0, 0, w, h).data, w, h };
}

function toCanvas(p: Pixels): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = p.w;
  c.height = p.h;
  c.getContext("2d")!.putImageData(new ImageData(new Uint8ClampedArray(p.data), p.w, p.h), 0, 0);
  return c;
}

async function encode(p: Pixels | HTMLCanvasElement, type: "image/png" | "image/jpeg", quality?: number): Promise<Uint8Array> {
  const c = p instanceof HTMLCanvasElement ? p : toCanvas(p);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, type, quality));
  if (!blob) throw new Error("The image could not be encoded");
  return new Uint8Array(await blob.arrayBuffer());
}

/** An upright JPEG copy (on white, at most `max` px on its longest side) to hand to Vision. */
function encodeJpeg(p: Pixels, max: number): Promise<Uint8Array> {
  const s = Math.min(1, max / Math.max(p.w, p.h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(p.w * s));
  c.height = Math.max(1, Math.round(p.h * s));
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, c.width, c.height);
  g.imageSmoothingQuality = "high";
  g.drawImage(toCanvas(p), 0, 0, c.width, c.height);
  return encode(c, "image/jpeg", 0.92);
}

/** The mask resampled (smoothly) to w×h, one byte per pixel. */
function scaleMask(m: Mask, w: number, h: number): Uint8ClampedArray {
  const src = document.createElement("canvas");
  src.width = m.width;
  src.height = m.height;
  const id = new ImageData(m.width, m.height);
  for (let i = 0; i < m.mask.length; i++) id.data[i * 4 + 3] = m.mask[i];
  src.getContext("2d")!.putImageData(id, 0, 0);
  const dst = document.createElement("canvas");
  dst.width = w;
  dst.height = h;
  const g = dst.getContext("2d", { willReadFrequently: true })!;
  g.imageSmoothingQuality = "high";
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3];
  return out;
}
