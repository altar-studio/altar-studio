/* Install and export lower-third packs (.altarlt). Templates from a pack get stable library ids
 * (pack id + template key), so importing the same pack again updates them instead of adding
 * copies. Embedded images go through the normal asset import (deduplicated by content hash). */
import { toast } from "sonner";
import { api, assetUrl, confirmDialog, errorMessage, inTauri, pickFiles, pickSavePath } from "@/lib/api";
import { compareVersions, LT_PACK_EXT, LT_PACK_FORMAT, packTemplateId, readLtPack, remapAssets, slugify, templateAssetHashes, writeLtPack, type LtPack } from "@/lib/ltpack";
import type { LowerThirdData, Resource } from "@/lib/types";
import { useWorkspace } from "@/state/workspace";

/** Install one pack from bytes. Returns the number of templates installed, or 0 when cancelled. */
export async function installLtPack(bytes: Uint8Array, opts: { confirm?: boolean } = {}): Promise<{ pack: LtPack; installed: number; updated: number }> {
  const pack = await readLtPack(bytes);
  const { manifest } = pack;
  const existing = useWorkspace.getState().lowerThirds;
  const ids = pack.templates.map((t) => packTemplateId(manifest.id, t.key));
  const present = ids.map((id) => existing[id]).filter(Boolean) as Resource<LowerThirdData>[];
  const newer = present.find((r) => r.data.pack && compareVersions(r.data.pack.version, manifest.version) > 0);
  if (opts.confirm !== false) {
    const lines = [
      `Install “${manifest.name}” ${manifest.version}${manifest.author ? ` by ${manifest.author}` : ""}?`,
      "",
      `${pack.templates.length} lower third${pack.templates.length === 1 ? "" : "s"}: ${pack.templates.map((t) => t.title).join(", ")}`,
    ];
    if (present.length) lines.push("", `${present.length} already installed from this pack will be replaced (field values you saved to them are reset).`);
    if (newer) lines.push("", `Note: version ${newer.data.pack!.version} is installed, which is newer than this file.`);
    if (!(await confirmDialog(lines.join("\n"), "Import lower-third pack"))) return { pack, installed: 0, updated: 0 };
  }

  const hashMap: Record<string, string> = {};
  for (const [hash, a] of Object.entries(pack.assets)) {
    const asset = await api.assetImportBytes(a.name, a.bytes);
    useWorkspace.getState().upsertAsset(asset);
    hashMap[hash] = asset.hash;
  }
  const resources = pack.templates.map((t, i) => ({
    id: ids[i],
    kind: "lowerthird" as const,
    title: t.title,
    subtitle: manifest.name,
    searchText: `${t.title} ${manifest.name} ${manifest.author ?? ""}`.trim(),
    archived: false,
    data: { ...remapAssets(t.data, hashMap), pack: { id: manifest.id, name: manifest.name, version: manifest.version, key: t.key } },
  }));
  await api.librarySaveBatch(resources);
  await useWorkspace.getState().reloadKind("lowerthird");
  return { pack, installed: resources.length, updated: present.length };
}

/** "Import pack…": pick one or more .altarlt files and install them. */
export async function importLtPacks(): Promise<string | undefined> {
  const paths = await pickFiles({ title: "Import lower-third pack", multiple: true, filters: [{ name: "Lower-third pack", extensions: [LT_PACK_EXT] }] });
  let firstId: string | undefined;
  for (const path of paths) {
    try {
      const res = await installLtPack(await api.readBinaryFile(path));
      if (!res.installed) continue;
      firstId ??= packTemplateId(res.pack.manifest.id, res.pack.templates[0].key);
      toast.success(`Installed “${res.pack.manifest.name}”`, {
        description: `${res.installed} lower third${res.installed === 1 ? "" : "s"}${res.updated ? ` (${res.updated} updated)` : ""}`,
      });
    } catch (e) {
      toast.error("Could not import the pack — nothing was changed", { description: errorMessage(e) });
    }
  }
  return firstId;
}

/** An asset's bytes (desktop: from disk; browser: fetched). */
export async function assetBytes(hash: string): Promise<{ name: string; bytes: Uint8Array } | null> {
  const a = await api.assetGet(hash);
  if (!a?.path) return null;
  const bytes = inTauri ? await api.readBinaryFile(a.path) : new Uint8Array(await (await fetch(assetUrl(a.path)!)).arrayBuffer());
  return { name: `${hash}.${a.ext || "bin"}`, bytes };
}

/** Build a pack from library templates and save it (desktop: save dialog; browser: download). */
export async function exportLtPack(templates: Resource<LowerThirdData>[], meta: { name: string; author?: string; version?: string; description?: string }) {
  try {
    const assets: LtPack["assets"] = {};
    for (const t of templates)
      for (const h of templateAssetHashes(t.data)) {
        if (assets[h]) continue;
        const b = await assetBytes(h);
        if (b) assets[h] = b;
      }
    const used = new Set<string>();
    const packTemplates = templates.map((t) => {
      let key = t.data.pack?.key ?? slugify(t.title);
      for (let n = 2; used.has(key); n++) key = `${slugify(t.title)}-${n}`;
      used.add(key);
      // The pack reference describes where a template came from; the exported pack is its own source.
      const data: LowerThirdData = { ...t.data, pack: undefined };
      delete data.pack;
      return { key, title: t.title, data };
    });
    const bytes = await writeLtPack({
      manifest: {
        format: LT_PACK_FORMAT,
        id: `user.${slugify(meta.name)}`,
        name: meta.name,
        version: meta.version || "1.0.0",
        author: meta.author || undefined,
        description: meta.description || undefined,
        createdAt: new Date().toISOString(),
        templates: [],
      },
      templates: packTemplates,
      assets,
    });
    const file = `${slugify(meta.name)}.${LT_PACK_EXT}`;
    if (!inTauri) {
      const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: file });
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } else {
      const path = await pickSavePath({ title: "Export lower-third pack", defaultPath: file, filters: [{ name: "Lower-third pack", extensions: [LT_PACK_EXT] }] });
      if (!path) return false;
      await api.writePackFile(path, bytes);
    }
    toast.success("Pack exported", { description: `${packTemplates.length} lower third${packTemplates.length === 1 ? "" : "s"} · ${(bytes.length / 1024).toFixed(0)} KB` });
    return true;
  } catch (e) {
    toast.error("Export failed", { description: errorMessage(e) });
    return false;
  }
}
