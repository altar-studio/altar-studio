/* Build the theme kits (themes plan, phase 1) from src/themes/kitDesigns.ts.
 *
 *   node scripts/build-theme-kits.ts [outDir] [--photos <dir>]
 *
 * outDir defaults to ../landing/public/downloads/themes. For each kit it writes <slug>-kit.zip
 * holding <slug>.altartheme (the whole kit in the app's theme kit format, altar-theme/1, for Import
 * kit), and for earlier app versions <slug>.altar (themes, breakers, photos and a sample service,
 * in the service package format) and <slug>.altarlt (the lower-third pack); Read me.txt and
 * credits.json; and
 * index.json, the altar-theme-catalog/1 the website lists.
 *
 * Photos: --photos defaults to ../theme-kits. A kit's photo slot <key> is filled from
 * <photos>/<slug>/<key>.jpg|.jpeg|.png|.webp, credited in <photos>/<slug>/credits.json:
 *   [{ "file": "bokeh.jpg", "photoId": "…", "photographer": "…", "photographerUrl": "https://unsplash.com/@…",
 *      "photoUrl": "https://unsplash.com/photos/…", "downloaded": "2026-12-19", "changes": "Cropped 16:9, graded amber" }]
 * The build fails if any photo has no complete credit entry, if a kit breaks the kit rules
 * (bundled fonts, 4.5 : 1 contrast), if a photo slot's dim is under what the photo measured
 * in photo-dims.json (plus a margin), or if a paid kit carries an Unsplash photo with no record of
 * how it was reworked. Slots with no photo keep their gradients and are listed in photos-needed.md.
 * Output is deterministic, so unchanged kits produce byte-identical files. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { LT_PACK_EXT, LT_PACK_FORMAT, writeLtPack } from "../src/lib/ltpack.ts";
import { BUNDLED_FONTS } from "../src/render/defaults.ts";
import { worstContrast } from "../src/themes/contrast.ts";
import { themeKitDesigns } from "../src/themes/kitDesigns.ts";
import { buildKit, KIT_CATALOG_FORMAT, kitProblems, OCCASION_LABEL, type BuiltKit, type KitSpec } from "../src/themes/kits.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = args.indexOf("--photos");
const photosDir = resolve(flag >= 0 ? args.splice(flag, 2)[1] : resolve(root, "../theme-kits"));
const outDir = resolve(args[0] ?? resolve(root, "../landing/public/downloads/themes"));
mkdirSync(outDir, { recursive: true });

const FIXED_DATE = new Date("2026-01-01T00:00:00Z");
const PHOTO_EXTS = ["jpg", "jpeg", "png", "webp"];
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

interface Credit {
  file: string;
  photoId: string;
  photographer: string;
  photographerUrl: string;
  photoUrl: string;
  downloaded: string;
  changes: string;
}

/* ---------------- Scripture from the bundled KJV ---------------- */

const kjv = JSON.parse(readFileSync(resolve(root, "src/assets/bible/kjv.json"), "utf8")) as { books: { id: string; chapters: string[][] }[] };
function verses(book: string, chapter: number, start: number, end: number) {
  const ch = kjv.books.find((b) => b.id === book)?.chapters[chapter - 1];
  const out = ch?.slice(start - 1, end) ?? [];
  if (out.length !== end - start + 1) throw new Error(`KJV has no ${book} ${chapter}:${start}-${end}`);
  return out;
}

/* ---------------- Photos ---------------- */

interface Photo {
  key: string;
  hash: string;
  ext: string;
  bytes: Uint8Array;
  credit: Credit;
}

