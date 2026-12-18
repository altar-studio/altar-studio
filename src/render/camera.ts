/* Shared camera capture sessions (FEED03: share capture sessions across views; updating text must
 * never reconnect the live camera). Local cameras use the media-device capture adapter; phones
 * (Altar Companion) and RTSP network cameras come from the camera decoder service over WebRTC on
 * this computer, decoded here in hardware. */
import { api, type DecoderSource, type DecoderSourceStatus, listen } from "@/lib/api";
import { isOutputWindow } from "@/lib/role";
import type { FeedData } from "@/lib/types";

export type CameraStatus = "connecting" | "live" | "offline" | "denied";

interface Session {
  stream: Promise<MediaStream>;
  /** The stream once it is running, so a new view can attach it at once. A remote source gets a
   *  new stream when it reconnects; views re-attach it when the status turns live. */
  live?: MediaStream;
  refs: number;
  status: CameraStatus;
  listeners: Set<(s: CameraStatus) => void>;
  /** Stops the session (remote sources close their connection to the decoder). */
  dispose?: () => void;
}

const sessions = new Map<string, Session>();

export function keyFor(feed: FeedData) {
  return `${feed.type}:${feed.deviceId ?? feed.url ?? ""}:${feed.width ?? ""}x${feed.height ?? ""}@${feed.frameRate ?? ""}`;
}

function setStatus(s: Session, st: CameraStatus) {
  if (s.status === st) return;
  s.status = st;
  s.listeners.forEach((l) => l(st));
}

function constraints(feed: FeedData, deviceId?: string): MediaStreamConstraints {
  return {
    audio: false, // camera inputs are video-only in the MVP to avoid room-audio feedback
    video: {
      deviceId: deviceId ? { exact: deviceId } : undefined,
      width: feed.width ? { ideal: feed.width } : { ideal: 1920 },
      height: feed.height ? { ideal: feed.height } : { ideal: 1080 },
      frameRate: feed.frameRate ? { ideal: feed.frameRate } : undefined,
    },
  };
}

/** Device IDs can change (reinstalled drivers, virtual cameras such as Iriun Webcam, another
 * computer): if the saved ID is gone, fall back to a device with the same name. */
async function openCamera(feed: FeedData): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getUserMedia(constraints(feed, feed.deviceId));
  } catch (e) {
    const name = (e as { name?: string })?.name;
    if (!feed.deviceLabel || (name !== "OverconstrainedError" && name !== "NotFoundError" && name !== "NotReadableError")) throw e;
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
    const match = devices.find((d) => d.label === feed.deviceLabel) ?? devices.find((d) => d.label.toLowerCase().startsWith(feed.deviceLabel!.toLowerCase().replace(/\s*\(.*\)$/, "")));
    if (!match || match.deviceId === feed.deviceId) throw e;
    return navigator.mediaDevices.getUserMedia(constraints(feed, match.deviceId));
  }
}

export function isIriun(label?: string) {
  return !!label && /iriun/i.test(label);
}

/** The decoder source for a phone or network feed, or null if the feed is incomplete. */
export function decoderSource(feed: FeedData): DecoderSource | null {
  if (feed.type === "phone") return feed.deviceId ? { kind: "phone", device_id: feed.deviceId } : null;
  if (feed.type === "ip") return feed.url && /^rtsp:\/\//i.test(feed.url) ? { kind: "rtsp", url: feed.url } : null;
  return null;
}

function sourceKey(src: DecoderSource) {
  return src.kind === "phone" ? `phone:${src.device_id}` : `rtsp:${src.url}`;
}

/* ---------------- decoder source status (one listener per window) ---------------- */

