/* Shared layout engine (spec: "Preview and audience share the TypeScript layout engine").
 * Builds fully resolved RenderSlides on a logical canvas so thumbnails, Preview, Live, the
 * audience window and confidence output all show the same line breaks and font sizes. */
import { assetUrl } from "@/lib/api";
import type {
  Asset,
  BackgroundRef,
  BreakerData,
  DeckData,
  EditableSlide,
  FeedData,
  FontChoice,
  FontStyle,
  LowerThirdBand,
  LowerThirdData,
  LowerThirdElement,
  LowerThirdMotion,
  PresentationLayout,
  SlideObject,
  SplitCameraFit,
  SlideRegion,
  VAlign,
  ItemKind,
  Margins,
  MediaSnapshot,
  PresentationData,
  RenderSlide,
  RenderText,
  ResolvedBackground,
  ScheduleItem,
  ScriptureSnapshot,
  SongData,
  SplitLayout,
  TextStyle,
  ThemeData,
} from "@/lib/types";
import { defaultLowerThirdBand, defaultTheme, textStyle, defaultMarquee, OVERLAY_PREVIEW_BG } from "./defaults";

export interface LayoutContext {
  canvas: { w: number; h: number };
  theme: (id?: string) => ThemeData | undefined;
  defaults: { song?: string; scripture?: string; presentation?: string };
  asset: (hash?: string) => Asset | undefined;
  feed: (id?: string) => FeedData | undefined;
  minFontSize: number;
  breaker: (id?: string) => { title: string; data: BreakerData } | undefined;
  /** App-wide slide fonts per content type (Settings → Appearance). */
  fonts?: { song?: FontChoice; scripture?: FontChoice; presentation?: FontChoice };
  /** Lower-third animation (Settings → Lower thirds), stamped on lower-third slides. */
  ltMotion?: LowerThirdMotion;
  /** How a camera or video sits in its side of a split view (Settings → Presentation). */
  splitCameraFit?: SplitCameraFit;
}

/* ---------------- Text measurement ---------------- */

let measureCtx: CanvasRenderingContext2D | null = null;
function ctx2d() {
  if (!measureCtx) measureCtx = document.createElement("canvas").getContext("2d")!;
  return measureCtx;
}

export function fontString(style: Pick<TextStyle, "fontWeight" | "italic" | "fontFamily">, size: number) {
  return `${style.italic ? "italic " : ""}${style.fontWeight} ${size}px "${style.fontFamily}", "Inter Variable", sans-serif`;
}

/** Greedy word wrap of a single paragraph at a font size. */
function wrapLine(text: string, width: number, ctx: CanvasRenderingContext2D, letterSpacing: number): { lines: string[]; tooWide: boolean } {
  const words = text.split(/\s+/).filter(Boolean);
  if (!words.length) return { lines: [""], tooWide: false };
  const lines: string[] = [];
  let cur = "";
  let tooWide = false;
  const w = (s: string) => ctx.measureText(s).width + letterSpacing * s.length;
  for (const word of words) {
    const test = cur ? `${cur} ${word}` : word;
    if (w(test) <= width || !cur) {
      if (!cur && w(word) > width) tooWide = true;
      cur = test;
    } else {
      lines.push(cur);
      cur = word;
      if (w(word) > width) tooWide = true;
    }
  }
  if (cur) lines.push(cur);
  return { lines, tooWide };
}

export interface FitResult {
  fontSize: number;
  wrapped: string[];
  overflow: boolean;
}

/** Fit paragraphs into a box: shrink down to a visible minimum, flag (never silently clip) overflow.
 *  `blankLine` is how much of a full line an empty one takes. */
export function fitText(paragraphs: string[], style: TextStyle, box: { w: number; h: number }, minFont: number, blankLine = 1): FitResult {
  const ctx = ctx2d();
  const content = style.uppercase ? paragraphs.map((p) => p.toUpperCase()) : paragraphs;
  let size = Math.max(style.fontSize, minFont);
  const floor = Math.min(minFont, style.fontSize);
  for (;;) {
    ctx.font = fontString(style, size);
    const ls = (style.letterSpacing ?? 0) * size;
    let wrapped: string[] = [];
    let tooWide = false;
    for (const p of content) {
      const r = wrapLine(p, box.w, ctx, ls);
      wrapped = wrapped.concat(r.lines);
      tooWide ||= r.tooWide;
    }
    const height = lineCount(wrapped, blankLine) * size * style.lineHeight;
    if ((height <= box.h && !tooWide) || size <= floor) {
      return { fontSize: size, wrapped, overflow: height > box.h + 1 || tooWide };
    }
    size = Math.max(floor, size - Math.max(2, Math.round(size * 0.05)));
  }
}

/** Lines of text counted in full lines, empty ones as `blankLine` of one. */
function lineCount(lines: string[], blankLine = 1) {
  return lines.reduce((n, l) => n + (l.trim() ? 1 : blankLine), 0);
}

/* ---------------- Backgrounds ---------------- */

export function resolveBackground(bg: BackgroundRef | undefined, lc: LayoutContext): ResolvedBackground {
  const b: BackgroundRef = bg ?? { type: "color", color: "#000", fit: "fill", dim: 0, loop: true, muted: true };
  const base: ResolvedBackground = {
    type: b.type,
    color: b.color ?? b.fallbackColor ?? "#000000",
    gradient: b.gradient,
    fit: b.fit ?? "fill",
    position: b.position,
    dim: b.dim ?? 0,
    blur: b.blur,
    loop: b.loop ?? true,
    muted: b.muted ?? true,
    key: "",
  };
  if (b.type === "image" || b.type === "video") {
    const a = lc.asset(b.assetHash);
    base.assetHash = b.assetHash;
    base.src = assetUrl(a?.path);
    base.poster = a?.meta?.thumb ? assetUrl(lc.asset(a.meta.thumb as string)?.path) : undefined;
  }
  if (b.type === "camera") {
    base.feedId = b.feedId;
    base.feed = lc.feed(b.feedId);
  }
  // The continuity key deliberately excludes dim/position so text changes never restart video.
  base.key = `${b.type}|${b.assetHash ?? b.feedId ?? b.color ?? b.gradient ?? ""}|${base.fit}|${base.loop}`;
  return base;
}

