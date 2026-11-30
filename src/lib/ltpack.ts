/* Lower-third packs (.altarlt): a ZIP holding manifest.json, one JSON file per template and any
 * embedded images. Used by the app (import/export) and by scripts/build-lower-third-packs.ts, so
 * this file only uses relative, type-only imports and jszip.
 *
 *   manifest.json            { format, id, name, version, author, description, preview?, templates: [{ key, title, file }] }
 *   templates/<key>.json     { key, title, data: LowerThirdData }
 *   assets/<hash>.<ext>      images referenced by assetHash or by image-field values
 *   preview.png (optional)   shown on the website
 */
import JSZip from "jszip";
import type { LowerThirdData } from "./types";

export const LT_PACK_FORMAT = "altar-lowerthird-pack/1";
export const LT_PACK_EXT = "altarlt";

export interface LtPackTemplate {
  key: string; // stable within the pack; with the pack id it names the installed template
  title: string;
  data: LowerThirdData;
}

export interface LtPackManifest {
  format: typeof LT_PACK_FORMAT;
  id: string; // reverse-DNS-ish, e.g. "altar.broadcast-blue"
  name: string;
  version: string; // semver
  author?: string;
  description?: string;
  license?: string;
  homepage?: string;
  preview?: string; // path inside the zip
  createdAt?: string;
  templates: { key: string; title: string; file: string }[];
}

export interface LtPack {
  manifest: LtPackManifest;
  templates: LtPackTemplate[];
  /** Embedded files by their original hash: name inside the zip and the bytes. */
  assets: Record<string, { name: string; bytes: Uint8Array }>;
}

export function slugify(s: string) {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-")
      .slice(0, 60) || "template"
  );
}

/** Library id of an installed pack template: re-importing the same pack replaces it in place. */
export function packTemplateId(packId: string, key: string) {
  return `ltpack:${packId}:${key}`;
}

/** Asset hashes a template needs (element images and image-field values). */
export function templateAssetHashes(d: LowerThirdData): string[] {
  const out = new Set<string>();
  for (const el of d.elements) if (el.assetHash) out.add(el.assetHash);
  for (const f of d.fields) if (f.type === "image" && f.value) out.add(f.value);
  if (d.imported?.assetHash) out.add(d.imported.assetHash);
  return [...out];
}

export async function writeLtPack(pack: LtPack, extra?: { preview?: Uint8Array }): Promise<Uint8Array> {
  const zip = new JSZip();
  const manifest: LtPackManifest = {
    ...pack.manifest,
    format: LT_PACK_FORMAT,
    templates: pack.templates.map((t) => ({ key: t.key, title: t.title, file: `templates/${t.key}.json` })),
  };
  if (extra?.preview) {
    manifest.preview = "preview.png";
    zip.file("preview.png", extra.preview);
  }
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  for (const t of pack.templates) zip.file(`templates/${t.key}.json`, JSON.stringify({ key: t.key, title: t.title, data: t.data }, null, 2));
  for (const a of Object.values(pack.assets)) zip.file(`assets/${a.name}`, a.bytes);
  // Fixed timestamps keep regenerated packs byte-identical when nothing changed.
  const date = new Date("2026-01-01T00:00:00Z");
  zip.forEach((_, f) => (f.date = date));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
}

export class LtPackError extends Error {}

export async function readLtPack(bytes: Uint8Array): Promise<LtPack> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new LtPackError("This is not a lower-third pack (.altarlt is a ZIP file)");
  }
  const mf = zip.file("manifest.json");
  if (!mf) throw new LtPackError("The pack has no manifest.json");
  let manifest: LtPackManifest;
  try {
    manifest = JSON.parse(await mf.async("string"));
  } catch {
    throw new LtPackError("manifest.json is not valid JSON");
  }
  if (typeof manifest.format !== "string" || !manifest.format.startsWith("altar-lowerthird-pack/")) throw new LtPackError("Unknown pack format");
  if (Number(manifest.format.split("/")[1]) > 1) throw new LtPackError("This pack needs a newer version of Altar Studio");
  if (!manifest.id || !manifest.name || !Array.isArray(manifest.templates)) throw new LtPackError("The pack manifest is missing its id, name or templates");
  manifest.version ||= "1.0.0";

  const templates: LtPackTemplate[] = [];
  for (const entry of manifest.templates) {
    const f = zip.file(entry.file);
    if (!f) throw new LtPackError(`Missing ${entry.file}`);
    const t = JSON.parse(await f.async("string")) as LtPackTemplate;
    validateTemplate(t, entry.file);
    templates.push({ key: entry.key || t.key, title: entry.title || t.title, data: t.data });
  }
  const assets: LtPack["assets"] = {};
  const files = zip.file(/^assets\/[^/]+$/);
  for (const f of files) {
    const name = f.name.slice("assets/".length);
    assets[name.replace(/\.[^.]+$/, "")] = { name, bytes: await f.async("uint8array") };
  }
  return { manifest, templates, assets };
}

function validateTemplate(t: LtPackTemplate, file: string) {
  const d = t?.data;
  if (!d || !Array.isArray(d.elements) || !Array.isArray(d.fields)) throw new LtPackError(`${file} is not a lower-third template`);
  if (d.source !== "native" && d.source !== "imported") throw new LtPackError(`${file}: unknown source`);
  for (const el of d.elements) {
    if (!el.id || !["rect", "text", "image"].includes(el.type)) throw new LtPackError(`${file}: invalid element`);
    for (const k of ["x", "y", "w", "h"] as const) if (typeof el[k] !== "number" || !Number.isFinite(el[k])) throw new LtPackError(`${file}: element ${el.id} has no ${k}`);
  }
  d.animation ??= { in: "slide", out: "fade", durationMs: 450 };
  d.anchor ??= "canvas";
}

/** Swap asset hashes inside a template (pack hash → hash in this workspace). */
export function remapAssets(d: LowerThirdData, map: Record<string, string>): LowerThirdData {
  const m = (h?: string) => (h && map[h]) || h;
  return {
    ...d,
    elements: d.elements.map((el) => (el.assetHash ? { ...el, assetHash: m(el.assetHash) } : el)),
    fields: d.fields.map((f) => (f.type === "image" && f.value ? { ...f, value: m(f.value)! } : f)),
    imported: d.imported ? { ...d.imported, assetHash: m(d.imported.assetHash)! } : undefined,
  };
}

/** -1, 0 or 1 comparing dotted version numbers ("1.2.0" vs "1.10"). */
export function compareVersions(a: string, b: string) {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}
