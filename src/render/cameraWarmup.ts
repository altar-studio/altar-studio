/* Camera warm-up. A camera takes one to several seconds to start (longer on Windows and with USB or
 * phone cameras), so the windows that show Live keep every camera the open service uses running:
 * switching to a camera item is then instant. The control window works out the list and tells the
 * output windows; a new output window asks for it. Sessions are shared with CameraView through
 * camera.ts, so a warm camera is never opened twice in one window. */
import { emitEvent, listen } from "@/lib/api";
import type { FeedData } from "@/lib/types";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { acquireCamera, hasCamera, keyFor, releaseCamera } from "./camera";

const WARM = "camera:warm";
const ASK = "camera:warm-ask";

/* ---------------- holding sessions (any window) ---------------- */

const held = new Set<string>();

/** Keep exactly these cameras open in this window. */
export function holdCameras(feeds: FeedData[]) {
  const want = new Map<string, FeedData>();
  for (const f of feeds) if (f.type === "local") want.set(keyFor(f), f);
  for (const key of [...held]) {
    if (want.has(key) && hasCamera(key)) continue;
    held.delete(key);
    releaseCamera(key);
  }
  for (const [key, f] of want) {
    if (held.has(key)) continue;
    const acq = acquireCamera(f);
    if (!acq) continue;
    held.add(acq.key);
    // A camera that could not start is dropped, so the next list tries it again.
    acq.session.stream.catch(() => held.delete(acq.key));
  }
}

/* ---------------- the list (control window) ---------------- */

/** Every value under `name` keys anywhere in `value`. */
function collect(value: unknown, name: string, out: Set<string>, depth = 0) {
  if (!value || typeof value !== "object" || depth > 12) return;
  if (Array.isArray(value)) {
    for (const v of value) collect(v, name, out, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === name && typeof v === "string" && v) out.add(v);
    else collect(v, name, out, depth + 1);
  }
}

/** The cameras the open service can put on screen: in its items, their themes and breakers, and
 *  the default themes. */
export function serviceFeeds(): FeedData[] {
  const svc = useService.getState().current;
  const ws = useWorkspace.getState();
  if (!svc) return [];
  const sources: unknown[] = [svc.data];
  const themes = new Set<string>(Object.values(ws.settings.defaultThemes ?? {}).filter((t): t is string => !!t));
  collect(svc.data, "themeId", themes);
  for (const id of themes) sources.push(ws.themes[id]?.data);
  const breakers = new Set<string>();
  collect(svc.data, "breakerId", breakers);
  for (const id of breakers) sources.push(ws.breakers[id]?.data);
  const ids = new Set<string>();
  for (const s of sources) collect(s, "feedId", ids);
  return [...ids].map((id) => ws.feeds[id]?.data).filter((f): f is FeedData => !!f && f.type === "local");
}

/** Control window: keep the service's cameras warm here and in every output window. */
export function installCameraWarmup(): () => void {
  let last = "";
  let feeds: FeedData[] = [];
  const update = () => {
    feeds = serviceFeeds();
    const sig = feeds.map(keyFor).sort().join("\n");
    if (sig === last) return;
    last = sig;
    holdCameras(feeds);
    void emitEvent(WARM, feeds).catch(() => {});
  };
  update();
  const unService = useService.subscribe((s, p) => s.current !== p.current && update());
  const unWorkspace = useWorkspace.subscribe((s, p) => s.renderVersion !== p.renderVersion && update());
  let unAsk: (() => void) | undefined;
  let alive = true;
  void listen<null>(ASK, () => void emitEvent(WARM, feeds).catch(() => {})).then((u) => (alive ? (unAsk = u) : u()));
  return () => {
    alive = false;
    unService();
    unWorkspace();
    unAsk?.();
    holdCameras([]);
  };
}

/** Output window: hold the cameras the control window lists. */
export function receiveCameraWarmup(): () => void {
  let un: (() => void) | undefined;
  let alive = true;
  void listen<FeedData[]>(WARM, (feeds) => holdCameras(feeds ?? [])).then((u) => {
    if (!alive) return u();
    un = u;
    void emitEvent(ASK, null).catch(() => {});
  });
  return () => {
    alive = false;
    un?.();
    holdCameras([]);
  };
}