function backgroundReady(bg: ResolvedBackground): string | null {
  if ((bg.type === "image" || bg.type === "video") && !bg.src) return "Background media file is missing";
  if (bg.type === "camera" && !bg.feed) return "Camera feed is not mapped on this computer";
  // Phone and RTSP feeds play through the decoder service, which reconnects on its own; while it has
  // no frames the feed's lost-camera fallback shows. Only a feed with no source can't be shown.
  if (bg.type === "camera" && bg.feed?.type === "phone" && !bg.feed.deviceId) return "Choose a phone for this camera feed";
  if (bg.type === "camera" && bg.feed?.type === "ip" && !/^rtsp:\/\//i.test(bg.feed.url ?? "")) return "Network camera needs an rtsp:// address";
  return null;
}

/* ---------------- Theme resolution ---------------- */

function themeFor(kind: "song" | "scripture" | "presentation", themeId: string | undefined, lc: LayoutContext): ThemeData {
  return withFont(lc.theme(themeId) ?? lc.theme(lc.defaults[kind]) ?? defaultTheme(kind), lc.fonts?.[kind]);
}

/** Only the fields that are set, so an unset choice keeps the theme's value. */
function fontPatch(f: FontStyle | undefined): Partial<TextStyle> {
  if (!f) return {};
  const out: Partial<TextStyle> = {};
  if (f.fontFamily) out.fontFamily = f.fontFamily;
  if (f.fontWeight) out.fontWeight = f.fontWeight;
  if (f.italic !== undefined) out.italic = f.italic;
  if (f.uppercase !== undefined) out.uppercase = f.uppercase;
  if (f.letterSpacing !== undefined) out.letterSpacing = f.letterSpacing;
  return out;
}

/** A theme with font choices laid over its body text and heading. */
export function withFont(theme: ThemeData, font: FontChoice | undefined): ThemeData {
  if (!font || (!font.text && !font.heading)) return theme;
  return { ...theme, text: { ...theme.text, ...fontPatch(font.text) }, heading: { ...theme.heading, ...fontPatch(font.heading) } };
}

function marginsBox(m: Margins, canvas: { w: number; h: number }, area?: { x: number; y: number; w: number; h: number }) {
  const a = area ?? { x: 0, y: 0, w: canvas.w, h: canvas.h };
  const x = a.x + (a.w * m.left) / 100;
  const y = a.y + (a.h * m.top) / 100;
  return { x, y, w: a.w - (a.w * (m.left + m.right)) / 100, h: a.h - (a.h * (m.top + m.bottom)) / 100 };
}

function makeText(paragraphs: string[], style: TextStyle, box: { x: number; y: number; w: number; h: number }, minFont: number, blankLine?: number): RenderText {
  const fit = fitText(paragraphs, style, box, minFont, blankLine);
  return { lines: fit.wrapped, style, fontSize: fit.fontSize, box, overflow: fit.overflow, ...(blankLine !== undefined && blankLine !== 1 ? { blankLine } : {}) };
}

function baseSlide(item: ScheduleItem, lc: LayoutContext, id: string, label: string, bg: ResolvedBackground): RenderSlide {
  const reason = backgroundReady(bg);
  return {
    id,
    itemId: item.id,
    itemKind: item.kind,
    label,
    ready: !reason,
    notReadyReason: reason ?? undefined,
    canvas: lc.canvas,
    background: bg,
    layout: "full",
    plain: "",
    warnings: reason ? [reason] : [],
  };
}

/** Apply a camera/scripture split (LAY01): returns the text area inside the scripture pane. */
function applySplit(slide: RenderSlide, layout: SplitLayout | undefined, paneBg: ResolvedBackground, lc: LayoutContext) {
  if (!layout || layout.mode === "full") return undefined;
  const feed = lc.feed(layout.feedId);
  const camera = resolveBackground({ type: "camera", feedId: layout.feedId, fit: feed?.fit ?? "fill", dim: 0, loop: false, muted: true }, lc);
  if (layout.mode === "camera") {
    slide.layout = "camera";
    slide.background = camera;
    if (!feed) {
      slide.ready = false;
      slide.notReadyReason = "Camera feed is not mapped";
    }
    return undefined;
  }
  const ratio = Math.min(0.7, Math.max(0.3, layout.ratio || 0.5));
  slide.layout = "split";
  slide.split = { cameraSide: layout.cameraSide, ratio, camera, pane: paneBg, cameraFit: lc.splitCameraFit ?? "fill" };
  if (!feed) {
    slide.warnings.push("Camera feed is not mapped; its pane will show the fallback");
  }
  const camW = lc.canvas.w * ratio;
  const paneX = layout.cameraSide === "left" ? camW : 0;
  return { x: paneX, y: 0, w: lc.canvas.w - camW, h: lc.canvas.h };
}

/* ---------------- Songs (FR02, FR04) ---------------- */

export function songSlideChunks(song: SongData): { sectionId: string; short: string; label: string; lines: string[]; key: string }[] {
  const out: { sectionId: string; short: string; label: string; lines: string[]; key: string }[] = [];
  const byId = new Map(song.sections.map((s) => [s.id, s]));
  const order = song.arrangement.length ? song.arrangement : song.sections.map((s) => s.id);
  order.forEach((sid, ai) => {
    const sec = byId.get(sid);
    if (!sec) return;
    const chunks: string[][] = [[]];
    for (const raw of sec.text.split(/\r?\n/)) {
      const line = raw.trimEnd();
      if (line.trim() === "---") {
        chunks.push([]);
        continue;
      }
      if (line.trim() === "" && chunks[chunks.length - 1].length === 0) continue;
      chunks[chunks.length - 1].push(line);
    }
    const groups: string[][] = [];
    for (const c of chunks) {
      const lines = c.filter((l, i) => l.trim() !== "" || (i > 0 && i < c.length - 1));
      if (!lines.length) continue;
      const n = song.linesPerSlide;
      if (!n) groups.push(lines);
      else for (let i = 0; i < lines.length; i += n) groups.push(lines.slice(i, i + n));
    }
    groups.forEach((lines, gi) =>
      out.push({
        sectionId: sid,
        short: sec.short + (groups.length > 1 ? ` ${gi + 1}/${groups.length}` : ""),
        label: sec.label,
        lines,
        key: `${ai}.${gi}`,
      }),
    );
  });
  return out;
}

function songSlides(item: ScheduleItem, song: SongData, lc: LayoutContext): RenderSlide[] {
  const theme = themeFor("song", item.themeId ?? song.themeId, lc);
  const bg = resolveBackground(item.background ?? song.background ?? theme.background, lc);
  const chunks = songSlideChunks(song);
  const attribution = [item.title, song.authors.join(", "), song.copyright ? `© ${song.copyright}` : "", song.ccli ? `CCLI ${song.ccli}` : ""]
    .filter(Boolean)
    .join("  ·  ");
  return chunks.map((c, i) => {
    const s = baseSlide(item, lc, `${item.id}:${c.key}`, c.short, bg);
    s.section = c.label;
    const area = applySplit(s, item.layout, bg, lc);
    const box = marginsBox(theme.margins, lc.canvas, area);
    const footerH = i === 0 && theme.footer.show ? theme.footer.fontSize * 1.6 : 0;
    s.text = makeText(c.lines, theme.text, { ...box, h: box.h - footerH }, Math.max(theme.minFontSize, lc.minFontSize));
    if (footerH) {
      s.footer = {
        text: attribution,
        fontSize: theme.footer.fontSize,
        color: theme.footer.color,
        align: theme.footer.align,
        box: { x: box.x, y: box.y + box.h - footerH, w: box.w, h: footerH },
      };
    }
    if (s.text.overflow) s.warnings.push("Text exceeds the safe area at the minimum font size");
    s.plain = c.lines.join("\n");
    return s;
  });
}

/* ---------------- Scripture (FR07, REF04, LAY02) ---------------- */

function scriptureSlides(item: ScheduleItem, snap: ScriptureSnapshot, lc: LayoutContext): RenderSlide[] {
  const theme = themeFor("scripture", item.themeId, lc);
  const bg = resolveBackground(item.background ?? theme.background, lc);
  const slides: RenderSlide[] = [];
  const minFont = Math.max(theme.minFontSize, lc.minFontSize);
  for (const v of snap.verses) {
    const probe = baseSlide(item, lc, "", "", bg);
    const area = applySplit(probe, item.layout, bg, lc);
    const box = marginsBox(theme.margins, lc.canvas, area);
    const footerH = theme.footer.show ? theme.footer.fontSize * 1.7 : 0;
    const textBox = { ...box, h: box.h - footerH };
    // Paginate a long verse by words without dropping or repeating any (FR07).
    const words = v.text.split(/\s+/).filter(Boolean);
    const pages: string[][] = [];
    const fits = (ws: string[]) => !fitText([ws.join(" ")], theme.text, textBox, minFont).overflow;
    let rest = words;
    while (rest.length) {
      if (fits(rest)) {
        pages.push(rest);
        break;
      }
      let lo = 1;
      let hi = rest.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (fits(rest.slice(0, mid))) lo = mid;
        else hi = mid - 1;
      }
      pages.push(rest.slice(0, lo));
      rest = rest.slice(lo);
    }
    pages.forEach((pw, pi) => {
      const suffix = pages.length > 1 ? String.fromCharCode(97 + pi) : "";
      const s = baseSlide(item, lc, `${item.id}:${snap.chapter}:${v.verse}${suffix}`, `${snap.chapter}:${v.verse}${suffix}`, bg);
      applySplit(s, item.layout, bg, lc);
      const text = pw.join(" ");
      s.text = makeText([text], theme.text, textBox, minFont);
      if (theme.verseNumbers && pi === 0) s.text.verseNumbers = [{ line: 0, n: v.verse }];
      if (s.text.overflow) s.warnings.push("Verse text exceeds the safe area");
      const ref = `${snap.bookName} ${snap.chapter}:${v.verse}`;
      if (theme.footer.show) {
        s.footer = {
          text: `${ref}  ·  ${snap.attribution ?? snap.translation.toUpperCase()}`,
          fontSize: theme.footer.fontSize,
          color: theme.footer.color,
          align: theme.footer.align,
          box: { x: box.x, y: box.y + box.h - footerH, w: box.w, h: footerH },
        };
      }
      s.section = `${snap.bookName} ${snap.chapter}`;
      s.plain = `${ref} — ${text}`;
      slides.push(s);
    });
  }
  return slides;
}

