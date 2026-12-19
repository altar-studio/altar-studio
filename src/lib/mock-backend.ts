/* In-memory backend used only when the UI runs in a plain browser (no Tauri). It mirrors the Rust
 * command surface closely enough to develop and review the interface; it is not used in the app. */
import type { Asset, BiblePack, LiveState, LiveTarget, Resource, Service } from "./types";

type Listener = (p: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
const bc = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("altar-mock") : null;
bc?.addEventListener("message", (e) => {
  const { event, payload } = e.data as { event: string; payload: unknown };
  listeners.get(event)?.forEach((l) => l(payload));
});

function emit(event: string, payload: unknown) {
  listeners.get(event)?.forEach((l) => l(payload));
  bc?.postMessage({ event, payload });
}

export function mockEmit(event: string, payload: unknown) {
  emit(event, payload);
}

export async function mockListen<T>(event: string, cb: (p: T) => void) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  const l = cb as Listener;
  listeners.get(event)!.add(l);
  return () => listeners.get(event)?.delete(l);
}

interface DB {
  resources: Record<string, Resource>;
  services: Record<string, Service>;
  settings: Record<string, unknown>;
  assets: Record<string, Asset>;
  bibles: Record<string, { pack: BiblePack; books: Record<string, string[][]> }>;
}

const KEY = "altar-mock-db";
const db: DB = (() => {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return JSON.parse(raw) as DB;
  } catch {
    /* ignore */
  }
  return { resources: {}, services: {}, settings: {}, assets: {}, bibles: {} };
})();
let persistTimer: ReturnType<typeof setTimeout> | undefined;
function persist() {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(db));
    } catch {
      /* quota */
    }
  }, 200);
}

const live: LiveState & { recent: string[] } = {
  revision: 0,
  take: 0,
  preview: null,
  previewRevision: 0,
  live: null,
  mode: "content",
  clearText: false,
  hideOverlays: false,
  overlays: [],
  logo: null,
  transition: null,
  media: { state: "playing", nonce: 0, restartNonce: 0, volume: 1, muted: false },
  audience: null,
  confidence: null,
  countdownEnd: null,
  message: null,
  recent: [],
};

function frame() {
  const t = live.transition;
  const l = live.live;
  return {
    revision: live.revision,
    take: live.take,
    mode: live.mode,
    clearText: live.clearText,
    hideOverlays: live.hideOverlays,
    slide: t ? t.slide : l ? l.slides[l.index] : null,
    nextSlide: l ? (l.slides[l.index + 1] ?? null) : null,
    itemId: l?.itemId ?? null,
    itemTitle: l?.title ?? null,
    index: l?.index ?? 0,
    count: l?.slides.length ?? 0,
    overlays: live.overlays,
    logo: live.logo,
    transition: t,
    media: live.media,
    countdownEnd: live.countdownEnd,
    message: live.message,
  };
}
let queued: LiveTarget | null = null;
function broadcast() {
  const { recent: _r, ...state } = live;
  void _r;
  emit("live:state", structuredClone(state));
  emit("live:frame", structuredClone(frame()));
}

function fts(text: string, q: string) {
  const t = text.toLowerCase();
  return q
    .toLowerCase()
    .split(/[^\p{L}\p{N}']+/u)
    .filter(Boolean)
    .every((w) => t.includes(w));
}

async function sha(bytes: Uint8Array) {
  const h = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function extKind(name: string): { kind: Asset["kind"]; mime: string } {
  const ext = name.split(".").pop()?.toLowerCase() ?? "";
  if (["png", "jpg", "jpeg", "gif", "webp"].includes(ext)) return { kind: "image", mime: `image/${ext === "jpg" ? "jpeg" : ext}` };
  if (["mp4", "mov", "webm", "m4v"].includes(ext)) return { kind: "video", mime: "video/mp4" };
  if (["mp3", "wav", "m4a", "ogg"].includes(ext)) return { kind: "audio", mime: "audio/mpeg" };
  if (ext === "pptx") return { kind: "presentation", mime: "application/pptx" };
  return { kind: "document", mime: "application/octet-stream" };
}

export async function mockImportBytes(name: string, bytes: Uint8Array): Promise<Asset> {
  const hash = await sha(bytes);
  const { kind, mime } = extKind(name);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: mime }));
  const a: Asset = {
    hash,
    name,
    ext: name.split(".").pop() ?? "",
    kind,
    mime,
    size: bytes.length,
    path: kind === "image" && bytes.length < 400_000 ? await toDataUrl(bytes, mime) : url,
    meta: {},
    archived: false,
    createdAt: Date.now(),
  };
  db.assets[hash] = a;
  persist();
  return a;
}

