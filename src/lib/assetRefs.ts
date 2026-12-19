/* Media referenced from library data, services and snapshots, for packages and kits. */

const ASSET_KEYS = new Set(["assetHash", "logoHash", "imageHash", "sourceHash"]);

/** Add every asset hash `v` refers to (at any depth) to `out`. */
export function collectAssetHashes(v: unknown, out: Set<string>) {
  if (!v || typeof v !== "object") return;
  if (Array.isArray(v)) {
    v.forEach((x) => collectAssetHashes(x, out));
    return;
  }
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (ASSET_KEYS.has(k) && typeof val === "string") out.add(val);
    else collectAssetHashes(val, out);
  }
}