/* ---------------- Presentations: prayers, sermons, slides (FR12) ---------------- */

/** A region in percent of the content area, as canvas pixels. */
function regionBox(r: SlideRegion, canvas: { w: number; h: number }, area?: { x: number; y: number; w: number; h: number }) {
  const a = area ?? { x: 0, y: 0, w: canvas.w, h: canvas.h };
  const c = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  const x = c(r.x, 0, 95);
  const y = c(r.y, 0, 95);
  const w = c(r.w, 5, 100 - x);
  const h = c(r.h, 5, 100 - y);
  return { x: a.x + (a.w * x) / 100, y: a.y + (a.h * y) / 100, w: (a.w * w) / 100, h: (a.h * h) / 100 };
}

function presentationParagraphs(es: EditableSlide) {
  const paragraphs: string[] = [];
  if (es.body?.trim()) paragraphs.push(...es.body.split(/\r?\n/));
  // Older prayers kept a congregational response: it reads on as plain lines.
  if (es.response?.trim()) paragraphs.push(...es.response.split(/\r?\n/));
  // A slide ends with its scripture.
  if (es.scripture?.trim()) paragraphs.push(...(paragraphs.length ? [""] : []), ...es.scripture.split(/\r?\n/));
  return paragraphs;
}

const blockHeight = (t: RenderText) => t.lines.length * t.fontSize * t.style.lineHeight;

/** Full-screen slide text, inside the theme margins or a custom text area (FR12, positioning). */
function layoutFullText(s: RenderSlide, es: EditableSlide, theme: ThemeData, pl: PresentationLayout | undefined, box: { x: number; y: number; w: number; h: number }, minFont: number) {
  const bodyStyle = { ...theme.text, ...(pl?.align ? { align: pl.align } : {}), ...(es.style ?? {}) } as TextStyle;
  const title = es.kind === "title";
  // Title slides centre by default; other slides read from the top unless positioned otherwise.
  const valign: VAlign = pl?.valign ?? (title ? "middle" : "top");
  const footerH = es.reference ? theme.footer.fontSize * 1.7 : 0;
  const inner = { ...box, h: box.h - footerH };
  const paragraphs = presentationParagraphs(es);
  if (es.heading?.trim()) {
    const hs = {
      ...theme.heading,
      align: pl?.headingAlign ?? (title ? "center" : theme.heading.align),
      valign: title && !paragraphs.length ? valign : "top",
    } as TextStyle;
    const hBox = title && !paragraphs.length ? { ...inner } : { x: inner.x, y: inner.y, w: inner.w, h: inner.h * (title ? 0.5 : 0.3) };
    s.heading = makeText([es.heading], hs, hBox, minFont);
  }
  const headingUsed = s.heading && !(title && !paragraphs.length) ? blockHeight(s.heading) + 24 : 0;
  if (paragraphs.length) {
    const tb = { x: inner.x, y: inner.y + headingUsed, w: inner.w, h: inner.h - headingUsed };
    s.text = makeText(paragraphs, { ...bodyStyle, valign: s.heading ? "top" : valign }, tb, minFont);
    if (s.text.overflow) s.warnings.push("Text exceeds the safe area");
  }
  // Middle/bottom alignment moves heading and body together as one block.
  if (s.heading && s.text && valign !== "top") {
    const total = headingUsed + blockHeight(s.text);
    const shift = Math.max(0, (inner.h - total) * (valign === "middle" ? 0.5 : 1));
    s.heading.box = { ...s.heading.box, y: inner.y + shift, h: blockHeight(s.heading) + 1 };
    s.text.box = { ...s.text.box, y: inner.y + shift + headingUsed, h: Math.max(blockHeight(s.text) + 1, s.text.box.h - shift) };
  }
  if (es.reference) {
    s.footer = { text: es.reference, fontSize: theme.footer.fontSize, color: theme.footer.color, align: theme.footer.align, box: { x: box.x, y: box.y + box.h - footerH, w: box.w, h: footerH } };
  }
}

