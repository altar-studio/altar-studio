/* Theme kits (.altartheme): import, Apply kit and restyle (themes plan, phase 2).
 *
 * The desktop importer (src-tauri/src/theme_kit.rs) validates the kit and saves its themes,
 * breakers, photos and sample service under ids of the form `kit:<kit id>:<key>`, so importing a
 * newer version updates them in place. This module then installs the kit's lower-third pack,
 * fills the church logo into the kit's breakers and logo slots, and applies the kit. */
import { toast } from "sonner";
import { create } from "zustand";
import { api, errorMessage, inTauri, pickFiles, pickSavePath, type ThemeKitExport, type ThemeKitExportResult, type ThemeKitImport, type ThemeKitInspect } from "@/lib/api";
import { LT_PACK_FORMAT, slugify, templateAssetHashes, writeLtPack, type LtPack } from "@/lib/ltpack";
import type { KitExportPlan } from "@/themes/kitExport";
import type { BreakerData, LowerThirdData, Resource, ScheduleNode, ThemeData } from "@/lib/types";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { assetBytes, installLtPack } from "../services/ltPacks";
import { findUses, kitIdOf, SAMPLE_USE, usesAfter, type InstalledKit, type KitFilterValue, type KitRemovalPlan } from "@/themes/kitLibrary";

export { groupByKit, installedKits, type InstalledKit, type KitGroup } from "@/themes/kitLibrary";

export const THEME_KIT_EXT = "altartheme";

export type KitPart = "song" | "scripture" | "presentation" | "announcement";

/** What Apply kit sets: theme ids by part, and the logo breaker. */
export interface KitLook {
  themes: Partial<Record<KitPart, string>>;
  logoBreakerId?: string;
}

/** Pick a .altartheme file. */
export async function pickThemeKit(): Promise<string | undefined> {
  const [path] = await pickFiles({ title: "Import theme kit", filters: [{ name: "Altar Studio theme kit", extensions: [THEME_KIT_EXT] }] });
  return path;
}

/** The kit waiting in the import dialog. One dialog serves Themes → Kits → Import kit… and kits
 *  dropped anywhere on the window (`staged`: a temporary copy, removed when the dialog closes). */
export const useKitImport = create<{ pending: { path: string; inspect: ThemeKitInspect; staged: boolean } | null }>(() => ({ pending: null }));

/** Check a kit file and open the import dialog for it. */
export async function openKitImport(path: string, opts: { staged?: boolean } = {}) {
  try {
    const inspect = await api.themeKitInspect(path);
    const prev = useKitImport.getState().pending;
    if (prev?.staged && prev.path !== path) void api.themeKitUnstage(prev.path);
    useKitImport.setState({ pending: { path, inspect, staged: !!opts.staged } });
  } catch (e) {
    if (opts.staged) void api.themeKitUnstage(path);
    toast.error("This theme kit can't be imported", { description: errorMessage(e) });
  }
}

export function closeKitImport() {
  const prev = useKitImport.getState().pending;
  if (prev?.staged) void api.themeKitUnstage(prev.path);
  useKitImport.setState({ pending: null });
}

/** Themes → Kits → Import kit…: pick a file and open the dialog. */
export async function importKitFromFile() {
  const path = await pickThemeKit();
  if (path) await openKitImport(path);
}

/** The look of an imported kit, from its kit.json. */
export function lookFromImport(res: Pick<ThemeKitImport, "kit">): KitLook {
  return { themes: { ...res.kit.defaults }, logoBreakerId: res.kit.breakers?.logo };
}

/** The look of a kit already in the library, from its items' kit references. */
export function lookFromLibrary(kitId: string): KitLook {
  const ws = useWorkspace.getState();
  const look: KitLook = { themes: {} };
  for (const t of Object.values(ws.themes)) {
    if (t.data.kit?.id !== kitId) continue;
    const part = t.data.appliesTo[0];
    if (part) look.themes[part] ??= t.id;
  }
  look.logoBreakerId = Object.values(ws.breakers).find((b) => b.data.kit?.id === kitId && b.data.isLogo)?.id;
  return look;
}

/** Apply kit: the kit's themes become the workspace defaults (new items take them; existing items
 *  keep theirs) and its logo breaker becomes the logo breaker (Ctrl+L). */
export async function applyKit(look: KitLook) {
  const ws = useWorkspace.getState();
  const { song, scripture, presentation } = look.themes;
  await ws.updateSettings({
    defaultThemes: { ...ws.settings.defaultThemes, ...(song ? { song } : {}), ...(scripture ? { scripture } : {}), ...(presentation ? { presentation } : {}) },
    ...(look.logoBreakerId ? { church: { ...ws.settings.church, logoBreakerId: look.logoBreakerId } } : {}),
  });
}

