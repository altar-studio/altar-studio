/* Media import with asynchronous thumbnails and probing (FR26, BKG01, ALP01). */
import { toast } from "sonner";
import { api, assetUrl, errorMessage, pickFiles } from "@/lib/api";
import type { Asset } from "@/lib/types";
import { useWorkspace } from "@/state/workspace";

export const MEDIA_FILTERS = [
  { name: "Media", extensions: ["png", "jpg", "jpeg", "gif", "webp", "mp4", "m4v", "mov", "webm", "mp3", "wav", "m4a", "ogg"] },
  { name: "Images", extensions: ["png", "jpg", "jpeg", "gif", "webp"] },
  { name: "Video", extensions: ["mp4", "m4v", "mov", "webm"] },
  { name: "Audio", extensions: ["mp3", "wav", "m4a", "ogg"] },
];

export async function importMedia(filters = MEDIA_FILTERS): Promise<Asset[]> {
  const paths = await pickFiles({ title: "Import media", multiple: true, filters });
  if (!paths.length) return [];
  const t = toast.loading(`Importing ${paths.length} file${paths.length > 1 ? "s" : ""}…`);
  try {
    const results = await api.assetImport(paths);
    const ok = results.filter((r) => r.ok && r.asset).map((r) => r.asset!);
    const failed = results.filter((r) => !r.ok);
    ok.forEach((a) => useWorkspace.getState().upsertAsset(a));
    toast.success(`Imported ${ok.length} of ${results.length}`, {
      id: t,
      description: failed.length ? failed.map((f) => `${f.path.split(/[\\/]/).pop()}: ${f.error}`).join("\n") : undefined,
    });
    // Thumbnails and probing happen in the background, outside the live command path.
    void Promise.all(ok.map((a) => probeAndThumb(a)));
    return ok;
  } catch (e) {
    toast.error("Import failed", { id: t, description: errorMessage(e) });
    return [];
  }
}

export async function probeAndThumb(a: Asset): Promise<void> {
  if (a.meta?.thumb && a.meta?.width) return;
  const url = assetUrl(a.path);
  if (!url) return;
  try {
    if (a.kind === "image") {
      const img = await loadImage(url);
      const hasAlpha = a.ext === "png" ? detectAlpha(img) : false;
      const thumb = await makeThumb(img, img.naturalWidth, img.naturalHeight);
      const meta = { width: img.naturalWidth, height: img.naturalHeight, hasAlpha, thumb: thumb?.hash };
      await api.assetUpdate(a.hash, { meta });
      useWorkspace.getState().upsertAsset({ ...a, meta: { ...a.meta, ...meta } });
      if (thumb) useWorkspace.getState().upsertAsset(thumb);
    } else if (a.kind === "video") {
      const v = document.createElement("video");
      v.muted = true;
      v.preload = "auto";
      v.src = url;
      await new Promise<void>((res, rej) => {
        v.onloadeddata = () => res();
        v.onerror = () => rej(new Error("This video cannot be decoded on this computer"));
        setTimeout(() => rej(new Error("Timed out reading video")), 15000);
      });
      v.currentTime = Math.min(1, (v.duration || 2) / 3);
      await new Promise<void>((res) => {
        v.onseeked = () => res();
        setTimeout(res, 3000);
      });
      const thumb = await makeThumb(v, v.videoWidth, v.videoHeight);
      const meta = { width: v.videoWidth, height: v.videoHeight, duration: v.duration, thumb: thumb?.hash };
      await api.assetUpdate(a.hash, { meta });
      useWorkspace.getState().upsertAsset({ ...a, meta: { ...a.meta, ...meta } });
      if (thumb) useWorkspace.getState().upsertAsset(thumb);
    } else if (a.kind === "audio") {
      const au = document.createElement("audio");
      au.src = url;
      await new Promise<void>((res) => {
        au.onloadedmetadata = () => res();
        au.onerror = () => res();
        setTimeout(res, 8000);
      });
      if (Number.isFinite(au.duration)) {
        await api.assetUpdate(a.hash, { meta: { duration: au.duration } });
        useWorkspace.getState().upsertAsset({ ...a, meta: { ...a.meta, duration: au.duration } });
      }
    }
  } catch (e) {
    await api.assetUpdate(a.hash, { meta: { error: errorMessage(e) } }).catch(() => {});
    useWorkspace.getState().upsertAsset({ ...a, meta: { ...a.meta, error: errorMessage(e) } });
  }
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((res, rej) => {
    const img = new Image();
    img.onload = () => res(img);
    img.onerror = () => rej(new Error("Image cannot be decoded"));
    img.src = url;
  });
}

function detectAlpha(img: HTMLImageElement) {
  const c = document.createElement("canvas");
  const w = (c.width = Math.min(256, img.naturalWidth));
  const h = (c.height = Math.max(1, Math.round((img.naturalHeight / img.naturalWidth) * w)));
  const g = c.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  for (let i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
  return false;
}

async function makeThumb(src: CanvasImageSource, w: number, h: number): Promise<Asset | null> {
  if (!w || !h) return null;
  const c = document.createElement("canvas");
  const tw = 480;
  c.width = tw;
  c.height = Math.round((h / w) * tw);
  const g = c.getContext("2d")!;
  g.drawImage(src, 0, 0, c.width, c.height);
  const blob: Blob | null = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.82));
  if (!blob) return null;
  return api.assetImportBytes(`thumb-${Date.now()}.jpg`, new Uint8Array(await blob.arrayBuffer()));
}
