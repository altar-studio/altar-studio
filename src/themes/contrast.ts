/* WCAG contrast for theme kits: text colour against the lightest (or, for dark text, the darkest)
 * colour a background can show. Pure functions so tests and scripts/build-theme-kits.ts share them. */

export type Rgba = [r: number, g: number, b: number, a: number];

/** Parse #rgb, #rrggbb, #rrggbbaa, rgb() and rgba(); null for anything else. */
export function parseColor(s: string): Rgba | null {
  const t = s.trim().toLowerCase();
  let m = /^#([0-9a-f]{3})$/.exec(t);
  if (m) return [...m[1].split("").map((c) => parseInt(c + c, 16)), 1] as Rgba;
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(t);
  if (m) {
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  m = /^rgba?\(([^)]+)\)$/.exec(t);
  if (m) {
    const p = m[1].split(",").map((x) => parseFloat(x));
    if (p.length >= 3 && p.slice(0, 3).every(Number.isFinite)) return [p[0], p[1], p[2], Number.isFinite(p[3]) ? p[3] : 1];
  }
  return null;
}

/** Every colour stop written in a CSS background (gradient or plain colour). */
export function colorsIn(css: string): Rgba[] {
  const found = css.match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? [];
  return found.map(parseColor).filter((c): c is Rgba => c !== null);
}

function channel(v: number) {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance([r, g, b]: Rgba) {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** `top` laid over the opaque `under`. */
export function over(top: Rgba, under: Rgba): Rgba {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
}

export function ratio(a: Rgba, b: Rgba) {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1 + 0.05) / (l2 + 0.05);
}

/** Worst contrast of `text` over any stop of `backgroundCss`, after the theme's black `dim`
 *  overlay. Stops with transparency are laid over black (the output's own colour). */
export function worstContrast(text: string, backgroundCss: string, dim = 0): number {
  const fg = parseColor(text);
  const stops = colorsIn(backgroundCss);
  if (!fg || !stops.length) return 0;
  const black: Rgba = [0, 0, 0, 1];
  return Math.min(
    ...stops.map((s) => {
      const bg = over([0, 0, 0, dim], over(s, black));
      return ratio(over(fg, bg), bg);
    }),
  );
}
