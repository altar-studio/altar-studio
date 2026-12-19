/* Theme kits: one matching look for a whole service (themes plan, phase 1).
 *
 * A kit is written as a compact KitSpec (src/themes/kitDesigns.ts) and turned by buildKit() into
 * the library resources, sample service and lower-third pack that scripts/build-theme-kits.ts
 * packs as <kit>.altar + <kit>.altarlt inside one ZIP. Every look is drawn with CSS gradients, so
 * a kit works with no media at all; photo slots (Unsplash stills, credited in credits.json) lay a
 * photo over a part when the kit's source folder has one, and the gradient stays its fallback.
 *
 * Node runs this file with type stripping (the build script), so it only uses relative imports
 * and no parameter properties or enums. */
import type { BackgroundRef, BreakerData, LowerThirdData, LowerThirdGradient, MarqueeSettings, PresentationData, Resource, ScheduleItem, ScheduleNode, ScriptureSnapshot, SongData, ThemeData } from "../lib/types";
import { Design, f, lt, shadow } from "../lowerthirds/packs.ts";
import { background, defaultMarquee, textStyle } from "../render/defaults.ts";

export const KIT_CATALOG_FORMAT = "altar-theme-catalog/1";

export type KitPart = "song" | "scripture" | "presentation" | "announcement";
export const KIT_PARTS: KitPart[] = ["song", "scripture", "presentation", "announcement"];

export type KitOccasion =
  | "everyday"
  | "wedding"
  | "communion"
  | "baptism"
  | "dedication"
  | "funeral"
  | "ordination"
  | "harvest"
  | "watchnight";

export const OCCASION_LABEL: Record<KitOccasion, string> = {
  everyday: "All year",
  wedding: "Wedding",
  communion: "Holy Communion",
  baptism: "Baptism",
  dedication: "Child dedication",
  funeral: "Funeral and memorial",
  ordination: "Ordination and induction",
  harvest: "Harvest and thanksgiving",
  watchnight: "Watch Night and New Year",
};

export type BreakerRole = "countdown" | "welcome" | "stand" | "offering" | "logo" | "moment";

export interface KitBreakerSpec {
  key: string;
  title: string;
  subtitle?: string;
  role: BreakerRole;
  /** CSS background; default the kit's breaker background. */
  background?: string;
}

/** A still photo the kit can carry. The builder looks for `<key>.jpg` (or .png/.webp) in the
 *  kit's source folder; with no file, the parts keep their gradients. */
export interface KitPhotoSlot {
  key: string;
  /** What to look for on Unsplash: subject, light, where the calm area for text sits. */
  brief: string;
  /** Parts (and breakers, as "breaker:<key>") that show this photo. Only light-text parts. */
  uses: (KitPart | `breaker:${string}`)[];
  /** Black overlay laid over the photo so text reaches 4.5 : 1 (0..0.9). */
  dim: number;
}

export interface KitSampleSong {
  title: string;
  authors: string[];
  /** [type, label, text]; songs are public domain only. */
  sections: [SongData["sections"][number]["type"], string, string][];
}

export interface KitReading {
  book: string; // KJV book id
  bookName: string;
  chapter: number;
  start: number;
  end: number;
}

export interface KitSample {
  songs: KitSampleSong[];
  readings: KitReading[];
  prayer: { title: string; slides: [heading: string, body: string, scripture?: string][] };
  sermon: { title: string; points: [heading: string, body: string, reference?: string][] };
  /** The occasion's own liturgy (vows, words of institution, the charge…), shown as slides. */
  liturgy?: { title: string; group: string; slides: [heading: string, body: string][] };
  announcements: [heading: string, body: string][];
}

export interface KitSpec {
  id: string; // "altar.kit.<slug>": stable, names every library item the kit installs
  slug: string;
  name: string;
  version: string;
  added: string; // YYYY-MM-DD
  description: string;
  occasion: KitOccasion;
  tier: "free" | "premium";
  /** Light kits set dark text on pale backgrounds; dark kits the reverse. */
  tone: "light" | "dark";
  palette: string[];
  fonts: { heading: string; body: string; scripture: string };
  ink: { text: string; heading: string; accent: string; footer: string };
  backgrounds: Record<KitPart | "breaker", string>;
  breakerInk: string;
  photos: KitPhotoSlot[];
  breakers: KitBreakerSpec[];
  lowerThirds: {
    panel: LowerThirdGradient;
    text: string;
    accent: string;
    tabText: string;
    occasion: { title: string; headline: string; subtext: string };
  };
  sample: KitSample;
}