/* ---------------- Presentations in a library lower third ---------------- */

type Box = { x: number; y: number; w: number; h: number };

const LT_TEXT: TextStyle = {
  fontFamily: "Inter Variable",
  fontWeight: 500,
  color: "#ffffff",
  align: "left",
  valign: "top",
  lineHeight: 1.2,
  fontSize: 40,
  shadow: { enabled: false, color: "", blur: 0, x: 0, y: 0 },
  outline: { enabled: false, color: "", width: 0 },
};

const fieldKeys = (el: LowerThirdElement) => [...(el.text ?? "").matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]);

/** Text boxes that keep the template's own text (live clock, badge text) instead of slide text. */
function keepsOwnText(el: LowerThirdElement, d: LowerThirdData) {
  const keys = fieldKeys(el);
  return keys.length > 0 && keys.every((k) => k === "badge" || d.fields.find((f) => f.key === k)?.binding === "clock.time");
}

/** Text elements that can take slide text, largest first, and the automatic body/heading/reference choice. */
export function designTextSlots(d: LowerThirdData, chosen?: { body?: string; heading?: string; reference?: string }) {
  const candidates = d.elements.filter((e) => e.type === "text" && !keepsOwnText(e, d)).sort((a, b) => b.w * b.h - a.w * a.h);
  const byId = (id?: string) => (id ? candidates.find((e) => e.id === id) : undefined);
  const body = byId(chosen?.body) ?? candidates[0];
  const rest = candidates.filter((e) => e !== body);
  const heading = chosen?.heading === "" ? undefined : (byId(chosen?.heading) ?? rest[0]);
  const reference = chosen?.reference === "" ? undefined : (byId(chosen?.reference) ?? rest.find((e) => e !== heading));
  return { candidates, body, heading: heading !== body ? heading : undefined, reference: reference !== body && reference !== heading ? reference : undefined };
}

/**
 * Lower-third slide drawn with a library lower third. Slide text replaces the template's text: the
 * largest box gets the body, others the heading and reference. Longer body text is set smaller
 * (see ltBodySizeCap), the design widens for it, and the text shrinks further to fit (to 45% of
 * the template size, or LT_READABLE) before the design grows: only text that still doesn't fit makes it taller
 * around the body box (bars stretch, circles and things below move), until it is LT_MAX_HEIGHT of
 * the canvas, lifted so its bottom edge stays where it was. A blank line (before a reference) takes
 * LT_BLANK_LINE of a line.
 */
