import type { AppSettings, BackgroundRef, BreakerData, LowerThirdBand, LowerThirdData, LowerThirdMotion, MarqueeSettings, OverlayKey, OverlayKeyMode, TextStyle, ThemeData } from "@/lib/types";

/** Sensible starting values per keying mode for imported overlays. */
export function defaultOverlayKey(mode: OverlayKeyMode = "none", color = "#00b140"): OverlayKey {
  if (mode === "black") return { mode, color: "#000000", tolerance: 0.04, softness: 0.55, spill: 0 };
  if (mode === "chroma") return { mode, color, tolerance: 0.1, softness: 0.08, spill: 0.6 };
  return { mode, color, tolerance: 0, softness: 0, spill: 0 };
}

/** Lower-third animation when Settings has none saved: typewriter text, each design's own
 *  entrance and exit, and the text clearing after 30 seconds. */
export const DEFAULT_LT_MOTION: LowerThirdMotion = { enabled: true, text: "type", speed: 1, designMotion: true, clearAfterSec: 30 };

export function ltMotionOf(settings: Pick<AppSettings, "lowerThirdMotion">): LowerThirdMotion {
  return { ...DEFAULT_LT_MOTION, ...(settings.lowerThirdMotion ?? {}) };
}

export function defaultLowerThirdBand(p: Partial<LowerThirdBand> = {}): LowerThirdBand {
  return {
    position: "bottom",
    height: 26,
    inset: 5,
    offset: 4,
    fill: "#0c0e18",
    opacity: 0.82,
    radius: 16,
    accent: "#4778FF",
    fontSize: 50,
    headingSize: 32,
    showHeading: true,
    align: "left",
    ...p,
  };
}

/** Google Fonts bundled with the app (work offline and on every output). */
export const BUNDLED_FONTS = [
  "Outfit Variable",
  "Inter Variable",
  "Montserrat Variable", // clean modern sans
  "Merriweather Variable", // very readable serif for scripture
  "Playfair Display Variable", // elegant serif for titles
  "Cinzel Variable", // classical capitals
  "Bebas Neue", // tall block capitals
  "Caveat Variable", // clear handwriting
];

export const AUDIENCE_FONTS = [
  ...BUNDLED_FONTS,
  "Arial",
  "Segoe UI",
  "Helvetica Neue",
  "Georgia",
  "Times New Roman",
  "Verdana",
  "Trebuchet MS",
  "Tahoma",
  "Palatino Linotype",
  "Book Antiqua",
  "Garamond",
  "Cambria",
  "Calibri",
  "Candara",
  "Century Gothic",
  "Franklin Gothic Medium",
  "Lucida Sans Unicode",
  "Corbel",
  "Constantia",
  "Impact",
];

export function textStyle(p: Partial<TextStyle> = {}): TextStyle {
  return {
    fontFamily: "Outfit Variable",
    fontSize: 84,
    fontWeight: 600,
    italic: false,
    color: "#ffffff",
    align: "center",
    valign: "middle",
    lineHeight: 1.22,
    letterSpacing: 0,
    uppercase: false,
    shadow: { enabled: true, color: "rgba(0,0,0,0.65)", blur: 12, x: 0, y: 3 },
    outline: { enabled: false, color: "#000000", width: 2 },
    ...p,
  };
}

export function background(p: Partial<BackgroundRef> = {}): BackgroundRef {
  return { type: "color", color: "#000000", fit: "fill", dim: 0, loop: true, muted: true, ...p };
}

export function defaultTheme(kind: "song" | "scripture" | "presentation" | "announcement" = "song"): ThemeData {
  const base: ThemeData = {
    appliesTo: [kind],
    background: background({ type: "gradient", gradient: "linear-gradient(135deg, #10131f 0%, #1b2347 55%, #2a3a7a 100%)" }),
    text: textStyle(),
    heading: textStyle({ fontSize: 96, fontWeight: 700, valign: "top" }),
    footer: { show: true, fontSize: 30, color: "rgba(255,255,255,0.75)", align: "center" },
    margins: { top: 7, right: 7, bottom: 9, left: 7 },
    minFontSize: 40,
    verseNumbers: true,
  };
  if (kind === "scripture") {
    base.text = textStyle({ fontFamily: "Georgia", fontWeight: 400, fontSize: 72, align: "left", lineHeight: 1.3 });
    base.background = background({ type: "gradient", gradient: "linear-gradient(160deg, #0f1115 0%, #1d1f2b 60%, #2b2233 100%)" });
    base.footer = { show: true, fontSize: 34, color: "#e9c46a", align: "right" };
  }
  if (kind === "presentation" || kind === "announcement") {
    base.text = textStyle({ fontFamily: "Inter Variable", fontWeight: 500, fontSize: 64, align: "left", valign: "top", lineHeight: 1.35 });
    base.heading = textStyle({ fontFamily: "Outfit Variable", fontSize: 92, fontWeight: 700, align: "left", valign: "top", color: "#ffffff" });
  }
  return base;
}