function loadPhotos(kit: KitSpec, errors: string[]): Map<string, Photo> {
  const dir = resolve(photosDir, kit.slug);
  const credits: Credit[] = existsSync(resolve(dir, "credits.json")) ? JSON.parse(readFileSync(resolve(dir, "credits.json"), "utf8")) : [];
  const found = new Map<string, Photo>();
  for (const slot of kit.photos) {
    const ext = PHOTO_EXTS.find((e) => existsSync(resolve(dir, `${slot.key}.${e}`)));
    if (!ext) continue;
    const file = `${slot.key}.${ext}`;
    const credit = credits.find((c) => c.file === file);
    const missing = (["photoId", "photographer", "photographerUrl", "photoUrl", "downloaded", "changes"] as const).filter((k) => !credit?.[k]?.trim());
    if (!credit || missing.length) {
      errors.push(`${kit.name}: ${kit.slug}/${file} has no complete entry in credits.json${credit ? ` (missing ${missing.join(", ")})` : ""}`);
      continue;
    }
    if (kit.tier === "premium" && !/rework|composit|new artwork/i.test(credit.changes)) {
      errors.push(`${kit.name}: ${file} is in a paid kit; Unsplash photos must be reworked into new artwork (say how in "changes")`);
      continue;
    }
    const bytes = new Uint8Array(readFileSync(resolve(dir, file)));
    found.set(slot.key, { key: slot.key, hash: sha256(bytes), ext: ext === "jpeg" ? "jpg" : ext, bytes, credit });
  }
  return found;
}

/* ---------------- Writers ---------------- */

async function zipBytes(zip: JSZip) {
  zip.forEach((_, f) => (f.date = FIXED_DATE));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE", compressionOptions: { level: 9 } });
}

/** The kit as a service package (altar-package/1), laid out and checksummed as the app's exporter does. */
async function writeAltar(b: BuiltKit, photos: Photo[]) {
  const kit = b.spec;
  const zip = new JSZip();
  const entries: { path: string; size: number; sha256: string }[] = [];
  const add = (path: string, bytes: Uint8Array, store = false) => {
    zip.file(path, bytes, store ? { compression: "STORE" } : {});
    entries.push({ path, size: bytes.length, sha256: sha256(bytes) });
  };
  const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));
  add("service.json", json(b.service));
  add("resources.json", json([...b.themes, ...b.breakers]));
  for (const p of photos) add(`assets/${p.hash}.${p.ext}`, p.bytes, true);
  add(
    "assets.json",
    json(photos.map((p) => ({ hash: p.hash, name: `${kit.name} ${p.key} - Photo by ${p.credit.photographer} on Unsplash.${p.ext}`, ext: p.ext, kind: "image" }))),
  );
  const fonts = [...new Set(b.themes.flatMap((t) => [t.data.text.fontFamily, t.data.heading.fontFamily]))];
  const manifest = {
    format: "altar-package/1",
    schemaVersion: 1,
    minReaderVersion: "0.1.0",
    packageId: `${kit.id}@${kit.version}`,
    createdAt: `${kit.added}T00:00:00.000Z`,
    app: "Altar Studio",
    serviceName: b.service.name,
    requirements: { bibles: ["kjv"], feeds: [], fonts },
    kit: { id: kit.id, name: kit.name, version: kit.version, occasion: kit.occasion },
    checksumsAlgorithm: "sha256",
    missingAssets: [],
    entries,
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  return zipBytes(zip);
}