function layoutDesignedLowerThird(s: RenderSlide, es: EditableSlide, band: LowerThirdBand, lc: LayoutContext, area?: Box): boolean {
  const design = band.design!.data;
  const slots = designTextSlots(design, band.design!.slots);
  if (!slots.body) return false;
  const A = area ?? { x: 0, y: 0, w: lc.canvas.w, h: lc.canvas.h };
  const kx = A.w / 1920;
  const ky = A.h / 1080;
  const toCanvas = (b: Box): Box => ({ x: A.x + b.x * kx, y: A.y + b.y * ky, w: b.w * kx, h: b.h * ky });
  const styleOf = (el: LowerThirdElement, multiline = false): TextStyle => {
    const st = { ...LT_TEXT, ...el.style } as TextStyle;
    return { ...st, fontSize: (st.fontSize ?? 40) * ky, lineHeight: multiline ? Math.max(st.lineHeight, 1.18) : st.lineHeight };
  };

  const paragraphs = presentationParagraphs(es);
  const titleOnly = es.kind === "title" || !paragraphs.length;
  const bodyParas = titleOnly ? [es.heading?.trim() || ""].filter(Boolean) : tidyBlankLines(paragraphs);
  const headingText = !titleOnly && band.showHeading ? es.heading?.replace(/\n/g, " ").trim() : "";

  // Body: set smaller the longer it is, widen the design, shrink to a readable floor, then grow
  // the design for whatever still doesn't fit.
  const bodyEl = slots.body;
  const chars = bodyParas.join(" ").replace(/\s+/g, " ").trim().length;
  const templateStyle = styleOf(bodyEl, true);
  const templateSize = templateStyle.fontSize;
  const bodyStyle = { ...templateStyle, fontSize: Math.min(templateSize, ltBodySizeCap(chars) * ky) };
  // Smaller text before a taller design: long text may go down to 45% of the template size.
  const floor = Math.max(18 * ky, Math.round(Math.min(templateSize * 0.45, bodyStyle.fontSize * 0.7)));
  const preferred = Math.max(floor, Math.round(Math.min(templateSize * 0.7, bodyStyle.fontSize)));
  // The design only grows for text that doesn't fit at the floor, or at a size that still reads
  // easily on screen, whichever is larger: small designs grow rather than set tiny text.
  const growAt = Math.max(floor, Math.min(preferred, Math.round(LT_READABLE * ky)));
  const refEl = slots.reference ?? (!headingText ? slots.heading : undefined);
  const filled = new Set([headingText ? slots.heading?.id : undefined, es.reference ? refEl?.id : undefined]);
  let elements = bodyParas.length ? takeEmptyLines(design.elements, bodyEl, slots.candidates.filter((e) => !filled.has(e.id))) : design.elements;
  const placed = (el?: LowerThirdElement) => (el ? elements.find((e) => e.id === el.id)! : undefined);
  const maxChars = band.design!.maxChars ?? DEFAULT_LT_MAX_CHARS;
  if (maxChars > 0 && chars > maxChars) s.warnings.push(`${chars} characters — over this lower third's limit of ${maxChars}. Split the slide.`);
  if (bodyParas.length) {
    // 1. Width: hug short text, widen for long text (up to the safe area) before growing taller.
    const box = toCanvas(placed(bodyEl)!);
    const natural = Math.max(...bodyParas.map((p) => measureTextWidth(p, bodyStyle, bodyStyle.fontSize)));
    let dx = 0;
    if (natural <= box.w) {
      if (natural < box.w * 0.85) dx = Math.max(box.w * 0.55, natural + bodyStyle.fontSize * 0.6) - box.w;
    } else if (fitText(bodyParas, bodyStyle, box, preferred, LT_BLANK_LINE).overflow) {
      const room = Math.max(0, 1920 * (1 - 2 * LT_SAFE) - designWidth(design.elements)) * kx;
      dx = room;
      for (let w = box.w + 40 * kx; w < box.w + room; w += 40 * kx)
        if (!fitText(bodyParas, bodyStyle, { w, h: box.h }, preferred, LT_BLANK_LINE).overflow) {
          dx = w - box.w;
          break;
        }
    }
    if (Math.abs(dx) >= 4) elements = widenDesign(elements, placed(bodyEl)!, dx / kx);
    // 2. Height: smaller text before a taller design. Only what does not fit at `growAt` makes
    //    the design taller.
    const wide = toCanvas(placed(bodyEl)!);
    if (fitText(bodyParas, bodyStyle, wide, growAt, LT_BLANK_LINE).overflow) {
      const at = fitText(bodyParas, { ...bodyStyle, fontSize: growAt }, { w: wide.w, h: 1e6 }, growAt, LT_BLANK_LINE);
      const need = lineCount(at.wrapped, LT_BLANK_LINE) * growAt * bodyStyle.lineHeight + growAt * 0.4;
      const grow = growRoom(elements, placed(bodyEl)!, Math.max(0, need - wide.h) / ky);
      if (grow > 0) elements = growDesign(elements, placed(bodyEl)!, grow);
    }
  }

  if (bodyParas.length) {
    s.text = makeText(bodyParas, bodyStyle, toCanvas(placed(bodyEl)!), floor, LT_BLANK_LINE);
    if (s.text.overflow) s.warnings.push("Text is too long for this lower third — split the slide or choose a larger design");
  }
  const small = (el: LowerThirdElement, text: string) => {
    const st = styleOf(el);
    return makeText([text], st, toCanvas(placed(el)!), Math.max(12 * ky, Math.round(st.fontSize * 0.3)));
  };
  if (headingText && slots.heading) s.heading = small(slots.heading, headingText);
  if (es.reference && refEl) {
    // The reference is drawn on one line: size it to the box width, centred in the box height.
    const st = styleOf(refEl);
    const box = toCanvas(placed(refEl)!);
    const per = measureTextWidth(es.reference, st, 100) / 100;
    const size = Math.max(10 * ky, Math.min(st.fontSize, (box.w * 0.96) / Math.max(per, 0.01), box.h * 0.9));
    const h = size * 1.35;
    s.footer = {
      text: es.reference,
      fontSize: size,
      color: st.color,
      align: st.align,
      box: { x: box.x, y: box.y + (box.h - h) / 2, w: box.w, h },
      font: { family: st.fontFamily, weight: st.fontWeight, italic: st.italic, uppercase: st.uppercase, letterSpacing: st.letterSpacing },
    };
  }
  // The artwork keeps everything except the boxes whose text the slide supplies.
  const used = new Set(slots.candidates.map((e) => e.id));
  s.ltDesign = { data: { ...design, elements: elements.filter((e) => !used.has(e.id)) }, box: A };
  return true;
}

/** Default limit on body text in a lower third; longer slides get a warning to split them. */
export const DEFAULT_LT_MAX_CHARS = 200;
const LT_SAFE = 0.04; // keep designs this far (of the width) from the canvas edges
const LT_MAX_HEIGHT = 0.34; // a design never grows taller than this share of the canvas height
const LT_BLANK_LINE = 0.4; // a blank line in lower-third text is this share of a full line
const LT_READABLE = 36; // px on the 1080-high canvas: text shrinks to this before a design grows

/**
 * The body box takes the room of text boxes under it on the same bar that this slide leaves empty
 * (a sub line with no heading or reference to show), so the text fits before the design grows.
 */
function takeEmptyLines(els: LowerThirdElement[], body: LowerThirdElement, unused: LowerThirdElement[]): LowerThirdElement[] {
  const bottom = body.y + body.h;
  const bars = els.filter((e) => e.type === "rect" && e.shape !== "ellipse" && e.y <= body.y + 1 && e.y + e.h >= bottom - 1 && e.x <= body.x + 1 && e.x + e.w >= body.x + body.w * 0.5);
  const under = unused.filter(
    (e) =>
      e.id !== body.id &&
      e.y >= body.y + body.h * 0.5 &&
      e.x < body.x + body.w &&
      e.x + e.w > body.x &&
      bars.some((b) => e.y + e.h <= b.y + b.h + 1),
  );
  if (!under.length) return els;
  const to = Math.max(bottom, ...under.map((e) => e.y + e.h));
  return els.map((e) => (e.id === body.id ? { ...e, h: to - e.y } : e));
}

/** Lower-third text: no blank lines at the start or end, and runs of them as one. */
function tidyBlankLines(paras: string[]) {
  const out: string[] = [];
  for (const p of paras) if (p.trim() || (out.length && out[out.length - 1].trim())) out.push(p.trim() ? p : "");
  while (out.length && !out[out.length - 1].trim()) out.pop();
  return out;
}

/**
 * Largest body text size (px on the 1080-high canvas) for a lower third of this many characters:
 * progressively smaller as the text gets longer — about 70 px at 100 characters, 50 at 200, 40 at
 * 300 — so the text block stays about the same height instead of pushing the design up the screen.
 * Templates set smaller than this keep their own size.
 */
export function ltBodySizeCap(chars: number): number {
  return 700 / Math.sqrt(Math.max(chars, 1));
}

export function measureTextWidth(text: string, style: TextStyle, size: number) {
  const ctx = ctx2d();
  ctx.font = fontString(style, size);
  const t = style.uppercase ? text.toUpperCase() : text;
  return ctx.measureText(t).width + (style.letterSpacing ?? 0) * size * t.length;
}

function designWidth(els: LowerThirdElement[]) {
  return Math.max(...els.map((e) => e.x + e.w)) - Math.min(...els.map((e) => e.x));
}