/** The theme part an item takes, as the renderer resolves it (announcement slides have their own). */
function partOf(node: Extract<ScheduleNode, { type: "item" }>): KitPart | null {
  switch (node.kind) {
    case "song":
    case "hymn":
      return "song";
    case "scripture":
      return "scripture";
    case "prayer":
    case "sermon":
      return "presentation";
    case "slides":
      return (node.snapshot as { subtype?: string } | undefined)?.subtype === "announcement" ? "announcement" : "presentation";
    default:
      return null;
  }
}

/** Point every themed item of the open service at the kit's themes. Returns the number restyled.
 *  As with any theme change, Preview updates and Live changes only when you go live again. */
export function restyleOpenService(look: KitLook): number {
  const svc = useService.getState();
  if (!svc.current) return 0;
  let n = 0;
  const walk = (nodes: ScheduleNode[]) => {
    for (const node of nodes) {
      if (node.type === "group") walk(node.children);
      else {
        const part = partOf(node);
        const themeId = part && (look.themes[part] ?? (part === "announcement" ? look.themes.presentation : undefined));
        if (themeId && node.themeId !== themeId) {
          svc.updateItem(node.id, { themeId });
          n++;
        }
      }
    }
  };
  walk(svc.current.data.items);
  if (n) usePresent.getState().restageCurrent();
  return n;
}

/** Put the church logo (Settings → Church) into the kit's breakers and lower-third logo slots that
 *  have none, so the kit looks like the church's own from the first slide. Returns the count filled. */
async function fillChurchLogo(kitId: string): Promise<number> {
  const ws = useWorkspace.getState();
  const logo = ws.settings.church.logoHash;
  if (!logo) return 0;
  const breakers = (Object.values(ws.breakers) as Resource<BreakerData>[])
    .filter((b) => b.data.kit?.id === kitId && !b.data.logoHash)
    .map((b) => ({ ...b, data: { ...b.data, logoHash: logo } }));
  const lowerThirds = (Object.values(ws.lowerThirds) as Resource<LowerThirdData>[])
    .filter((t) => t.data.pack?.id === kitId && t.data.fields?.some((f) => f.type === "image" && f.key === "logo" && !f.value))
    .map((t) => ({ ...t, data: { ...t.data, fields: t.data.fields.map((f) => (f.type === "image" && f.key === "logo" && !f.value ? { ...f, value: logo } : f)) } }));
  if (!breakers.length && !lowerThirds.length) return 0;
  await api.librarySaveBatch([...breakers, ...lowerThirds]);
  await Promise.all([ws.reloadKind("breaker"), ws.reloadKind("lowerthird")]);
  return breakers.length + lowerThirds.length;
}

export interface KitInstallOptions {
  apply: boolean;
  restyle: boolean;
}

/** Import a checked kit file, then install its lower thirds, fill the logo and apply it as chosen. */
export async function installThemeKit(path: string, opts: KitInstallOptions): Promise<ThemeKitImport | null> {
  try {
    const res = await api.themeKitImport(path);
    let lowerThirds = 0;
    if (res.hasLowerThirds) lowerThirds = (await installLtPack(await api.themeKitLowerThirds(path), { confirm: false })).installed;
    await useWorkspace.getState().init();
    await useService.getState().loadList();
    await fillChurchLogo(res.manifest.id);
    const look = lookFromImport(res);
    if (opts.apply) await applyKit(look);
    const restyled = opts.restyle ? restyleOpenService(look) : 0;

    const parts = [
      res.updated ? `${res.added + res.updated} items (${res.updated} updated)` : `${res.added} items`,
      lowerThirds ? `${lowerThirds} lower thirds` : "",
      res.sampleAdded ? "a sample service" : "",
    ].filter(Boolean);
    const applied = [opts.apply ? "Its themes are now the workspace defaults." : "", restyled ? `${restyled} item${restyled === 1 ? "" : "s"} in the open service restyled; Live changes when you go live again.` : ""];
    toast.success(`Installed “${res.manifest.name}” ${res.manifest.version}`, {
      description: [`${parts.join(" · ")}.`, ...applied].filter(Boolean).join(" "),
    });
    return res;
  } catch (e) {
    toast.error("Could not import the theme kit", { description: errorMessage(e) });
    return null;
  }
}

/** Themes of a kit, in part order, for previews. */
export function kitThemes(resources: Resource[]): Resource<ThemeData>[] {
  const order: KitPart[] = ["song", "scripture", "presentation", "announcement"];
  return (resources.filter((r) => r.kind === "theme") as Resource<ThemeData>[]).sort(
    (a, b) => order.indexOf(a.data.appliesTo[0]) - order.indexOf(b.data.appliesTo[0]),
  );
}

