/* Portable .altar packages: export a service with its snapshots, themes, breakers and eligible
 * assets; import with validation and conflict-safe IDs (spec "Portable package format"). */
import { toast } from "sonner";
import { api, errorMessage, inTauri, pickFiles, pickSavePath } from "@/lib/api";
import { flattenItems } from "@/lib/items";
import type { BreakerData, DeckData, FeedData, LowerThirdData, MediaSnapshot, PresentationData, Resource, ScheduleItem, SongData, ThemeData } from "@/lib/types";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";

function collectAssetHashes(v: unknown, out: Set<string>) {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(v)) {
    v.forEach((x) => collectAssetHashes(x, out));
    return;
  }
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if ((k === "assetHash" || k === "logoHash" || k === "imageHash" || k === "sourceHash") && typeof val === "string") out.add(val);
    else collectAssetHashes(val, out);
  }
}

export async function exportServicePackage(serviceId: string) {
  if (!inTauri) {
    toast.error("Package export needs the desktop app");
    return;
  }
  try {
    await useService.getState().flush();
    const svc = await api.serviceGet(serviceId);
    const ws = useWorkspace.getState();
    const items = flattenItems(svc.data.items).map((f) => f.item);
    const themeIds = new Set<string>();
    const breakerIds = new Set<string>();
    const feedIds = new Set<string>();
    items.forEach((i: ScheduleItem) => {
      if (i.themeId) themeIds.add(i.themeId);
      const snapTheme = (i.snapshot as { themeId?: string })?.themeId;
      if (snapTheme) themeIds.add(snapTheme);
      if (i.transition?.breakerId) breakerIds.add(i.transition.breakerId);
      if (i.layout?.feedId) feedIds.add(i.layout.feedId);
      if (i.kind === "feed") feedIds.add((i.snapshot as { feedId: string }).feedId);
    });
    svc.data.items.forEach((n) => n.type === "group" && n.transition?.breakerId && breakerIds.add(n.transition.breakerId));
    Object.values(ws.settings.defaultThemes).forEach((id) => id && themeIds.add(id));
    if (ws.settings.church.transitionBreakerId) breakerIds.add(ws.settings.church.transitionBreakerId);
    if (ws.settings.church.logoBreakerId) breakerIds.add(ws.settings.church.logoBreakerId);

    const resources: Resource[] = [
      ...[...themeIds].map((id) => ws.themes[id]).filter(Boolean),
      ...[...breakerIds].map((id) => ws.breakers[id]).filter(Boolean),
      // Feeds carry a label and source type only — never credentials or device IDs.
      ...[...feedIds]
        .map((id) => ws.feeds[id])
        .filter(Boolean)
        .map((f) => ({ ...f, data: { ...(f.data as FeedData), deviceId: undefined, url: undefined } })),
    ] as Resource[];

    const hashes = new Set<string>();
    collectAssetHashes(svc.data, hashes);
    collectAssetHashes(resources.map((r) => r.data), hashes);

    const manifest = {
      format: "altar-package/1",
      schemaVersion: 1,
      minReaderVersion: "0.1.0",
      packageId: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      app: "Altar Studio",
      serviceName: svc.name,
      requirements: {
        bibles: [...new Set(items.filter((i) => i.kind === "scripture").map((i) => (i.snapshot as { translation: string }).translation))],
        feeds: resources.filter((r) => r.kind === "feed").map((r) => ({ id: r.id, label: r.title, type: (r.data as FeedData).type })),
        fonts: [...new Set(Object.values(ws.themes).map((t) => t.data.text.fontFamily))],
      },
    };
    const path = await pickSavePath({
      title: "Export service package",
      defaultPath: `${svc.name.replace(/[\\/:*?"<>|]+/g, "-")}.altar`,
      filters: [{ name: "Altar Studio package", extensions: ["altar"] }],
    });
    if (!path) return;
    const res = await api.packageExport(path, manifest, svc, resources, [...hashes]);
    toast.success("Service exported", { description: `${res.entries} files · ${(res.size / 1024 / 1024).toFixed(1)} MB` });
  } catch (e) {
    toast.error("Export failed", { description: errorMessage(e) });
  }
}

export async function importServicePackage(): Promise<string | null> {
  if (!inTauri) {
    toast.error("Package import needs the desktop app");
    return null;
  }
  const [path] = await pickFiles({ title: "Import service package", filters: [{ name: "Altar Studio package", extensions: ["altar"] }] });
  if (!path) return null;
  try {
    const inspect = await api.packageInspect(path);
    const missing = inspect.assets.filter((a) => !a.present).length;
    const ok = window.confirm(
      `Import “${inspect.service.name}”?\n\n${inspect.resources.length} themes/breakers/feeds · ${inspect.assets.length} media files${missing ? ` (${missing} missing from package)` : ""}\n${inspect.warnings.join("\n")}\n\nExisting library items are never overwritten; conflicts are imported as separate versions.`,
    );
    if (!ok) return null;
    const res = await api.packageImport(path);
    await useWorkspace.getState().init();
    await useService.getState().loadList();
    toast.success("Service imported", { description: res.warnings.length ? res.warnings.join(" · ") : "Map any cameras in Feeds before going live." });
    return res.service.id;
  } catch (e) {
    toast.error("Import failed — nothing was changed", { description: errorMessage(e) });
    return null;
  }
}

export type { BreakerData, DeckData, LowerThirdData, MediaSnapshot, PresentationData, SongData, ThemeData };
