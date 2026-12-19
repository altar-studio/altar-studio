/* The bundled lower-third pack designs (13 packs × 3 variants). Pure data built from shapes,
 * gradients and text: no stock artwork. Logo slots are image fields the church fills in.
 *
 * scripts/build-lower-third-packs.ts turns these into .altarlt files for the website, so this file
 * must only use relative, type-only imports. Coordinates are on the 1920×1080 overlay canvas. */
import type { LowerThirdData, LowerThirdElement, LowerThirdField, LtBuild, TextStyle } from "../lib/types";

export interface PackDesign {
  id: string;
  name: string;
  version: string;
  description: string;
  /** A few representative colours, used by the website's pack listing. */
  palette: string[];
  /** When the pack was first published (YYYY-MM-DD); the website marks it new for a while. */
  added?: string;
  templates: { key: string; title: string; data: LowerThirdData }[];
}

/* ---------------- Builders ---------------- */

export type El = Omit<LowerThirdElement, "id" | "type" | "x" | "y" | "w" | "h">;
export type Box = [x: number, y: number, w: number, h: number];

export class Design {
  els: LowerThirdElement[] = [];
  private n = 0;
  private dx: number;
  private dy: number;
  // Plain fields (no parameter properties) so Node can run this file with type stripping.
  constructor(dx = 0, dy = 0) {
    this.dx = dx;
    this.dy = dy;
  }
  private box(b: Box) {
    return { x: Math.round(b[0] + this.dx), y: Math.round(b[1] + this.dy), w: Math.round(b[2]), h: Math.round(b[3]) };
  }
  rect(name: string, b: Box, o: El = {}) {
    this.els.push({ id: `${slug(name)}-${++this.n}`, type: "rect", name, ...this.box(b), ...o });
    return this;
  }
  text(name: string, b: Box, text: string, style: Partial<TextStyle>, o: El = {}) {
    this.els.push({ id: `${slug(name)}-${++this.n}`, type: "text", name, ...this.box(b), text, style: { valign: "middle", align: "left", lineHeight: 1.05, ...style }, ...o });
    return this;
  }
  image(name: string, b: Box, field: string, o: El = {}) {
    this.els.push({ id: `${slug(name)}-${++this.n}`, type: "image", name, ...this.box(b), field, fit: "contain", ...o });
    return this;
  }
  /** Circle logo badge: ring, inner disc, fallback text and a logo image slot on top. */
  badge(b: [x: number, y: number, diameter: number], ring: El, disc: El, textColor: string, font: Partial<TextStyle> = {}) {
    const [x, y, d] = b;
    const inset = Math.round(d * 0.07);
    this.rect("Badge ring", [x, y, d, d], { shape: "ellipse", shadow: { color: "rgba(0,0,0,0.35)", blur: 22, x: 0, y: 10 }, ...ring });
    this.rect("Badge disc", [x + inset, y + inset, d - inset * 2, d - inset * 2], { shape: "ellipse", ...disc });
    this.text("Badge text", [x + d * 0.16, y + d * 0.16, d * 0.68, d * 0.68], "{{badge}}", { fontFamily: "Bebas Neue", fontWeight: 400, fontSize: Math.round(d * 0.25), color: textColor, align: "center", lineHeight: 0.92, ...font });
    const li = Math.round(d * 0.17);
    this.image("Logo", [x + li, y + li, d - li * 2, d - li * 2], "logo", { fit: "contain" });
    return this;
  }
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

export const lin = (angle: number, ...stops: [string, number][]) => ({ type: "linear" as const, angle, stops: stops.map(([color, at]) => ({ color, at })) });
export const rad = (...stops: [string, number][]) => ({ type: "radial" as const, stops: stops.map(([color, at]) => ({ color, at })) });
export const shadow = (blur = 18, y = 8, a = 0.4) => ({ color: `rgba(0,0,0,${a})`, blur, x: 0, y });

export const f = (key: string, label: string, value: string, extra: Partial<LowerThirdField> = {}): LowerThirdField => ({ key, label, value, binding: "none", ...extra });
export const LOGO = f("logo", "Logo (optional)", "", { type: "image" });
const CLOCK = f("time", "Time", "", { binding: "clock.time" });

export function lt(d: Design, fields: LowerThirdField[], anim: LowerThirdData["animation"] = { in: "slide", out: "fade", durationMs: 450 }, build?: LtBuild): LowerThirdData {
  return { source: "native", anchor: "canvas", animation: anim, fields, elements: d.els, ...(build ? { build } : {}) };
}

/* Shape helpers for the packs below. Polygon points are in % of the element box. */

const pct = (v: number, of: number) => Math.round((v / of) * 10000) / 100;

/** A thin slanted strip, `t` px wide, from x1 at the top (y) to x2 at the bottom (y + h). */
function strip(d: Design, name: string, x1: number, x2: number, y: number, h: number, t: number, o: El = {}) {
  const left = Math.min(x1, x2);
  const w = Math.abs(x1 - x2) + t;
  const points: [number, number][] = [[pct(x1 - left, w), 0], [pct(x1 - left + t, w), 0], [pct(x2 - left + t, w), 100], [pct(x2 - left, w), 100]];
  return d.rect(name, [left, y, w, h], { shape: "polygon", points, ...o });
}

/** `n` slanted strips in a row ("///" when lean > 0, "\\\\\\" when lean < 0). */
function slashes(d: Design, x: number, y: number, h: number, n: number, t: number, gap: number, lean: number, o: El = {}) {
  for (let i = 0; i < n; i++) {
    const at = x + i * (t + gap);
    strip(d, "Slash", lean > 0 ? at + lean : at, lean > 0 ? at : at - lean, y, h, t, o);
  }
  return d;
}

/** A row of `n` round dots. */
function dots(d: Design, x: number, y: number, n: number, size: number, gap: number, color: string, o: El = {}) {
  for (let i = 0; i < n; i++) d.rect("Dot", [x + i * (size + gap), y, size, size], { shape: "ellipse", fill: color, ...o });
  return d;
}

/** Outline edges of a slanted bar (skew S, like the bars it frames), drawn as thin shapes since an
 *  outline cannot follow a slant. Horizontal edges grow along, slanted ones draw downwards. */
function slantFrame(d: Design, b: Box, skew: number, t: number, color: string, sides: ("top" | "bottom" | "left" | "right")[], o: El = {}) {
  const [x, y, w, h] = b;
  const off = Math.min(w / 2, Math.abs(Math.tan((skew * Math.PI) / 180) * h));
  const th = Math.round(t / Math.cos((skew * Math.PI) / 180));
  const [tl, tr, br, bl] = skew > 0 ? [x + off, x + w, x + w - off, x] : [x, x + w - off, x + w, x + off];
  const edge: El = { fill: color, ...o };
  if (sides.includes("top")) d.rect("Frame top", [tl, y, tr - tl, t], { ...edge, build: { move: "grow", ...o.build } });
  if (sides.includes("bottom")) d.rect("Frame bottom", [bl, y + h - t, br - bl, t], { ...edge, build: { move: "grow", ...o.build } });
  if (sides.includes("left")) strip(d, "Frame left", tl, bl, y, h, th, { ...edge, build: { move: "wipe-down", ...o.build } });
  if (sides.includes("right")) strip(d, "Frame right", tr - th, br - th, y, h, th, { ...edge, build: { move: "wipe-down", ...o.build } });
  return d;
}

/** Points for a shape with a round left end (radius h/2) and a straight right edge running from
 *  topX at the top to bottomX at the bottom (px from the box's left). */
function roundLeft(w: number, h: number, topX: number, bottomX: number, steps = 12): [number, number][] {
  const r = h / 2;
  const pts: [number, number][] = [[pct(topX, w), 0], [pct(bottomX, w), 100]];
  for (let i = 0; i <= steps; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / steps;
    pts.push([pct(r + r * Math.cos(a), w), pct(r + r * Math.sin(a), h)]);
  }
  return pts;
}

const CHEVRON_RIGHT: [number, number][] = [[0, 0], [36, 0], [100, 50], [36, 100], [0, 100], [64, 50]];
const CHEVRON_UP: [number, number][] = [[0, 100], [0, 64], [50, 0], [100, 64], [100, 100], [50, 36]];

const BEBAS = { fontFamily: "Bebas Neue", fontWeight: 400 };
const MONT = { fontFamily: "Montserrat Variable" };
const OUTFIT = { fontFamily: "Outfit Variable" };
const INTER = { fontFamily: "Inter Variable" };

/* ---------------- 1. Slant Blue ---------------- */

function slantBlue(): PackDesign {
  const S = 30; // slant in degrees
  const blue = lin(180, ["#2f63d8", 0], ["#1a3fa6", 55], ["#0f2a78", 100]);
  const white = lin(180, ["#ffffff", 0], ["#eef0f4", 45], ["#cfd4dc", 100]);
  const ink = "#173a9a";

  const a = new Design(0, -10)
    .rect("Top strip", [170, 790, 1230, 54], { skew: S, gradient: blue })
    .rect("Label block", [110, 812, 360, 160], { skew: S, gradient: blue, shadow: shadow() })
    .rect("Headline bar", [320, 812, 1070, 150], { skew: S, gradient: white, shadow: shadow(24, 10, 0.35) })
    .text("Label", [140, 812, 220, 160], "{{label}}", { ...BEBAS, fontSize: 58, color: "#ffffff", align: "center", uppercase: true })
    .text("Headline", [440, 812, 880, 150], "{{headline}}", { ...BEBAS, fontSize: 104, color: ink, uppercase: true })
    .rect("Sub tab", [830, 944, 560, 58], { skew: S, gradient: blue, shadow: shadow(12, 6) })
    .text("Sub text", [880, 944, 470, 58], "{{subtext}}", { ...MONT, fontWeight: 700, fontSize: 27, color: "#ffffff", align: "center" });

  const b = new Design(0, -10)
    .rect("Top strip", [400, 800, 900, 46], { skew: S, gradient: white })
    .rect("Label block", [150, 822, 380, 150], { skew: S, gradient: white, shadow: shadow() })
    .rect("Headline bar", [420, 832, 1100, 150], { skew: S, gradient: blue, shadow: shadow(24, 10, 0.4) })
    .text("Label", [200, 822, 230, 150], "{{label}}", { ...BEBAS, fontSize: 58, color: ink, align: "center", uppercase: true })
    .text("Headline", [540, 832, 900, 150], "{{headline}}", { ...BEBAS, fontSize: 104, color: "#ffffff", uppercase: true })
    .rect("Top tab", [1150, 772, 460, 58], { skew: S, gradient: blue, shadow: shadow(12, 6) })
    .text("Top text", [1200, 772, 370, 58], "{{subtext}}", { ...MONT, fontWeight: 700, fontSize: 27, color: "#ffffff", align: "center" });

  const c = new Design(0, -10)
    .rect("Top strip", [150, 790, 1250, 54], { skew: S, gradient: blue })
    .rect("Headline bar", [110, 812, 1060, 150], { skew: S, gradient: white, shadow: shadow(24, 10, 0.35) })
    .rect("Label block", [1040, 812, 370, 150], { skew: S, gradient: blue, shadow: shadow() })
    .text("Headline", [200, 812, 860, 150], "{{headline}}", { ...BEBAS, fontSize: 104, color: ink, uppercase: true })
    .text("Label", [1110, 812, 250, 150], "{{label}}", { ...BEBAS, fontSize: 64, color: "#ffffff", align: "center", uppercase: true })
    .rect("Sub tab", [820, 944, 540, 58], { skew: S, gradient: blue, shadow: shadow(12, 6) })
    .text("Sub text", [870, 944, 450, 58], "{{subtext}}", { ...MONT, fontWeight: 700, fontSize: 27, color: "#ffffff", align: "center" });

  return {
    id: "altar.slant-blue",
    name: "Slant Blue",
    version: "1.0.0",
    description: "Crisp blue and white slanted bars with a label tab and a sub-headline strip.",
    palette: ["#1a3fa6", "#2f63d8", "#ffffff", "#cfd4dc"],
    templates: [
      { key: "name", title: "Slant Blue · Name", data: lt(a, [f("label", "Label", "Speaker"), f("headline", "Name", "John Mensah"), f("subtext", "Role", "Senior Pastor")]) },
      { key: "title", title: "Slant Blue · Title", data: lt(b, [f("label", "Label", "Series"), f("headline", "Title", "Walking in Faith"), f("subtext", "Top line", "Sunday Service")]) },
      { key: "headline", title: "Slant Blue · Headline", data: lt(c, [f("headline", "Headline", "Youth Conference"), f("label", "Tag", "Friday"), f("subtext", "Sub text", "Main Auditorium · 6 PM")]) },
    ],
  };
}

/* ---------------- 2. Citrus Pill ---------------- */

function citrusPill(): PackDesign {
  const orange = lin(180, ["#ff9a2e", 0], ["#ff7f0a", 55], ["#f26a00", 100]);
  const brown = "#b4541a";
  const teal = "#1497bd";
  const cyan = "#3fd3f4";
  const ring: El = { fill: "#ff7f0a" };
  const disc: El = { gradient: rad(["#ffffff", 0], ["#ffffff", 70], ["#e9e9e9", 100]) };
  const badgeFont = { color: "#f27a0c" };
  const dot = (d: Design, x: number, y: number, size: number, color: string) => d.rect("Dot", [x, y, size, size], { shape: "ellipse", fill: color });

  const a = new Design(0, -15);
  a.rect("Teal pill", [470, 962, 560, 62], { radius: 31, fill: teal, shadow: shadow(10, 5, 0.3) })
    .rect("Pill shadow", [500, 846, 860, 136], { radius: 68, fill: brown })
    .rect("Main pill", [470, 834, 860, 136], { radius: 68, gradient: orange, shadow: shadow(16, 8, 0.3) })
    .rect("Top tab", [790, 788, 480, 50], { radius: 25, fill: brown })
    .text("Top text", [820, 788, 420, 50], "{{label}}", { ...BEBAS, fontSize: 32, color: "#ffffff", align: "center", letterSpacing: 0.04 })
    .text("Headline", [600, 834, 700, 136], "{{headline}}", { ...BEBAS, fontSize: 96, color: "#ffffff" })
    .text("Sub text", [600, 970, 410, 54], "{{subtext}}", { ...BEBAS, fontSize: 38, color: "#ffffff" });
  dot(a, 590, 800, 26, cyan);
  dot(a, 632, 800, 26, cyan);
  dot(a, 674, 800, 26, cyan);
  a.badge([230, 770, 270], ring, disc, "#f27a0c", badgeFont);

  const b = new Design(0, -15);
  b.rect("Cyan strip", [440, 930, 900, 74], { radius: 37, fill: cyan })
    .rect("Main pill", [400, 800, 960, 184], { corners: [0, 92, 92, 0], gradient: orange, shadow: shadow(18, 10, 0.3) })
    .rect("Top tab", [540, 776, 470, 48], { radius: 24, fill: brown })
    .text("Top text", [570, 776, 410, 48], "{{label}}", { ...BEBAS, fontSize: 31, color: "#ffffff", align: "center", letterSpacing: 0.04 })
    .text("Headline", [560, 828, 760, 96], "{{headline}}", { ...BEBAS, fontSize: 100, color: "#ffffff" })
    .text("Sub text", [560, 920, 760, 50], "{{subtext}}", { ...BEBAS, fontSize: 40, color: "#ffffff" });
  dot(b, 1352, 846, 30, cyan);
  dot(b, 1352, 886, 30, cyan);
  dot(b, 1352, 926, 30, cyan);
  b.badge([210, 755, 300], { fill: "#ffffff", stroke: { color: "#ff7f0a", width: 12 } }, { gradient: rad(["#ffffff", 0], ["#ffffff", 72], ["#ececec", 100]) }, "#f27a0c", badgeFont);

  const c = new Design(0, -15);
  c.rect("Brown block", [470, 930, 420, 78], { radius: 14, fill: brown })
    .rect("Main pill", [430, 820, 930, 150], { corners: [0, 75, 75, 0], gradient: orange, shadow: shadow(16, 8, 0.3) })
    .rect("Top tab", [540, 774, 480, 56], { radius: 28, fill: teal })
    .text("Top text", [570, 774, 420, 56], "{{label}}", { ...BEBAS, fontSize: 34, color: "#ffffff", align: "center", letterSpacing: 0.04 })
    .text("Headline", [570, 820, 740, 150], "{{headline}}", { ...BEBAS, fontSize: 100, color: "#ffffff" })
    .rect("Dash", [1130, 948, 110, 16], { radius: 8, fill: cyan })
    .rect("Dash", [1252, 948, 32, 16], { radius: 8, fill: cyan })
    .rect("Dash", [1294, 948, 32, 16], { radius: 8, fill: cyan });
  dot(c, 1150, 792, 20, brown);
  dot(c, 1180, 792, 20, brown);
  dot(c, 1210, 792, 20, brown);
  c.badge([220, 760, 280], ring, disc, "#f27a0c", badgeFont);

  const fields = (label: string, headline: string, subtext?: string) =>
    [f("headline", "Headline", headline), ...(subtext ? [f("subtext", "Sub text", subtext)] : []), f("label", "Top line", label), f("badge", "Badge text (no logo)", "Grace Chapel"), LOGO];
  return {
    id: "altar.citrus-pill",
    name: "Citrus Pill",
    version: "1.0.0",
    description: "Friendly orange pills with a round logo badge, teal and brown tabs and dot accents.",
    palette: ["#ff7f0a", "#b4541a", "#1497bd", "#3fd3f4"],
    templates: [
      { key: "badge-name", title: "Citrus Pill · Name", data: lt(a, fields("Welcome", "Sarah Owusu", "Worship Leader")) },
      { key: "badge-wide", title: "Citrus Pill · Wide", data: lt(b, fields("This Sunday", "Family Service", "Everyone is welcome")) },
      { key: "badge-headline", title: "Citrus Pill · Headline", data: lt(c, fields("Announcement", "Baptism Sunday")) },
    ],
  };
}

/* ---------------- 3. Faceted Badge ---------------- */

function facetedBadge(): PackDesign {
  const facets = { kind: "facets" as const, color: "#ffffff", opacity: 0.2, scale: 80 };
  const make = (o: {
    main: ReturnType<typeof lin>;
    mainPts: [number, number][];
    top?: { gradient: ReturnType<typeof lin>; pts?: [number, number][]; corners?: [number, number, number, number]; box: Box };
    ink: string;
    sub: string;
    ring: El;
    disc: El;
    badgeInk: string;
    mainCorners?: [number, number, number, number];
    labelInk?: string;
  }) => {
    const d = new Design(0, -12);
    if (o.top) d.rect("Top band", o.top.box, { shape: o.top.pts ? "polygon" : undefined, points: o.top.pts, corners: o.top.corners, gradient: o.top.gradient, shadow: shadow(10, 4, 0.25) });
    d.rect("Banner", [410, 836, 1170, 150], { shape: o.mainCorners ? undefined : "polygon", points: o.mainCorners ? undefined : o.mainPts, corners: o.mainCorners, gradient: o.main, texture: facets, shadow: shadow(22, 12, 0.35) })
      .text("Top line", [o.top ? o.top.box[0] + 40 : 480, 790, 620, 46], "{{label}}", { ...MONT, fontWeight: 700, fontSize: 25, color: o.labelInk ?? "#ffffff", uppercase: true, align: o.top ? "center" : "left" })
      .text("Headline", [530, 846, 900, 86], "{{headline}}", { ...BEBAS, fontSize: 96, color: o.ink, uppercase: true })
      .text("Sub text", [532, 928, 900, 46], "{{subtext}}", { ...BEBAS, fontSize: 44, color: o.sub, uppercase: true, letterSpacing: 0.02 })
      .badge([190, 750, 300], o.ring, o.disc, o.badgeInk, { fontSize: 76 });
    return d;
  };
  const silver = rad(["#ffffff", 0], ["#f2f2f2", 55], ["#cfcfcf", 100]);
  const red = make({
    main: lin(90, ["#a20e17", 0], ["#d61f2b", 45], ["#e8333c", 75], ["#b3121b", 100]),
    mainPts: [[0, 0], [100, 0], [96, 100], [0, 100]],
    top: { gradient: lin(90, ["#b3121b", 0], ["#d82631", 100]), pts: [[0, 0], [97, 0], [100, 100], [0, 100]], box: [430, 788, 680, 50] },
    ink: "#ffffff",
    sub: "rgba(255,255,255,0.88)",
    ring: { gradient: silver, stroke: { color: "#c8161f", width: 9 } },
    disc: { gradient: rad(["#ffffff", 0], ["#e8e8e8", 100]) },
    badgeInk: "#3b3b3b",
  });
  const blue = make({
    main: lin(90, ["#0d2c6b", 0], ["#1b4ea8", 50], ["#2a63c4", 75], ["#123a85", 100]),
    mainPts: [[0, 0], [88, 0], [100, 100], [0, 100]],
    top: { gradient: lin(90, ["#123a85", 0], ["#1f56b5", 100]), pts: [[5, 0], [95, 0], [100, 100], [0, 100]], box: [520, 788, 640, 50] },
    ink: "#ffffff",
    sub: "rgba(255,255,255,0.88)",
    ring: { gradient: silver, stroke: { color: "#1b4ea8", width: 9 } },
    disc: { gradient: rad(["#ffffff", 0], ["#e8e8e8", 100]) },
    badgeInk: "#3b3b3b",
  });
  const grey = make({
    main: lin(180, ["#fafafa", 0], ["#e3e3e3", 50], ["#bdbdbd", 100]),
    mainPts: [],
    mainCorners: [0, 75, 75, 0],
    top: { gradient: lin(180, ["#ffffff", 0], ["#f0f0f0", 100]), corners: [0, 25, 25, 0], box: [430, 786, 700, 52] },
    ink: "#3a3a3a",
    sub: "#5a5a5a",
    labelInk: "#3a3a3a",
    ring: { gradient: lin(180, ["#ffffff", 0], ["#d6d6d6", 100]) },
    disc: { gradient: rad(["#6a6a6a", 0], ["#3f3f3f", 100]), stroke: { color: "#ffffff", width: 6 } },
    badgeInk: "#ffffff",
  });
  const fields = (headline: string, subtext: string, label: string) => [f("headline", "Headline", headline), f("subtext", "Sub text", subtext), f("label", "Top line", label), f("badge", "Badge text (no logo)", "Our Church"), LOGO];
  return {
    id: "altar.faceted-badge",
    name: "Faceted Badge",
    version: "1.0.0",
    description: "A round logo badge on an angled banner with a low-poly texture. Red, blue and silver.",
    palette: ["#d61f2b", "#1b4ea8", "#bdbdbd", "#ffffff"],
    templates: [
      { key: "red", title: "Faceted Badge · Red", data: lt(red, fields("Pastor Daniel Ade", "Lead Pastor", "Sunday Service · Live")) },
      { key: "blue", title: "Faceted Badge · Blue", data: lt(blue, fields("Mid-week Bible Study", "Wednesdays · 7 PM", "Join us")) },
      { key: "silver", title: "Faceted Badge · Silver", data: lt(grey, fields("Choir Ministration", "Voices of Praise", "Now singing")) },
    ],
  };
}

/* ---------------- 4. News Ribbon ---------------- */

function newsRibbon(): PackDesign {
  const S = 14;
  const make = (main: string, dark: string) => {
    const d = new Design(0, -22);
    d.rect("Accent left", [128, 820, 18, 160], { skew: S, fill: main })
      .rect("Main bar", [160, 820, 1300, 160], { skew: S, gradient: lin(180, ["#ffffff", 0], ["#f4f4f4", 80], ["#e2e2e2", 100]), shadow: shadow(20, 10, 0.3) })
      .rect("Accent right", [1468, 820, 18, 160], { skew: S, fill: main })
      .text("Time", [176, 820, 150, 160], "{{time}}", { ...MONT, fontWeight: 800, fontSize: 40, color: main, align: "center" })
      .rect("Fold top", [292, 770, 60, 52], { shape: "polygon", points: [[100, 0], [100, 100], [0, 100]], fill: dark })
      .rect("Fold bottom", [612, 978, 60, 52], { shape: "polygon", points: [[0, 0], [100, 0], [0, 100]], fill: dark })
      .rect("Name block", [300, 770, 360, 260], { shape: "polygon", points: [[8.33, 0], [100, 0], [91.67, 100], [0, 100]], gradient: lin(180, [main, 0], [main, 60], [dark, 100]), shadow: shadow(16, 6, 0.3) })
      .text("Name block text", [340, 770, 280, 260], "{{label}}", { ...MONT, fontWeight: 700, fontSize: 36, color: "#ffffff", align: "center", uppercase: true, lineHeight: 1.1 })
      .text("Headline", [690, 820, 760, 160], "{{headline}}", { ...MONT, fontWeight: 800, fontSize: 74, color: "#1c1c1c", uppercase: true })
      .rect("Sub accent", [636, 992, 10, 46], { skew: S, fill: main })
      .rect("Sub bar", [652, 992, 640, 46], { skew: S, fill: "#ffffff", shadow: shadow(10, 4, 0.25) })
      .rect("Sub accent end", [1296, 992, 12, 46], { skew: S, fill: main })
      .text("Sub text", [690, 992, 580, 46], "{{subtext}}", { ...MONT, fontWeight: 600, fontSize: 21, color: "#222222", uppercase: true, letterSpacing: 0.02 });
    return d;
  };
  const fields = (label: string, headline: string, subtext: string) => [f("headline", "Headline", headline), f("subtext", "Sub line", subtext), f("label", "Block text", label), CLOCK];
  return {
    id: "altar.news-ribbon",
    name: "News Ribbon",
    version: "1.0.0",
    description: "Broadcast-style white bar with a folded colour ribbon, live clock and a sub line. Blue, orange and red.",
    palette: ["#0c4e8c", "#f6a01a", "#c9282b", "#ffffff"],
    templates: [
      { key: "blue", title: "News Ribbon · Blue", data: lt(make("#0c4e8c", "#073562"), fields("Sunday Service", "Welcome Home", "Worship · Word · Fellowship")) },
      { key: "orange", title: "News Ribbon · Orange", data: lt(make("#f6a01a", "#b06d06"), fields("Church News", "Harvest Thanksgiving", "Next Sunday after the second service")) },
      { key: "red", title: "News Ribbon · Red", data: lt(make("#c9282b", "#8a1517"), fields("Live Now", "Prayer & Fasting", "Day 3 of 21 · Theme: Renewed Strength")) },
    ],
  };
}

/* ---------------- 5. Breaking Red ---------------- */

function breakingRed(): PackDesign {
  const redBar = lin(90, ["#a80b10", 0], ["#d8222a", 30], ["#ef3a3a", 50], ["#cf1b22", 75], ["#a90d13", 100]);
  const deep = lin(90, ["#8e0a0f", 0], ["#b8151b", 60], ["#9b0c12", 100]);
  const glow = (d: Design, b: Box) => d.rect("Glow", b, { shape: "ellipse", gradient: rad(["rgba(255,170,150,0.55)", 0], ["rgba(255,120,100,0)", 100]) });
  const tabText = { ...MONT, fontWeight: 900, italic: true, color: "#d0141a", align: "center" as const, uppercase: true };

  const a = new Design(0, -10);
  a.rect("Headline bar", [360, 820, 1220, 92], { shape: "polygon", points: [[0, 0], [95, 0], [100, 100], [0, 100]], gradient: redBar, texture: { kind: "gloss", opacity: 0.22 }, shadow: shadow(16, 8, 0.35) });
  glow(a, [760, 820, 600, 44]);
  a.rect("Ticker", [160, 912, 1180, 68], { shape: "polygon", points: [[0, 0], [100, 0], [96.5, 100], [0, 100]], gradient: deep, shadow: shadow(12, 6, 0.3) })
    .rect("Stripe", [1360, 926, 44, 46], { skew: 35, fill: "#c4141b" })
    .rect("Stripe", [1414, 926, 44, 46], { skew: 35, fill: "#c4141b" })
    .rect("Stripe", [1468, 926, 44, 46], { skew: 35, fill: "#c4141b" })
    .rect("Tab", [160, 820, 300, 160], { shape: "polygon", points: [[0, 0], [86, 0], [100, 50], [86, 100], [0, 100]], gradient: lin(180, ["#ffffff", 0], ["#eaeaea", 100]), shadow: shadow(14, 6, 0.3) })
    .text("Tab big", [168, 828, 240, 92], "{{label}}", { ...tabText, fontSize: 74 })
    .text("Tab small", [168, 914, 240, 54], "{{label2}}", { ...tabText, fontWeight: 800, fontSize: 32 })
    .text("Headline", [500, 820, 1020, 92], "{{headline}}", { ...MONT, fontWeight: 800, fontSize: 52, color: "#ffffff", uppercase: true })
    .text("Ticker text", [490, 912, 830, 68], "{{subtext}}", { ...INTER, fontWeight: 500, fontSize: 27, color: "#ffffff" });

  const b = new Design(0, -10);
  b.rect("Headline bar", [420, 820, 1160, 100], { shape: "polygon", points: [[0, 0], [100, 0], [94, 100], [0, 100]], gradient: redBar, texture: { kind: "gloss", opacity: 0.22 }, shadow: shadow(16, 8, 0.35) });
  glow(b, [820, 820, 600, 46]);
  b.rect("Ticker", [160, 920, 1360, 58], { shape: "polygon", points: [[0, 0], [100, 0], [97.5, 100], [0, 100]], gradient: lin(180, ["#ffffff", 0], ["#ececec", 100]), shadow: shadow(12, 6, 0.3) })
    .rect("Tab", [160, 820, 380, 100], { shape: "polygon", points: [[0, 0], [100, 0], [84, 100], [0, 100]], gradient: lin(180, ["#ffffff", 0], ["#eeeeee", 100]) })
    .text("Tab big", [176, 822, 310, 58], "{{label}}", { ...tabText, fontSize: 48 })
    .text("Tab small", [176, 874, 310, 40], "{{label2}}", { ...tabText, fontWeight: 800, fontSize: 28 })
    .text("Headline", [600, 820, 920, 100], "{{headline}}", { ...MONT, fontWeight: 800, fontSize: 54, color: "#ffffff", uppercase: true })
    .text("Ticker text", [190, 920, 1290, 58], "{{subtext}}", { ...INTER, fontWeight: 500, fontSize: 26, color: "#444444" });

  const c = new Design(0, -12);
  c.rect("Headline bar", [160, 800, 1400, 92], { gradient: redBar, texture: { kind: "gloss", opacity: 0.22 }, shadow: shadow(16, 8, 0.35) });
  glow(c, [760, 800, 640, 44]);
  c.rect("Ticker panel", [160, 892, 1400, 118], { gradient: deep, shadow: shadow(12, 6, 0.3) })
    .rect("Edge", [1560, 800, 16, 210], { fill: "#ffffff" })
    .rect("Live tab", [160, 800, 300, 92], { shape: "polygon", points: [[0, 0], [100, 0], [88, 100], [0, 100]], gradient: lin(180, ["#ffffff", 0], ["#eaeaea", 100]) })
    .text("Live", [176, 800, 230, 92], "{{label}}", { ...tabText, fontSize: 52 })
    .rect("Clock box", [160, 906, 270, 90], { gradient: lin(180, ["#ffffff", 0], ["#e6e6e6", 100]) })
    .text("Clock", [160, 906, 270, 90], "{{time}}", { ...MONT, fontWeight: 800, fontSize: 48, color: "#222222", align: "center", letterSpacing: 0.06 })
    .text("Headline", [500, 800, 1030, 92], "{{headline}}", { ...MONT, fontWeight: 800, fontSize: 52, color: "#ffffff", uppercase: true })
    .text("Ticker text", [470, 896, 1060, 110], "{{subtext}}", { ...INTER, fontWeight: 500, fontSize: 28, color: "#ffffff", lineHeight: 1.3 });

  return {
    id: "altar.breaking-red",
    name: "Breaking Red",
    version: "1.0.0",
    description: "Glossy red news banners with a white tab, ticker line, stripes and an optional live clock.",
    palette: ["#a80b10", "#ef3a3a", "#ffffff", "#8e0a0f"],
    templates: [
      { key: "tab", title: "Breaking Red · Tab", data: lt(a, [f("headline", "Headline", "Sunday Celebration Service"), f("subtext", "Ticker", "Thank you for worshipping with us today."), f("label", "Tab (big)", "Live"), f("label2", "Tab (small)", "Worship")]) },
      { key: "channel", title: "Breaking Red · Channel", data: lt(b, [f("headline", "Headline", "Missions Week Begins"), f("subtext", "Ticker", "Outreach teams leave on Saturday at 8 AM from the church car park."), f("label", "Tab (big)", "Church"), f("label2", "Tab (small)", "News")]) },
      { key: "live-clock", title: "Breaking Red · Live + Clock", data: lt(c, [f("headline", "Headline", "Word of God: Romans 8"), f("subtext", "Ticker (two lines)", "There is therefore now no condemnation to them which are in Christ Jesus, who walk not after the flesh, but after the Spirit."), f("label", "Tab", "Live"), CLOCK]) },
    ],
  };
}

/* ---------------- 6. Carbon Red ---------------- */

function carbonRed(): PackDesign {
  const S = 25;
  const dark = lin(180, ["#454545", 0], ["#1f1f1f", 45], ["#0c0c0c", 100]);
  const red = lin(180, ["#ff3a26", 0], ["#e61d10", 55], ["#b80f08", 100]);
  const white = lin(180, ["#ffffff", 0], ["#f1f1f1", 60], ["#cdcdcd", 100]);
  const flare = (d: Design, b: Box) => d.rect("Flare", b, { shape: "ellipse", gradient: rad(["rgba(255,230,210,0.85)", 0], ["rgba(255,160,120,0.25)", 40], ["rgba(255,120,80,0)", 100]) });
  const framed = (d: Design, b: Box) => {
    d.rect("Label frame", [b[0] - 10, b[1] - 9, b[2] + 20, b[3] + 18], { skew: S, fill: "#8d8d8d", shadow: shadow(14, 6, 0.4) });
    d.rect("Label", b, { skew: S, gradient: white });
  };

  const a = new Design(0, -10);
  a.rect("Dark bar", [380, 842, 1180, 112], { skew: S, gradient: dark, shadow: shadow(20, 10, 0.45) });
  flare(a, [860, 822, 560, 44]);
  framed(a, [220, 804, 330, 168]);
  a.text("Label text", [270, 804, 230, 168], "{{label}}", { ...BEBAS, fontSize: 64, color: "#333333", align: "center", uppercase: true, lineHeight: 0.95 })
    .text("Headline", [600, 842, 900, 112], "{{headline}}", { ...OUTFIT, fontWeight: 600, fontSize: 50, color: "#ffffff" })
    .rect("Red tab", [1130, 790, 420, 52], { skew: S, gradient: red, shadow: shadow(10, 4, 0.35) })
    .text("Red tab text", [1170, 790, 340, 52], "{{subtext}}", { ...OUTFIT, fontWeight: 600, fontSize: 26, color: "#ffffff", align: "center" });

  const b = new Design(0, -10);
  b.rect("Dark bar", [200, 840, 1340, 112], { skew: S, gradient: dark, shadow: shadow(20, 10, 0.45) })
    .rect("Red bar", [620, 808, 940, 116], { skew: S, gradient: red, shadow: shadow(16, 8, 0.4) });
  flare(b, [980, 788, 520, 44]);
  framed(b, [140, 962, 360, 60]);
  b.text("Label text", [180, 962, 280, 60], "{{label}}", { ...OUTFIT, fontWeight: 600, fontSize: 30, color: "#222222", align: "center" })
    .text("Headline", [700, 808, 800, 116], "{{headline}}", { ...OUTFIT, fontWeight: 700, fontSize: 56, color: "#ffffff", align: "center" })
    .text("Dark bar text", [250, 840, 380, 112], "{{subtext}}", { ...OUTFIT, fontWeight: 600, fontSize: 32, color: "rgba(255,255,255,0.85)" });

  const c = new Design(0, -10);
  c.rect("Dark bar", [300, 820, 1080, 124], { skew: S, gradient: dark, shadow: shadow(20, 10, 0.45) })
    .rect("Stripe", [196, 838, 50, 140], { skew: S, gradient: white, shadow: shadow(10, 4, 0.35) })
    .rect("Stripe", [262, 838, 50, 140], { skew: S, gradient: white, shadow: shadow(10, 4, 0.35) })
    .rect("Stripe", [328, 838, 50, 140], { skew: S, gradient: white, shadow: shadow(10, 4, 0.35) })
    .text("Top text", [440, 822, 700, 50], "{{label}}", { ...OUTFIT, fontWeight: 600, fontSize: 28, color: "rgba(255,255,255,0.8)", uppercase: true, letterSpacing: 0.12 })
    .rect("Red bar", [560, 878, 1000, 80], { skew: S, gradient: red, shadow: shadow(14, 6, 0.4) });
  flare(c, [900, 860, 460, 40]);
  c.text("Headline", [620, 878, 900, 80], "{{headline}}", { ...OUTFIT, fontWeight: 600, fontSize: 38, color: "#ffffff" });

  return {
    id: "altar.carbon-red",
    name: "Carbon Red",
    version: "1.0.0",
    description: "Bold black, red and white angled bars with a framed label, light flare and triple-stripe accent.",
    palette: ["#1f1f1f", "#e61d10", "#ffffff", "#8d8d8d"],
    templates: [
      { key: "label", title: "Carbon Red · Label", data: lt(a, [f("label", "Label", "Guest Speaker"), f("headline", "Headline", "Rev. Grace Boateng"), f("subtext", "Red tab", "Kingdom Life Ministries")]) },
      { key: "highlight", title: "Carbon Red · Highlight", data: lt(b, [f("headline", "Headline (red)", "Thank you for joining us"), f("subtext", "Dark bar text", "Welcome"), f("label", "Label", "Online family")]) },
      { key: "stripes", title: "Carbon Red · Stripes", data: lt(c, [f("headline", "Headline", "Give online at ourchurch.org/give"), f("label", "Top line", "Tithes & Offering")]) },
    ],
  };
}

/* ---------------- 7. Magenta Wave ---------------- */

function magentaWave(): PackDesign {
  const wave = lin(90, ["#6d1a9c", 0], ["#b51a8c", 25], ["#ff3d9a", 50], ["#e02a8f", 70], ["#8e1fa0", 100]);
  const leaf: El = { corners: [140, 0, 140, 0], cornerAspect: 2.2 };
  const banner = (d: Design) => {
    d.rect("Banner", [240, 834, 1440, 140], { ...leaf, gradient: wave, texture: { kind: "curves", color: "#ffc2e4", opacity: 0.35 }, shadow: shadow(30, 14, 0.5) });
    d.rect("Sheen", [240, 834, 1440, 140], { ...leaf, gradient: lin(180, ["rgba(255,255,255,0.22)", 0], ["rgba(255,255,255,0)", 50]) });
  };
  const top = { ...MONT, fontWeight: 500, fontSize: 21, color: "#ffffff", uppercase: true, letterSpacing: 0.45, align: "center" as const };
  const head = { ...MONT, fontWeight: 800, fontSize: 48, color: "#ffffff", uppercase: true, align: "center" as const, shadow: { enabled: true, color: "rgba(60,0,60,0.45)", blur: 10, x: 0, y: 3 } };

  const a = new Design(0, -10);
  banner(a);
  a.text("Top line", [520, 846, 1000, 40], "{{label}}", top).text("Headline", [420, 884, 1120, 70], "{{headline}}", head);

  const b = new Design(0, -10);
  banner(b);
  b.text("Live", [330, 860, 230, 100], "{{live}}", { ...MONT, fontWeight: 800, fontSize: 54, color: "#ffffff", uppercase: true, align: "center" })
    .text("Top line", [680, 846, 860, 40], "{{label}}", top)
    .text("Headline", [600, 884, 980, 70], "{{headline}}", head);

  const c = new Design(0, -10);
  banner(c);
  c.rect("Live panel", [240, 834, 400, 140], { ...leaf, cornerAspect: 1.6, corners: [140, 0, 140, 0], gradient: lin(90, ["#ff5fb2", 0], ["#e3308f", 60], ["rgba(214,40,140,0)", 100]) })
    .text("Live", [300, 860, 260, 100], "{{live}}", { ...MONT, fontWeight: 800, fontSize: 54, color: "#ffffff", uppercase: true, align: "center" })
    .text("Top line", [680, 846, 860, 40], "{{label}}", top)
    .text("Headline", [600, 884, 980, 70], "{{headline}}", head);

  const fields = (headline: string, label: string, live?: string) => [f("headline", "Headline", headline), f("label", "Top line", label), ...(live ? [f("live", "Left label", live)] : [])];
  return {
    id: "altar.magenta-wave",
    name: "Magenta Wave",
    version: "1.0.0",
    description: "Glowing magenta-to-purple curved banners with letter-spaced top line and an optional LIVE label.",
    palette: ["#6d1a9c", "#ff3d9a", "#e02a8f", "#ffc2e4"],
    templates: [
      { key: "banner", title: "Magenta Wave · Banner", data: lt(a, fields("Night of Worship", "Friday · 7 PM · Main Hall"), { in: "fade", out: "fade", durationMs: 500 }) },
      { key: "live", title: "Magenta Wave · Live", data: lt(b, fields("Youth Sunday", "Streaming now", "Live"), { in: "fade", out: "fade", durationMs: 500 }) },
      { key: "live-panel", title: "Magenta Wave · Live Panel", data: lt(c, fields("Praise & Worship", "Lift your voice", "Live"), { in: "fade", out: "fade", durationMs: 500 }) },
    ],
  };
}

/* ---------------- 8. Frame Box ---------------- */

function frameBox(): PackDesign {
  const ink = "#1c1c1e";
  const black = lin(180, ["#2e2e31", 0], ["#1c1c1e", 55], ["#111113", 100]);
  const yellow = lin(180, ["#ffd863", 0], ["#f8c93f", 50], ["#eeb820", 100]);
  const white = lin(180, ["#ffffff", 0], ["#f4f4f4", 60], ["#dddddd", 100]);
  const head = { ...OUTFIT, fontWeight: 700, fontSize: 74, uppercase: true, align: "center" as const, letterSpacing: 0.01 };
  const tab = { ...OUTFIT, fontWeight: 600, fontSize: 29, uppercase: true, align: "center" as const, letterSpacing: 0.08 };
  const frame = (d: Design, b: Box, color = "#ffffff") => d.rect("Frame", b, { stroke: { color, width: 4 }, shadow: shadow(6, 2, 0.35), build: { move: "wipe-c", at: 0.15 } });
  const logo = (d: Design, b: Box, fill: ReturnType<typeof lin>, color: string) =>
    d
      .rect("Logo block", b, { gradient: fill, shadow: shadow(18, 8, 0.4) })
      .text("Badge text", [b[0] + 14, b[1], b[2] - 28, b[3]], "{{badge}}", { ...MONT, fontWeight: 800, fontSize: 50, color, align: "center", uppercase: true, lineHeight: 1 })
      .image("Logo", [b[0] + 24, b[1] + 24, b[2] - 48, b[3] - 48], "logo");
  const subTab = (d: Design, b: Box, fill: ReturnType<typeof lin>, color: string) =>
    d.rect("Sub tab", b, { gradient: fill, shadow: shadow(12, 6, 0.35), build: { move: "swing", at: 1 } }).text("Sub text", b, "{{subtext}}", { ...tab, color });

  const a = new Design(0, -8);
  frame(a, [392, 794, 1010, 190]);
  a.rect("Bar", [372, 828, 1088, 124], { gradient: yellow, shadow: shadow(16, 8, 0.3) }).text("Headline", [420, 828, 1000, 124], "{{headline}}", { ...head, color: ink });
  logo(a, [150, 794, 226, 196], black, "#ffffff");
  subTab(a, [720, 944, 440, 60], black, "#ffffff");

  const b = new Design(0, -8);
  frame(b, [170, 794, 1040, 190]);
  b.rect("Bar", [150, 828, 1000, 124], { gradient: yellow, shadow: shadow(16, 8, 0.3) })
    .text("Headline", [204, 828, 920, 124], "{{headline}}", { ...head, align: "left", color: ink })
    .rect("Label tab", [204, 772, 300, 58], { gradient: black, shadow: shadow(12, 6, 0.35), build: { move: "drop", at: 0.75 } })
    .text("Label", [204, 772, 300, 58], "{{label}}", { ...tab, color: "#f8c93f" });
  subTab(b, [760, 944, 420, 60], black, "#ffffff");

  const c = new Design(0, -8);
  frame(c, [518, 794, 1010, 190], "#f8c93f");
  c.rect("Bar", [460, 828, 1088, 124], { gradient: white, shadow: shadow(16, 8, 0.3) }).text("Headline", [500, 828, 1000, 124], "{{headline}}", { ...head, color: ink });
  logo(c, [1544, 794, 226, 196], yellow, ink);
  subTab(c, [810, 944, 440, 60], yellow, ink);

  const build: LtBuild = { bar: "wipe", block: "flip", round: "pop", image: "pop", from: "left", spread: 380, dur: 540, ease: "out" };
  const badge = f("badge", "Badge text (no logo)", "Grace");
  return {
    id: "altar.frame-box",
    name: "Frame Box",
    version: "1.0.0",
    added: "2026-12-03",
    description: "A square logo block, a thin outline frame and a bold yellow bar with a hanging sub-heading tab.",
    palette: ["#f8c93f", "#1c1c1e", "#ffffff", "#dddddd"],
    templates: [
      { key: "logo", title: "Frame Box · Logo", data: lt(a, [f("headline", "Headline", "Pastor Kwame Asante"), f("subtext", "Sub heading", "Senior Pastor"), badge, LOGO], undefined, build) },
      { key: "name", title: "Frame Box · Name", data: lt(b, [f("headline", "Name", "Esther Nkansah"), f("subtext", "Sub heading", "Worship Leader"), f("label", "Label", "Now leading")], undefined, build) },
      { key: "logo-right", title: "Frame Box · Logo Right", data: lt(c, [f("headline", "Headline", "Sunday Service"), f("subtext", "Sub heading", "Live from the main hall"), badge, LOGO], undefined, { ...build, from: "right", bar: "wipe-r" }) },
    ],
  };
}

/* ---------------- 9. Orbit Badge ---------------- */

function orbitBadge(): PackDesign {
  const orb = lin(120, ["#1f3a93", 0], ["#4a2aa6", 50], ["#8e24aa", 100]);
  const orbLight = lin(120, ["#2a4ab0", 0], ["#5a32bd", 50], ["#a12fbe", 100]);
  const navy = "#1d1b4f";
  const navyBar = lin(180, ["#34318a", 0], ["#221f5c", 100]);
  const whiteBar = lin(180, ["#ffffff", 0], ["#f5f6f9", 70], ["#e1e3ea", 100]);
  const head = { ...MONT, fontWeight: 800, fontSize: 60, color: "#4a4a56", uppercase: true };
  const sub = { ...MONT, fontWeight: 700, fontSize: 25, color: "#ffffff", uppercase: true, letterSpacing: 0.08 };
  const badgeFont = { ...MONT, fontWeight: 800, fontSize: 40, uppercase: true, lineHeight: 1.02 };
  const halftone = (d: Design, b: Box, color: string, opacity: number) => d.rect("Halftone", b, { texture: { kind: "dots", color, opacity, scale: 12 }, build: { move: "fade" } });
  const main = (d: Design) =>
    d.rect("Main bar", [520, 838, 1200, 108], { corners: [0, 54, 54, 0], gradient: whiteBar, shadow: shadow(18, 8, 0.3) }).text("Headline", [640, 838, 1020, 108], "{{headline}}", head);
  const badge = (d: Design) => d.badge([300, 770, 260], { gradient: orb }, { gradient: orbLight }, "#ffffff", badgeFont);

  const lilac = lin(90, ["#c98ad3", 0], ["#a95fb8", 100]);
  const a = new Design(0, -12);
  a.rect("Back pill", [400, 950, 300, 80], { radius: 40, gradient: lilac }).rect("Top bar", [560, 802, 600, 36], { radius: 18, gradient: lilac });
  dots(a, 1180, 808, 4, 24, 14, "#c98ad3");
  main(a)
    .rect("Sub bar", [560, 946, 900, 56], { corners: [0, 28, 28, 0], gradient: navyBar, shadow: shadow(10, 5, 0.3) })
    .text("Sub text", [660, 946, 760, 56], "{{subtext}}", sub);
  halftone(a, [588, 952, 110, 44], "#ffffff", 0.5);
  slashes(a, 1420, 914, 44, 3, 10, 14, -22, { fill: "#c98ad3" });
  badge(a);

  const red = lin(90, ["#ff3b55", 0], ["#e2213c", 100]);
  const b = new Design(0, -12);
  b.rect("Back block", [236, 860, 330, 160], { radius: 70, gradient: navyBar, shadow: shadow(14, 6, 0.3) }).rect("Top bar", [560, 800, 560, 38], { radius: 19, gradient: red });
  slashes(b, 1470, 790, 46, 3, 10, 14, 24, { fill: "#ff3b55" });
  main(b)
    .rect("Dash", [930, 966, 70, 12], { radius: 6, fill: "#ffffff" })
    .rect("Dot", [1016, 964, 16, 16], { shape: "ellipse", fill: "#e2213c" })
    .rect("Dot", [1042, 964, 16, 16], { shape: "ellipse", fill: "#e2213c" })
    .rect("Sub tab", [1100, 946, 460, 56], { radius: 28, gradient: red, shadow: shadow(10, 5, 0.3) })
    .text("Sub text", [1120, 946, 420, 56], "{{subtext}}", { ...sub, align: "center" });
  halftone(b, [560, 956, 120, 50], navy, 0.45);
  badge(b);

  const teal = lin(90, ["#2bc0d4", 0], ["#1597ad", 100]);
  const c = new Design(0, -12);
  c.rect("Back shard", [222, 786, 460, 236], { shape: "polygon", points: [[14, 0], [64, 0], [100, 58], [92, 100], [10, 100], [0, 42]], gradient: navyBar, shadow: shadow(14, 6, 0.3) });
  halftone(c, [560, 960, 110, 50], "#ffffff", 0.4);
  dots(c, 690, 810, 2, 22, 12, "#2bc0d4");
  c.rect("Top bar", [760, 802, 300, 36], { radius: 18, gradient: teal });
  main(c)
    .rect("Sub tab", [1180, 946, 440, 56], { radius: 28, gradient: teal, shadow: shadow(10, 5, 0.3) })
    .text("Sub text", [1200, 946, 400, 56], "{{subtext}}", { ...sub, align: "center" });
  badge(c);

  const build: LtBuild = { bar: "wipe", block: "pop", round: "spin", image: "pop", from: "left", spread: 380, dur: 560, ease: "out" };
  const fields = (headline: string, subtext: string) => [f("headline", "Headline", headline), f("subtext", "Sub text", subtext), f("badge", "Badge text (no logo)", "Grace Chapel"), LOGO];
  return {
    id: "altar.orbit-badge",
    name: "Orbit Badge",
    version: "1.0.0",
    added: "2026-12-03",
    description: "A round blue-to-purple logo badge on a white pill, with accent bars, dots, slashes and halftone. Lilac, red and teal.",
    palette: ["#4a2aa6", "#1d1b4f", "#c98ad3", "#2bc0d4"],
    templates: [
      { key: "lilac", title: "Orbit Badge · Lilac", data: lt(a, fields("Rev. Abena Mensah", "Guest Minister"), undefined, build) },
      { key: "red", title: "Orbit Badge · Red", data: lt(b, fields("Family Sunday", "Everyone is welcome"), undefined, build) },
      { key: "teal", title: "Orbit Badge · Teal", data: lt(c, fields("Bible Study", "Wednesdays · 7 PM"), undefined, build) },
    ],
  };
}

/* ---------------- 10. Social Pill ---------------- */

function socialPill(): PackDesign {
  const pill = lin(180, ["#25282f", 0], ["#1a1c21", 100]);
  const blue = lin(160, ["#4a84ff", 0], ["#1f5cff", 55], ["#1148e0", 100]);
  const glow = { color: "rgba(31,92,255,0.8)", blur: 24, x: 0, y: 3 };
  const edge = { color: "rgba(255,255,255,0.09)", width: 2 };
  const name = { ...OUTFIT, fontWeight: 600, fontSize: 60, color: "#ffffff" };
  const role = { ...OUTFIT, fontWeight: 400, fontSize: 30, color: "rgba(255,255,255,0.86)" };
  const white = "#ffffff";

  const a = new Design(0, -14);
  a.rect("Pill", [150, 828, 740, 150], { radius: 75, gradient: pill, stroke: edge, shadow: shadow(24, 10, 0.35) })
    .text("Name", [224, 844, 520, 76], "{{name}}", name)
    .text("Role", [226, 916, 520, 44], "{{role}}", role)
    .rect("Button", [760, 851, 104, 104], { radius: 52, gradient: blue, shadow: shadow(10, 4, 0.3) })
    .rect("Chevron", [792, 889, 40, 26], { shape: "polygon", points: CHEVRON_UP, fill: white });

  const b = new Design(0, -14);
  b.rect("Pill", [150, 846, 740, 140], { radius: 70, gradient: pill, stroke: edge, shadow: shadow(24, 10, 0.35) })
    .rect("Button", [176, 800, 104, 104], { radius: 36, gradient: blue, shadow: shadow(12, 5, 0.35) })
    .rect("Chevron", [216, 832, 26, 40], { shape: "polygon", points: CHEVRON_RIGHT, fill: white })
    .text("Name", [306, 862, 540, 70], "{{name}}", name)
    .text("Role", [308, 928, 540, 42], "{{role}}", role);

  const c = new Design(0, -14);
  c.rect("Pill", [222, 832, 830, 140], { radius: 70, gradient: pill, stroke: edge, shadow: shadow(24, 10, 0.35) })
    .rect("Button", [150, 850, 104, 104], { radius: 36, gradient: blue, shadow: shadow(12, 5, 0.35) })
    .rect("Chevron", [190, 882, 26, 40], { shape: "polygon", points: CHEVRON_RIGHT, fill: white })
    .text("Name", [290, 848, 520, 74], "{{name}}", name)
    .text("Role", [292, 918, 520, 42], "{{role}}", role)
    .rect("Follow", [842, 868, 178, 68], { radius: 18, gradient: blue, shadow: glow, build: { move: "pop", at: 1 } })
    .text("Follow text", [842, 868, 178, 68], "{{button}}", { ...OUTFIT, fontWeight: 500, fontSize: 30, color: white, align: "center" });

  const build: LtBuild = { bar: "wipe", block: "pop", round: "pop", image: "pop", from: "left", spread: 300, dur: 560, ease: "back" };
  return {
    id: "altar.social-pill",
    name: "Social Pill",
    version: "1.0.0",
    added: "2026-12-03",
    description: "Sleek dark pills with a bright blue button: names, roles and social handles with a glowing Follow tag.",
    palette: ["#1a1c21", "#1f5cff", "#4a84ff", "#ffffff"],
    templates: [
      { key: "name", title: "Social Pill · Name", data: lt(a, [f("name", "Name", "Yaw Boateng"), f("role", "Role", "Lead Pastor")], undefined, build) },
      { key: "raised", title: "Social Pill · Raised", data: lt(b, [f("name", "Name", "Ama Darko"), f("role", "Role", "Choir Director")], undefined, build) },
      { key: "follow", title: "Social Pill · Follow", data: lt(c, [f("name", "Handle", "@gracechapel"), f("role", "Line", "Follow us on Instagram"), f("button", "Button", "Follow")], undefined, build) },
    ],
  };
}

/* ---------------- 11. Prism Violet ---------------- */

function prismViolet(): PackDesign {
  const S = 30;
  const violet = lin(180, ["#7c46cc", 0], ["#5a2aa6", 45], ["#3e1a80", 100]);
  const deep = lin(180, ["#6a35b8", 0], ["#3b1878", 60], ["#2a0f5c", 100]);
  const silver = lin(180, ["#ffffff", 0], ["#f2f0f7", 50], ["#cfccda", 100]);
  const ink = "#3d1c78";
  const gloss = { kind: "gloss" as const, opacity: 0.2 };
  const head = { ...MONT, fontWeight: 800, fontSize: 58, uppercase: true };
  const small = { ...MONT, fontWeight: 700, fontSize: 23, uppercase: true, letterSpacing: 0.08, align: "center" as const };

  const a = new Design(0, -10);
  slantFrame(a, [300, 858, 1150, 104], S, 4, "#8b57e0", ["bottom", "right"]);
  a.rect("Main bar", [220, 832, 1180, 104], { skew: S, gradient: silver, shadow: shadow(18, 8, 0.35) })
    .text("Headline", [400, 832, 940, 104], "{{headline}}", { ...head, color: ink })
    .rect("Logo block", [150, 792, 240, 170], { skew: S, gradient: deep, texture: gloss, shadow: shadow(16, 8, 0.4) })
    .image("Logo", [200, 812, 130, 130], "logo")
    .rect("Top tag", [380, 784, 560, 48], { skew: S, gradient: violet, shadow: shadow(10, 4, 0.3) })
    .text("Top text", [420, 784, 480, 48], "{{label}}", { ...small, color: "#ffffff" });
  slashes(a, 950, 784, 48, 3, 14, 12, 28, { fill: "#6c38bf" });

  const b = new Design(0, -10);
  slantFrame(b, [170, 782, 1110, 122], S, 4, "#e9e5f4", ["top", "left"]);
  b.rect("Main bar", [200, 806, 1120, 112], { skew: S, gradient: violet, texture: gloss, shadow: shadow(18, 8, 0.4) })
    .text("Headline", [320, 806, 900, 112], "{{headline}}", { ...head, color: "#ffffff" })
    .rect("Slab", [1250, 786, 320, 176], { skew: S, gradient: silver, shadow: shadow(16, 8, 0.35) })
    .text("Slab text", [1320, 786, 190, 176], "{{label}}", { ...BEBAS, fontSize: 78, color: ink, align: "center", uppercase: true, lineHeight: 0.95 })
    .rect("Sub bar", [560, 928, 600, 50], { skew: S, gradient: silver, shadow: shadow(10, 4, 0.3) })
    .text("Sub text", [600, 928, 520, 50], "{{subtext}}", { ...small, color: ink });
  slashes(b, 446, 928, 50, 3, 14, 12, 29, { fill: "#e9e5f4" });

  const c = new Design(0, -10);
  slantFrame(c, [196, 846, 1080, 128], S, 4, "#8b57e0", ["bottom", "left"]);
  c.rect("Main bar", [220, 804, 1140, 108], { skew: S, gradient: silver, shadow: shadow(18, 8, 0.35) })
    .text("Headline", [310, 804, 960, 108], "{{headline}}", { ...head, color: ink })
    .rect("Slab", [1290, 784, 320, 170], { skew: S, gradient: deep, texture: gloss, shadow: shadow(16, 8, 0.4) })
    .text("Slab text", [1360, 784, 190, 170], "{{label}}", { ...BEBAS, fontSize: 74, color: "#ffffff", align: "center", uppercase: true, lineHeight: 0.95 })
    .rect("Sub bar", [150, 926, 560, 50], { skew: S, gradient: violet, shadow: shadow(10, 4, 0.3) })
    .text("Sub text", [190, 926, 480, 50], "{{subtext}}", { ...small, color: "#ffffff" });
  slashes(c, 716, 926, 50, 3, 14, 12, 29, { fill: "#7c46cc" });

  const build: LtBuild = { bar: "wipe", block: "flip", round: "pop", image: "pop", from: "left", spread: 400, dur: 520, ease: "out" };
  return {
    id: "altar.prism-violet",
    name: "Prism Violet",
    version: "1.0.0",
    added: "2026-12-03",
    description: "Glossy violet and silver slanted bars with outline frames, slab tags and triple-stripe accents.",
    palette: ["#5a2aa6", "#7c46cc", "#ffffff", "#cfccda"],
    templates: [
      { key: "tag", title: "Prism Violet · Tag", data: lt(a, [f("headline", "Headline", "Minister Kofi Owusu"), f("label", "Top tag", "Youth Pastor"), LOGO], undefined, build) },
      { key: "split", title: "Prism Violet · Split", data: lt(b, [f("headline", "Headline", "Night of Praise"), f("subtext", "Sub text", "Friday · 7 PM · Main Hall"), f("label", "Slab", "Live")], undefined, build) },
      { key: "lower", title: "Prism Violet · Lower", data: lt(c, [f("headline", "Headline", "Missions Weekend"), f("subtext", "Sub text", "Register at the welcome desk"), f("label", "Slab", "This week")], undefined, build) },
    ],
  };
}

/* ---------------- 12. Crimson Tag ---------------- */

function crimsonTag(): PackDesign {
  const crimson = lin(90, ["#9e0b31", 0], ["#d0103f", 50], ["#e8255a", 100]);
  const fadeOut = lin(90, ["#a80c35", 0], ["#d0103f", 45], ["#d0103f", 70], ["rgba(208,16,63,0)", 100]);
  const fadeIn = lin(90, ["rgba(208,16,63,0)", 0], ["#c50f3c", 35], ["#e01a50", 100]);
  const silver = lin(180, ["#ffffff", 0], ["#f1f1f1", 60], ["#d9d9d9", 100]);
  const name = { ...BEBAS, color: "#ffffff", uppercase: true, lineHeight: 0.95 };

  const a = new Design(0, -10);
  a.rect("Echo", [124, 806, 380, 132], { corners: [66, 0, 0, 66], fill: "rgba(208,16,63,0.3)", build: { at: 0 } })
    .rect("Echo", [140, 806, 380, 132], { corners: [66, 0, 0, 66], fill: "rgba(208,16,63,0.55)", build: { at: 0.06 } })
    .rect("Bar", [156, 806, 1000, 132], { corners: [66, 0, 0, 66], gradient: fadeOut, shadow: shadow(18, 8, 0.3) })
    .text("Name", [232, 806, 780, 132], "{{name}}", { ...name, fontSize: 112 })
    .rect("Role tab", [600, 934, 440, 54], { shape: "polygon", points: [[0, 0], [100, 0], [94, 100], [0, 100]], gradient: silver, shadow: shadow(10, 4, 0.3), build: { move: "wipe", at: 0.8 } })
    .text("Role", [620, 934, 380, 54], "{{role}}", { ...BEBAS, fontSize: 42, color: "#c50f3c", align: "center", uppercase: true, letterSpacing: 0.04 });

  const b = new Design(0, -10);
  b.rect("Name bar", [150, 822, 760, 112], { gradient: fadeIn, shadow: shadow(14, 6, 0.25), build: { move: "wipe-r" } })
    .text("Name", [170, 822, 680, 112], "{{name}}", { ...name, fontSize: 96, align: "right" })
    .rect("Role tab", [1024, 838, 520, 80], { shape: "polygon", points: [[0, 0], [100, 0], [92, 100], [0, 100]], gradient: silver, shadow: shadow(12, 6, 0.3) })
    .text("Role", [1080, 838, 420, 80], "{{role}}", { ...BEBAS, fontSize: 66, color: "#161616", uppercase: true })
    .badge([868, 806, 144], { gradient: crimson }, { gradient: rad(["#4a0a1c", 0], ["#24040d", 100]) }, "#ff4d78", { fontSize: 58 });

  const c = new Design(0, -10);
  c.rect("Outline", [250, 796, 660, 148], { corners: [0, 74, 74, 0], stroke: { color: "#ffffff", width: 3 }, build: { move: "wipe", at: 0.45 } })
    .rect("Tag", [150, 788, 216, 164], { shape: "polygon", points: roundLeft(216, 164, 214, 150), gradient: crimson, shadow: shadow(16, 8, 0.35), build: { move: "pop", at: 0 } })
    .text("Badge text", [160, 788, 160, 164], "{{badge}}", { ...BEBAS, fontSize: 64, color: "#ffffff", align: "center" })
    .image("Logo", [172, 816, 128, 108], "logo", { build: { move: "pop", at: 0.2 } });
  strip(c, "Slash", 386, 306, 768, 204, 6, { fill: "#ffffff", build: { move: "wipe-up", at: 0.25 } });
  c.text("Name", [410, 804, 470, 82], "{{name}}", { ...name, fontSize: 88 }).text("Role", [412, 882, 470, 52], "{{role}}", { ...BEBAS, fontSize: 46, color: "rgba(255,255,255,0.88)", uppercase: true, letterSpacing: 0.03 });

  const build: LtBuild = { bar: "wipe", block: "pop", round: "spin", image: "pop", from: "left", spread: 320, dur: 500, ease: "out" };
  return {
    id: "altar.crimson-tag",
    name: "Crimson Tag",
    version: "1.0.0",
    added: "2026-12-03",
    description: "Condensed crimson name tags that fade into the picture, with a logo badge, white role tabs and a slash accent.",
    palette: ["#d0103f", "#9e0b31", "#ffffff", "#161616"],
    templates: [
      { key: "fade", title: "Crimson Tag · Fade", data: lt(a, [f("name", "Name", "Deacon Samuel Ofori"), f("role", "Role", "Church Elder")], undefined, build) },
      { key: "badge", title: "Crimson Tag · Badge", data: lt(b, [f("name", "Name", "Naomi Adjei"), f("role", "Role", "Choir Leader"), f("badge", "Badge text (no logo)", "GC"), LOGO], undefined, { ...build, from: "center" }) },
      { key: "slash", title: "Crimson Tag · Slash", data: lt(c, [f("name", "Name", "Gideon Tetteh"), f("role", "Role", "Media Team"), f("badge", "Badge text (no logo)", "GC"), LOGO], undefined, build) },
    ],
  };
}

/* ---------------- 13. Mono Facet ---------------- */

function monoFacet(): PackDesign {
  const black = lin(160, ["#565656", 0], ["#1d1d1d", 45], ["#070707", 100]);
  const white = lin(160, ["#ffffff", 0], ["#ededed", 55], ["#c8c8c8", 100]);
  const onBlack = { kind: "facets" as const, color: "#ffffff", opacity: 0.17, scale: 70 };
  const onWhite = { kind: "facets" as const, color: "#000000", opacity: 0.12, scale: 60 };
  const head = { ...OUTFIT, fontWeight: 600, fontSize: 54, color: "#ffffff", uppercase: true, letterSpacing: 0.04 };
  const sub = { ...OUTFIT, fontWeight: 500, fontSize: 38, color: "#262626" };
  const plateText = { ...BEBAS, fontSize: 60, color: "#3a3a3a", align: "center" as const, uppercase: true, lineHeight: 0.92 };

  const a = new Design(0, -12);
  a.rect("Blade", [150, 812, 1560, 104], { shape: "polygon", points: [[0, 70], [5, 22], [11, 0], [100, 12], [88, 58], [60, 100], [9, 100]], gradient: black, texture: onBlack, shadow: shadow(20, 10, 0.45) })
    .rect("Lower blade", [560, 900, 900, 78], { shape: "polygon", points: [[0, 0], [100, 8], [84, 100], [3, 100]], gradient: white, texture: onWhite, shadow: shadow(14, 6, 0.35) })
    .rect("Plate", [290, 724, 330, 108], { shape: "polygon", points: [[6, 58], [22, 0], [86, 4], [100, 100], [0, 100]], gradient: white, texture: onWhite, shadow: shadow(16, 8, 0.4) })
    .text("Badge text", [330, 742, 260, 88], "{{badge}}", plateText)
    .image("Logo", [350, 744, 220, 80], "logo")
    .text("Headline", [470, 830, 880, 76], "{{headline}}", head)
    .text("Sub text", [660, 900, 660, 78], "{{subtext}}", sub);

  const b = new Design(0, -12);
  b.rect("Blade", [330, 818, 1380, 116], { shape: "polygon", points: [[0, 10], [90, 0], [100, 46], [92, 100], [0, 92], [4, 50]], gradient: black, texture: onBlack, shadow: shadow(20, 10, 0.45) })
    .rect("Shard", [300, 800, 200, 80], { shape: "polygon", points: [[0, 100], [40, 0], [100, 30], [70, 100]], gradient: lin(160, ["#4a4a4a", 0], ["#1a1a1a", 100]), texture: onBlack })
    .rect("Plate", [150, 790, 250, 168], { shape: "polygon", points: [[0, 8], [62, 0], [100, 50], [62, 100], [0, 92]], gradient: white, texture: onWhite, shadow: shadow(16, 8, 0.4) })
    .text("Badge text", [164, 800, 160, 148], "{{badge}}", plateText)
    .image("Logo", [174, 822, 150, 104], "logo")
    .text("Headline", [500, 826, 1000, 62], "{{headline}}", { ...head, fontSize: 52 })
    .text("Sub text", [740, 884, 840, 44], "{{subtext}}", { ...sub, fontSize: 32, color: "rgba(255,255,255,0.9)" });

  const c = new Design(0, -12);
  c.rect("Blade", [190, 840, 1540, 112], { shape: "polygon", points: [[0, 22], [100, 0], [96, 58], [62, 100], [2, 100]], gradient: black, texture: onBlack, shadow: shadow(20, 10, 0.45) })
    .rect("Lower blade", [860, 930, 780, 70], { shape: "polygon", points: [[3, 0], [100, 0], [90, 100], [0, 100]], gradient: white, texture: onWhite, shadow: shadow(14, 6, 0.35) })
    .rect("Plate", [150, 770, 340, 210], { shape: "polygon", points: [[18, 0], [78, 6], [100, 52], [84, 100], [10, 92], [0, 40]], gradient: white, texture: onWhite, shadow: shadow(18, 8, 0.4) })
    .text("Badge text", [200, 790, 240, 170], "{{badge}}", { ...plateText, fontSize: 72 })
    .image("Logo", [210, 800, 220, 150], "logo")
    .text("Headline", [530, 846, 760, 100], "{{headline}}", { ...head, fontSize: 50, lineHeight: 1 })
    .text("Sub text", [940, 930, 620, 70], "{{subtext}}", { ...sub, fontSize: 34 });

  const build: LtBuild = { bar: "wipe", block: "flip", round: "pop", image: "flip", from: "left", spread: 340, dur: 560, ease: "snap" };
  const fields = (headline: string, subtext: string) => [f("headline", "Headline", headline), f("subtext", "Sub text", subtext), f("badge", "Badge text (no logo)", "Our Church"), LOGO];
  return {
    id: "altar.mono-facet",
    name: "Mono Facet",
    version: "1.0.0",
    added: "2026-12-03",
    description: "Black and white low-poly blades with a faceted logo plate: sharp, monochrome and easy to brand.",
    palette: ["#151515", "#3a3a3a", "#ffffff", "#c8c8c8"],
    templates: [
      { key: "blade", title: "Mono Facet · Blade", data: lt(a, fields("Pastor Michael Quaye", "Head of Missions"), undefined, build) },
      { key: "arrow", title: "Mono Facet · Arrow", data: lt(b, fields("Welcome to Worship", "We are glad you are here"), undefined, build) },
      { key: "plate", title: "Mono Facet · Plate", data: lt(c, fields("Harvest Thanksgiving", "Sunday 14 December"), undefined, build) },
    ],
  };
}

export function lowerThirdPackDesigns(): PackDesign[] {
  return [slantBlue(), citrusPill(), facetedBadge(), newsRibbon(), breakingRed(), carbonRed(), magentaWave(), frameBox(), orbitBadge(), socialPill(), prismViolet(), crimsonTag(), monoFacet()];
}
