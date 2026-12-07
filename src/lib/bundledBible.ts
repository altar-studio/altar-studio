/* Complete Bibles that ship with the app as altar-bible/1 packs. Each is loaded lazily
 * (≈4 MB) and only when it is being installed. The King James Version is the default. */
import { api } from "./api";
import type { BiblePack } from "./types";
import { useWorkspace } from "@/state/workspace";

export const BUNDLED_KJV_ID = "kjv";

/** Id of the 6-chapter KJV sample that earlier versions installed on first run. */
const LEGACY_SAMPLE_ID = "kjv-sample";

export interface BundledBible {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  /** Shown beside the install button when the translation has usage limits. */
  note?: string;
  load: () => Promise<string>;
}

export const BUNDLED_BIBLES: BundledBible[] = [
  { id: BUNDLED_KJV_ID, name: "King James Version", abbreviation: "KJV", language: "English", load: async () => (await import("@/assets/bible/kjv.json?raw")).default },
  { id: "segond_1910", name: "Louis Segond 1910", abbreviation: "LSG", language: "French", load: async () => (await import("@/assets/bible/segond_1910.json?raw")).default },
  { id: "oster", name: "Bible Ostervald", abbreviation: "Ostervald", language: "French", load: async () => (await import("@/assets/bible/oster.json?raw")).default },
  { id: "martin", name: "Bible Martin", abbreviation: "Martin", language: "French", load: async () => (await import("@/assets/bible/martin.json?raw")).default },
  { id: "epee", name: "La Bible de l'Épée", abbreviation: "Épée", language: "French", load: async () => (await import("@/assets/bible/epee.json?raw")).default },
  { id: "bkr", name: "Bible kralická", abbreviation: "BKR", language: "Czech", load: async () => (await import("@/assets/bible/bkr.json?raw")).default },
];

export async function installBundledBible(id: string): Promise<BiblePack> {
  const bible = BUNDLED_BIBLES.find((b) => b.id === id);
  if (!bible) throw new Error(`No bundled Bible "${id}"`);
  return api.bibleInstallJson(await bible.load());
}

export function installBundledKjv(): Promise<BiblePack> {
  return installBundledBible(BUNDLED_KJV_ID);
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
