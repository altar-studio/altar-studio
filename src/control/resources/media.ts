/* Media import with asynchronous thumbnails and probing (FR26, BKG01, ALP01). */
import { toast } from "sonner";
import { api, assetUrl, errorMessage, pickFiles } from "@/lib/api";
import { flattenItems } from "@/lib/items";
import type { Asset, MediaSnapshot } from "@/lib/types";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { notifyLibraryChanged } from "./SongsPanel";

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
    // Snapshot the library before adding, so a file only replaces copies that were already there.
    const before = Object.values(useWorkspace.getState().assets);
    ok.forEach((a) => useWorkspace.getState().upsertAsset({ ...a, archived: false }));
    const replaced = await replaceSameName(ok, before);
    const lines = [
      ...(replaced ? [`Replaced ${replaced} existing file${replaced > 1 ? "s" : ""} with the same name`] : []),
      ...failed.map((f) => `${f.path.split(/[\\/]/).pop()}: ${f.error}`),
    ];
    toast.success(`Imported ${ok.length} of ${results.length}`, { id: t, description: lines.length ? lines.join("\n") : undefined });
    // Thumbnails and probing happen in the background, outside the live command path.
    void Promise.all(ok.map((a) => probeAndThumb(a)));
    return ok;
  } catch (e) {
    toast.error("Import failed", { id: t, description: errorMessage(e) });
    return [];
  }
}

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

/** A newly imported file replaces library media with the same file name: everything that used an
 *  older copy (themes, songs, presentations, services) switches to the new file, and the older copy
 *  is deleted. Returns how many were replaced. */
async function replaceSameName(imported: Asset[], before: Asset[]): Promise<number> {
  const swap = new Map<string, Asset>(); // old hash -> new asset
  for (const a of imported) {
    for (const old of before) {
      if (old.hash === a.hash || old.kind !== a.kind || !sameName(old.name, a.name)) continue;
      swap.set(old.hash, a);
    }
  }
  if (!swap.size) return 0;
  for (const [hash, next] of swap) await api.assetReplace(hash, next.hash).catch(() => {});
  // The open service and app settings are saved from memory, so switch them here too.
  const svc = useService.getState();
  if (svc.current && swapHashes(JSON.stringify(svc.current.data), swap) !== JSON.stringify(svc.current.data)) {
    svc.mutate((d) => {
      d.items = JSON.parse(swapHashes(JSON.stringify(d.items), swap));
      for (const { item } of flattenItems(d.items)) {
        const snap = item.snapshot as MediaSnapshot | undefined;
        const next = snap && (item.kind === "media" || item.kind === "audio") ? imported.find((a) => a.hash === snap.assetHash) : undefined;
        if (next) item.snapshot = { ...snap, name: next.name };
      }
    });
  }
  const ws = useWorkspace.getState();
  const settings = JSON.stringify(ws.settings);
  if (swapHashes(settings, swap) !== settings) await ws.updateSettings(JSON.parse(swapHashes(settings, swap))).catch(() => {});
  await Promise.all([ws.reloadKind("theme"), ws.reloadKind("breaker"), ws.reloadKind("feed"), ws.reloadKind("lowerthird"), ws.reloadAssets()]);
  notifyLibraryChanged();
  usePresent.getState().restageCurrent();
  return swap.size;
}

/** Asset hashes are 64 hex characters, so a text replace only touches references. */
function swapHashes(json: string, swap: Map<string, Asset>): string {
  for (const [old, next] of swap) json = json.split(old).join(next.hash);
  return json;
}

const thumbTried = new Set<string>();

/** Makes the missing poster of a video once per session (videos that came in a service package or
 *  from an older version). Until it exists, thumbnails show the video's own frame. */
export function ensureVideoThumb(a: Asset | undefined) {
  if (!a || a.kind !== "video" || a.archived || a.meta?.thumb || a.meta?.error || thumbTried.has(a.hash)) return;
  thumbTried.add(a.hash);
  void probeAndThumb(a);
}

/** Reads an asset's size and duration and makes its thumbnail. A video's thumbnail is its frame at
 *  `posterAt` seconds, or a third of the way in (at most 1 s) by default. */
export async function probeAndThumb(a: Asset, opts: { posterAt?: number } = {}): Promise<void> {
  if (a.meta?.thumb && a.meta?.width) return;
  const url = assetUrl(a.path);
  if (!url) return;
  try {
    if (a.kind === "image") {
      const img = await loadImage(url);
      const hasAlpha = a.ext === "png" ? detectAlpha(img) : false;
      const thumb = await makeThumb(img, img.naturalWidth, img.naturalHeight, hasAlpha);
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
      v.currentTime = opts.posterAt === undefined ? Math.min(1, (v.duration || 2) / 3) : Math.min(opts.posterAt, v.duration || opts.posterAt);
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

/** A 480 px wide thumbnail: JPEG, or PNG when the picture has transparency (JPEG would turn it black). */
async function makeThumb(src: CanvasImageSource, w: number, h: number, alpha = false): Promise<Asset | null> {
  if (!w || !h) return null;
  const c = document.createElement("canvas");
  const tw = 480;
  c.width = tw;
  c.height = Math.round((h / w) * tw);
  const g = c.getContext("2d")!;
  g.drawImage(src, 0, 0, c.width, c.height);
  const blob: Blob | null = await new Promise((r) => (alpha ? c.toBlob(r, "image/png") : c.toBlob(r, "image/jpeg", 0.82)));
  if (!blob) return null;
  return api.assetImportBytes(`thumb-${Date.now()}.${alpha ? "png" : "jpg"}`, new Uint8Array(await blob.arrayBuffer()));
}