/** What the build script supplies: scripture text and any photos found for the kit. */
export interface KitEnv {
  verses(book: string, chapter: number, start: number, end: number): string[];
  photo(key: string): { hash: string } | null;
}

export interface BuiltKit {
  spec: KitSpec;
  themes: Resource<ThemeData>[];
  breakers: Resource<BreakerData>[];
  service: { name: string; serviceDate: null; notes: string; data: { items: ScheduleNode[] } };
  lowerThirds: { key: string; title: string; data: LowerThirdData }[];
  marquee: MarqueeSettings;
  /** Photo slots that had a file and are used by the kit. */
  photosUsed: string[];
}

export const PART_LABEL: Record<KitPart, string> = { song: "Songs", scripture: "Scripture", presentation: "Sermons & prayers", announcement: "Announcements" };

export const themeId = (kit: KitSpec, part: KitPart) => `kit:${kit.id}:theme:${part}`;
export const breakerId = (kit: KitSpec, key: string) => `kit:${kit.id}:breaker:${key}`;

function photoBackground(kit: KitSpec, env: KitEnv, use: KitPhotoSlot["uses"][number], css: string, used: Set<string>): BackgroundRef {
  const slot = kit.photos.find((p) => p.uses.includes(use));
  const photo = slot ? env.photo(slot.key) : null;
  if (!slot || !photo) return background({ type: "gradient", gradient: css });
  used.add(slot.key);
  return background({ type: "image", assetHash: photo.hash, fit: "fill", dim: slot.dim, fallbackColor: firstColor(css) });
}

function firstColor(css: string) {
  return /#[0-9a-fA-F]{6}/.exec(css)?.[0] ?? "#000000";
}

function kitTheme(kit: KitSpec, part: KitPart, bg: BackgroundRef): ThemeData {
  const photo = bg.type === "image";
  const light = kit.tone === "light" && !photo;
  // Over a dimmed photo, text is always white.
  const ink = photo ? { ...kit.ink, text: "#ffffff", heading: "#ffffff", footer: "rgba(255,255,255,0.8)" } : kit.ink;
  const shade = light
    ? { shadow: { enabled: false, color: "rgba(0,0,0,0)", blur: 0, x: 0, y: 0 } }
    : { shadow: { enabled: true, color: "rgba(0,0,0,0.6)", blur: 14, x: 0, y: 3 } };
  const heading = textStyle({ fontFamily: kit.fonts.heading, fontSize: 92, fontWeight: 700, color: ink.heading, valign: "top", ...shade });
  const base: ThemeData = {
    appliesTo: [part],
    background: bg,
    text: textStyle({ fontFamily: kit.fonts.body, fontSize: 84, fontWeight: 600, color: ink.text, ...shade }),
    heading,
    footer: { show: true, fontSize: 30, color: ink.footer, align: "center" },
    margins: { top: 7, right: 7, bottom: 9, left: 7 },
    minFontSize: 40,
    verseNumbers: true,
  };
  if (part === "scripture") {
    base.text = textStyle({ fontFamily: kit.fonts.scripture, fontSize: 68, fontWeight: 400, color: ink.text, align: "left", lineHeight: 1.32, ...shade });
    base.footer = { show: true, fontSize: 34, color: photo ? kit.ink.accent : ink.footer, align: "right" };
  }
  if (part === "presentation" || part === "announcement") {
    base.text = textStyle({ fontFamily: kit.fonts.body, fontSize: 60, fontWeight: 500, color: ink.text, align: "left", valign: "top", lineHeight: 1.35, ...shade });
    base.heading = { ...heading, align: "left", color: part === "announcement" && kit.tone === "dark" ? kit.ink.accent : ink.heading };
  }
  return base;
}

function resource<T>(id: string, kind: "theme" | "breaker", title: string, subtitle: string, data: T, at: number): Resource<T> {
  return { id, kind, title, subtitle, searchText: `${title} ${subtitle}`.toLowerCase(), data, revision: 1, archived: false, createdAt: at, updatedAt: at };
}

