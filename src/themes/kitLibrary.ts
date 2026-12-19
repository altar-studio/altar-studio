/* Theme kits in the library: which kit an item came from, grouping for the Kits filter, and where
 * items are used (for Remove kit). No app state here, so it can be tested on its own. */
import type { BreakerData, Resource, ThemeData } from "@/lib/types";

/** A kit installed in the library, found through its items' kit references. */
export interface InstalledKit {
  id: string;
  name: string;
  version: string;
}

/** The library's kits, by name. Lower thirds count when their pack id is a kit's id. */
export function installedKits(themes: Record<string, Resource<ThemeData>>, breakers: Record<string, Resource<BreakerData>>): InstalledKit[] {
  const kits = new Map<string, InstalledKit>();
  for (const r of [...Object.values(themes), ...Object.values(breakers)]) {
    const k = r.data.kit;
    if (k && !kits.has(k.id)) kits.set(k.id, { id: k.id, name: k.name, version: k.version });
  }
  return [...kits.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** The kit an item came from: a theme or breaker's kit reference, or a lower third's pack when that pack is a kit. */
export function kitIdOf(r: Resource, kitIds: Set<string>): string | null {
  const d = r.data as { kit?: { id: string }; pack?: { id: string } } | null;
  if (d?.kit?.id) return d.kit.id;
  if (r.kind === "lowerthird" && d?.pack?.id && kitIds.has(d.pack.id)) return d.pack.id;
  return null;
}

export type KitFilterValue = "all" | "own" | (string & {});

export interface KitGroup<T> {
  /** Null for the church's own items. */
  kit: InstalledKit | null;
  items: T[];
}

/** Items to show under the filter: in "all", the church's own items first, then each kit's under its name. */
export function groupByKit<T extends Resource>(list: T[], kits: InstalledKit[], filter: KitFilterValue): KitGroup<T>[] {
  const ids = new Set(kits.map((k) => k.id));
  const own = list.filter((r) => !kitIdOf(r, ids));
  if (filter === "own") return [{ kit: null, items: own }];
  const groups: KitGroup<T>[] = filter === "all" ? [{ kit: null, items: own }] : [];
  for (const kit of kits) {
    if (filter !== "all" && filter !== kit.id) continue;
    groups.push({ kit, items: list.filter((r) => kitIdOf(r, ids) === kit.id) });
  }
  return groups.filter((g) => g.items.length || filter !== "all");
}

/** Where each of `ids` is used: the labels of the texts (JSON of services, library items, settings) holding it. */
export function findUses(ids: string[], texts: { label: string; text: string }[]): Map<string, string[]> {
  const uses = new Map<string, string[]>();
  for (const id of ids) {
    const needle = JSON.stringify(id);
    const where = texts.filter((t) => t.text.includes(needle)).map((t) => t.label);
    if (where.length) uses.set(id, [...new Set(where)]);
  }
  return uses;
}

export interface KitRemovalPlan {
  kit: InstalledKit;
  /** The kit's themes, breakers and lower thirds. */
  items: Resource[];
  /** Item id → where it is used (services, songs, presentations, settings). */
  uses: Map<string, string[]>;
  /** The kit's sample service, if it is still in the workspace; `unchanged` when never saved since install. */
  sample: { id: string; name: string; unchanged: boolean } | null;
}

/** How a use by the kit's own sample service is labelled. */
export const SAMPLE_USE = "the kit's sample service";

/** Uses that remain when the sample service is deleted along with the kit. */
export function usesAfter(plan: KitRemovalPlan, deleteSample: boolean): Map<string, string[]> {
  if (!deleteSample || !plan.sample) return plan.uses;
  const out = new Map<string, string[]>();
  for (const [id, where] of plan.uses) {
    const rest = where.filter((w) => w !== SAMPLE_USE);
    if (rest.length) out.set(id, rest);
  }
  return out;
}
