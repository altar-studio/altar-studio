import { describe, expect, it } from "vitest";
import type { Resource } from "@/lib/types";
import { findUses, groupByKit, installedKits, kitIdOf, SAMPLE_USE, usesAfter, type KitRemovalPlan } from "@/themes/kitLibrary";

const kit = { id: "altar.kit.communion", name: "Holy Communion", version: "1.0.0" };
const res = (id: string, kind: string, data: Record<string, unknown> = {}): Resource =>
  ({ id, kind, title: id, subtitle: "", searchText: "", revision: 1, archived: false, createdAt: 0, updatedAt: 0, data }) as Resource;
const theme = res(`kit:${kit.id}:theme:song`, "theme", { appliesTo: ["song"], kit: { ...kit, key: "theme:song" } });
const breaker = res(`kit:${kit.id}:breaker:logo`, "breaker", { isLogo: true, kit: { ...kit, key: "breaker:logo" } });
const kitLt = res(`ltpack:${kit.id}:name`, "lowerthird", { pack: { id: kit.id, name: kit.name, version: "1.0.0", key: "name" } });
const otherLt = res("ltpack:altar.lt.broadcast:name", "lowerthird", { pack: { id: "altar.lt.broadcast", name: "Broadcast", version: "1.0.0", key: "name" } });
const own = res("my-theme", "theme", { appliesTo: ["song"] });

describe("theme kits in the library", () => {
  it("finds installed kits from themes and breakers", () => {
    expect(installedKits({ [theme.id]: theme, [own.id]: own } as never, { [breaker.id]: breaker } as never)).toEqual([kit]);
  });

  it("counts a lower-third pack as the kit's only when the pack id is a kit's", () => {
    const ids = new Set([kit.id]);
    expect(kitIdOf(kitLt, ids)).toBe(kit.id);
    expect(kitIdOf(otherLt, ids)).toBeNull();
    expect(kitIdOf(own, ids)).toBeNull();
  });

  it("groups own items first, then each kit, and filters", () => {
    const list = [own, theme, otherLt, kitLt];
    const all = groupByKit(list, [kit], "all");
    expect(all.map((g) => [g.kit?.id ?? null, g.items.map((r) => r.id)])).toEqual([
      [null, ["my-theme", "ltpack:altar.lt.broadcast:name"]],
      [kit.id, [theme.id, kitLt.id]],
    ]);
    expect(groupByKit(list, [kit], "own")[0].items.map((r) => r.id)).toEqual(["my-theme", "ltpack:altar.lt.broadcast:name"]);
    expect(groupByKit(list, [kit], kit.id).map((g) => g.items.length)).toEqual([2]);
    // An "all" view with no own items leaves out the empty group.
    expect(groupByKit([theme], [kit], "all").map((g) => g.kit?.id)).toEqual([kit.id]);
  });

  it("finds uses by exact id, not by prefix", () => {
    const uses = findUses([theme.id, breaker.id], [
      { label: "Sunday", text: JSON.stringify({ items: [{ themeId: theme.id }] }) },
      { label: "Other", text: JSON.stringify({ themeId: `${theme.id}-copy` }) },
      { label: "workspace defaults", text: JSON.stringify({ song: theme.id }) },
    ]);
    expect(uses.get(theme.id)).toEqual(["Sunday", "workspace defaults"]);
    expect(uses.has(breaker.id)).toBe(false);
  });

  it("frees items used only by the sample service when it is deleted too", () => {
    const sampleLabel = SAMPLE_USE;
    const plan: KitRemovalPlan = {
      kit,
      items: [theme, breaker],
      uses: new Map([
        [theme.id, [sampleLabel, "Sunday"]],
        [breaker.id, [sampleLabel]],
      ]),
      sample: { id: `kit:${kit.id}:sample`, name: "Holy Communion · Sample service", unchanged: true },
    };
    expect([...usesAfter(plan, false).keys()]).toEqual([theme.id, breaker.id]);
    const after = usesAfter(plan, true);
    expect(after.get(theme.id)).toEqual(["Sunday"]);
    expect(after.has(breaker.id)).toBe(false);
  });
});
