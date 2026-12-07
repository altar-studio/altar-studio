/* Shared camera capture sessions (FEED03: share capture sessions across views; updating text must
 * never reconnect the live camera). Local cameras use the media-device capture adapter. */
import type { FeedData } from "@/lib/types";

interface Session {
  stream: Promise<MediaStream>;
  /** The stream once it is running, so a new view can attach it at once. */
  live?: MediaStream;
  refs: number;
  status: "connecting" | "live" | "offline" | "denied";
  listeners: Set<(s: Session["status"]) => void>;
}

const sessions = new Map<string, Session>();

export function keyFor(feed: FeedData) {
  return `${feed.type}:${feed.deviceId ?? feed.url ?? ""}:${feed.width ?? ""}x${feed.height ?? ""}@${feed.frameRate ?? ""}`;
}

function setStatus(s: Session, st: Session["status"]) {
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

export function acquireCamera(feed: FeedData): { key: string; session: Session } | null {
  if (feed.type !== "local") return null; // RTSP / phone sources need the native decoder adapter
  if (!navigator.mediaDevices?.getUserMedia) return null;
  const key = keyFor(feed);
  let s = sessions.get(key);
  if (!s) {
    const session: Session = { refs: 0, status: "connecting", listeners: new Set(), stream: null as unknown as Promise<MediaStream> };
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
        cur.stream.then((st) => st.getTracks().forEach((t) => t.stop())).catch(() => {});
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