export function defaultMarquee(p: Partial<MarqueeSettings> = {}): MarqueeSettings {
  const m: MarqueeSettings = { direction: "rtl", speed: 160, position: "bottom", height: 11, fontSize: 56, color: "#ffffff", fill: "#10131f", opacity: 0.85, ...p };
  // Top or bottom of the screen only; marquees saved in the middle move to the bottom.
  return { ...m, position: m.position === "top" ? "top" : "bottom" };
}

/** Neutral backdrop that overlays (lower thirds, the marquee) are previewed on. */
export const OVERLAY_PREVIEW_BG = "linear-gradient(135deg,#2b3050,#151827)";

export function defaultBreaker(p: Partial<BreakerData> = {}): BreakerData {
  return {
    mode: "held",
    durationMs: 1500,
    background: background({ type: "color", color: "#000000" }),
    logoScale: 40,
    title: "",
    subtitle: "",
    titleColor: "#ffffff",
    ...p,
  };
}

export function defaultLowerThird(kind: "speaker" | "announcement" | "scripture" = "speaker"): LowerThirdData {
  if (kind === "scripture") {
    return {
      source: "native",
      anchor: "canvas",
      animation: { in: "slide", out: "fade", durationMs: 450 },
      fields: [
        { key: "reference", label: "Reference", value: "John 3:16", binding: "scripture.reference" },
        { key: "verse_text", label: "Verse text", value: "For God so loved the world…", binding: "scripture.text" },
      ],
      elements: [
        { id: "bg", type: "rect", x: 120, y: 820, w: 1680, h: 190, fill: "rgba(12,14,24,0.82)", radius: 18 },
        { id: "accent", type: "rect", x: 120, y: 820, w: 10, h: 190, fill: "#4778FF", radius: 4 },
        { id: "ref", type: "text", x: 160, y: 836, w: 1600, h: 50, text: "{{reference}}", style: { fontSize: 36, fontWeight: 700, color: "#8FADFF", align: "left", valign: "top", fontFamily: "Outfit Variable" } },
        { id: "txt", type: "text", x: 160, y: 888, w: 1600, h: 110, text: "{{verse_text}}", style: { fontSize: 38, fontWeight: 500, color: "#ffffff", align: "left", valign: "top", fontFamily: "Inter Variable", lineHeight: 1.3 } },
      ],
    };
  }
  if (kind === "announcement") {
    return {
      source: "native",
      anchor: "canvas",
      animation: { in: "fade", out: "fade", durationMs: 400 },
      fields: [{ key: "title", label: "Announcement", value: "Welcome to our service", binding: "none" }],
      elements: [
        { id: "bg", type: "rect", x: 0, y: 930, w: 1920, h: 110, fill: "rgba(71,120,255,0.92)", radius: 0 },
        { id: "t", type: "text", x: 80, y: 950, w: 1760, h: 70, text: "{{title}}", style: { fontSize: 46, fontWeight: 600, color: "#ffffff", align: "center", valign: "middle", fontFamily: "Outfit Variable" } },
      ],
    };
  }
  return {
    source: "native",
    anchor: "canvas",
    animation: { in: "slide", out: "fade", durationMs: 450 },
    fields: [
      { key: "speaker_name", label: "Speaker name", value: "Pastor Name", binding: "none" },
      { key: "role", label: "Role", value: "Senior Pastor", binding: "none" },
    ],
    elements: [
      { id: "bg", type: "rect", x: 110, y: 830, w: 760, h: 150, fill: "rgba(12,14,24,0.85)", radius: 16 },
      { id: "accent", type: "rect", x: 110, y: 830, w: 10, h: 150, fill: "#4778FF", radius: 4 },
      { id: "name", type: "text", x: 150, y: 848, w: 700, h: 64, text: "{{speaker_name}}", style: { fontSize: 50, fontWeight: 700, color: "#ffffff", align: "left", valign: "top", fontFamily: "Outfit Variable" } },
      { id: "role", type: "text", x: 150, y: 914, w: 700, h: 50, text: "{{role}}", style: { fontSize: 32, fontWeight: 500, color: "#B9BFCD", align: "left", valign: "top", fontFamily: "Inter Variable" } },
    ],
  };
}

export const DEFAULT_SETTINGS: AppSettings = {
  aspect: "16:9",
  resolution: { w: 1920, h: 1080 },
  enterIntervalMs: 400,
  defaultThemes: {},
  church: { name: "Our Church", transitionMs: 1500 },
  displays: {},
  confidence: { showNext: true, showClock: true, countdownMinutes: 5, fontScale: 1 },
  safeMargins: { top: 5, right: 5, bottom: 5, left: 5 },
  minFontSize: 40,
  sectionBoundaryTransitions: false,
  itemTransition: { type: "fade", durationMs: 500, betweenSlides: false },
  shortcuts: {},
  hiddenSections: [],
};