function toDataUrl(bytes: Uint8Array, mime: string): Promise<string> {
  return new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(r.result as string);
    r.readAsDataURL(new Blob([bytes as BlobPart], { type: mime }));
  });
}

let pendingFiles: File[] = [];
/** A dropped file, readable by the mock importers as `mock://<name>`. */
export function mockStageFile(file: File): string {
  pendingFiles = [...pendingFiles.filter((f) => f.name !== file.name), file];
  return `mock://${file.name}`;
}

/** A theme kit in the browser preview. The desktop app's importer (theme_kit.rs) checks every
 *  entry's size and SHA-256; here only the layout and the kit's own id prefix are checked. */
async function mockReadKit(path: string) {
  const file = pendingFile(path);
  if (!file) throw "File not available in browser preview";
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const json = async (name: string, fallback: unknown = null) => {
    const f = zip.file(name);
    return f ? JSON.parse(await f.async("string")) : fallback;
  };
  const manifest = await json("manifest.json");
  if (manifest?.format !== "altar-theme/1") throw `Unsupported format "${manifest?.format ?? ""}"; this version of Altar Studio reads altar-theme/1`;
  const prefix = `kit:${manifest.id}:`;
  const resources = (await json("resources.json", [])) as Resource[];
  const kitJson = (await json("kit.json", {})) as { breakers?: Record<string, string> };
  const roleOf = Object.fromEntries(Object.entries(kitJson.breakers ?? {}).map(([role, id]) => [id, role]));
  for (const r of resources) {
    if (!r.id.startsWith(prefix) || !["theme", "breaker"].includes(r.kind)) throw `The theme kit has an item "${r.id}" outside its own id (${prefix}…)`;
    const role = r.kind === "breaker" ? roleOf[r.id] : undefined;
    (r.data as Record<string, unknown>).kit = { id: manifest.id, name: manifest.name, version: manifest.version, key: r.id.slice(prefix.length), ...(role ? { role } : {}) };
  }
  const assets = ((await json("assets.json", [])) as { hash: string; name: string; ext: string }[]).map((x) => ({ hash: x.hash, name: x.name, present: !!zip.file(`assets/${x.hash}.${x.ext}`) }));
  const sample = await json("sample/service.json");
  const cover = Object.keys(zip.files).filter((n) => /^preview\/[^/]+\.(jpe?g|png|webp)$/i.test(n)).sort()[0];
  const preview = cover ? await toDataUrl(await zip.file(cover)!.async("uint8array"), "image/jpeg") : null;
  const installedIds = resources.filter((r) => db.resources[r.id]).map((r) => r.id);
  const installedVersion = installedIds.length ? ((db.resources[installedIds[0]].data as { kit?: { version?: string } })?.kit?.version ?? "an earlier version") : null;
  const inspect = {
    manifest,
    kit: await json("kit.json", {}),
    resources,
    assets,
    credits: await json("credits.json", []),
    hasLowerThirds: !!zip.file("lowerthirds.altarlt"),
    sample: sample ? (sample.name ?? `${manifest.name} · Sample service`) : null,
    preview,
    installedVersion,
    installedIds,
    warnings: [] as string[],
  };
  return { zip, inspect };
}
/** Export kit in the browser preview: the same layout as the desktop writes, downloaded. */
async function mockExportKit(path: string, kit: { manifest: Record<string, unknown>; kit: unknown; resources: Resource[]; sample: unknown; lowerThirds: string | null; assetHashes: string[]; previewHash: string | null }) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const entries: { path: string; size: number; sha256: string }[] = [];
  const add = async (name: string, bytes: Uint8Array) => {
    zip.file(name, bytes);
    entries.push({ path: name, size: bytes.length, sha256: await sha(bytes) });
  };
  const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));
  const bytesOf = async (hash: string) => {
    const x = db.assets[hash];
    return x?.path ? new Uint8Array(await (await fetch(x.path)).arrayBuffer()) : null;
  };
  await add("kit.json", json(kit.kit));
  await add("resources.json", json(kit.resources.map((r) => ({ ...r, data: { ...(r.data as object), kit: undefined } }))));
  if (kit.sample) await add("sample/service.json", json(kit.sample));
  if (kit.lowerThirds) await add("lowerthirds.altarlt", Uint8Array.from(atob(kit.lowerThirds), (c) => c.charCodeAt(0)));
  const listed = [];
  const credits = [];
  const missing = [];
  for (const h of new Set(kit.assetHashes)) {
    const x = db.assets[h];
    const b = await bytesOf(h);
    if (!x || !b) {
      missing.push(h);
      continue;
    }
    await add(`assets/${h}.${x.ext}`, b);
    listed.push({ hash: h, name: x.name, ext: x.ext, kind: x.kind });
    const credit = (x.meta as { credit?: object })?.credit;
    if (credit) credits.push({ ...credit, hash: h, file: x.name });
  }
  await add("assets.json", json(listed));
  if (credits.length) await add("credits.json", json(credits));
  const cover = kit.previewHash ? db.assets[kit.previewHash] : null;
  if (cover?.kind === "image") {
    const b = await bytesOf(cover.hash);
    if (b) await add(`preview/cover.${cover.ext}`, b);
  }
  zip.file("manifest.json", JSON.stringify({ ...kit.manifest, app: "Altar Studio", format: "altar-theme/1", checksumsAlgorithm: "sha256", missingAssets: missing, entries }, null, 2));
  const out = await zip.generateAsync({ type: "uint8array" });
  (window as unknown as { __lastKitExport?: Uint8Array }).__lastKitExport = out;
  const url = URL.createObjectURL(new Blob([out as BlobPart], { type: "application/zip" }));
  Object.assign(document.createElement("a"), { href: url, download: path }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return { size: out.length, entries: entries.length + 1, assets: listed.length, credited: credits.length, missingAssets: missing };
}

