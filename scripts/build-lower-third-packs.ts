/* Regenerate the bundled lower-third packs (.altarlt) from src/lowerthirds/packs.ts.
 *
 *   node scripts/build-lower-third-packs.ts [outDir]
 *
 * outDir defaults to ../website/public/downloads/lower-thirds (served by the project website at
 * /downloads/lower-thirds/<file>). Also writes index.json there: a catalog the website can list.
 * Output is deterministic, so unchanged designs produce byte-identical files. */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { LT_PACK_EXT, LT_PACK_FORMAT, slugify, writeLtPack } from "../src/lib/ltpack.ts";
import { lowerThirdPackDesigns } from "../src/lowerthirds/packs.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = resolve(process.argv[2] ?? resolve(root, "../website/public/downloads/lower-thirds"));
mkdirSync(outDir, { recursive: true });

const catalog = [];
for (const p of lowerThirdPackDesigns()) {
  const file = `${slugify(p.name)}.${LT_PACK_EXT}`;
  const bytes = await writeLtPack({
    manifest: {
      format: LT_PACK_FORMAT,
      id: p.id,
      name: p.name,
      version: p.version,
      author: "Altar Studio",
      description: p.description,
      license: "Free to use and modify in any church or ministry production.",
      templates: [],
    },
    templates: p.templates,
    assets: {},
  });
  writeFileSync(resolve(outDir, file), bytes);
  catalog.push({ id: p.id, name: p.name, version: p.version, description: p.description, palette: p.palette, file, size: bytes.length, templates: p.templates.map((t) => t.title) });
  console.log(`${file.padEnd(24)} ${String(p.templates.length).padStart(2)} templates  ${(bytes.length / 1024).toFixed(1)} KB`);
}
writeFileSync(resolve(outDir, "index.json"), JSON.stringify({ format: "altar-lowerthird-catalog/1", packs: catalog }, null, 2) + "\n");
console.log(`Wrote ${catalog.length} packs to ${outDir}`);
