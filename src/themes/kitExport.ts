/* Export kit: turn library themes, breakers and lower thirds into a theme kit (.altartheme).
 *
 * Every item gets the id `kit:<kit id>:<key>`. Items exported again under the kit they came from
 * keep their key, so a newer version updates them in place wherever the kit is installed; the
 * church's own items are keyed by their library id, which stays the same from one export to the
 * next. References between the exported items (and from the sample service) follow the new ids.
 * No app state here, so it can be tested on its own; the control window saves the result. */
import { collectAssetHashes } from "@/lib/assetRefs";
import { slugify } from "@/lib/ltpack";
import type { BreakerData, LowerThirdData, Resource, ThemeData } from "@/lib/types";

export type KitExportPart = "song" | "scripture" | "presentation" | "announcement";
export const KIT_EXPORT_PARTS: KitExportPart[] = ["song", "scripture", "presentation", "announcement"];

export interface KitExportMeta {
  id: string;
  name: string;
  version: string;
  author?: string;
  description?: string;
  license?: string;
}

export interface KitExportInput {
  meta: KitExportMeta;
  themes: Resource<ThemeData>[];
  breakers: Resource<BreakerData>[];
  lowerThirds: Resource<LowerThirdData>[];
  /** Library theme ids by part: what Apply kit makes the defaults. */
  defaults: Partial<Record<KitExportPart, string>>;
  /** Library id of the breaker Ctrl+L shows. */
  logoBreakerId?: string;
  sample?: { name: string; serviceDate?: string | null; notes?: string; data: unknown } | null;
  /** The exporting church's logo: left out of breakers and lower-third logo slots, so the church
   *  installing the kit gets its own logo there instead (Install fills empty logo slots). */
  churchLogoHash?: string;
}

export interface KitExportPlan {
  manifest: Record<string, unknown>;
  kit: { defaults: Partial<Record<KitExportPart, string>>; breakers: Record<string, string> };
  resources: Resource[];
  sample: { name: string; serviceDate?: string | null; notes?: string; data: unknown } | null;
  /** For the kit's .altarlt; the pack id is the kit id, so its templates group with the kit. */
  lowerThirds: { key: string; title: string; data: LowerThirdData }[];
  assetHashes: string[];
  /** A photo for the import dialog's picture. */
  previewHash?: string;
  /** Library id → id in the kit. */
  ids: Record<string, string>;
}

/** A kit id for a new kit, from its name: "user.kit.grace-easter". */
export function newKitId(name: string): string {
  return `user.kit.${slugify(name) || "kit"}`;
}

/** Kit ids the importer accepts. */
export function validKitId(id: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,99}$/.test(id);
}

/** The next minor version: "1.0.0" → "1.1.0". */
export function nextVersion(v: string | undefined): string {
  const m = /^(\d+)\.(\d+)/.exec(v ?? "");
  return m ? `${m[1]}.${Number(m[2]) + 1}.0` : "1.0.0";
}

/** Replace every string that is exactly an old id. */
function remap<T>(v: T, ids: Record<string, string>): T {
  if (typeof v === "string") return (ids[v] ?? v) as T;
  if (Array.isArray(v)) return v.map((x) => remap(x, ids)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, remap(x, ids)])) as T;
  return v;
}