export async function mockPickFiles(opts: { multiple?: boolean; filters?: { name: string; extensions: string[] }[] }): Promise<string[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = !!opts.multiple;
    if (opts.filters?.length) input.accept = opts.filters.flatMap((f) => f.extensions.map((e) => `.${e}`)).join(",");
    input.onchange = () => {
      pendingFiles = [...(input.files ?? [])];
      resolve(pendingFiles.map((f) => `mock://${f.name}`));
    };
    input.click();
  });
}
function pendingFile(path: string) {
  return pendingFiles.find((f) => `mock://${f.name}` === path);
}

const now = () => Date.now();

export async function mockInvoke<T>(cmd: string, a: Record<string, any>): Promise<T> {
  const r = await handle(cmd, a);
  return structuredClone(r) as T;
}

async function handle(cmd: string, a: Record<string, any>): Promise<unknown> {
  switch (cmd) {
    case "workspace_info":
      return { path: "Browser preview (in-memory)", defaultPath: "", firstRun: db.settings.firstRunComplete !== true, version: "1.0.0" };
    case "workspace_open":
    case "workspace_reveal":
      return null;
    case "library_list": {
      let list = Object.values(db.resources).filter((r) => (!a.kind || r.kind === a.kind) && (a.includeArchived || !r.archived));
      if (a.query) list = list.filter((r) => fts(`${r.title}\n${r.searchText}`, a.query));
      list.sort((x, y) => x.title.localeCompare(y.title));
      return list.map((r) => (a.withData ? r : { ...r, data: null, searchText: "" }));
    }
    case "library_get":
      if (!db.resources[a.id]) throw `Not found: resource ${a.id}`;
      return db.resources[a.id];
    case "library_get_many":
      return (a.ids as string[]).map((id) => db.resources[id]).filter(Boolean);
    case "library_save": {
      const ex = db.resources[a.resource.id];
      if (ex && a.expectedRevision != null && ex.revision !== a.expectedRevision) throw `"${ex.title}" was changed elsewhere`;
      const r = { ...{ subtitle: "", searchText: "", archived: false }, ...a.resource, revision: (ex?.revision ?? 0) + 1, createdAt: ex?.createdAt ?? now(), updatedAt: now() };
      db.resources[r.id] = r;
      persist();
      return r;
    }
    case "library_save_batch":
      return (a.resources as Resource[]).map((res) => {
        const ex = db.resources[res.id];
        const r = { ...{ subtitle: "", searchText: "", archived: false }, ...res, revision: (ex?.revision ?? 0) + 1, createdAt: ex?.createdAt ?? now(), updatedAt: now() };
        db.resources[r.id] = r;
        persist();
        return r;
      });
    case "library_delete":
      for (const id of a.ids as string[]) {
        if (a.permanent) delete db.resources[id];
        else if (db.resources[id]) db.resources[id].archived = true;
      }
      persist();
      return null;
    case "library_restore":
      if (db.resources[a.id]) db.resources[a.id].archived = false;
      persist();
      return null;
    case "library_counts": {
      const c: Record<string, number> = {};
      Object.values(db.resources).forEach((r) => !r.archived && (c[r.kind] = (c[r.kind] ?? 0) + 1));
      return c;
    }
    case "service_list":
      return Object.values(db.services)
        .map((s) => ({ ...s, data: null }))
        .sort((x, y) => (y.serviceDate ?? "").localeCompare(x.serviceDate ?? "") || y.updatedAt - x.updatedAt);
    case "service_get":
      if (!db.services[a.id]) throw `Not found: service ${a.id}`;
      return db.services[a.id];
    case "service_save": {
      const ex = db.services[a.service.id];
      const s = { notes: "", ...a.service, revision: (ex?.revision ?? 0) + 1, createdAt: ex?.createdAt ?? now(), updatedAt: now() };
      db.services[s.id] = s;
      persist();
      return s;
    }
    case "service_delete":
      delete db.services[a.id];
      persist();
      return null;
    case "settings_get":
      return db.settings[a.key] ?? null;
    case "settings_set":
      db.settings[a.key] = a.value;
      persist();
      return null;
    case "history_list":
      return [];
    case "asset_import": {
      const out = [];
      for (const p of a.paths as string[]) {
        const f = pendingFile(p);
        if (!f) {
          out.push({ ok: false, path: p, error: "File not available" });
          continue;
        }
        const asset = await mockImportBytes(f.name, new Uint8Array(await f.arrayBuffer()));
        out.push({ ok: true, path: p, asset });
      }
      return out;
    }
    case "asset_list":
      return Object.values(db.assets).filter((x) => (!a.kind || x.kind === a.kind) && (a.includeArchived || !x.archived));
    case "asset_get":
      return db.assets[a.hash] ?? null;
    case "asset_update": {
      const x = db.assets[a.hash];
      if (x) {
        if (a.name) x.name = a.name;
        if (a.meta) x.meta = { ...x.meta, ...a.meta };
      }
      persist();
      return null;
    }
    case "asset_archive":
      if (db.assets[a.hash]) db.assets[a.hash].archived = a.archived;
      persist();
      return null;
    case "asset_delete":
      for (const h of a.hashes as string[]) delete db.assets[h];
      persist();
      return null;
    case "asset_replace": {
      const swap = <T,>(v: T): T => JSON.parse(JSON.stringify(v).split(a.old).join(a.new));
      for (const r of Object.values(db.resources)) r.data = swap(r.data);
      for (const sv of Object.values(db.services)) sv.data = swap(sv.data);
      delete db.assets[a.old];
      persist();
      return null;
    }
    case "asset_check":
      return (a.hashes as string[]).filter((h) => !db.assets[h]);
    case "read_text_file": {
      const f = pendingFile(a.path);
      if (!f) throw "File not available in browser preview";
      return f.text();
    }
    case "read_binary_file": {
      const f = pendingFile(a.path);
      if (!f) throw "File not available in browser preview";
      return f.arrayBuffer();
    }
    case "bible_install_json":
    case "bible_install": {
      const json = cmd === "bible_install" ? await pendingFile(a.path)!.text() : a.json;
      const p = JSON.parse(json);
      const pack: BiblePack = {
        id: p.id,
        name: p.name,
        abbreviation: p.abbreviation,
        language: p.language,
        version: p.version,
        rights: p.rights ?? {},
        structure: { books: p.books.map((b: any) => ({ id: b.id, name: b.name, verses: b.chapters.map((c: string[]) => c.length) })) },
        installedAt: now(),
      };
      db.bibles[p.id] = { pack, books: Object.fromEntries(p.books.map((b: any) => [b.id, b.chapters])) };
      persist();
      return pack;
    }
    case "bible_list":
      return Object.values(db.bibles).map((b) => b.pack);
    case "bible_remove":
      delete db.bibles[a.id];
      persist();
      return null;
    case "bible_passage": {
      const b = db.bibles[a.translation]?.books[a.book];
      const ch = b?.[a.chapter - 1] ?? [];
      const rows = [];
      for (let v = a.start; v <= a.end; v++) if (ch[v - 1]) rows.push({ book: a.book, chapter: a.chapter, verse: v, text: ch[v - 1] });
      if (rows.length !== a.end - a.start + 1) throw `${a.book} ${a.chapter}:${a.start}-${a.end} is not fully available`;
      return rows;
    }
    case "bible_search": {
      const out: { book: string; chapter: number; verse: number; text: string }[] = [];
      const books = db.bibles[a.translation]?.books ?? {};
      for (const [book, chs] of Object.entries(books))
        chs.forEach((vs, ci) => vs.forEach((t, vi) => fts(t, a.query) && out.push({ book, chapter: ci + 1, verse: vi + 1, text: t })));
      return out.slice(0, a.limit ?? 100);
    }
    case "backup_create":
      return "browser-preview.db";
    case "backup_list":
      return [];
    case "backup_restore":
      throw "Not available in browser preview";
    case "monitors_list":
      return [
        // Shaped like macOS reports a Retina laptop with a 1x projector to its right: x/y/width/height
        // overlap (each display's points times its own scale); bounds are the real arrangement.
        { key: "Built-in@0,0", index: 0, name: "Built-in Display", width: 2560, height: 1600, x: 0, y: 0, scaleFactor: 2, isPrimary: true, isControl: true, bounds: { x: 0, y: 0, width: 1280, height: 800 } },
        { key: "Projector@1280,0", index: 1, name: "Projector (simulated)", width: 1920, height: 1080, x: 1280, y: 0, scaleFactor: 1, isPrimary: false, isControl: false, bounds: { x: 1280, y: 0, width: 1920, height: 1080 } },
      ];
    case "output_open":
      live[a.role as "audience" | "confidence"] = { role: a.role, session: "mock", monitor: a.monitorKey, monitorName: "Simulated", ackRevision: live.revision, ackAt: now() };
      window.open(`${location.pathname}?role=${a.role}&session=mock`, a.role, "width=960,height=540");
      broadcast();
      return null;
    case "output_close":
      live[a.role as "audience" | "confidence"] = null;
      broadcast();
      return null;
    case "output_identify":
    case "output_ack":
      return null;
    /* ---------------- live ---------------- */
    case "live_state":
      return (({ recent: _r, ...s }) => s)(live);
    case "live_frame":
      return frame();
    case "live_preview":
      live.preview = a.target;
      live.previewRevision++;
      broadcast();
      return live.previewRevision;
    case "live_go": {
      if (live.recent.includes(a.commandId)) return live.revision;
      live.recent.push(a.commandId);
      live.take = (live.take ?? 0) + 1;
      live.transition = null;
      live.mode = "content";
      live.clearText = false;
      live.hideOverlays = false;
      if (!live.live || live.live.itemId !== a.target.itemId) {
        live.overlays = live.overlays.filter((o) => o.keepVisible || o.itemId === a.target.itemId);
        if (live.media.state !== "playing") {
          live.media.state = "playing";
          live.media.nonce++;
        }
      }
      if (a.transition && a.transition.durationMs > 0) {
        const id = crypto.randomUUID();
        queued = a.target;
        live.transition = { id, slide: a.transition.slide, durationMs: a.transition.durationMs, queuedTitle: a.target.title, revision: ++live.revision, held: false };
        setTimeout(() => {
          if (live.transition?.id === id && !live.transition.held) {
            live.transition = null;
            live.live = queued;
            live.revision++;
            broadcast();
          }
        }, a.transition.durationMs);
      } else {
        live.live = a.target;
        live.revision++;
      }
      broadcast();
      return live.revision;
    }
    case "live_step": {
      const l = live.live;
      if (!l || live.transition) return { moved: false, revision: live.revision };
      const n = l.index + a.delta;
      if (n < 0 || n >= l.slides.length) return { moved: false, revision: live.revision, boundary: n < 0 ? "start" : "end" };
      l.index = n;
      live.revision++;
      broadcast();
      return { moved: true, revision: live.revision };
    }
    case "live_goto":
      if (!live.live || live.live.itemId !== a.itemId) throw "That slide belongs to a different item; use Go Live";
      live.live.index = a.index;
      live.take = (live.take ?? 0) + 1;
      live.revision++;
      broadcast();
      return live.revision;
    case "live_mode":
      if (a.mode !== "content") live.transition = null;
      if (a.mode === "logo" && !live.logo) throw "No logo breaker is configured. Set one in Breakers.";
      live.mode = a.mode;
      live.revision++;
      broadcast();
      return live.revision;
    case "live_clear_text":
      live.clearText = a.on;
      live.revision++;
      broadcast();
      return live.revision;
    case "live_set_logo":
      live.logo = a.slide;
      broadcast();
      return null;
    case "live_transition":
      if (live.transition) {
        if (a.action === "skip") {
          live.live = queued;
          live.transition = null;
        } else {
          live.live = { itemId: `held-${now()}`, title: "Breaker", kind: "breaker", sourceRevision: 0, slides: [live.transition.slide], index: 0 };
          live.transition = null;
        }
        live.revision++;
        broadcast();
      }
      return live.revision;
    case "live_overlay": {
      const cue = a.cue;
      if (a.action === "hideAll") live.overlays = [];
      else if (a.action === "hide") live.overlays = live.overlays.filter((o) => o.id !== cue.id);
      else if (a.action === "reorder") live.overlays.sort((x, y) => cue.order.indexOf(x.id) - cue.order.indexOf(y.id));
      else {
        const i = live.overlays.findIndex((o) => o.id === cue.id);
        const c = { ...cue, nonce: a.action === "update" ? cue.nonce : (cue.nonce ?? 0) + 1 };
        if (i >= 0) live.overlays[i] = c;
        else {
          if (live.overlays.length >= 3) throw "Overlay capacity reached (3 layers). Hide one first.";
          live.overlays.push(c);
        }
        live.hideOverlays = false;
      }
      live.revision++;
      broadcast();
      return live.revision;
    }
    case "live_hide_overlays":
      live.hideOverlays = a.on;
      live.revision++;
      broadcast();
      return live.revision;
    case "live_media": {
      const m = live.media;
      if (a.action === "play") m.state = "playing";
      if (a.action === "pause") m.state = "paused";
      if (a.action === "stop") m.state = "stopped";
      if (a.action === "restart") {
        m.state = "playing";
        m.restartNonce++;
      }
      if (a.action === "volume") m.volume = a.value;
      if (a.action === "mute") m.muted = a.value != null ? a.value > 0.5 : !m.muted;
      m.nonce++;
      broadcast();
      return null;
    }
    case "live_countdown":
      live.countdownEnd = a.seconds != null ? now() + a.seconds * 1000 : null;
      broadcast();
      return null;
    case "live_stage_message":
      live.message = a.message || null;
      broadcast();
      return null;
    case "live_clear":
      live.live = null;
      live.transition = null;
      live.overlays = [];
      live.revision++;
      broadcast();
      return live.revision;
    case "docx_extract": {
      const f = pendingFile(a.path);
      if (!f) throw "File not available in browser preview";
      return mockDocx(new Uint8Array(await f.arrayBuffer()), !!a.keepEmpty);
    }
    /* ---------------- listening (scripted, for UI work in a browser) ---------------- */
    case "speech_models":
      return speechModels();
    case "speech_model_download":
      return mockSpeechDownload(a.id);
    case "speech_model_cancel":
      return null;
    case "speech_model_remove":
      speechInstalled.delete(a.id);
      return speechModels();
    case "speech_devices":
      return [
        { id: "mock-default", name: "Built-in Microphone", isDefault: true },
        { id: "mock-desk", name: "Sound desk (USB Audio CODEC)", isDefault: false },
      ];
    case "speech_status":
      return speechStatus;
    case "speech_start":
      return mockSpeechStart(a.model, a.device ?? null);
    case "speech_stop":
      mockSpeechStop();
      return null;
    case "mcp_status":
    case "mcp_set":
    case "mcp_new_token":
      return { enabled: false, running: false, port: 47821, url: "http://127.0.0.1:47821/mcp", token: "browser-preview", error: null, exe: "/Applications/Altar Studio.app/Contents/MacOS/altar-studio" };
    /* ---------------- Autopilot (needs the desktop app) ---------------- */
    case "autopilot_status":
    case "autopilot_pause":
    case "autopilot_restart":
      return mockAutopilot;
    case "autopilot_network":
      mockAutopilot = {
        ...mockAutopilot,
        remote: !!a.enabled,
        phase: a.enabled && (mockAutopilot.types.word !== "off" || mockAutopilot.types.songs !== "off") ? "waiting" : mockAutopilot.phase,
        network: a.enabled ? { listening: true, port: 47820, name: "Projection Mac", addresses: ["192.168.1.20"], discoverable: true, pairing: null, paired: [], message: null } : null,
      };
      return mockAutopilot;
    case "autopilot_pair_start":
      if (mockAutopilot.network) mockAutopilot = { ...mockAutopilot, network: { ...mockAutopilot.network, pairing: { code: "482913", expiresAt: Date.now() + 180_000 } } };
      return mockAutopilot;
    case "autopilot_pair_cancel":
      if (mockAutopilot.network) mockAutopilot = { ...mockAutopilot, network: { ...mockAutopilot.network, pairing: null } };
      return mockAutopilot;
    case "autopilot_unpair":
      return mockAutopilot;
    case "autopilot_set": {
      const on = a.types.word !== "off" || a.types.songs !== "off";
      mockAutopilot = {
        ...mockAutopilot,
        types: a.types,
        phase: !on ? "off" : mockAutopilot.remote ? "waiting" : "notInstalled",
        message: on && !mockAutopilot.remote ? "Autopilot needs the desktop app" : null,
      };
      mockAutoKinds();
      return mockAutopilot;
    }
    case "autopilot_show":
      return null;
    case "autopilot_allow":
      mockAutopilot = { ...mockAutopilot, track: { ...mockAutopilot.track, [a.kind]: { ...mockAutopilot.track[a.kind], allowed: !!a.allowed } } };
      mockAutoKinds();
      return mockAutopilot;
    case "autopilot_track_reset":
      mockAutopilot = { ...mockAutopilot, track: { ...mockAutopilot.track, [a.kind]: { ...mockAutopilot.track[a.kind], earned: false, outcomes: 0, right: 0 } } };
      mockAutoKinds();
      return mockAutopilot;
    /* ---------------- camera decoder (needs the desktop app) ---------------- */
    case "companion_state":
    case "companion_pair_start":
      return { service: "missing", error: "The camera decoder runs in the desktop app.", addresses: [], requests: [], devices: [] };
    case "decoder_sources":
      return [];
    case "companion_pair_cancel":
    case "companion_tally":
    case "companion_configure":
    case "decoder_close":
      return null;
    case "decoder_play":
      throw "The camera decoder runs in the desktop app";
    case "theme_kit_inspect":
      return (await mockReadKit(a.path)).inspect;
    case "theme_kit_lower_thirds": {
      const { zip } = await mockReadKit(a.path);
      const f = zip.file("lowerthirds.altarlt");
      if (!f) throw "This theme kit has no lower-third pack";
      return (await f.async("uint8array")).buffer;
    }
    case "theme_kit_import": {
      const { zip, inspect } = await mockReadKit(a.path);
      const list = JSON.parse((await zip.file("assets.json")?.async("string")) ?? "[]") as { hash: string; name: string; ext: string }[];
      for (const x of list) {
        const f = zip.file(`assets/${x.hash}.${x.ext}`);
        if (f) await mockImportBytes(x.name, await f.async("uint8array"));
      }
      // As the desktop does: each photo keeps its credit, for Export kit.
      for (const c of inspect.credits as { hash?: string }[]) if (c.hash && db.assets[c.hash]) db.assets[c.hash].meta = { ...db.assets[c.hash].meta, credit: c } as never;
      let added = 0;
      let updated = 0;
      for (const r of inspect.resources as Resource[]) {
        const ex = db.resources[r.id];
        if (ex) updated++;
        else added++;
        db.resources[r.id] = { ...{ subtitle: "", searchText: "" }, ...r, archived: false, revision: (ex?.revision ?? 0) + 1, createdAt: ex?.createdAt ?? now(), updatedAt: now() };
      }
      const sampleFile = zip.file("sample/service.json");
      const sampleId = sampleFile ? `kit:${inspect.manifest.id}:sample` : null;
      const sampleAdded = !!sampleId && !db.services[sampleId];
      if (sampleId && sampleAdded) {
        const sv = JSON.parse(await sampleFile!.async("string"));
        db.services[sampleId] = { id: sampleId, name: inspect.sample, serviceDate: sv.serviceDate, notes: sv.notes ?? "", data: sv.data, revision: 1, createdAt: now(), updatedAt: now() };
      }
      persist();
      return { ...inspect, added, updated, sampleServiceId: sampleId, sampleAdded };
    }
    case "theme_kit_unstage":
      return null;
    case "theme_kit_export":
      return mockExportKit(a.path, a.kit);
    case "speech_model_install":
    case "package_export":
    case "package_inspect":
    case "package_import":
    case "pptx_import":
      throw "This action needs the desktop app";
  }
  throw `Unknown command ${cmd}`;
}

