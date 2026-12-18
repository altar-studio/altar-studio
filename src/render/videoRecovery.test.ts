import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVideoRecovery } from "./videoRecovery";

/** Just enough of a <video> to follow what recovery does to it. */
class FakeVideo extends EventTarget {
  error: { code: number; message: string } | null = null;
  currentSrc = "http://asset.localhost/loop.mp4";
  srcObject: unknown = null;
  currentTime = 0;
  isConnected = true;
  load = vi.fn(() => {
    this.error = null;
    this.currentTime = 0;
  });
  play = vi.fn(async () => {});
  pause = vi.fn();
  fail(code = 3) {
    this.error = { code, message: "PIPELINE_ERROR_DISCONNECTED" };
  }
}

describe("video recovery after a GPU crash", () => {
  let r: ReturnType<typeof createVideoRecovery>;
  let fake: FakeVideo;
  let v: HTMLVideoElement;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    r = createVideoRecovery();
    fake = new FakeVideo();
    v = fake as unknown as HTMLVideoElement;
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  const crash = (code?: number) => {
    fake.fail(code);
    r.onPause(v); // the browser pauses a failing video itself
    r.onError(v);
  };

  it("loads a playing video again and continues where it was", () => {
    r.onPlay(v);
    fake.currentTime = 12.5;
    crash();
    vi.advanceTimersByTime(300);
    expect(fake.load).toHaveBeenCalledTimes(1);
    expect(fake.play).toHaveBeenCalledTimes(1);
    fake.dispatchEvent(new Event("loadedmetadata"));
    expect(fake.currentTime).toBe(12.5);
  });

  it("keeps a paused video paused", () => {
    r.onPlay(v);
    r.onPause(v);
    crash();
    vi.advanceTimersByTime(300);
    expect(fake.load).toHaveBeenCalledTimes(1);
    expect(fake.play).not.toHaveBeenCalled();
    expect(fake.pause).toHaveBeenCalled();
  });

  it("keeps the position when a try fails before loading", () => {
    r.onPlay(v);
    fake.currentTime = 8;
    crash();
    vi.advanceTimersByTime(300);
    crash(4); // the GPU process is not back yet
    vi.advanceTimersByTime(1000);
    expect(fake.load).toHaveBeenCalledTimes(2);
    fake.dispatchEvent(new Event("loadedmetadata"));
    expect(fake.currentTime).toBe(8);
  });

  it("gives up on a damaged video, but not on one that fails again much later", () => {
    r.onPlay(v);
    for (let i = 0; i < 8; i++) {
      crash();
      vi.advanceTimersByTime(8000);
    }
    expect(fake.load).toHaveBeenCalledTimes(5);
    vi.advanceTimersByTime(31_000);
    crash();
    vi.advanceTimersByTime(300);
    expect(fake.load).toHaveBeenCalledTimes(6);
  });

  it("leaves unsupported files, cameras and replaced videos alone", () => {
    crash(4);
    vi.advanceTimersByTime(10_000);
    fake.srcObject = {};
    crash();
    vi.advanceTimersByTime(10_000);
    fake.srcObject = null;
    crash();
    fake.currentSrc = "http://asset.localhost/other.mp4";
    vi.advanceTimersByTime(10_000);
    expect(fake.load).not.toHaveBeenCalled();
  });
});
