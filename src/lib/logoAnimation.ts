/* The 5-second Altar Studio logo animation (branding/logo-animation.swift) ships with the app. The
 * sample library puts it in Media with a timed breaker that plays it. Workspaces that got the
 * sample library before the animation existed (before 0.2.7) get both once, on their next start. */
import logoAnimationUrl from "@/assets/media/altar-studio-logo.mp4";
import { probeAndThumb } from "@/control/resources/media";
import { defaultBreaker } from "@/render/defaults";
import { useWorkspace } from "@/state/workspace";
import { api } from "./api";
import type { BreakerData } from "./types";
import { uid } from "./utils";

const FILE_NAME = "altar-studio-logo.mp4";
/** Set once a workspace has been given the animation, so a breaker the operator deletes stays deleted. */
const INSTALLED_KEY = "logoAnimationInstalled";

/** Adds the animation to Media and a timed "Logo Animation (5 s)" breaker that plays it once. */
export async function installLogoAnimation(): Promise<void> {
  const bytes = new Uint8Array(await (await fetch(logoAnimationUrl)).arrayBuffer());
  const asset = await api.assetImportBytes(FILE_NAME, bytes);
  // Its thumbnail is taken once the lockup has settled, not from the opening frames.
  await probeAndThumb(asset, { posterAt: 3.5 });
  const data: BreakerData = defaultBreaker({ mode: "timed", durationMs: 5000, logoHash: asset.hash });
  await api.librarySave<BreakerData>({ id: uid(), kind: "breaker", title: "Logo Animation (5 s)", subtitle: "Timed", searchText: "logo animation video timed", data });
  await api.settingsSet(INSTALLED_KEY, true);
}

let migration: Promise<void> | undefined;

/** Gives a workspace that has the sample library, but not the animation, the animation and its
 *  breaker. Runs once per workspace; a workspace set up empty is left empty. Calls that overlap
 *  (startup runs twice under React StrictMode) share one run, so the breaker is added once. */
export function migrateLogoAnimation(): Promise<void> {
  migration ??= runMigration().finally(() => (migration = undefined));
  return migration;
}

async function runMigration(): Promise<void> {
  if (await api.settingsGet<boolean>(INSTALLED_KEY)) return;
  if (!(await api.settingsGet<boolean>("sampleInstalled"))) return;
  const ws = useWorkspace.getState();
  // Sample libraries installed by 0.2.7 to 0.2.10 already have it, without the flag.
  const hasIt = Object.values(ws.breakers).some((b) => {
    const logo = b.data.logoHash ? ws.assets[b.data.logoHash] : undefined;
    return logo?.kind === "video" && logo.name === FILE_NAME;
  });
  if (hasIt) {
    await api.settingsSet(INSTALLED_KEY, true);
    return;
  }
  await installLogoAnimation();
  await Promise.all([ws.reloadKind("breaker"), ws.reloadAssets()]);
}