/** Autopilot in a browser preview: never installed, but the switches and network screens work. */
let mockAutopilot: any = {
  phase: "off",
  types: { word: "off", songs: "off" },
  paused: false,
  message: null,
  peer: null,
  listening: null,
  downloadUrl: "",
  remote: false,
  network: null,
  // A computer where hymns have earned Auto and songs are on their way (Phase 4).
  track: {
    hymns: { earned: true, allowed: false, outcomes: 42, right: 40, need: 30 },
    songs: { earned: false, allowed: false, outcomes: 12, right: 11, need: 30 },
    word: { earned: false, allowed: false, outcomes: 0, right: 0, need: 30 },
  },
  auto: { hymns: false, songs: false, word: false },
};

function mockAutoKinds() {
  const t = mockAutopilot.track;
  const may = (k: "hymns" | "songs" | "word", mode: string) => mode === "auto" && (t[k].earned || t[k].allowed);
  mockAutopilot = { ...mockAutopilot, auto: { hymns: may("hymns", mockAutopilot.types.songs), songs: may("songs", mockAutopilot.types.songs), word: may("word", mockAutopilot.types.word) } };
}

/** Browser-preview stand-in for the Rust DOCX reader (text, headings, lists, blank paragraphs). */
async function mockDocx(bytes: Uint8Array, keepEmpty: boolean) {
  const { default: JSZip } = await import("jszip");
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw "This file has no Word document body (word/document.xml)";
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const out: { kind: string; level: number; text: string; locator: string; style?: string }[] = [];
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  for (const p of Array.from(body?.children ?? [])) {
    if (p.localName !== "p") continue;
    let text = "";
    const walk = (n: Element) => {
      for (const c of Array.from(n.children)) {
        if (c.localName === "del" || c.localName === "pPr" || c.localName === "Fallback") continue;
        if (c.localName === "t") text += c.textContent ?? "";
        else if (c.localName === "br" || c.localName === "cr") text += "\n";
        else if (c.localName === "tab") text += "\t";
        else walk(c);
      }
    };
    walk(p);
    text = text.trim();
    const style = p.getElementsByTagNameNS(W, "pStyle")[0]?.getAttributeNS(W, "val") ?? undefined;
    const s = (style ?? "").replace(/\s/g, "").toLowerCase();
    const heading = s === "title" ? 1 : /^heading[1-9]$/.test(s) ? Number(s.slice(7)) : 0;
    const locator = `p${out.length + 1}`;
    if (!text) {
      if (keepEmpty) out.push({ kind: "empty", level: 0, text: "", locator });
      continue;
    }
    if (heading) out.push({ kind: "heading", level: heading, text, locator, style });
    else if (p.getElementsByTagNameNS(W, "numPr").length) out.push({ kind: "list", level: 1, text, locator, style });
    else out.push({ kind: "paragraph", level: 0, text, locator, style });
  }
  return out;
}

