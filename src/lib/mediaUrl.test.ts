import { describe, expect, it } from "vitest";
import tauriConf from "../../src-tauri/tauri.conf.json";
import { MEDIA_HOST, mediaHostUrl } from "./mediaUrl";

const hash = "ab".repeat(32);

describe("mediaHostUrl", () => {
  it("maps stored media, with either separator", () => {
    const url = `https://${MEDIA_HOST}/ab/${hash}.mp4`;
    expect(mediaHostUrl(`C:\\Users\\Me\\Documents\\Altar Studio\\assets/ab/${hash}.mp4`)).toBe(url);
    expect(mediaHostUrl(`\\\\server\\share\\assets\\ab\\${hash}.mp4`)).toBe(url);
  });

  it("uses the last assets folder in the path", () => {
    expect(mediaHostUrl(`D:\\assets\\church\\assets/ab/${hash}.png`)).toBe(`https://${MEDIA_HOST}/ab/${hash}.png`);
  });

  it("leaves files outside the media folder alone", () => {
    expect(mediaHostUrl("C:\\Users\\Me\\Videos\\loop.mp4")).toBeUndefined();
    expect(mediaHostUrl(`C:\\assets\\ab\\..\\${hash}.mp4`)).toBeUndefined();
  });

  it("is allowed by the CSP", () => {
    const csp = tauriConf.app.security.csp;
    expect(csp["connect-src"]).toContain(`https://${MEDIA_HOST}`);
    expect(csp["img-src"]).toContain(`https://${MEDIA_HOST}`);
    expect(csp["media-src"]).toContain(`https://${MEDIA_HOST}`);
  });
});