/** Drop `logoHash: <logo>` at any depth (breaker snapshots in the sample service). */
function withoutLogo<T>(v: T, logo: string | undefined): T {
  if (!logo || !v || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map((x) => withoutLogo(x, logo)) as T;
  return Object.fromEntries(Object.entries(v).filter(([k, x]) => !(k === "logoHash" && x === logo)).map(([k, x]) => [k, withoutLogo(x, logo)])) as T;
}

/** Each item's key in the kit: its kit key when it came from a kit (so items exported again under
 *  their own kit update in place), else `fallback`; made unique within the kit. */
function keyed<T extends Resource>(list: T[], fallback: (r: T) => string, used: Set<string>): [T, string][] {
  return list.map((r) => {
    const ref = (r.data as { kit?: { key: string } }).kit;
    const base = ref?.key ?? fallback(r);
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
    used.add(key);
    return [r, key];
  });
}

export function buildKitExport(input: KitExportInput): KitExportPlan {
  const { meta } = input;
  const prefix = `kit:${meta.id}:`;
  const used = new Set<string>();
  const items = [
    ...keyed(input.themes, (r) => `theme:${r.id}`, used),
    ...keyed(input.breakers, (r) => `breaker:${r.id}`, used),
  ];
  const ids: Record<string, string> = Object.fromEntries(items.map(([r, key]) => [r.id, `${prefix}${key}`]));

  const logo = input.churchLogoHash;
  const resources = items.map(([r]) => {
    const data = remap({ ...(r.data as object) }, ids) as Record<string, unknown>;
    delete data.kit;
    if (logo && r.kind === "breaker" && data.logoHash === logo) delete data.logoHash;
    return { ...r, id: ids[r.id], data, archived: false, subtitle: meta.name, searchText: `${r.title} ${meta.name}` } as Resource;
  });

  const defaults: KitExportPlan["kit"]["defaults"] = {};
  for (const part of KIT_EXPORT_PARTS) {
    const id = input.defaults[part];
    if (id && ids[id] && input.themes.some((t) => t.id === id)) defaults[part] = ids[id];
  }
  const breakers: Record<string, string> = {};
  for (const b of input.breakers) {
    const role = b.data.kit?.role;
    if (role && role !== "logo") breakers[role] ??= ids[b.id];
  }
  const logoBreaker = input.breakers.find((b) => b.id === input.logoBreakerId) ?? input.breakers.find((b) => b.data.kit?.role === "logo") ?? input.breakers.find((b) => b.data.isLogo);
  if (logoBreaker) breakers.logo = ids[logoBreaker.id];

  const ltUsed = new Set<string>();
  const lowerThirds = input.lowerThirds.map((t) => {
    const base = t.data.pack?.id === meta.id ? t.data.pack.key : slugify(t.title) || "lower-third";
    let key = base;
    for (let n = 2; ltUsed.has(key); n++) key = `${base}-${n}`;
    ltUsed.add(key);
    const data = { ...t.data, fields: (t.data.fields ?? []).map((f) => (logo && f.type === "image" && f.key === "logo" && f.value === logo ? { ...f, value: "" } : f)) };
    delete data.pack;
    return { key, title: t.title, data };
  });

  const sample = input.sample ? { ...input.sample, data: withoutLogo(remap(input.sample.data, ids), logo) } : null;

  const hashes = new Set<string>();
  collectAssetHashes(
    resources.map((r) => r.data),
    hashes,
  );
  if (sample) collectAssetHashes(sample.data, hashes);

  const imageOf = (bg: { type?: string; assetHash?: string } | undefined) => (bg?.type === "image" ? bg.assetHash : undefined);
  const song = input.themes.find((t) => t.id === input.defaults.song) ?? input.themes[0];
  const previewHash = imageOf(song?.data.background) ?? input.breakers.map((b) => imageOf(b.data.background)).find(Boolean);

  const fonts = [...new Set(input.themes.flatMap((t) => [t.data.text?.fontFamily, t.data.heading?.fontFamily]).filter(Boolean))];
  const manifest = {
    format: "altar-theme/1",
    id: meta.id,
    name: meta.name,
    version: meta.version,
    ...(meta.author ? { author: meta.author } : {}),
    ...(meta.description ? { description: meta.description } : {}),
    ...(meta.license ? { license: meta.license } : {}),
    createdAt: new Date().toISOString(),
    requirements: { fonts },
  };

  return { manifest, kit: { defaults, breakers }, resources, sample, lowerThirds, assetHashes: [...hashes], previewHash, ids };
}