function kitLowerThirds(kit: KitSpec) {
  const L = kit.lowerThirds;
  const panel = { gradient: L.panel, radius: 14, shadow: shadow(22, 10, 0.35) };
  const head = { fontFamily: kit.fonts.heading, fontWeight: 600, color: L.text };
  const body = { fontFamily: kit.fonts.body, fontWeight: 500, color: L.accent };
  const build = { bar: "wipe", block: "pop", round: "pop", image: "pop", from: "left", spread: 320, dur: 520, ease: "out" } as const;

  const name = new Design()
    .rect("Panel", [140, 826, 960, 156], panel)
    .rect("Accent", [140, 826, 10, 156], { fill: L.accent, radius: 4 })
    .text("Name", [186, 840, 880, 84], "{{headline}}", { ...head, fontSize: 60 })
    .text("Role", [186, 920, 880, 48], "{{subtext}}", { ...body, fontSize: 32 });

  const scripture = new Design()
    .rect("Panel", [140, 786, 1640, 218], panel)
    .rect("Accent", [140, 786, 10, 218], { fill: L.accent, radius: 4 })
    .text("Reference", [186, 802, 1560, 52], "{{reference}}", { ...head, fontSize: 36, color: L.accent })
    .text("Verse", [186, 860, 1560, 130], "{{verse_text}}", { fontFamily: kit.fonts.scripture, fontWeight: 400, color: L.text, fontSize: 38, valign: "top", lineHeight: 1.3 });

  const notice = new Design()
    .rect("Tab", [140, 768, 360, 58], { fill: L.accent, radius: 8, build: { move: "drop", at: 0.6 } })
    .text("Label", [140, 768, 360, 58], "{{label}}", { fontFamily: kit.fonts.body, fontWeight: 700, fontSize: 26, color: L.tabText, align: "center", uppercase: true, letterSpacing: 0.08 })
    .rect("Panel", [140, 832, 1200, 142], panel)
    .text("Headline", [184, 842, 1120, 74], "{{headline}}", { ...head, fontSize: 54 })
    .text("Details", [184, 914, 1120, 48], "{{subtext}}", { ...body, fontSize: 30 });

  const moment = new Design()
    .rect("Panel", [430, 816, 1060, 176], panel)
    .rect("Rule", [860, 834, 200, 4], { fill: L.accent, radius: 2, build: { move: "wipe-c", at: 0.4 } })
    .text("Headline", [470, 846, 980, 86], "{{headline}}", { ...head, fontSize: 62, align: "center" })
    .text("Details", [470, 930, 980, 46], "{{subtext}}", { ...body, fontSize: 30, align: "center" });

  return [
    { key: "name", title: `${kit.name} · Name`, data: lt(name, [f("headline", "Name", "Grace Owusu"), f("subtext", "Role", "Worship Leader")], undefined, build) },
    {
      key: "scripture",
      title: `${kit.name} · Scripture`,
      data: lt(scripture, [f("reference", "Reference", "Psalm 118:24", { binding: "scripture.reference" }), f("verse_text", "Verse text", "This is the day which the LORD hath made; we will rejoice and be glad in it.", { binding: "scripture.text" })], undefined, build),
    },
    { key: "notice", title: `${kit.name} · Announcement`, data: lt(notice, [f("label", "Label", "Coming up"), f("headline", "Headline", "Fellowship lunch"), f("subtext", "Details", "Straight after the service · Church hall")], undefined, build) },
    { key: "moment", title: `${kit.name} · ${L.occasion.title}`, data: lt(moment, [f("headline", "Headline", L.occasion.headline), f("subtext", "Details", L.occasion.subtext)], undefined, { ...build, from: "center", bar: "wipe-c" }) },
  ];
}

