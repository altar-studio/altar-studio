import { afterEach, describe, expect, it, vi } from "vitest";
import { useSpeech } from "./speech";

describe("listening store (mock backend's scripted sermon)", () => {
  afterEach(() => vi.useRealTimers());

  it("lists each passage heard once, newest first, resolving 'verse 17' against John 3", async () => {
    vi.useFakeTimers();
    const s = useSpeech.getState();
    s.clear();
    await s.init();
    await s.start();
    expect(useSpeech.getState().status.state).toBe("loading");
    await vi.advanceTimersByTimeAsync(60_000);

    const st = useSpeech.getState();
    expect(st.status.state).toBe("listening");
    expect(st.heard.map((h) => h.ref.text)).toEqual(["Psalms 23", "Romans 8:28", "1 Corinthians 13:4-7", "John 3:17", "John 3:16"]);
    expect(st.heard.find((h) => h.ref.text === "John 3:17")?.ref.inferred).toBe(true);
    expect(st.lines.every((l) => l.final)).toBe(true);
    expect(st.lines[1].text).toBe("Please turn with me to John chapter 3, verse 16.");

    await st.stop();
    expect(useSpeech.getState().status.state).toBe("off");
    // What was heard stays until the next start or Clear.
    expect(useSpeech.getState().heard).toHaveLength(5);
    useSpeech.getState().clear();
    expect(useSpeech.getState().heard).toHaveLength(0);
  });

  it("keeps what was heard across a restart, newest session first, without carrying context", async () => {
    vi.useFakeTimers();
    const s = useSpeech.getState();
    s.clear();
    await s.init();
    await s.start();
    await vi.advanceTimersByTimeAsync(9_000); // "…John chapter 3, verse 16." has been said (final at 8.66 s)
    expect(useSpeech.getState().heard.map((h) => h.ref.text)).toEqual(["John 3:16"]);
    const first = useSpeech.getState().status.session;
    await s.start(); // restart: the mock cancels the old script, a new session begins
    expect(useSpeech.getState().status.session).toBe(first + 1);
    expect(useSpeech.getState().heard.map((h) => h.ref.text)).toEqual(["John 3:16"]);
    await vi.advanceTimersByTimeAsync(60_000);
    const heard = useSpeech.getState().heard;
    expect(heard[0].ref.text).toBe("Psalms 23");
    // John 3:16 was heard again in the new session: listed once, at its latest mention.
    expect(heard.filter((h) => h.ref.text === "John 3:16")).toHaveLength(1);
    expect(heard.map((h) => h.ref.text).indexOf("John 3:16")).toBe(heard.length - 1);
    await useSpeech.getState().stop();
  });
});
