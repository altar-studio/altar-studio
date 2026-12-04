import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toast = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { fail, playAlert, useAlertSounds, warn, warnEmpty } from "./alerts";

/** Counts the tones started through a fake Web Audio context. */
let started = 0;
class FakeAudioContext {
  state = "running";
  currentTime = 0;
  destination = {};
  createOscillator() {
    return { type: "", frequency: { value: 0 }, connect: (n: unknown) => n, start: () => void started++, stop: () => {} };
  }
  createGain() {
    const node = { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: (n: unknown) => n };
    return node;
  }
  resume() {
    return Promise.resolve();
  }
}

beforeEach(() => {
  started = 0;
  toast.warning.mockClear();
  toast.error.mockClear();
  vi.stubGlobal("AudioContext", FakeAudioContext);
  useAlertSounds.setState({ on: true });
});
afterEach(() => vi.unstubAllGlobals());

describe("warnEmpty", () => {
  it("names the empty field, shows at the top and plays the warning", () => {
    warnEmpty("Title", { description: "Give the presentation a title, then save again." });
    expect(toast.warning).toHaveBeenCalledWith("Title is empty", { description: "Give the presentation a title, then save again.", position: "top-center" });
    expect(started).toBe(2);
  });

  it("stays silent when alert sounds are off, but still shows the toast", () => {
    useAlertSounds.setState({ on: false });
    warnEmpty("Name");
    expect(toast.warning).toHaveBeenCalledTimes(1);
    expect(started).toBe(0);
  });
});

describe("fail and warn", () => {
  it("shows errors at the top with the error sound", () => {
    fail("Could not save", { description: "disk full" });
    expect(toast.error).toHaveBeenCalledWith("Could not save", { position: "top-center", description: "disk full" });
    expect(started).toBe(3);
  });

  it("warns without passing the focus id on to the toast", () => {
    warn("Enter an rtsp:// address", { focus: "feed-url", description: "The address must start with rtsp://" });
    expect(toast.warning).toHaveBeenCalledWith("Enter an rtsp:// address", { position: "top-center", description: "The address must start with rtsp://" });
  });
});

describe("playAlert", () => {
  it("plays the preview even when alert sounds are off", () => {
    useAlertSounds.setState({ on: false });
    playAlert("error", true);
    expect(started).toBe(3);
  });

  it("does not throw without audio", async () => {
    vi.resetModules(); // a fresh module, so no audio context was made by the tests above
    vi.stubGlobal("AudioContext", undefined);
    const fresh = await import("./alerts");
    expect(() => fresh.playAlert("warning")).not.toThrow();
  });
});
