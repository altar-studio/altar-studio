/* Camera warm-up. A camera takes one to several seconds to start (longer on Windows and with USB or
 * phone cameras), so the windows that show Live keep every camera the open service uses running:
 * switching to a camera item is then instant. The control window works out the list and tells the
 * output windows. Output windows may only listen (capabilities/output.json), so the control window
 * sends the list again when an output window opens, and every few seconds in case one missed it.
 * Sessions are shared with CameraView through camera.ts, so a warm camera is never opened twice in
 * one window. Phones and network cameras stay warm the same way, through the decoder service. */
import { emitEvent, listen } from "@/lib/api";
import type { FeedData } from "@/lib/types";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { acquireCamera, hasCamera, keyFor, releaseCamera } from "./camera";

const WARM = "camera:warm";
/** How often the control window repeats the list (holding is idempotent, so this is cheap). */
const RESEND_MS = 5000;

/* ---------------- holding sessions (any window) ---------------- */

const held = new Set<string>();

/** Keep exactly these cameras open in this window. */
export function holdCameras(feeds: FeedData[]) {
  const want = new Map<string, FeedData>();
  for (const f of feeds) want.set(keyFor(f), f);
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
  return [...ids].map((id) => ws.feeds[id]?.data).filter((f): f is FeedData => !!f);
}

/** Control window: keep the service's cameras warm here and in every output window.
 *  `subscribeOutputs` calls back when an output window opens or closes. */
export function installCameraWarmup(subscribeOutputs?: (cb: () => void) => () => void): () => void {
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
  const send = () => void emitEvent(WARM, feeds).catch(() => {});
  // A new output window registers its listener as it starts: send shortly after it appears.
  let pending: ReturnType<typeof setTimeout> | undefined;
  const unOutputs = subscribeOutputs?.(() => {
    clearTimeout(pending);
    pending = setTimeout(send, 500);
  });
  const timer = setInterval(() => feeds.length && send(), RESEND_MS);
  return () => {
    clearTimeout(pending);
    clearInterval(timer);
    unOutputs?.();
    unService();
    unWorkspace();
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
  });
  return () => {
    alive = false;
    un?.();
    holdCameras([]);
  };
}