/** The kit as a theme kit file (altar-theme/1): one import in the app, update in place, Apply kit. */
async function writeAltarTheme(b: BuiltKit, photos: Photo[], lt: Uint8Array, credits: unknown[], cover: Uint8Array | null) {
  const kit = b.spec;
  const zip = new JSZip();
  const entries: { path: string; size: number; sha256: string }[] = [];
  const add = (path: string, bytes: Uint8Array, store = false) => {
    zip.file(path, bytes, store ? { compression: "STORE" } : {});
    entries.push({ path, size: bytes.length, sha256: sha256(bytes) });
  };
  const json = (v: unknown) => new TextEncoder().encode(JSON.stringify(v, null, 2));
  // The first breaker of each role is the one Apply kit uses (logo: the Ctrl+L logo breaker).
  const roles: Record<string, string> = {};
  kit.breakers.forEach((s, i) => (roles[s.role] ??= b.breakers[i].id));
  add(
    "kit.json",
    json({
      defaults: Object.fromEntries(b.themes.map((t) => [t.data.appliesTo[0], t.id])),
      breakers: roles,
    }),
  );
  add("resources.json", json([...b.themes, ...b.breakers]));
  for (const p of photos) add(`assets/${p.hash}.${p.ext}`, p.bytes, true);
  add(
    "assets.json",
    json(photos.map((p) => ({ hash: p.hash, name: `${kit.name} ${p.key} - Photo by ${p.credit.photographer} on Unsplash.${p.ext}`, ext: p.ext, kind: "image" }))),
  );
  add("lowerthirds.altarlt", lt, true);
  add("sample/service.json", json(b.service));
  add("credits.json", json(credits));
  if (cover) add("preview/cover.jpg", cover, true);
  const fonts = [...new Set(b.themes.flatMap((t) => [t.data.text.fontFamily, t.data.heading.fontFamily]))];
  const manifest = {
    format: "altar-theme/1",
    id: kit.id,
    name: kit.name,
    version: kit.version,
    author: "Altar Studio",
    description: kit.description,
    occasion: kit.occasion,
    tier: kit.tier,
    license: kit.tier === "free" ? "Free to use and modify in any church or ministry production. Do not sell this kit." : "Licensed to one church, for all its computers. Do not resell or share this kit.",
    createdAt: `${kit.added}T00:00:00.000Z`,
    requirements: { bibles: ["kjv"], fonts },
    checksumsAlgorithm: "sha256",
    missingAssets: [],
    entries,
  };
  zip.file("manifest.json", JSON.stringify(manifest, null, 2));
  return zipBytes(zip);
}

function readMe(b: BuiltKit, photos: Photo[], files: { altar: string; lt: string; theme: string }) {
  const kit = b.spec;
  const lines = [
    `${kit.name} — Altar Studio theme kit ${kit.version}`,
    "",
    kit.description,
    "",
    "WHAT'S INSIDE",
    `  ${files.theme}   The whole kit in one file, for Altar Studio 1.1 and later`,
    `  ${files.altar}   Song, scripture, sermon and announcement themes, ${b.breakers.length} breakers${photos.length ? `, ${photos.length} background photos` : ""} and a sample service`,
    `  ${files.lt}   Lower-third pack: ${b.lowerThirds.map((t) => t.title.split(" · ").pop()).join(", ")}`,
    "",
    "INSTALL IN ALTAR STUDIO 1.1 AND LATER (one step)",
    `  Drag ${files.theme} onto the Altar Studio window, or choose Themes → Kits → Import kit… and pick it.`,
    "  Leave Apply kit ticked and click Install kit. Themes, breakers, photos, lower thirds and the sample",
    "  service arrive together, and the kit's themes become the workspace defaults.",
    "  Importing a newer version later updates the kit in place.",
    "",
    "INSTALL IN EARLIER VERSIONS (about 5 minutes; you don't need the .altartheme file)",
    `  1. Services → Import .altar → choose ${files.altar}. The themes, breakers and photos arrive with "${b.service.name}".`,
    `  2. Lower Thirds → New → Import pack (.altarlt)… → choose ${files.lt}.`,
    `  3. Themes: set "${kit.name} · Songs", "${kit.name} · Scripture" and "${kit.name} · Sermons & prayers" as`,
    "     Workspace default for Song, Scripture and Prayers & sermons.",
    `  4. Breakers: open "${kit.name} · Logo" (and any others you like) and choose your church logo.`,
    "",
    "Words in [brackets] in the sample service and breakers are placeholders: change them before the service.",
    "Every theme keeps text at 4.5 : 1 contrast or better and uses fonts bundled with Altar Studio.",
    "",
    "LICENCE",
    kit.tier === "free"
      ? "  Free to use and modify in any church or ministry production. Do not sell this kit."
      : "  Licensed to one church, for all its computers. Do not resell or share this kit.",
    "  Songs in the sample service are public domain; readings are from the King James Version.",
    "",
    "PHOTO CREDITS",
    ...(photos.length
      ? photos.map((p) => `  ${p.key}: Photo by ${p.credit.photographer} on Unsplash — ${p.credit.photoUrl} (${p.credit.changes})`)
      : ["  This version uses gradient backgrounds only; no photos."]),
    "",
  ];
  return lines.join("\r\n");
}