export function buildKit(kit: KitSpec, env: KitEnv): BuiltKit {
  const at = Date.parse(`${kit.added}T00:00:00Z`);
  const used = new Set<string>();

  const themes = KIT_PARTS.map((part) => {
    const data = kitTheme(kit, part, photoBackground(kit, env, part, kit.backgrounds[part], used));
    return resource(themeId(kit, part), "theme", `${kit.name} · ${PART_LABEL[part]}`, PART_LABEL[part], data, at);
  });

  const breakers = kit.breakers.map((b) => {
    const css = b.background ?? kit.backgrounds.breaker;
    const bg = photoBackground(kit, env, `breaker:${b.key}`, css, used);
    const data: BreakerData = {
      mode: "held",
      durationMs: 1500,
      background: bg,
      logoScale: b.role === "logo" ? 45 : 28,
      title: b.title,
      subtitle: b.subtitle ?? "",
      titleColor: bg.type === "image" ? "#ffffff" : kit.breakerInk,
      ...(b.role === "logo" ? { isLogo: true } : {}),
    };
    return resource(breakerId(kit, b.key), "breaker", `${kit.name} · ${b.title || "Logo"}`, "Held", data, at);
  });

  const marquee = defaultMarquee({ fill: firstColor(kit.backgrounds.breaker), color: kit.tone === "light" ? kit.ink.text : "#ffffff" });
  if (kit.tone === "light") marquee.fill = "#ffffff";

  return { spec: kit, themes, breakers, service: sampleService(kit, env, breakers, marquee), lowerThirds: kitLowerThirds(kit), marquee, photosUsed: [...used].sort() };
}

/* ---------------- Sample service ---------------- */

function sampleService(kit: KitSpec, env: KitEnv, breakers: Resource<BreakerData>[], marquee: MarqueeSettings): BuiltKit["service"] {
  let n = 0;
  const id = () => `${kit.slug}-${++n}`;
  const S = kit.sample;
  const theme = (part: KitPart) => themeId(kit, part);
  const item = (kind: ScheduleItem["kind"], title: string, snapshot: unknown, part?: KitPart): ScheduleItem => ({ type: "item", id: id(), kind, title, snapshot, ...(part ? { themeId: theme(part) } : {}) });
  const breakerItem = (r: Resource<BreakerData>): ScheduleItem => ({ ...item("breaker", r.title, { title: r.title, data: r.data }), sourceId: r.id, sourceRevision: 1 });
  const byRole = (role: BreakerRole) => kit.breakers.flatMap((b, i) => (b.role === role ? [breakers[i]] : []));
  const group = (name: string, children: ScheduleItem[]): ScheduleNode => ({ type: "group", id: id(), name, children });

  const song = (s: KitSampleSong): ScheduleItem => {
    const sections = s.sections.map(([type, label, text]) => ({ id: id(), type, label, short: label.replace(/[^A-Z0-9]/g, "") || label.slice(0, 2), text }));
    const data: SongData = { contentType: "hymn", authors: s.authors, copyright: "Public domain", language: "en", tags: [kit.occasion], sections, arrangement: [], linesPerSlide: 2, themeId: theme("song") };
    return item("hymn", s.title, data, "song");
  };
  const reading = (r: KitReading): ScheduleItem => {
    const text = env.verses(r.book, r.chapter, r.start, r.end);
    const snap: ScriptureSnapshot = {
      translation: "kjv",
      translationName: "King James Version",
      book: r.book,
      bookName: r.bookName,
      chapter: r.chapter,
      start: r.start,
      end: r.end,
      verses: text.map((t, i) => ({ verse: r.start + i, text: t })),
      attribution: "KJV",
    };
    const ref = r.start === r.end ? `${r.bookName} ${r.chapter}:${r.start}` : `${r.bookName} ${r.chapter}:${r.start}-${r.end}`;
    return item("scripture", `${ref} (KJV)`, snap, "scripture");
  };
  const pres = (subtype: PresentationData["subtype"], title: string, slides: PresentationData["slides"], part: KitPart): ScheduleItem => {
    const data: PresentationData = { subtype, slides, themeId: theme(part), ...(subtype === "announcement" ? { format: "slides" as const, marquee } : {}) };
    const kind = subtype === "prayer" ? "prayer" : subtype === "sermon" ? "sermon" : "slides";
    return item(kind, title, data, part);
  };

  const prayer = pres(
    "prayer",
    S.prayer.title,
    [{ id: id(), kind: "title", heading: S.prayer.title }, ...S.prayer.slides.map(([heading, body, scripture]) => ({ id: id(), kind: "prayer" as const, heading, body, ...(scripture ? { scripture } : {}) }))],
    "presentation",
  );
  const sermon = pres(
    "sermon",
    `MESSAGE — ${S.sermon.title}`,
    [{ id: id(), kind: "title", heading: S.sermon.title }, ...S.sermon.points.map(([heading, body, reference]) => ({ id: id(), kind: "point" as const, heading, body, ...(reference ? { reference } : {}) }))],
    "presentation",
  );
  const notices = pres(
    "announcement",
    "Announcements",
    S.announcements.map(([heading, body]) => ({ id: id(), kind: "free" as const, heading, body })),
    "announcement",
  );

  const items: ScheduleNode[] = [];
  byRole("countdown").forEach((b) => items.push(breakerItem(b)));
  byRole("welcome").forEach((b) => items.push(breakerItem(b)));
  items.push(group("CALL TO WORSHIP", [...byRole("stand").map(breakerItem), song(S.songs[0]), prayer]));
  items.push(group("READINGS", S.readings.map(reading)));
  items.push(sermon);
  if (S.liturgy) {
    const lit = pres("slides", S.liturgy.title, S.liturgy.slides.map(([heading, body]) => ({ id: id(), kind: "free" as const, heading, body })), "presentation");
    items.push(group(S.liturgy.group, [lit, ...byRole("moment").map(breakerItem)]));
  } else byRole("moment").forEach((b) => items.push(breakerItem(b)));
  items.push(group("RESPONSE", [...S.songs.slice(1).map(song), ...byRole("offering").map(breakerItem)]));
  items.push(notices);
  byRole("logo").forEach((b) => items.push(breakerItem(b)));

  return {
    name: `${kit.name} · Sample service`,
    serviceDate: null,
    notes: `Sample service from the ${kit.name} theme kit. Names, dates and details in brackets are placeholders: change them before the service. Songs are public domain; readings are from the King James Version.`,
    data: { items },
  };
}