/**
 * Wider (dx > 0) or narrower (dx < 0) around the body box: things left of it stay, things at its
 * right end move with the edge, bars and text that run along it stretch. Then it is kept inside the
 * safe area.
 */
export function widenDesign(els: LowerThirdElement[], body: LowerThirdElement, dx: number): LowerThirdElement[] {
  const left = body.x;
  const right = body.x + body.w;
  const q = body.w * 0.25;
  const out = els.map((e) => {
    if (e.id === body.id) return { ...e, w: Math.max(40, e.w + dx) };
    const startsLeft = e.x <= left + q;
    const endsRight = e.x + e.w >= right - q;
    if (startsLeft && endsRight && e.shape !== "ellipse" && e.type !== "image") return { ...e, w: Math.max(20, e.w + dx) }; // bars along the body
    if (startsLeft) return e; // badges and labels on the left
    if (endsRight) return { ...e, x: e.x + dx }; // tabs, dots and edges at the right end
    return { ...e, x: e.x + dx / 2 };
  });
  const minX = Math.min(...out.map((e) => e.x));
  const maxX = Math.max(...out.map((e) => e.x + e.w));
  const lo = 1920 * LT_SAFE;
  const hi = 1920 * (1 - LT_SAFE);
  const shift = maxX > hi ? -Math.min(maxX - hi, Math.max(0, minX - lo)) : 0;
  return out.map((e) => ({ ...e, x: Math.round(e.x + shift), w: Math.round(e.w) }));
}

function designHeight(els: LowerThirdElement[]) {
  const top = Math.min(...els.map((e) => e.y));
  const bottom = Math.max(...els.map((e) => e.y + e.h));
  return bottom - top;
}

/**
 * How much of `want` (px) the body box can grow before the design, as it ends up after growing,
 * is taller than LT_MAX_HEIGHT of the canvas. A badge taller than the bar stays centred on it, so
 * it only adds to the height once the bar outgrows it.
 */
export function growRoom(els: LowerThirdElement[], body: LowerThirdElement, want: number): number {
  if (want <= 0) return 0;
  const limit = Math.max(1080 * LT_MAX_HEIGHT, designHeight(els));
  const fits = (by: number) => designHeight(growDesign(els, body, by)) <= limit;
  if (fits(want)) return want;
  let lo = 0;
  let hi = want;
  while (hi - lo > 1) {
    const mid = (lo + hi) / 2;
    if (fits(mid)) lo = mid;
    else hi = mid;
  }
  return Math.floor(lo);
}

/** Taller, with a slanted edge keeping its horizontal offset so the angle does not eat into the text. */
function stretch(e: LowerThirdElement, by: number): LowerThirdElement {
  const h = e.h + by;
  if (!e.skew || e.shape === "polygon" || e.shape === "ellipse") return { ...e, h };
  const skew = (Math.atan((Math.tan((e.skew * Math.PI) / 180) * e.h) / h) * 180) / Math.PI;
  return { ...e, h, skew: Math.round(skew * 100) / 100 };
}

/** Make room under the body box: stretch what spans it, move what is below, then lift it all. */
export function growDesign(els: LowerThirdElement[], body: LowerThirdElement, by: number): LowerThirdElement[] {
  const top = body.y;
  const bottom = body.y + body.h;
  const grown = els.map((e) => {
    if (e.id === body.id) return stretch(e, by);
    // Tabs that hang from the bottom edge move down; strips sitting on the top edge stay.
    if (e.y >= bottom - body.h * 0.25) return { ...e, y: e.y + by };
    if (e.y + e.h <= top + body.h * 0.25) return e;
    // Spans the body vertically: round shapes and images keep their proportions and stay centred.
    if (e.shape === "ellipse" || e.type === "image" || e.type === "text") return { ...e, y: e.y + by / 2 };
    return stretch(e, by);
  });
  const lift = Math.min(by, Math.max(0, Math.min(...grown.map((e) => e.y))));
  return grown.map((e) => ({ ...e, y: Math.round(e.y - lift), h: Math.round(e.h) }));
}

/** Lower-third slide: a text band over the slide background (often a camera feed). */
function layoutLowerThird(s: RenderSlide, es: EditableSlide, theme: ThemeData, band: LowerThirdBand, lc: LayoutContext, area?: { x: number; y: number; w: number; h: number }) {
  if (lc.ltMotion) {
    const still = !!band.design?.data.still;
    s.ltMotion = { key: band.design ? `design:${band.design.id}:${band.design.revision}` : `band:${band.position}`, motion: still ? { ...lc.ltMotion, enabled: false } : lc.ltMotion };
  }
  if (band.design && layoutDesignedLowerThird(s, es, band, lc, area)) return;
  const cw = lc.canvas.w;
  const ch = lc.canvas.h;
  const A = area ?? { x: 0, y: 0, w: cw, h: ch };
  const bh = (ch * band.height) / 100;
  const bx = A.x + (A.w * band.inset) / 100;
  const bw = A.w - (2 * A.w * band.inset) / 100;
  const by = band.position === "bottom" ? A.y + A.h - bh - (ch * band.offset) / 100 : A.y + (ch * band.offset) / 100;
  const pct = (v: number, t: number) => (v / t) * 100;
  const accentW = band.accent ? Math.max(8, cw * 0.005) : 0;
  const bandObjects: SlideObject[] = [{ id: "lt-band", type: "rect", x: pct(bx, cw), y: pct(by, ch), w: pct(bw, cw), h: pct(bh, ch), fill: band.fill, opacity: band.opacity, radius: band.radius }];
  if (band.accent) bandObjects.push({ id: "lt-accent", type: "rect", x: pct(bx, cw), y: pct(by, ch), w: pct(accentW, cw), h: pct(bh, ch), fill: band.accent, radius: Math.min(band.radius, 4) });
  s.objects = [...bandObjects, ...(s.objects ?? [])];

  const padY = Math.max(14, bh * 0.12);
  const padX = Math.max(24, bw * 0.025);
  const inner = { x: bx + accentW + padX, y: by + padY, w: bw - accentW - 2 * padX, h: bh - 2 * padY };
  const floor = Math.max(22, Math.round(band.fontSize * 0.55));
  const paragraphs = presentationParagraphs(es);
  const refSize = Math.round(Math.max(20, band.headingSize * 0.8));
  const footerH = es.reference ? refSize * 1.4 : 0;
  const body = { ...theme.text, fontSize: band.fontSize, align: band.align, valign: "middle", ...(es.style ?? {}), lineHeight: Math.min(theme.text.lineHeight, 1.25) } as TextStyle;

  if (es.kind === "title" || !paragraphs.length) {
    // Title / heading-only slide: the heading fills the band.
    const text = es.heading?.trim() || paragraphs.join(" ");
    if (text) s.heading = makeText([text], { ...theme.heading, fontSize: Math.round(band.fontSize * 1.15), align: band.align, valign: "middle", lineHeight: 1.15 } as TextStyle, { ...inner, h: inner.h - footerH }, floor);
  } else {
    let top = inner.y;
    if (band.showHeading && es.heading?.trim()) {
      const hs = { ...theme.heading, fontSize: band.headingSize, align: band.align, valign: "top", lineHeight: 1.15, uppercase: theme.heading.uppercase } as TextStyle;
      s.heading = makeText([es.heading.replace(/\n/g, " ")], hs, { x: inner.x, y: top, w: inner.w, h: band.headingSize * 1.3 }, Math.min(floor, band.headingSize));
      top += blockHeight(s.heading) + Math.max(6, band.headingSize * 0.2);
    }
    s.text = makeText(paragraphs, body, { x: inner.x, y: top, w: inner.w, h: inner.y + inner.h - top - footerH }, floor);
    if (s.text.overflow) s.warnings.push("Text is too long for the lower third — split the slide or make the band taller");
  }
  if (es.reference) {
    s.footer = { text: es.reference, fontSize: refSize, color: theme.footer.color, align: band.align === "left" ? "right" : band.align, box: { x: inner.x, y: inner.y + inner.h - footerH, w: inner.w, h: footerH } };
  }
}