/* ---------------- Build ---------------- */

const errors: string[] = [];
const needed: string[] = [];
const catalog = [];
// The dim each photo needs for white text at 4.5 : 1 (written by prepare-kit-photos.swift).
const dimsFile = resolve(photosDir, "photo-dims.json");
const photoDims: Record<string, number> = existsSync(dimsFile) ? JSON.parse(readFileSync(dimsFile, "utf8")) : {};
const DIM_MARGIN = 0.05;
// Web-sized copies of the photos (<key>-web.jpg from prepare-kit-photos.swift) for the website's previews.
const webDir = resolve(outDir, "photos");
rmSync(webDir, { recursive: true, force: true });
mkdirSync(webDir, { recursive: true });
for (const kit of themeKitDesigns()) {
  errors.push(...kitProblems(kit, BUNDLED_FONTS, worstContrast));
  const photos = loadPhotos(kit, errors);
  const built = buildKit(kit, { verses, photo: (key) => photos.get(key) ?? null });
  const used = [...photos.values()].filter((p) => built.photosUsed.includes(p.key));
  for (const slot of kit.photos) {
    const need = photoDims[`${kit.slug}/${slot.key}`];
    if (!photos.has(slot.key)) continue;
    if (need === undefined) errors.push(`${kit.name}: no measured dim for ${kit.slug}/${slot.key} (run scripts/prepare-kit-photos.swift)`);
    else if (slot.dim < need + DIM_MARGIN - 1e-9) errors.push(`${kit.name}: photo "${slot.key}" has dim ${slot.dim}; it needs ${need} for 4.5 : 1, so set at least ${(need + DIM_MARGIN).toFixed(2)}`);
  }
  for (const slot of kit.photos) if (!photos.has(slot.key)) needed.push(`- **${kit.name}** · \`${kit.slug}/${slot.key}.jpg\` — ${slot.brief}. Used on: ${slot.uses.join(", ")}.`);
  if (errors.length) continue;

  const files = { altar: `${kit.slug}.altar`, lt: `${kit.slug}.${LT_PACK_EXT}`, theme: `${kit.slug}.altartheme` };
  const altar = await writeAltar(built, used);
  const lt = await writeLtPack({
    manifest: {
      format: LT_PACK_FORMAT,
      id: kit.id,
      name: kit.name,
      version: kit.version,
      author: "Altar Studio",
      description: `Lower thirds for the ${kit.name} theme kit.`,
      license: kit.tier === "free" ? "Free to use and modify in any church or ministry production." : "Licensed to one church, for all its computers.",
      templates: [],
    },
    templates: built.lowerThirds,
    assets: {},
  });
  // The hash ties each credit to its photo, so the app keeps the credit with the photo and an exported kit carries it on.
  const credits = used.map((p) => ({ ...p.credit, hash: p.hash, source: "Unsplash", licence: "https://unsplash.com/license" }));
  const webImage = new Map<string, string>();
  for (const p of used) {
    const web = resolve(photosDir, kit.slug, `${p.key}-web.jpg`);
    if (!existsSync(web)) {
      errors.push(`${kit.name}: ${kit.slug}/${p.key}-web.jpg is missing (run scripts/prepare-kit-photos.swift)`);
      continue;
    }
    const name = `${kit.slug}-${p.key}.jpg`;
    copyFileSync(web, resolve(webDir, name));
    webImage.set(p.hash, `photos/${name}`);
  }
  const webBackground = <B extends { type: string; assetHash?: string }>(bg: B) =>
    bg.type === "image" && bg.assetHash && webImage.has(bg.assetHash) ? { ...bg, image: webImage.get(bg.assetHash) } : bg;
  // The card's picture on the website: the song theme's photo, else the first photo breaker's.
  const coverBg = [built.themes.find((t) => t.data.appliesTo[0] === "song")?.data.background, ...built.breakers.filter((x) => !x.data.isLogo).map((x) => x.data.background)].find(
    (bg) => bg?.type === "image" && bg.assetHash,
  );
  const coverPhoto = coverBg ? used.find((p) => p.hash === coverBg.assetHash) : undefined;
  const coverFile = coverPhoto ? resolve(photosDir, kit.slug, `${coverPhoto.key}-web.jpg`) : "";
  const altarTheme = await writeAltarTheme(built, used, lt, credits, coverFile && existsSync(coverFile) ? new Uint8Array(readFileSync(coverFile)) : null);
  const kitZip = new JSZip();
  kitZip.file(files.theme, altarTheme, { compression: "STORE" });
  kitZip.file(files.altar, altar, { compression: "STORE" });
  kitZip.file(files.lt, lt, { compression: "STORE" });
  kitZip.file("Read me.txt", readMe(built, used, files));
  kitZip.file("credits.json", JSON.stringify(credits, null, 2) + "\n");
  const bytes = await zipBytes(kitZip);
  const file = `${kit.slug}-kit.zip`;
  writeFileSync(resolve(outDir, file), bytes);
  console.log(`${file.padEnd(36)} ${String(built.themes.length + built.breakers.length).padStart(2)} items  ${String(used.length).padStart(2)} photos  ${(bytes.length / 1024).toFixed(1)} KB`);

  catalog.push({
    id: kit.id,
    slug: kit.slug,
    name: kit.name,
    version: kit.version,
    added: kit.added,
    description: kit.description,
    occasion: kit.occasion,
    occasionLabel: OCCASION_LABEL[kit.occasion],
    tier: kit.tier,
    tone: kit.tone,
    palette: kit.palette,
    fonts: kit.fonts,
    file,
    size: bytes.length,
    parts: {
      themes: built.themes.map((t) => t.title),
      breakers: built.breakers.map((b) => b.title),
      lowerThirds: built.lowerThirds.map((t) => t.title),
      sampleService: built.service.name,
    },
    // What the website draws on the kit's page: each theme and breaker as the app styles it, a
    // photo background naming its web copy (relative to index.json) in `image`.
    designs: {
      themes: built.themes.map((t) => ({ part: t.data.appliesTo[0], title: t.title, data: { ...t.data, background: webBackground(t.data.background) } })),
      breakers: built.breakers.map((b) => ({ title: b.title, data: { ...b.data, background: webBackground(b.data.background) } })),
    },
    credits: credits.map(({ photographer, photographerUrl, photoUrl }) => ({ photographer, photographerUrl, photoUrl })),
  });
}

if (errors.length) {
  console.error(`\nTheme kit build failed:\n${errors.map((e) => `  ✗ ${e}`).join("\n")}`);
  process.exit(1);
}
writeFileSync(resolve(outDir, "index.json"), JSON.stringify({ format: KIT_CATALOG_FORMAT, kits: catalog }, null, 2) + "\n");
mkdirSync(photosDir, { recursive: true });
writeFileSync(
  resolve(photosDir, "photos-needed.md"),
  `# Photos still needed\n\nPick each by hand on unsplash.com (not Unsplash+): landscape, 4K or larger, a calm area for text, no recognisable people, logos or artworks. Crop to 16:9, grade to the kit's palette, save as <slug>/<key>.jpg (1080p), and add its entry to <slug>/credits.json. Kits build with gradients until then.\n\n${needed.join("\n") || "None."}\n`,
);
console.log(`Wrote ${catalog.length} kits to ${outDir}; ${needed.length} photo slots still open (see ${resolve(photosDir, "photos-needed.md")})`);