/* ---------------- Checks ---------------- */

/** Problems that must stop a kit build: fonts that are not bundled, low contrast, broken photo slots. */
export function kitProblems(kit: KitSpec, bundledFonts: string[], worstContrast: (text: string, bg: string, dim?: number) => number): string[] {
  const out: string[] = [];
  for (const font of Object.values(kit.fonts)) if (!bundledFonts.includes(font)) out.push(`${kit.name}: font "${font}" is not bundled with the app`);
  const env: KitEnv = { verses: (_b, _c, s, e) => Array.from({ length: e - s + 1 }, () => "x"), photo: () => null };
  const built = buildKit(kit, env);
  for (const t of built.themes) {
    const bg = t.data.background.gradient ?? "";
    for (const [what, color] of [["text", t.data.text.color], ["heading", t.data.heading.color], ["footer", t.data.footer.color]] as const) {
      const c = worstContrast(color, bg);
      if (c < 4.5) out.push(`${t.title}: ${what} ${color} is ${c.toFixed(2)} : 1 over its background (needs 4.5)`);
    }
  }
  for (const b of built.breakers) {
    if (!b.data.title) continue;
    const c = worstContrast(b.data.titleColor ?? "#ffffff", b.data.background.gradient ?? "");
    if (c < 4.5) out.push(`${b.title}: title is ${c.toFixed(2)} : 1 over its background (needs 4.5)`);
  }
  const keys = new Set(kit.breakers.map((b) => b.key));
  for (const p of kit.photos) {
    if (p.dim < 0.3) out.push(`${kit.name}: photo "${p.key}" needs a dim of at least 0.3 for text over it`);
    for (const use of p.uses) {
      if (use.startsWith("breaker:") && !keys.has(use.slice(8))) out.push(`${kit.name}: photo "${p.key}" names an unknown breaker "${use}"`);
      if (!use.startsWith("breaker:") && kit.tone === "light") out.push(`${kit.name}: photo "${p.key}" is on the ${use} theme, but light kits keep dark text; use photos on breakers only`);
    }
  }
  for (const role of ["welcome", "stand", "offering", "logo"] as const) if (!kit.breakers.some((b) => b.role === role)) out.push(`${kit.name}: no ${role} breaker`);
  return out;
}