/* ---------------- Kits filter and Remove kit ---------------- */

/** "all", "own" (items from no kit) or a kit id. Shared by Themes, Breakers and Lower Thirds. */
export const useKitFilter = create<{ value: KitFilterValue; set: (v: KitFilterValue) => void }>((set) => ({
  value: "all",
  set: (value) => set({ value }),
}));

/** Everything Remove kit needs to know, read fresh from the workspace. */
export async function planKitRemoval(kit: InstalledKit): Promise<KitRemovalPlan> {
  const ws = useWorkspace.getState();
  const kitIds = new Set([kit.id]);
  const items = ([...Object.values(ws.themes), ...Object.values(ws.breakers), ...Object.values(ws.lowerThirds)] as Resource[]).filter((r) => kitIdOf(r, kitIds) === kit.id);
  const own = new Set(items.map((r) => r.id));
  const sampleId = `kit:${kit.id}:sample`;
  const texts: { label: string; text: string }[] = [];
  let sample: KitRemovalPlan["sample"] = null;
  for (const s of await api.serviceList()) {
    const full = await api.serviceGet(s.id);
    if (s.id === sampleId) sample = { id: s.id, name: full.name, unchanged: full.revision <= 1 };
    texts.push({ label: s.id === sampleId ? SAMPLE_USE : full.name, text: JSON.stringify(full.data) });
  }
  // Every library item, so a song or presentation that names a kit theme keeps it.
  for (const r of await api.libraryList({ withData: true, limit: 20000 })) {
    if (own.has(r.id)) continue;
    texts.push({ label: r.title, text: JSON.stringify(r.data) });
  }
  const { defaultThemes, church } = ws.settings;
  texts.push({ label: "workspace defaults", text: JSON.stringify(defaultThemes) });
  texts.push({ label: "the Ctrl+L logo breaker", text: JSON.stringify(church.logoBreakerId ?? null) });
  texts.push({ label: "the default transition", text: JSON.stringify(church.transitionBreakerId ?? null) });
  return { kit, items, uses: findUses([...own], texts), sample };
}

/** Remove kit: archive the kit's items nothing uses (Undo restores them) and, if chosen, delete its
 *  sample service. Items still in use stay. */
export async function removeKit(plan: KitRemovalPlan, deleteSample: boolean): Promise<{ archived: Resource[]; kept: Resource[] }> {
  const uses = usesAfter(plan, deleteSample);
  const archived = plan.items.filter((r) => !uses.has(r.id));
  const kept = plan.items.filter((r) => uses.has(r.id));
  if (deleteSample && plan.sample) {
    await api.serviceDelete(plan.sample.id);
    await useService.getState().loadList();
  }
  if (archived.length) await api.libraryDelete(archived.map((r) => r.id));
  const ws = useWorkspace.getState();
  await Promise.all([ws.reloadKind("theme"), ws.reloadKind("breaker"), ws.reloadKind("lowerthird")]);
  return { archived, kept };
}

/* ---------------- Export kit ---------------- */

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Save a kit built by `buildKitExport`: its lower thirds become the kit's .altarlt (pack id = kit
 *  id), then the desktop writes the file with its media and checks it as the importer would. */
export async function saveThemeKit(plan: KitExportPlan): Promise<ThemeKitExportResult | null> {
  const meta = plan.manifest as { id: string; name: string; version: string; author?: string; description?: string };
  let lowerThirds: string | null = null;
  if (plan.lowerThirds.length) {
    const assets: LtPack["assets"] = {};
    for (const t of plan.lowerThirds)
      for (const h of templateAssetHashes(t.data)) {
        if (assets[h]) continue;
        const b = await assetBytes(h);
        if (b) assets[h] = b;
      }
    const bytes = await writeLtPack({
      manifest: {
        format: LT_PACK_FORMAT,
        id: meta.id,
        name: meta.name,
        version: meta.version,
        author: meta.author,
        description: meta.description,
        createdAt: new Date().toISOString(),
        templates: [],
      },
      templates: plan.lowerThirds,
      assets,
    });
    lowerThirds = toBase64(bytes);
  }
  const file = `${slugify(meta.name) || "theme-kit"}.${THEME_KIT_EXT}`;
  const path = inTauri ? await pickSavePath({ title: "Export theme kit", defaultPath: file, filters: [{ name: "Altar Studio theme kit", extensions: [THEME_KIT_EXT] }] }) : file;
  if (!path) return null;
  return api.themeKitExport(path, {
    manifest: plan.manifest,
    kit: plan.kit as ThemeKitExport["kit"],
    resources: plan.resources,
    sample: plan.sample,
    lowerThirds,
    assetHashes: plan.assetHashes,
    previewHash: plan.previewHash ?? null,
  });
}
