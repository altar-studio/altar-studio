/* The complete King James Version (public domain, 1769 text) ships with the app as an
 * altar-bible/1 pack. It is loaded lazily (≈4 MB) and only when it is being installed. */
import { api } from "./api";
import type { BiblePack } from "./types";
import { useWorkspace } from "@/state/workspace";

export const BUNDLED_KJV_ID = "kjv";

/** Id of the 6-chapter KJV sample that earlier versions installed on first run. */
const LEGACY_SAMPLE_ID = "kjv-sample";

export async function installBundledKjv(): Promise<BiblePack> {
  const json = (await import("@/assets/bible/kjv.json?raw")).default;
  return api.bibleInstallJson(json);
}

/** Replaces the old KJV sample pack with the complete KJV and makes it the default
 *  translation. Does nothing once the sample is gone. */
export async function migrateSampleBible(): Promise<void> {
  const packs = await api.bibleList();
  if (!packs.some((b) => b.id === LEGACY_SAMPLE_ID)) return;
  if (!packs.some((b) => b.id === BUNDLED_KJV_ID)) await installBundledKjv();
  await api.bibleRemove(LEGACY_SAMPLE_ID);
  const ws = useWorkspace.getState();
  const def = ws.settings.defaultTranslation;
  if (!def || def === LEGACY_SAMPLE_ID || !packs.some((b) => b.id === def)) {
    await ws.updateSettings({ defaultTranslation: BUNDLED_KJV_ID });
  }
  await ws.reloadBibles();
}