const sourceWatchers = new Map<string, Set<(s: DecoderSourceStatus) => void>>();
let sourceListening = false;
function watchSource(key: string, cb: (s: DecoderSourceStatus) => void): () => void {
  if (!sourceListening) {
    sourceListening = true;
    void listen<DecoderSourceStatus>("decoder:source", (s) => sourceWatchers.get(s.key)?.forEach((f) => f(s)));
  }
  let set = sourceWatchers.get(key);
  if (!set) sourceWatchers.set(key, (set = new Set()));
  set.add(cb);
  return () => {
    set!.delete(cb);
    if (!set!.size) sourceWatchers.delete(key);
  };
}

/** A phone or RTSP camera through the decoder service. Reconnects on its own while in use. */
function openRemote(src: DecoderSource, session: Session) {
  let closed = false;
  let pc: RTCPeerConnection | null = null;
  let sessionId: string | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let noFrames: ReturnType<typeof setTimeout> | undefined;
  let first: ((s: MediaStream) => void) | null = null;
  let failFirst: ((e: unknown) => void) | null = null;
  session.stream = new Promise<MediaStream>((res, rej) => {
    first = res;
    failFirst = rej;
  });
  session.stream.catch(() => {});

  const teardown = () => {
    clearTimeout(noFrames);
    if (pc) {
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
      pc = null;
    }
    if (sessionId) void api.decoderClose(sessionId).catch(() => {});
    sessionId = null;
  };
  const reconnect = (delay: number) => {
    teardown();
    if (closed) return;
    clearTimeout(retry);
    retry = setTimeout(() => void connect(), delay);
  };
  const markLive = (stream: MediaStream) => {
    clearTimeout(noFrames);
    session.live = stream;
    setStatus(session, "live");
    first?.(stream);
    first = null;
  };

  const connect = async () => {
    if (closed) return;
    const conn = new RTCPeerConnection({ iceServers: [], bundlePolicy: "max-bundle" });
    pc = conn;
    conn.addTransceiver("video", { direction: "recvonly" });
    conn.ontrack = (e) => {
      const stream = new MediaStream([e.track]);
      // A track unmutes when frames arrive; a phone that is not sending yet stays muted.
      if (!e.track.muted) markLive(stream);
      e.track.onunmute = () => conn === pc && markLive(stream);
    };
    conn.onconnectionstatechange = () => {
      if (conn !== pc) return;
      const st = conn.connectionState;
      if (st === "connected") {
        clearTimeout(noFrames);
        noFrames = setTimeout(() => session.status !== "live" && setStatus(session, "offline"), 5000);
      } else if (st === "failed" || st === "closed") {
        setStatus(session, "offline");
        reconnect(2000);
      } else if (st === "disconnected") {
        // Often recovers by itself; if not, start over.
        setTimeout(() => conn === pc && conn.connectionState === "disconnected" && reconnect(0), 3000);
      }
    };
    try {
      const offer = await conn.createOffer();
      await conn.setLocalDescription(offer);
      const r = await api.decoderPlay(src, { type: "offer", sdp: offer.sdp });
      if (conn !== pc) {
        void api.decoderClose(r.sessionId).catch(() => {});
        return;
      }
      sessionId = r.sessionId;
      await conn.setRemoteDescription(r.answer);
    } catch (e) {
      if (conn !== pc) return;
      setStatus(session, "offline");
      failFirst?.(e);
      failFirst = null;
      first = null;
      // Keep a fresh promise for later views; status listeners carry the recovery.
      session.stream = new Promise<MediaStream>((res, rej) => {
        first = res;
        failFirst = rej;
      });
      session.stream.catch(() => {});
      reconnect(3000);
    }
  };

  const unwatch = watchSource(sourceKey(src), (s) => {
    if (s.state === "offline" || s.state === "error") setStatus(session, "offline");
  });
  session.dispose = () => {
    closed = true;
    clearTimeout(retry);
    unwatch();
    teardown();
  };
  void connect();
}

