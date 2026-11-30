/* The bundled lower-third pack designs (7 packs × 3 variants). Pure data built from shapes,
 * gradients and text: no stock artwork. Logo slots are image fields the church fills in.
 *
 * scripts/build-lower-third-packs.ts turns these into .altarlt files for the website, so this file
 * must only use relative, type-only imports. Coordinates are on the 1920×1080 overlay canvas. */
import type { LowerThirdData, LowerThirdElement, LowerThirdField, TextStyle } from "../lib/types";

export interface PackDesign {
  id: string;
  name: string;
  version: string;
  description: string;
  /** A few representative colours, used by the website's pack listing. */
  palette: string[];
  templates: { key: string; title: string; data: LowerThirdData }[];
}

/* ---------------- Builders ---------------- */

type El = Omit<LowerThirdElement, "id" | "type" | "x" | "y" | "w" | "h">;
type Box = [x: number, y: number, w: number, h: number];

class Design {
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

const lin = (angle: number, ...stops: [string, number][]) => ({ type: "linear" as const, angle, stops: stops.map(([color, at]) => ({ color, at })) });
const rad = (...stops: [string, number][]) => ({ type: "radial" as const, stops: stops.map(([color, at]) => ({ color, at })) });
const shadow = (blur = 18, y = 8, a = 0.4) => ({ color: `rgba(0,0,0,${a})`, blur, x: 0, y });

const f = (key: string, label: string, value: string, extra: Partial<LowerThirdField> = {}): LowerThirdField => ({ key, label, value, binding: "none", ...extra });
const LOGO = f("logo", "Logo (optional)", "", { type: "image" });
const CLOCK = f("time", "Time", "", { binding: "clock.time" });

function lt(d: Design, fields: LowerThirdField[], anim: LowerThirdData["animation"] = { in: "slide", out: "fade", durationMs: 450 }): LowerThirdData {
  return { source: "native", anchor: "canvas", animation: anim, fields, elements: d.els };
}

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

export function lowerThirdPackDesigns(): PackDesign[] {
  return [slantBlue(), citrusPill(), facetedBadge(), newsRibbon(), breakingRed(), carbonRed(), magentaWave()];
}
