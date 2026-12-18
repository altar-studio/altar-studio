/* Brings videos back after WebView2's GPU process crashes.
 *
 * A crash ends every video on the page with a decode error. WebView2 starts a new GPU process within
 * a second or so, but the videos stay on their last picture: play() does nothing for a video that has
 * failed, it has to be loaded again. Media events do not bubble, so one capturing listener on the
 * document covers every video in the window. Cameras (srcObject) have no file to load again. */

/** Waits before each try. A video that keeps failing is damaged, not interrupted, so tries run out. */
const RETRY_MS = [300, 1000, 2000, 4000, 8000];
/** Without an error for this long, the next one is a new problem with a full set of tries. */
const STABLE_MS = 30_000;
const MEDIA_ERR_DECODE = 3;

interface Progress {
  /** Whether the app wants it playing. `paused` cannot tell: a failing video also pauses itself. */
  playing: boolean;
  tries: number;
  failedAt: number;
  /** Where to continue from; kept across tries that fail before the video has loaded. */
  time: number;
  /** A try is waiting to run or to load. */
  pending: boolean;
}

export function createVideoRecovery() {
  const videos = new WeakMap<HTMLVideoElement, Progress>();
  const progress = (v: HTMLVideoElement) => {
    let p = videos.get(v);
    if (!p) videos.set(v, (p = { playing: false, tries: 0, failedAt: 0, time: 0, pending: false }));
    return p;
  };

  return {
    onPlay: (v: HTMLVideoElement) => {
      progress(v).playing = true;
    },
    onPause: (v: HTMLVideoElement) => {
      if (!v.error) progress(v).playing = false;
    },
    onError: (v: HTMLVideoElement) => {
      const p = progress(v);
      const src = v.currentSrc;
      // Other errors (missing file, unsupported format) only count while bringing a video back.
      if (v.srcObject || !src || (v.error?.code !== MEDIA_ERR_DECODE && !p.pending)) return;
      const now = Date.now();
      if (now - p.failedAt > STABLE_MS) p.tries = 0;
      p.failedAt = now;
      if (!p.pending) p.time = v.currentTime;
      if (p.tries >= RETRY_MS.length) {
        p.pending = false;
        console.error("Video could not be brought back:", v.error?.message);
        return;
      }
      p.pending = true;
      console.warn(`Video failed, loading it again (try ${p.tries + 1}):`, v.error?.message);
      setTimeout(() => {
        // Gone from the page, showing another file, or already loaded again by the app.
        if (!v.isConnected || v.currentSrc !== src || !v.error) {
          p.pending = false;
          return;
        }
        const { playing } = p;
        v.addEventListener(
          "loadedmetadata",
          () => {
            p.pending = false;
            if (v.currentSrc === src && p.time > 0) v.currentTime = p.time;
          },
          { once: true },
        );
        v.load();
        // pause() also stops autoplay from starting a video that was paused.
        if (playing) v.play().catch(() => {});
        else v.pause();
      }, RETRY_MS[p.tries++]);
    },
  };
}

/** Watch every video in this window. Call once, before the first render. */
export function installVideoRecovery() {
  const recovery = createVideoRecovery();
  const on = (type: string, handle: (v: HTMLVideoElement) => void) =>
    document.addEventListener(type, (e) => e.target instanceof HTMLVideoElement && handle(e.target), true);
  on("play", recovery.onPlay);
  on("pause", recovery.onPause);
  on("error", recovery.onError);
}