export function acquireCamera(feed: FeedData): { key: string; session: Session } | null {
  const remote = decoderSource(feed);
  if (feed.type !== "local" && !remote) return null;
  if (feed.type === "local" && !navigator.mediaDevices?.getUserMedia) return null;
  if (remote && typeof RTCPeerConnection === "undefined") return null;
  const key = keyFor(feed);
  let s = sessions.get(key);
  if (!s) {
    const session: Session = { refs: 0, status: "connecting", listeners: new Set(), stream: null as unknown as Promise<MediaStream> };
    if (remote) {
      openRemote(remote, session);
    } else {
      session.stream = openCamera(feed)
        .then((stream) => {
          session.live = stream;
          setStatus(session, "live");
          stream.getVideoTracks().forEach((t) =>
            t.addEventListener("ended", () => {
              setStatus(session, "offline");
              sessions.delete(key);
            }),
          );
          return stream;
        })
        .catch((e) => {
          setStatus(session, e?.name === "NotAllowedError" ? "denied" : "offline");
          sessions.delete(key);
          throw e;
        });
    }
    sessions.set(key, session);
    s = session;
  }
  s.refs++;
  return { key, session: s };
}

export function releaseCamera(key: string) {
  const s = sessions.get(key);
  if (!s) return;
  s.refs--;
  if (s.refs <= 0) {
    // Keep the session briefly so switching views does not reconnect the camera.
    setTimeout(() => {
      const cur = sessions.get(key);
      if (cur && cur.refs <= 0) {
        if (cur.dispose) cur.dispose();
        else cur.stream.then((st) => st.getTracks().forEach((t) => t.stop())).catch(() => {});
        sessions.delete(key);
      }
    }, 4000);
  }
}

/** Whether a capture session for this key is open (or opening). */
export function hasCamera(key: string) {
  return sessions.has(key);
}

export async function listCameras(): Promise<MediaDeviceInfo[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  let devices = await navigator.mediaDevices.enumerateDevices();
  if (devices.some((d) => d.kind === "videoinput" && !d.label)) {
    // Labels are only exposed after permission is granted once.
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      s.getTracks().forEach((t) => t.stop());
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch {
      /* permission denied — show unlabeled devices */
    }
  }
  return devices.filter((d) => d.kind === "videoinput");
}

/* ---------------- tally for Altar Companion phones (control window) ---------------- */

/* The Live monitor renders in "live" mode and Preview in "preview" mode, so the control window
 * knows which phones are on air from the camera views it shows. The phone lights red or green. */
const tallyViews = new Map<string, { live: number; preview: number }>();
const tallySent = new Map<string, string>();
let tallyTimer: ReturnType<typeof setTimeout> | undefined;

function flushTally() {
  tallyTimer = undefined;
  const ids = new Set([...tallyViews.keys(), ...tallySent.keys()]);
  for (const id of ids) {
    const v = tallyViews.get(id);
    const state = v?.live ? "live" : v?.preview ? "preview" : "off";
    if (tallySent.get(id) === state) continue;
    tallySent.set(id, state);
    void api.companionTally(id, state).catch(() => {});
  }
}

/** Count a phone camera view toward the tally while it is shown. Returns the release. */
export function markTally(feed: FeedData | undefined, mode: "live" | "preview" | string): () => void {
  if (isOutputWindow || feed?.type !== "phone" || !feed.deviceId || (mode !== "live" && mode !== "preview")) return () => {};
  const id = feed.deviceId;
  const field = mode as "live" | "preview";
  const v = tallyViews.get(id) ?? { live: 0, preview: 0 };
  v[field]++;
  tallyViews.set(id, v);
  // Debounced: a slide change unmounts and remounts views in the same tick.
  clearTimeout(tallyTimer);
  tallyTimer = setTimeout(flushTally, 150);
  return () => {
    const cur = tallyViews.get(id);
    if (cur) {
      cur[field]--;
      if (!cur.live && !cur.preview) tallyViews.delete(id);
    }
    clearTimeout(tallyTimer);
    tallyTimer = setTimeout(flushTally, 150);
  };
}