/* ---------------- Listening ---------------- */
const SPEECH_MODELS = [
  { id: "moonshine-base-en", name: "Standard · English", description: "Moonshine Base. Good accuracy and fast on most computers.", downloadMb: 106 },
  { id: "parakeet-tdt-0.6b-v2-en", name: "Accurate · English", description: "NVIDIA Parakeet TDT 0.6B. Best with accents and fast speech; needs a recent computer.", downloadMb: 460 },
  { id: "moonshine-tiny-en", name: "Light · English", description: "Moonshine Tiny. For older computers; makes more mistakes.", downloadMb: 28 },
];
const speechInstalled = new Set(["moonshine-base-en"]);
let speechStatus: { session: number; state: string; model?: string | null; device?: string | null; input?: string | null; message?: string | null } = { session: 0, state: "off" };
let speechTimers: ReturnType<typeof setTimeout>[] = [];
const speechModels = () => SPEECH_MODELS.map((m) => ({ ...m, installed: speechInstalled.has(m.id), url: `https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/${m.id}.tar.bz2` }));

/** What a preacher might say, as the model writes it. */
const SERMON = [
  "Good morning, church. It's good to be in the house of the Lord.",
  "Please turn with me to John chapter 3, verse 16.",
  "For God so loved the world that he gave his only begotten son.",
  "Now look at verse 17.",
  "And then over in 1 Corinthians 13, verses 4 to 7, love is patient, love is kind.",
  "Romans 8:28 says all things work together for good to them that love God.",
  "Let's stand and read the 23rd Psalm together.",
];

