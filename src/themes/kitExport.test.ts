import { describe, expect, it } from "vitest";
import type { BreakerData, LowerThirdData, Resource, ThemeData } from "@/lib/types";
import { buildKitExport, newKitId, nextVersion, validKitId } from "./kitExport";

const res = <T,>(id: string, kind: string, data: T): Resource<T> =>
  ({ id, kind, title: id, subtitle: "", searchText: "", revision: 3, archived: false, createdAt: 0, updatedAt: 0, data }) as Resource<T>;
const photo = "a".repeat(64);
const logo = "b".repeat(64);
const kitRef = (key: string, role?: string) => ({ id: "altar.kit.communion", name: "Holy Communion", version: "1.0.0", key, ...(role ? { role } : {}) });

const kitSong = res<ThemeData>("kit:altar.kit.communion:theme:song", "theme", {
  appliesTo: ["song"],
  background: { type: "image", assetHash: photo },
  text: { fontFamily: "Inter" },
  heading: { fontFamily: "Lora" },
  kit: kitRef("theme:song"),
} as unknown as ThemeData);
const ownScripture = res<ThemeData>("t1", "theme", { appliesTo: ["scripture"], background: { type: "color", color: "#000" }, text: { fontFamily: "Inter" } } as unknown as ThemeData);
const kitLogo = res<BreakerData>("kit:altar.kit.communion:breaker:logo", "breaker", { mode: "held", isLogo: true, logoHash: logo, kit: kitRef("breaker:logo", "logo") } as unknown as BreakerData);
const kitWelcome = res<BreakerData>("kit:altar.kit.communion:breaker:welcome", "breaker", { mode: "held", themeId: "t1", kit: kitRef("breaker:welcome", "welcome") } as unknown as BreakerData);
const lt = res<LowerThirdData>("ltpack:altar.kit.communion:name", "lowerthird", { fields: [], pack: { id: "altar.kit.communion", name: "Holy Communion", version: "1.0.0", key: "name" } } as unknown as LowerThirdData);
const ownLt = res<LowerThirdData>("lt1", "lowerthird", { fields: [] } as unknown as LowerThirdData);

describe("Export kit", () => {
  it("keeps the keys of items exported under their own kit and keys the church's own by id", () => {
    const plan = buildKitExport({
      meta: { id: "altar.kit.communion", name: "Holy Communion", version: "1.1.0" },
      themes: [kitSong, ownScripture],
      breakers: [kitLogo, kitWelcome],
      lowerThirds: [lt, ownLt],
      defaults: { song: kitSong.id, scripture: "t1", presentation: "not-exported" },
      sample: { name: "Sample", data: { items: [{ kind: "song", themeId: "t1" }, { themeId: "elsewhere" }] } },
    });
    expect(plan.resources.map((r) => r.id)).toEqual([
      "kit:altar.kit.communion:theme:song",
      "kit:altar.kit.communion:theme:t1",
      "kit:altar.kit.communion:breaker:logo",
      "kit:altar.kit.communion:breaker:welcome",
    ]);
    expect(plan.kit.defaults).toEqual({ song: "kit:altar.kit.communion:theme:song", scripture: "kit:altar.kit.communion:theme:t1" });
    expect(plan.kit.breakers).toEqual({ welcome: "kit:altar.kit.communion:breaker:welcome", logo: "kit:altar.kit.communion:breaker:logo" });
    // References follow the new ids; data.kit is left for the importer to stamp.
    expect((plan.resources[3].data as { themeId: string }).themeId).toBe("kit:altar.kit.communion:theme:t1");
    expect(plan.resources.every((r) => !(r.data as { kit?: unknown }).kit)).toBe(true);
    expect((plan.sample!.data as { items: { themeId: string }[] }).items.map((i) => i.themeId)).toEqual(["kit:altar.kit.communion:theme:t1", "elsewhere"]);
    expect(plan.lowerThirds.map((t) => t.key)).toEqual(["name", "lt1"]);
    expect(plan.lowerThirds.every((t) => !t.data.pack)).toBe(true);
    expect(plan.assetHashes.sort()).toEqual([photo, logo]);
    expect(plan.previewHash).toBe(photo);
    expect(plan.manifest).toMatchObject({ format: "altar-theme/1", id: "altar.kit.communion", version: "1.1.0", requirements: { fonts: ["Inter", "Lora"] } });
  });

  it("makes keys unique and picks the chosen logo breaker", () => {
    const other = res<BreakerData>("kit:altar.kit.wedding:breaker:logo", "breaker", { mode: "held", isLogo: true, kit: { ...kitRef("breaker:logo", "logo"), id: "altar.kit.wedding" } } as unknown as BreakerData);
    const plan = buildKitExport({
      meta: { id: "user.kit.mix", name: "Mix", version: "1.0.0" },
      themes: [],
      breakers: [kitLogo, other],
      lowerThirds: [ownLt, { ...ownLt, id: "lt2" }],
      defaults: {},
      logoBreakerId: other.id,
    });
    expect(plan.resources.map((r) => r.id)).toEqual(["kit:user.kit.mix:breaker:logo", "kit:user.kit.mix:breaker:logo-2"]);
    expect(plan.kit.breakers.logo).toBe("kit:user.kit.mix:breaker:logo-2");
    expect(plan.lowerThirds.map((t) => t.key)).toEqual(["lt1", "lt1-2"]);
    expect(plan.previewHash).toBeUndefined();
  });

  it("leaves the church's own logo out, for the installing church's logo to fill", () => {
    const ltWithLogo = res<LowerThirdData>("lt3", "lowerthird", { fields: [{ key: "logo", type: "image", value: logo }, { key: "name", type: "text", value: "A" }] } as unknown as LowerThirdData);
    const plan = buildKitExport({
      meta: { id: "user.kit.x", name: "X", version: "1.0.0" },
      themes: [],
      breakers: [kitLogo],
      lowerThirds: [ltWithLogo],
      defaults: {},
      sample: { name: "S", data: { items: [{ kind: "breaker", snapshot: { logoHash: logo, title: "Logo" } }] } },
      churchLogoHash: logo,
    });
    expect(plan.sample!.data).toEqual({ items: [{ kind: "breaker", snapshot: { title: "Logo" } }] });
    expect((plan.resources[0].data as { logoHash?: string }).logoHash).toBeUndefined();
    expect(plan.lowerThirds[0].data.fields.map((f) => f.value)).toEqual(["", "A"]);
    expect(plan.assetHashes).toEqual([]);
  });

  it("names, ids and versions", () => {
    expect(newKitId("Grace Easter 2027!")).toBe("user.kit.grace-easter-2027");
    expect(validKitId(newKitId("Grace Easter"))).toBe(true);
    expect(validKitId("Bad Id")).toBe(false);
    expect(nextVersion("1.0.0")).toBe("1.1.0");
    expect(nextVersion("2.9.4")).toBe("2.10.0");
    expect(nextVersion(undefined)).toBe("1.0.0");
  });
});
