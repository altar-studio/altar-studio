/* ======================================================================
 * Altar Studio domain model (shared by control, audience and confidence)
 * ==================================================================== */

export type ResourceKind = "song" | "presentation" | "theme" | "breaker" | "lowerthird" | "feed" | "deck";

export interface Resource<T = unknown> {
  id: string;
  kind: ResourceKind;
  title: string;
  subtitle: string;
  searchText: string;
  data: T;
  revision: number;
  archived: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface Asset {
  hash: string;
  name: string;
  ext: string;
  kind: "image" | "video" | "audio" | "document" | "presentation" | "font";
  mime: string;
  size: number;
  path: string;
  meta: AssetMeta;
  archived: boolean;
  createdAt: number;
}

export interface AssetMeta {
  width?: number;
  height?: number;
  duration?: number;
  thumb?: string; // asset hash of generated thumbnail
  hasAlpha?: boolean;
  tags?: string[];
  /** Made by "Remove background" from this image (asset hash), which is kept so it can be swapped back. */
  bgRemovedFrom?: string;
  [k: string]: unknown;
}

/* ---------------- Styling ---------------- */

export type HAlign = "left" | "center" | "right";
export type VAlign = "top" | "middle" | "bottom";

export interface TextStyle {
  fontFamily: string;
  fontSize: number; // logical px on a 1080-high canvas
  fontWeight: number;
  italic?: boolean;
  color: string;
  align: HAlign;
  valign: VAlign;
  lineHeight: number;
  letterSpacing?: number;
  uppercase?: boolean;
  shadow: { enabled: boolean; color: string; blur: number; x: number; y: number };
  outline: { enabled: boolean; color: string; width: number };
}

/** Font choices laid over a theme's text; unset fields keep the theme's own. */
export interface FontStyle {
  fontFamily?: string;
  fontWeight?: number;
  italic?: boolean;
  uppercase?: boolean;
  letterSpacing?: number;
}

/** Body text and heading fonts (app-wide per content type, or for one presentation). */
export interface FontChoice {
  text?: FontStyle;
  heading?: FontStyle;
}

export interface Margins {
  top: number;
  right: number;
  bottom: number;
  left: number;
} // percent of canvas

export type BackgroundType = "none" | "color" | "gradient" | "image" | "video" | "camera";

export interface BackgroundRef {
  type: BackgroundType;
  color?: string;
  gradient?: string;
  assetHash?: string;
  feedId?: string;
  fit: "fill" | "fit";
  position?: { x: number; y: number }; // 0..100 object-position
  dim: number; // 0..0.9 darkening overlay
  blur?: number;
  loop: boolean;
  muted: boolean;
  fallbackColor?: string;
}

/** Where a theme or breaker came from when a theme kit (.altartheme) installed it. */
export interface KitRef {
  id: string;
  name: string;
  version: string;
  /** The item's key in the kit: its id is `kit:<id>:<key>`. */
  key: string;
  /** A breaker's role in its kit (logo, welcome, stand, offering, countdown, moment). */
  role?: string;
}

export interface ThemeData {
  appliesTo: ("song" | "scripture" | "presentation" | "announcement")[];
  background: BackgroundRef;
  text: TextStyle;
  heading: TextStyle;
  footer: { show: boolean; fontSize: number; color: string; align: HAlign };
  margins: Margins;
  minFontSize: number;
  verseNumbers: boolean;
  kit?: KitRef;
}

/* ---------------- Songs ---------------- */

export type SectionType = "verse" | "chorus" | "prechorus" | "bridge" | "refrain" | "tag" | "intro" | "ending" | "custom";

export interface SongSection {
  id: string;
  type: SectionType;
  label: string; // "Verse 1", "Chorus"
  short: string; // "V1", "C"
  text: string; // lines; a line of "---" is an explicit manual slide break
}

export interface SongData {
  contentType: "song" | "hymn";
  authors: string[];
  ccli?: string;
  copyright?: string;
  language?: string;
  hymnal?: string;
  hymnNumber?: string;
  tags: string[];
  sections: SongSection[];
  arrangement: string[]; // section ids, repeats allowed
  linesPerSlide: 0 | 1 | 2 | 4; // 0 = whole section / manual breaks only
  themeId?: string;
  background?: BackgroundRef;
  notes?: string;
  source?: Provenance;
}

export interface Provenance {
  filename: string;
  hash?: string;
  locator?: string;
  importedAt?: number;
}

/* ---------------- Presentations (prayers, sermons, slides) ---------------- */

export type PresentationSubtype = "prayer" | "sermon" | "slides" | "announcement";

export interface SlideObject {
  id: string;
  type: "text" | "image" | "rect";
  x: number; // percent
  y: number;
  w: number;
  h: number;
  text?: string;
  style?: Partial<TextStyle>;
  assetHash?: string;
  fit?: "fill" | "fit";
  fill?: string;
  opacity?: number;
  radius?: number;
}

export interface EditableSlide {
  id: string;
  kind: "title" | "point" | "prayer" | "scripture" | "free";
  heading?: string;
  body?: string;
  /** Scripture shown after the body: references, and the passage text when the source quotes it. */
  scripture?: string;
  /** @deprecated Congregational response from older prayers; shown as plain lines after the body. */
  response?: string;
  reference?: string;
  notes?: string; // private, never projected
  background?: BackgroundRef;
  style?: Partial<TextStyle>;
  objects?: SlideObject[];
  /** Per-slide text area override (full-screen layout only). */
  region?: SlideRegion;
}

/** A rectangle in percent of the content area (the whole canvas, or the content pane of a split). */
export interface SlideRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Text band used when a presentation is shown as a lower third. */
export interface LowerThirdBand {
  position: "bottom" | "top";
  height: number; // percent of canvas height
  inset: number; // left/right margin, percent of canvas width
  offset: number; // distance from the top/bottom edge, percent of canvas height
  fill: string;
  opacity: number; // 0..1
  radius: number; // px
  accent?: string; // accent bar colour; empty/undefined = none
  fontSize: number; // body text, px on the 1080-high canvas
  headingSize: number;
  showHeading: boolean;
  align: HAlign;
  /**
   * A lower third from the library used as the band's artwork (a copy, so later library edits or
   * deletions don't change the presentation). Slide text goes into the template's text boxes and
   * the design grows taller when the text needs more room. Unset = the plain band above.
   */
  design?: LowerThirdBandDesign;
}

export interface LowerThirdBandDesign {
  id: string; // library template it was copied from
  title: string;
  revision: number;
  data: LowerThirdData;
  /** Which text element holds what; unset = chosen automatically (largest box gets the body). */
  slots?: { body?: string; heading?: string; reference?: string };
  /** Body text limit per slide (default 200, 0 = none); longer slides are flagged to be split. */
  maxChars?: number;
}

/** Positioning of presentation text (The Word, prayers, slides). */
export interface PresentationLayout {
  mode: "full" | "lowerthird";
  /** Custom text area for full-screen slides; undefined = theme margins. */
  region?: SlideRegion;
  align?: HAlign;
  valign?: VAlign;
  headingAlign?: HAlign;
  lowerThird?: LowerThirdBand;
}

/** A scrolling ticker band (announcements shown as a marquee). On Live it is an overlay, like a
 *  lower third: it runs over whatever is on screen until it is hidden. */
export interface MarqueeSettings {
  /** "rtl": text enters at the right edge and moves left; "ltr": enters at the left and moves right. */
  direction: "rtl" | "ltr";
  speed: number; // px per second on the 1080-high canvas
  /** Edge of the screen the band sits on (saved "middle" marquees show at the bottom). */
  position: "bottom" | "top";
  height: number; // band height, percent of canvas height
  fontSize: number; // px on the 1080-high canvas
  color: string;
  fill: string;
  opacity: number; // band opacity 0..1
}

export interface PresentationData {
  subtype: PresentationSubtype;
  /** Announcements: shown as slides (default) or as one scrolling marquee of every slide's text. */
  format?: "slides" | "marquee";
  marquee?: MarqueeSettings;
  themeId?: string;
  background?: BackgroundRef;
  layout?: PresentationLayout;
  /** Fonts for this presentation, over the theme and the app's font settings. */
  font?: FontChoice;
  slides: EditableSlide[];
  /** @deprecated No longer edited or shown. */
  leader?: string;
  references?: string[];
  notes?: string;
  source?: Provenance;
}

/* ---------------- Breakers ---------------- */

export interface BreakerData {
  mode: "held" | "timed";
  durationMs: number;
  background: BackgroundRef;
  logoHash?: string; // image or video asset; a video plays as a muted loop
  logoScale: number; // percent of canvas height
  title?: string;
  subtitle?: string;
  titleColor?: string;
  isLogo?: boolean;
  kit?: KitRef;
}

/* ---------------- Lower thirds ---------------- */

export interface LowerThirdGradient {
  type?: "linear" | "radial"; // default linear
  angle?: number; // degrees, CSS convention (90 = left→right)
  stops: { color: string; at: number }[]; // at: 0..100 %
}

/** Decorative fill laid over a shape: low-poly facets, diagonal stripes, a glossy top highlight, soft curves or a halftone dot grid. */
export interface LowerThirdTexture {
  kind: "facets" | "stripes" | "gloss" | "curves" | "dots";
  color?: string; // default white
  opacity?: number; // 0..1, default 0.18
  scale?: number; // pattern size in px, default depends on kind
}

export interface LowerThirdElement {
  id: string;
  type: "rect" | "text" | "image";
  x: number; // px on 1920x1080 canvas
  y: number;
  w: number;
  h: number;
  fill?: string;
  opacity?: number;
  radius?: number;
  text?: string; // may contain {{field}} placeholders
  style?: Partial<TextStyle>;
  assetHash?: string;
  /* Optional styling (all newer than the first release; older templates simply omit them). */
  name?: string; // layer label in the editor
  shape?: "rect" | "ellipse" | "polygon"; // rect elements; default rect
  skew?: number; // degrees; slants a rect into a parallelogram (positive leans right, like "/")
  points?: [number, number][]; // polygon corners in % of the element box (0..100)
  corners?: [number, number, number, number]; // per-corner radius px: top-left, top-right, bottom-right, bottom-left
  cornerAspect?: number; // horizontal ÷ vertical corner radius; >1 gives long sweeping curves
  gradient?: LowerThirdGradient; // replaces fill when set
  stroke?: { color: string; width: number }; // rect / ellipse outline
  shadow?: { color: string; blur: number; x: number; y: number }; // drop shadow that follows the shape
  texture?: LowerThirdTexture;
  field?: string; // image elements: key of an image field whose value (an asset hash) is shown
  fit?: "contain" | "cover"; // image elements; default contain
  /** How this shape builds on, instead of its design's move for its kind; `at` (0..1) is when it
   *  starts within the design's build, instead of by its place from left to right. */
  build?: { move?: LtMove; at?: number };
}

export interface LowerThirdField {
  key: string;
  label: string;
  value: string; // text, or an asset hash for image fields
  binding?: "none" | "scripture.reference" | "scripture.text" | "item.title" | "clock.time";
  type?: "text" | "image"; // default text
  /** Image fields: how the picked image sits in its slot; absent = fitted as is. */
  adjust?: LtImageAdjust;
}

/** How a picked image (a logo) sits in its slot: size, position, crop, turn, colour and opacity.
 *  Kept with the field, so the original image is untouched and can be adjusted again. */
export interface LtImageAdjust {
  /** The image's own size in px, measured when it was adjusted. */
  src: { w: number; h: number };
  /** Size relative to fitting the slot (1 = fits). */
  zoom: number;
  /** Offset from centred, as a fraction of the slot's width and height. */
  x: number;
  y: number;
  /** Show the whole picture in the slot, or fill the slot; default the slot's own fit. */
  fit?: "contain" | "cover";
  /** Trimmed off each edge, as a fraction of the image: top, right, bottom, left. */
  crop: [number, number, number, number];
  /** Degrees clockwise. */
  rotate: number;
  flipX?: boolean;
  flipY?: boolean;
  /** 0..1 */
  opacity: number;
  /** Recolour: a tint over its own colours, one solid colour in its shape, or black and white. */
  color?: { mode: "tint" | "solid" | "mono"; value: string; amount: number };
}

/** Where an installed template came from (lower-third packs). */
export interface LowerThirdPackRef {
  id: string; // pack id, e.g. "altar.broadcast-blue"
  name: string;
  version: string;
  key: string; // template key inside the pack
}

/**
 * How an imported video without an alpha channel (e.g. MP4/H.264) is made transparent:
 * black = additive/luma key for artwork on black, chroma = green/blue screen,
 * matte-right / matte-bottom = packed fill + alpha matte in one frame.
 */
export type OverlayKeyMode = "none" | "black" | "chroma" | "matte-right" | "matte-bottom";

export interface OverlayKey {
  mode: OverlayKeyMode;
  color: string; // chroma key colour
  tolerance: number; // 0..1
  softness: number; // 0..1
  spill: number; // 0..1 spill suppression (chroma)
}

/** How a lower-third shape builds on; it builds off the same way in reverse. */
export type LtMove =
  | "wipe" | "wipe-r" | "wipe-up" | "wipe-down" | "wipe-c"
  | "grow" | "grow-r" | "stretch" | "pop" | "spin"
  | "slide" | "slide-r" | "drop" | "rise" | "swing" | "flip" | "slam" | "fade";

/** A design's own build on and off: the move for each kind of shape (long bars, blocks, round
 *  badges, logos), the side it starts from and its pace. Pack templates carry it, so a pack can
 *  animate its own way without an app update. */
export interface LtBuild {
  bar: LtMove;
  block: LtMove;
  round: LtMove;
  image: LtMove;
  /** Shapes build from this side (or out from the middle). */
  from: "left" | "right" | "center";
  /** ms between the first and the last shape starting. */
  spread: number;
  /** ms each shape takes. */
  dur: number;
  ease: "out" | "back" | "snap";
}

/** How lower-third text comes in; it leaves word by word the same way (typewriter text deletes). */
export type LtTextEffect = "none" | "type" | "fade" | "rise" | "fall" | "fly";

/** How every lower third animates (Settings → Lower thirds). Sent with each overlay cue and
 *  lower-third slide, so output windows follow it without re-reading settings. */
export interface LowerThirdMotion {
  /** Off: lower thirds cut in and out and their text appears at once. */
  enabled: boolean;
  text: LtTextEffect;
  /** Speed factor for the text effect: 0.6 slow, 1 normal, 1.6 fast. */
  speed: number;
  /** Each design builds on and off its own way; off = the template's Cut/Fade/Slide. */
  designMotion: boolean;
  /** Every this many seconds (once its text is in) the text clears word by word, the lower third
   *  builds off and builds on again; 0 = comes in once and stays up. Not animated: stays up. */
  clearAfterSec: number;
}

export interface LowerThirdData {
  source: "native" | "imported";
  elements: LowerThirdElement[];
  fields: LowerThirdField[];
  anchor: "canvas" | "camera";
  animation: { in: "cut" | "fade" | "slide"; out: "cut" | "fade" | "slide"; durationMs: number };
  imported?: { assetHash: string; x: number; y: number; w: number; h: number; loop: boolean; end: "hide" | "hold"; key?: OverlayKey };
  autoHideMs?: number;
  keepVisible?: boolean;
  pack?: LowerThirdPackRef;
  /** Never animates, even with lower-third animation on in Settings (a pack's still version). */
  still?: boolean;
  /** The design's own build (Settings → Lower thirds → design animation); packs set it. */
  build?: LtBuild;
}

/** A lower-third cue as sent live. */
export interface OverlayCue {
  id: string; // cue id (template id)
  revision: number;
  title: string;
  /** Lower-third artwork, fields resolved; absent on a marquee cue. */
  data?: LowerThirdData;
  /** An announcement marquee running as an overlay, with the canvas its band was laid out on. */
  marquee?: RenderMarquee & { canvas: { w: number; h: number } };
  itemId?: string;
  keepVisible?: boolean;
  nonce?: number;
  shownAt?: number;
  /** Animation settings when the cue was sent; absent on cues sent before lower-third motion. */
  motion?: LowerThirdMotion;
}

/* ---------------- Graphics card (Windows) ---------------- */

/** "auto" is the dedicated card while plugged in; "system" leaves the choice to Windows. */
export type GraphicsMode = "auto" | "dedicated" | "system";

export interface GraphicsInfo {
  mode: GraphicsMode;
  /** The dedicated card was asked for at this launch. */
  dedicated: boolean;
  /** The next launch would choose differently from this one. */
  restartNeeded: boolean;
}

/* ---------------- Feeds ---------------- */

export interface FeedData {
  type: "local" | "ip" | "phone";
  /** Local camera device ID, or the paired phone's device ID for "phone". */
  deviceId?: string;
  deviceLabel?: string;
  url?: string; // rtsp:// — credentials kept out of exports
  width?: number;
  height?: number;
  frameRate?: number;
  /** Phone camera to use (Altar Companion). "wide" is the ultra-wide back camera where there is one. */
  lens?: "back" | "wide" | "front";
  mirror: boolean;
  fit: "fill" | "fit";
  fallback: { type: "black" | "image"; assetHash?: string };
}

/* ---------------- Decks (PowerPoint import) ---------------- */

export interface DeckSlide {
  index: number; // 1-based original slide number
  hidden: boolean;
  include: boolean;
  imageHash?: string; // static preview if available
  texts: { x: number; y: number; w: number; h: number; text: string; size?: number; bold?: boolean; color?: string; align?: HAlign }[];
  pictures: { x: number; y: number; w: number; h: number; assetHash: string }[];
  background?: string;
  hasAnimation: boolean;
  hasTransition: boolean;
  media: { assetHash?: string; name: string; embedded: boolean }[];
  notes?: string;
}

export interface DeckData {
  sourceHash: string;
  filename: string;
  width: number;
  height: number;
  slides: DeckSlide[];
  fonts: string[];
  warnings: string[];
}

/* ---------------- Services ---------------- */

export type ItemKind =
  | "song"
  | "hymn"
  | "scripture"
  | "prayer"
  | "sermon"
  | "slides"
  | "media"
  | "feed"
  | "breaker"
  | "note"
  | "audio"
  | "deck";

export interface TransitionAssignment {
  enabled: boolean;
  breakerId?: string;
  durationMs?: number;
}

/** Visual effect used when Live switches to a different item (and optionally between slides). */
export type FxType = "cut" | "fade" | "dip" | "push-left" | "push-up" | "wipe" | "zoom";

export interface FxSettings {
  type: FxType;
  durationMs: number;
  betweenSlides?: boolean;
}

export interface ScriptureSnapshot {
  translation: string;
  translationName: string;
  book: string; // book id e.g. GEN
  bookName: string;
  chapter: number;
  start: number;
  end: number;
  /** Set for comma lists ("Psalm 23:1-2, 4, 6"): only these verses are in `verses`. */
  ranges?: [number, number][];
  verses: { verse: number; text: string }[];
  attribution?: string;
}

export interface SplitLayout {
  mode: "full" | "split" | "camera";
  feedId?: string;
  cameraSide: "left" | "right";
  ratio: number; // camera share 0.4 | 0.5 or custom
}

export interface MediaSnapshot {
  assetHash: string;
  name: string;
  kind: "image" | "video" | "audio";
  loop: boolean;
  fit: "fill" | "fit";
  volume?: number;
}

export interface ScheduleItem {
  type: "item";
  id: string;
  kind: ItemKind;
  title: string;
  sourceId?: string;
  sourceRevision?: number;
  /** Versioned snapshot captured when added; library edits never silently change it (FR11). */
  snapshot: unknown;
  themeId?: string;
  background?: BackgroundRef;
  layout?: SplitLayout;
  durationSec?: number;
  transition?: TransitionAssignment;
  /** Visual transition into this item; undefined = group or app default. */
  fx?: FxSettings;
  notes?: string;
}

export interface ScheduleGroup {
  type: "group";
  id: string;
  name: string;
  collapsed?: boolean;
  children: ScheduleItem[];
  transition?: TransitionAssignment;
  /** Visual transition into items of this group; undefined = app default. */
  fx?: FxSettings;
  /** Play the group as a timed slideshow: Live advances by itself every `intervalMs`. */
  slideshow?: GroupSlideshow;
}

export interface GroupSlideshow {
  enabled: boolean;
  intervalMs: number;
  /** Start again from the first slide after the last. */
  loop: boolean;
}

export type ScheduleNode = ScheduleItem | ScheduleGroup;

export interface ServiceData {
  items: ScheduleNode[];
}

export interface Service {
  id: string;
  name: string;
  serviceDate?: string | null;
  notes: string;
  data: ServiceData;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

/* ---------------- Render model ---------------- */

export interface ResolvedBackground {
  type: BackgroundType;
  color: string;
  gradient?: string;
  src?: string; // asset url
  assetHash?: string;
  feedId?: string;
  feed?: FeedData;
  fit: "fill" | "fit";
  position?: { x: number; y: number };
  dim: number;
  blur?: number;
  loop: boolean;
  muted: boolean;
  /** Continuity key: identical keys keep one playback session across slides (BKG05). */
  key: string;
  poster?: string;
}

export interface RenderText {
  lines: string[];
  style: TextStyle;
  fontSize: number; // fitted
  box: { x: number; y: number; w: number; h: number }; // px on canvas
  overflow?: boolean;
  verseNumbers?: { line: number; n: number }[];
  /** Height of an empty line as a share of a full one (lower thirds close up the gap above a reference). */
  blankLine?: number;
}

export interface RenderSlide {
  id: string;
  itemId: string;
  itemKind: ItemKind;
  label: string;
  section?: string;
  ready: boolean;
  notReadyReason?: string;
  canvas: { w: number; h: number };
  background: ResolvedBackground;
  layout: "full" | "split" | "camera";
  split?: {
    cameraSide: "left" | "right";
    ratio: number;
    camera: ResolvedBackground;
    pane: ResolvedBackground;
    /** Scripture split: the slide that was live, shown in the camera side instead of a camera. */
    companion?: RenderSlide;
    /** How a camera or video sits in its side (Settings → Presentation). Unset = fill. */
    cameraFit?: SplitCameraFit;
  };
  heading?: RenderText;
  text?: RenderText;
  footer?: {
    text: string;
    fontSize: number;
    color: string;
    align: HAlign;
    box: { x: number; y: number; w: number; h: number };
    /** Font of the box it sits in (lower-third designs); unset = the standard reference font. */
    font?: { family: string; weight: number; italic?: boolean; uppercase?: boolean; letterSpacing?: number };
  };
  objects?: (SlideObject & { src?: string })[];
  /** Lower-third artwork drawn behind the text (presentations using a library lower third). */
  ltDesign?: { data: LowerThirdData; box: { x: number; y: number; w: number; h: number } };
  /** Lower-third slide: how it animates on Live. Consecutive slides with the same key keep the
   *  design on screen (only the text changes); a different key builds it on again. */
  ltMotion?: { key: string; motion: LowerThirdMotion };
  media?: { src: string; kind: "video" | "audio" | "image"; loop: boolean; fit: "fill" | "fit"; key: string; volume?: number };
  breaker?: {
    logoSrc?: string;
    /** "video" plays the logo as a muted loop; absent means an image (slides saved before video logos). */
    logoKind?: "image" | "video";
    /** Poster frame for a video logo, shown in thumbnails. */
    logoPoster?: string;
    /** Natural height in px of a video logo, so it is never scaled up (like an image logo). */
    logoHeight?: number;
    logoScale: number;
    title?: string;
    subtitle?: string;
    titleColor?: string;
  };
  deck?: { slideNumber: number; total: number };
  /** Scrolling ticker text in a band (an announcement marquee; goes on air as an overlay cue). */
  marquee?: RenderMarquee;
  /** Visual transition into this slide's item; attached when the slide goes live. */
  fx?: FxSettings;
  /** Plain text for confidence output and accessibility. */
  plain: string;
  warnings: string[];
}

/** A ticker band laid out on the canvas: its text repeats end to end and scrolls steadily. */
export interface RenderMarquee {
  text: string;
  direction: "rtl" | "ltr";
  speed: number;
  box: { x: number; y: number; w: number; h: number };
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  color: string;
  fill: string;
  opacity: number;
}

/** Pinned target sent to Rust for Preview / Live. */
export interface LiveTarget {
  itemId: string;
  serviceId?: string;
  sectionId?: string;
  title: string;
  kind: ItemKind;
  sourceRevision: number;
  slides: RenderSlide[];
  index: number;
  /** Set by the coordinator when the target is pinned. `live:state` events leave out slides the
   *  control window already received under this number (see `resolveLiveSlides`). */
  slidesRev?: number;
}

export type OutputMode = "content" | "black" | "logo";

export interface MediaState {
  state: "playing" | "paused" | "stopped";
  nonce: number;
  restartNonce: number;
  volume: number;
  muted: boolean;
}

export interface TransitionState {
  id: string;
  slide: RenderSlide;
  durationMs: number;
  queuedTitle: string;
  revision: number;
  held: boolean;
}

export interface OutputInfo {
  role: string;
  session: string;
  monitor: string;
  monitorName: string;
  ackRevision: number;
  ackAt: number;
}

export interface Frame {
  revision: number;
  /** Counts every Go Live and slide jump (a re-take of the slide already on screen). */
  take?: number;
  mode: OutputMode;
  clearText: boolean;
  hideOverlays: boolean;
  slide: RenderSlide | null;
  nextSlide: RenderSlide | null;
  itemId: string | null;
  itemTitle: string | null;
  index: number;
  count: number;
  overlays: OverlayCue[];
  logo: RenderSlide | null;
  transition: TransitionState | null;
  media: MediaState;
  countdownEnd: number | null;
  message: string | null;
}

export interface LiveState {
  revision: number;
  /** Counts every Go Live and slide jump (see Frame.take). */
  take?: number;
  preview: LiveTarget | null;
  previewRevision: number;
  live: LiveTarget | null;
  mode: OutputMode;
  clearText: boolean;
  hideOverlays: boolean;
  overlays: OverlayCue[];
  logo: RenderSlide | null;
  transition: TransitionState | null;
  media: MediaState;
  audience: OutputInfo | null;
  confidence: OutputInfo | null;
  countdownEnd: number | null;
  message: string | null;
}

export interface MonitorInfo {
  key: string;
  index: number;
  /** The OS's display name where known (e.g. "HP 524sf" on macOS); `key` keeps the runtime's id. */
  name: string;
  /** Pixel resolution, for labels. */
  width: number;
  height: number;
  x: number;
  y: number;
  scaleFactor: number;
  isPrimary: boolean;
  isControl: boolean;
  /** Position in the desktop arrangement (points on macOS, pixels elsewhere); displays never overlap here. */
  bounds: { x: number; y: number; width: number; height: number };
}

export interface BiblePack {
  id: string;
  name: string;
  abbreviation: string;
  language: string;
  version: string;
  rights: { copyright?: string; license?: string; redistribution?: string; attribution?: string };
  structure: { books: { id: string; name: string; verses: number[] }[] };
  installedAt: number;
}

export interface VerseRow {
  book: string;
  chapter: number;
  verse: number;
  text: string;
}

/* ---------------- Settings ---------------- */

export interface ChurchProfile {
  name: string;
  logoHash?: string; // image or video asset
  logoBreakerId?: string; // held logo breaker used by Ctrl+L
  transitionBreakerId?: string; // default timed transition template
  transitionMs: number;
}

/** A camera or video in a split view's side:
 *  fill    fills the side (cropped to fit)
 *  fit     keeps its whole picture; the slide's own background shows around it
 *  framed  a framed copy of the whole slide over its own background (the original look) */
export type SplitCameraFit = "fill" | "fit" | "framed";

export interface AppSettings {
  aspect: "16:9" | "4:3";
  resolution: { w: number; h: number };
  enterIntervalMs: number;
  defaultThemes: { song?: string; scripture?: string; presentation?: string };
  defaultTranslation?: string;
  church: ChurchProfile;
  displays: { audience?: string; confidence?: string };
  confidence: { showNext: boolean; showClock: boolean; countdownMinutes: number; fontScale: number };
  safeMargins: Margins;
  minFontSize: number;
  sectionBoundaryTransitions: boolean;
  /** Scripture going Live shares the audience screen with the slide that is live (split view). */
  scriptureSplitView?: boolean;
  /** Side of the screen the scripture takes in the split. Default right. */
  scriptureSplitSide?: "left" | "right";
  /** Scripture's share of the screen width in the split, 0.3..0.7. Default 0.5. */
  scriptureSplitRatio?: number;
  /** How a camera or video sits in its side of a split view. Default fill. */
  splitCameraFit?: SplitCameraFit;
  /** List the verses beside Main View when a scripture range goes Live (one click sends a verse Live). Default on. */
  scriptureRangeStaging?: boolean;
  /** Default visual transition when Live changes item. */
  itemTransition: FxSettings;
  /** Animation of every lower third (overlays and lower-third slides). */
  lowerThirdMotion?: LowerThirdMotion;
  shortcuts: Record<string, string>;
  hiddenSections: string[];
  /** Slide fonts per content type, over the theme's fonts. */
  fonts?: { song?: FontChoice; scripture?: FontChoice; presentation?: FontChoice };
  /** Document import: the parser used for each target, and each parser's options by parser ID. */
  parsers?: { defaults?: { word?: string; prayer?: string }; options?: Record<string, Record<string, boolean | number | string>> };
  /** Autopilot: color the line of a song or hymn being sung on the audience screen. Unset = off. */
  sungLine?: { on: boolean; color: string };
}