/** Announcements as a marquee: one slide whose band scrolls every slide's heading and details.
 *  Live shows the band as an overlay over whatever is on screen, so the slide itself only draws
 *  it on the neutral backdrop lower thirds are previewed on. */
function marqueeSlide(item: ScheduleItem, pres: PresentationData, theme: ThemeData, lc: LayoutContext): RenderSlide {
  const m = defaultMarquee(pres.marquee);
  const bg = resolveBackground({ type: "gradient", gradient: OVERLAY_PREVIEW_BG, fit: "fill", dim: 0, loop: true, muted: true }, lc);
  const s = baseSlide(item, lc, `${item.id}:marquee`, "Marquee", bg);
  const parts = pres.slides
    .map((es) => {
      const head = es.heading?.trim();
      const body = [es.body, es.response]
        .filter(Boolean)
        .join("\n")
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .join(" · ");
      return [head, body].filter(Boolean).join(" — ");
    })
    .filter(Boolean);
  const h = Math.round((lc.canvas.h * Math.max(4, Math.min(40, m.height))) / 100);
  const y = m.position === "top" ? 0 : lc.canvas.h - h;
  s.marquee = {
    text: parts.join("     •     "),
    direction: m.direction,
    speed: Math.max(20, m.speed),
    box: { x: 0, y, w: lc.canvas.w, h },
    fontSize: Math.min(m.fontSize, Math.round(h * 0.8)),
    fontFamily: theme.text.fontFamily,
    fontWeight: Math.max(500, theme.text.fontWeight),
    color: m.color,
    fill: m.fill,
    opacity: m.opacity,
  };
  if (!parts.length) {
    s.ready = false;
    s.notReadyReason = "The marquee has no text — add a heading or details";
  }
  s.plain = parts.join("\n");
  return s;
}

function presentationSlides(item: ScheduleItem, pres: PresentationData, lc: LayoutContext): RenderSlide[] {
  const theme = withFont(themeFor("presentation", item.themeId ?? pres.themeId, lc), pres.font);
  if (pres.subtype === "announcement" && pres.format === "marquee") return [marqueeSlide(item, pres, theme, lc)];
  const pl = pres.layout;
  return pres.slides.map((es: EditableSlide, i) => {
    const bg = resolveBackground(es.background ?? item.background ?? pres.background ?? theme.background, lc);
    const s = baseSlide(item, lc, `${item.id}:${es.id}`, (es.heading?.trim() || es.body?.trim().split(" ").slice(0, 4).join(" ") || `Slide ${i + 1}`).slice(0, 28), bg);
    const area = applySplit(s, item.layout, bg, lc);
    const minFont = Math.max(30, Math.min(theme.minFontSize, lc.minFontSize));
    if (es.objects?.length) s.objects = es.objects.map((o) => ({ ...o, src: o.assetHash ? assetUrl(lc.asset(o.assetHash)?.path) : undefined }));
    if (pl?.mode === "lowerthird") layoutLowerThird(s, es, theme, defaultLowerThirdBand(pl.lowerThird), lc, area);
    else {
      const region = es.region ?? pl?.region;
      layoutFullText(s, es, theme, pl, region ? regionBox(region, lc.canvas, area) : marginsBox(theme.margins, lc.canvas, area), minFont);
    }
    if (s.objects?.length) {
      if (s.objects.some((o) => o.type === "image" && !o.src)) {
        s.ready = false;
        s.notReadyReason = "An image on this slide is missing";
      }
    }
    s.section = es.kind === "title" ? es.heading : undefined;
    s.plain = [es.heading, es.body, es.response, es.scripture].filter(Boolean).join("\n");
    return s;
  });
}

/* ---------------- Breakers (BRK01) ---------------- */

export function breakerSlide(itemId: string, title: string, data: BreakerData, lc: LayoutContext, kind: ItemKind = "breaker"): RenderSlide {
  const bg = resolveBackground(data.background, lc);
  const logo = data.logoHash ? lc.asset(data.logoHash) : undefined;
  const reason = backgroundReady(bg) ?? (data.logoHash && !logo ? "Logo file is missing" : null);
  // The logo's kind comes from its asset, so saved breakers need no new field to use a video.
  const video = logo?.kind === "video";
  const poster = video && logo.meta?.thumb ? lc.asset(logo.meta.thumb as string) : undefined;
  const height = video ? logo.meta?.height || undefined : undefined;
  return {
    id: `${itemId}:breaker`,
    itemId,
    itemKind: kind,
    label: title,
    ready: !reason,
    notReadyReason: reason ?? undefined,
    canvas: lc.canvas,
    background: bg,
    layout: "full",
    breaker: {
      logoSrc: assetUrl(logo?.path),
      ...(video ? { logoKind: "video" as const, logoPoster: assetUrl(poster?.path), logoHeight: height } : {}),
      logoScale: data.logoScale,
      title: data.title,
      subtitle: data.subtitle,
      titleColor: data.titleColor,
    },
    plain: [title, data.title, data.subtitle].filter(Boolean).join(" — "),
    warnings: reason ? [reason] : [],
  };
}

/* ---------------- Media and feeds ---------------- */