async function mockSpeechDownload(id: string) {
  for (let i = 1; i <= 10; i++) {
    await new Promise((r) => setTimeout(r, 150));
    emit("speech:download", { id, received: i * 10_000_000, total: 100_000_000 });
  }
  speechInstalled.add(id);
  return speechModels();
}

function mockSpeechStop() {
  speechTimers.forEach(clearTimeout);
  speechTimers = [];
  speechStatus = { ...speechStatus, state: "off" };
  emit("speech:status", structuredClone(speechStatus));
}

function mockSpeechStart(model: string, device: string | null) {
  if (!speechInstalled.has(model)) throw "Download the speech model first";
  speechTimers.forEach(clearTimeout);
  speechTimers = [];
  const session = speechStatus.session + 1;
  speechStatus = { session, state: "loading", model, device, message: null };
  const at = (ms: number, fn: () => void) => speechTimers.push(setTimeout(fn, ms));
  at(600, () => {
    speechStatus = { ...speechStatus, state: "listening", input: device === "mock-desk" ? "Sound desk (USB Audio CODEC)" : "Built-in Microphone" };
    emit("speech:status", structuredClone(speechStatus));
  });
  // The "sound desk" input is muted: zeros only, as when microphone access is denied.
  if (device === "mock-desk") {
    for (let ms = 700; ms < 120_000; ms += 100) at(ms, () => emit("speech:level", { session, level: 0, silent: ms >= 3700 }));
    return structuredClone(speechStatus);
  }
  let t = 1200;
  SERMON.forEach((line, i) => {
    const words = line.split(" ");
    const utterance = i + 1;
    words.forEach((_, w) => {
      at(t, () => {
        emit("speech:level", { session, level: 0.45 + Math.random() * 0.35, silent: false });
        if (w % 3 === 2) emit("speech:transcript", { session, utterance, text: words.slice(0, w + 1).join(" "), final: false });
      });
      t += 280;
    });
    at(t, () => emit("speech:transcript", { session, utterance, text: line, final: true }));
    for (let p = 0; p < 4; p++) at(t + p * 300, () => emit("speech:level", { session, level: 0.05 + Math.random() * 0.05, silent: false }));
    t += 1300;
  });
  return structuredClone(speechStatus);
}
