/* Interface appearance for the control window: colour scheme (dark by default), interface fonts and
 * interface size. Kept in local storage so the first paint already uses it. Output windows are
 * always black and never follow any of it, and slides always use their own fonts (see ScaledCanvas). */
import { create } from "zustand";
import { isTauri } from "@tauri-apps/api/core";

export type ColorScheme = "dark" | "light";

const KEY = "altar.colorScheme";
const INTERFACE_KEY = "altar.interface";

function stored(): ColorScheme {
  try {
    return localStorage.getItem(KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

function isOutput() {
  return document.documentElement.classList.contains("output");
}

export function applyColorScheme(scheme: ColorScheme) {
  const root = document.documentElement;
  if (isOutput()) return;
  root.classList.toggle("light", scheme === "light");
  root.classList.toggle("dark", scheme === "dark");
  root.style.colorScheme = scheme;
}

/* ---------------- Interface fonts and size ---------------- */

/** Fonts for the app's own text (menus, panels, dialogs, labels). Never used on slides. */
export const UI_FONTS = {
  inter: { label: "Inter", note: "Default", stack: '"Inter Variable", ui-sans-serif, system-ui, "Segoe UI", sans-serif' },
  system: {
    label: "System",
    note: "This computer's own font",
    stack: '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", system-ui, Roboto, Ubuntu, "Helvetica Neue", sans-serif',
  },
  outfit: { label: "Outfit", note: "Rounded, friendly", stack: '"Outfit Variable", "Inter Variable", ui-sans-serif, sans-serif' },
  montserrat: { label: "Montserrat", note: "Wide, modern", stack: '"Montserrat Variable", "Inter Variable", ui-sans-serif, sans-serif' },
  merriweather: { label: "Merriweather", note: "Readable serif", stack: '"Merriweather Variable", Georgia, "Times New Roman", serif' },
} as const;
export type UiFontId = keyof typeof UI_FONTS;

/** Fonts for interface headings (page and dialog titles, item names). "match" uses the body font. */
export const UI_HEADING_FONTS = {
  outfit: { label: "Outfit", note: "Default", stack: '"Outfit Variable", "Inter Variable", ui-sans-serif, sans-serif' },
  match: { label: "Same as interface font", note: "", stack: "" },
  inter: { label: "Inter", note: "", stack: UI_FONTS.inter.stack },
  montserrat: { label: "Montserrat", note: "", stack: UI_FONTS.montserrat.stack },
  merriweather: { label: "Merriweather", note: "", stack: UI_FONTS.merriweather.stack },
  playfair: { label: "Playfair Display", note: "", stack: '"Playfair Display Variable", Georgia, serif' },
} as const;
export type UiHeadingFontId = keyof typeof UI_HEADING_FONTS;

/** Interface size: zooms the whole control window (text and controls together). */
export const UI_SCALES = [
  { value: 0.9, label: "Small" },
  { value: 1, label: "Default" },
  { value: 1.1, label: "Large" },
  { value: 1.25, label: "Larger" },
] as const;

export interface InterfacePrefs {
  font: UiFontId;
  headingFont: UiHeadingFontId;
  scale: number;
}

export const DEFAULT_INTERFACE: InterfacePrefs = { font: "inter", headingFont: "outfit", scale: 1 };

const own = (o: object, k: unknown): boolean => typeof k === "string" && Object.prototype.hasOwnProperty.call(o, k);

export function parseInterfacePrefs(raw: string | null): InterfacePrefs {
  if (!raw) return { ...DEFAULT_INTERFACE };
  try {
    const p = (JSON.parse(raw) ?? {}) as Partial<InterfacePrefs>;
    return {
      font: own(UI_FONTS, p.font) ? (p.font as UiFontId) : DEFAULT_INTERFACE.font,
      headingFont: own(UI_HEADING_FONTS, p.headingFont) ? (p.headingFont as UiHeadingFontId) : DEFAULT_INTERFACE.headingFont,
      scale: UI_SCALES.some((s) => s.value === p.scale) ? (p.scale as number) : DEFAULT_INTERFACE.scale,
    };
  } catch {
    return { ...DEFAULT_INTERFACE };
  }
}

function storedInterface(): InterfacePrefs {
  try {
    return parseInterfacePrefs(localStorage.getItem(INTERFACE_KEY));
  } catch {
    return { ...DEFAULT_INTERFACE };
  }
}

/** CSS font stacks for the interface; globals.css reads them through --ui-font-sans/--ui-font-display. */
export function interfaceFontStacks(p: InterfacePrefs) {
  const sans = UI_FONTS[p.font].stack;
  return { sans, display: p.headingFont === "match" ? sans : UI_HEADING_FONTS[p.headingFont].stack };
}

/** Interface size needs the desktop app's native webview zoom. CSS `zoom` is not a substitute: slide
 * canvases measure themselves with getBoundingClientRect and would be scaled twice. */
export const canZoomInterface = isTauri();

async function applyZoom(scale: number) {
  if (!canZoomInterface) return;
  // Always set it: the webview keeps its zoom across reloads, so 1 is not a safe no-op.
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().setZoom(scale);
  } catch (e) {
    console.warn("Interface size could not be applied", e);
  }
}

export function applyInterface(p: InterfacePrefs) {
  if (isOutput()) return;
  const root = document.documentElement;
  const isDefault = p.font === DEFAULT_INTERFACE.font && p.headingFont === DEFAULT_INTERFACE.headingFont;
  const { sans, display } = interfaceFontStacks(p);
  // Leaving the variables unset keeps the stylesheet defaults.
  if (isDefault) {
    root.style.removeProperty("--ui-font-sans");
    root.style.removeProperty("--ui-font-display");
  } else {
    root.style.setProperty("--ui-font-sans", sans);
    root.style.setProperty("--ui-font-display", display);
  }
  void applyZoom(p.scale);
}

interface AppearanceStore {
  scheme: ColorScheme;
  setScheme: (s: ColorScheme) => void;
  toggle: () => void;
  ui: InterfacePrefs;
  setInterface: (patch: Partial<InterfacePrefs>) => void;
  resetInterface: () => void;
}

export const useAppearance = create<AppearanceStore>((set, get) => ({
  scheme: stored(),
  setScheme: (scheme) => {
    try {
      localStorage.setItem(KEY, scheme);
    } catch {
      /* private mode: the choice lasts for this session */
    }
    applyColorScheme(scheme);
    set({ scheme });
  },
  toggle: () => get().setScheme(get().scheme === "dark" ? "light" : "dark"),
  ui: storedInterface(),
  setInterface: (patch) => {
    const ui = parseInterfacePrefs(JSON.stringify({ ...get().ui, ...patch }));
    try {
      localStorage.setItem(INTERFACE_KEY, JSON.stringify(ui));
    } catch {
      /* private mode: the choice lasts for this session */
    }
    applyInterface(ui);
    set({ ui });
  },
  resetInterface: () => {
    try {
      localStorage.removeItem(INTERFACE_KEY);
    } catch {
      /* ignore */
    }
    applyInterface(DEFAULT_INTERFACE);
    set({ ui: { ...DEFAULT_INTERFACE } });
  },
}));

// Development only: a hot update would swap in an empty copy of this store while event listeners
// and timers keep updating the old one (Live and Preview go blank), so reload the window instead.
if (import.meta.hot) import.meta.hot.accept(() => location.reload());
