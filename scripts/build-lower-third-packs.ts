/* Regenerate the bundled lower-third packs (.altarlt) from src/lowerthirds/packs.ts.
 *
 *   node scripts/build-lower-third-packs.ts [outDir]
 *
 * outDir defaults to ../website/public/downloads/lower-thirds (served by the project website at
 * /downloads/lower-thirds/<file>). Every pack is written twice: animated (<name>.altarlt), and
 * still (<name>-still.altarlt: templates that never animate, installed alongside the animated
 * ones under their own pack id). Also writes index.json there: a catalog the website lists, with
 * each template's design and build so the website can draw it and play its build on. Output is
 * deterministic, so unchanged designs produce byte-identical files. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LT_PACK_EXT, LT_PACK_FORMAT, slugify, writeLtPack } from "../src/lib/ltpack.ts";
import { lowerThirdPackDesigns } from "../src/lowerthirds/packs.ts";
import { buildOf } from "../src/render/ltBuild.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(process.argv[2] ?? resolve(root, "../website/public/downloads/lower-thirds"));
mkdirSync(outDir, { recursive: true });

type PackDesign = ReturnType<typeof lowerThirdPackDesigns>[number];

/** Write one pack file; returns its file name and size. */
async function writePack(p: PackDesign, still: boolean) {
  const name = still ? `${p.name} (still)` : p.name;
  const file = `${slugify(name)}.${LT_PACK_EXT}`;
  const templates = still
    ? p.templates.map((t) => ({
        ...t,
        title: t.title.replace(p.name, name),
        // Cut in and out as well, for app versions from before lower-third animation.
        data: { ...t.data, still: true, animation: { ...t.data.animation, in: "cut" as const, out: "cut" as const } },
      }))
    : p.templates;
  const bytes = await writeLtPack({
    manifest: {
      format: LT_PACK_FORMAT,
      id: still ? `${p.id}-still` : p.id,
      name,
      version: p.version,
      author: "Altar Studio",
      description: still ? `${p.description} Still version: never animates.` : p.description,
      license: "Free to use and modify in any church or ministry production.",
      templates: [],
    },
    templates,
    assets: {},
  });
  writeFileSync(resolve(outDir, file), bytes);
  console.log(`${file.padEnd(32)} ${String(templates.length).padStart(2)} templates  ${(bytes.length / 1024).toFixed(1)} KB`);
  return { file, size: bytes.length };
}

const catalog = [];
for (const p of lowerThirdPackDesigns()) {
  const animated = await writePack(p, false);
  const still = await writePack(p, true);
  catalog.push({
    id: p.id,
    name: p.name,
    version: p.version,
    description: p.description,
    palette: p.palette,
    ...(p.added ? { added: p.added } : {}),
    file: animated.file,
    size: animated.size,
    still,
    templates: p.templates.map((t) => t.title),
    // What the website draws on the pack's card: each template's shapes, sample text and build on
    // (the template's own, or the one the app gives its pack).
    designs: p.templates.map((t) => ({
      title: t.title,
      elements: t.data.elements,
      fields: t.data.fields.map(({ key, value, binding, type }) => ({ key, value, binding, type })),
      build: buildOf({ ...t.data, pack: { id: p.id, name: p.name, version: p.version, key: t.key } }),
    })),
  });
}
writeFileSync(resolve(outDir, "index.json"), JSON.stringify({ format: "altar-lowerthird-catalog/1", packs: catalog }, null, 2) + "\n");
console.log(`Wrote ${catalog.length} packs (animated and still) to ${outDir}`);