function mediaSlides(item: ScheduleItem, m: MediaSnapshot, lc: LayoutContext): RenderSlide[] {
  if (m.kind === "audio") return []; // audio cues are separate, non-visual controls
  const a = lc.asset(m.assetHash);
  const src = assetUrl(a?.path);
  const bg = resolveBackground({ type: "color", color: "#000", fit: "fill", dim: 0, loop: true, muted: true }, lc);
  const s = baseSlide(item, lc, `${item.id}:media`, m.kind === "video" ? "Video" : "Image", bg);
  if (!src) {
    s.ready = false;
    s.notReadyReason = `Media file “${m.name}” is missing`;
    s.warnings.push(s.notReadyReason);
  }
  if (m.kind === "image") {
    s.background = resolveBackground({ type: "image", assetHash: m.assetHash, fit: m.fit, dim: 0, loop: false, muted: true }, lc);
  } else if (src) {
    s.media = { src, kind: "video", loop: m.loop, fit: m.fit, key: `${item.id}:${m.assetHash}`, volume: m.volume };
    const thumb = a?.meta?.thumb ? lc.asset(a.meta.thumb as string) : undefined;
    s.background = { ...s.background, poster: assetUrl(thumb?.path) };
  }
  s.plain = m.name;
  return [s];
}

function feedSlides(item: ScheduleItem, feedId: string, lc: LayoutContext): RenderSlide[] {
  const feed = lc.feed(feedId);
  const bg = resolveBackground({ type: "camera", feedId, fit: feed?.fit ?? "fill", dim: 0, loop: false, muted: true }, lc);
  const s = baseSlide(item, lc, `${item.id}:feed`, "Camera", bg);
  s.layout = "camera";
  s.plain = item.title;
  return [s];
}

/* ---------------- Decks (PPT01 — static rendering path) ---------------- */

function deckSlides(item: ScheduleItem, deck: DeckData, lc: LayoutContext): RenderSlide[] {
  const scale = Math.min(lc.canvas.w / deck.width, lc.canvas.h / deck.height);
  const offX = (lc.canvas.w - deck.width * scale) / 2;
  const offY = (lc.canvas.h - deck.height * scale) / 2;
  const included = deck.slides.filter((d) => d.include);
  return included.map((d, i) => {
    const bg = resolveBackground({ type: "color", color: "#000", fit: "fill", dim: 0, loop: false, muted: true }, lc);
    const s = baseSlide(item, lc, `${item.id}:deck:${d.index}`, String(d.index), bg);
    s.deck = { slideNumber: d.index, total: deck.slides.length };
    const pct = (v: number, total: number) => (v / total) * 100;
    s.objects = [
      {
        id: "deck-bg",
        type: "rect",
        x: pct(offX, lc.canvas.w),
        y: pct(offY, lc.canvas.h),
        w: pct(deck.width * scale, lc.canvas.w),
        h: pct(deck.height * scale, lc.canvas.h),
        fill: d.background ?? "#ffffff",
      },
      ...d.pictures.map((p, pi) => {
        const a = lc.asset(p.assetHash);
        return {
          id: `pic${pi}`,
          type: "image" as const,
          x: pct(offX + p.x * scale, lc.canvas.w),
          y: pct(offY + p.y * scale, lc.canvas.h),
          w: pct(p.w * scale, lc.canvas.w),
          h: pct(p.h * scale, lc.canvas.h),
          assetHash: p.assetHash,
          src: assetUrl(a?.path),
          fit: "fill" as const,
        };
      }),
      ...d.texts.map((t, ti) => ({
        id: `txt${ti}`,
        type: "text" as const,
        x: pct(offX + t.x * scale, lc.canvas.w),
        y: pct(offY + t.y * scale, lc.canvas.h),
        w: pct(t.w * scale, lc.canvas.w),
        h: pct(t.h * scale, lc.canvas.h),
        text: t.text,
        style: {
          fontSize: Math.max(12, (t.size ?? 24) * scale * (96 / 72)),
          fontWeight: t.bold ? 700 : 400,
          color: t.color ?? "#000000",
          align: t.align ?? "left",
          valign: "top" as const,
          fontFamily: "Arial",
          lineHeight: 1.15,
          shadow: { enabled: false, color: "#000", blur: 0, x: 0, y: 0 },
          outline: { enabled: false, color: "#000", width: 0 },
        },
      })),
    ];
    if (d.imageHash) {
      const a = lc.asset(d.imageHash);
      s.background = resolveBackground({ type: "image", assetHash: d.imageHash, fit: "fit", dim: 0, loop: false, muted: true }, lc);
      if (a) s.objects = [];
    }
    if (d.media.some((m) => !m.embedded)) {
      s.warnings.push("Linked (external) media is not embedded in this deck");
    }
    s.plain = d.texts.map((t) => t.text).join("\n");
    s.label = `${i + 1}`;
    return s;
  });
}

/* ---------------- Entry point ---------------- */

export function buildItemSlides(item: ScheduleItem, lc: LayoutContext): RenderSlide[] {
  try {
    switch (item.kind) {
      case "song":
      case "hymn":
        return songSlides(item, item.snapshot as SongData, lc);
      case "scripture":
        return scriptureSlides(item, item.snapshot as ScriptureSnapshot, lc);
      case "prayer":
      case "sermon":
      case "slides":
        return presentationSlides(item, item.snapshot as PresentationData, lc);
      case "breaker": {
        const snap = item.snapshot as { data: BreakerData; title: string };
        return [breakerSlide(item.id, snap.title ?? item.title, snap.data, lc)];
      }
      case "media":
        return mediaSlides(item, item.snapshot as MediaSnapshot, lc);
      case "feed":
        return feedSlides(item, (item.snapshot as { feedId: string }).feedId, lc);
      case "deck":
        return deckSlides(item, item.snapshot as DeckData, lc);
      case "note":
      case "audio":
        return [];
    }
  } catch (e) {
    const bg = resolveBackground(undefined, lc);
    const s = baseSlide(item, lc, `${item.id}:error`, "Error", bg);
    s.ready = false;
    s.notReadyReason = `Could not prepare this item: ${String(e)}`;
    s.warnings.push(s.notReadyReason);
    return [s];
  }
  return [];
}

export function isRenderable(kind: ItemKind) {
  return kind !== "note" && kind !== "audio";
}

/** Canvas for an aspect setting. */
export function canvasFor(aspect: "16:9" | "4:3") {
  return aspect === "4:3" ? { w: 1440, h: 1080 } : { w: 1920, h: 1080 };
}

export { textStyle };
