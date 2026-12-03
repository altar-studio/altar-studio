/* CSS for native lower-third shapes: parallelograms, polygons, ellipses, per-corner radii,
 * gradients, outlines, drop shadows and decorative textures. Kept free of React so tests and the
 * pack generator can use it. Every option is optional; a bare rect renders exactly as before. */
import type { LowerThirdElement, LowerThirdGradient, LowerThirdTexture } from "@/lib/types";

/** Clip-path polygon (CSS) for a slanted or polygon element, or undefined for plain boxes. */
export function clipPathFor(el: Pick<LowerThirdElement, "shape" | "skew" | "points" | "w" | "h">): string | undefined {
  if (el.shape === "polygon" && el.points && el.points.length >= 3) {
    return `polygon(${el.points.map(([x, y]) => `${round(x)}% ${round(y)}%`).join(", ")})`;
  }
  if (el.shape !== "ellipse" && el.skew) {
    const off = Math.min(el.w / 2, Math.abs(Math.tan((el.skew * Math.PI) / 180) * el.h));
    const o = round(off);
    const pts =
      el.skew > 0
        ? [`${o}px 0`, `100% 0`, `calc(100% - ${o}px) 100%`, `0 100%`]
        : [`0 0`, `calc(100% - ${o}px) 0`, `100% 100%`, `${o}px 100%`];
    return `polygon(${pts.join(", ")})`;
  }
  return undefined;
}

export function gradientCss(g: LowerThirdGradient): string {
  const stops = [...g.stops].sort((a, b) => a.at - b.at).map((s) => `${s.color} ${round(s.at)}%`);
  if (stops.length === 1) stops.push(stops[0]);
  return g.type === "radial" ? `radial-gradient(ellipse at center, ${stops.join(", ")})` : `linear-gradient(${round(g.angle ?? 90)}deg, ${stops.join(", ")})`;
}

export function borderRadiusCss(el: Pick<LowerThirdElement, "shape" | "radius" | "corners" | "cornerAspect">): string | number | undefined {
  if (el.shape === "ellipse") return "50%";
  const c = el.corners ?? (el.cornerAspect && el.radius ? [el.radius, el.radius, el.radius, el.radius] : undefined);
  if (!c) return el.radius;
  const px = (v: number) => `${Math.max(0, round(v))}px`;
  const v = c.map(px).join(" ");
  return el.cornerAspect && el.cornerAspect !== 1 ? `${c.map((r) => px(r * el.cornerAspect!)).join(" ")} / ${v}` : v;
}

/** Outer box (position, opacity, shadow) and inner box (fill, clip, radius, outline). */
export function shapeStyles(el: LowerThirdElement): { outer: Record<string, string | number | undefined>; inner: Record<string, string | number | undefined> } {
  const clip = clipPathFor(el);
  const shadow = el.shadow ? `drop-shadow(${el.shadow.x}px ${el.shadow.y}px ${el.shadow.blur}px ${el.shadow.color})` : undefined;
  const fill = el.type === "rect" ? (el.gradient && el.gradient.stops.length ? gradientCss(el.gradient) : el.fill) : el.type === "image" ? el.fill : undefined;
  return {
    outer: { left: el.x, top: el.y, width: el.w, height: el.h, opacity: el.opacity ?? 1, filter: shadow },
    inner: {
      background: fill,
      borderRadius: borderRadiusCss(el),
      clipPath: clip,
      // An outline cannot follow a clip-path; slanted shapes draw their edges as separate shapes.
      boxShadow: el.stroke && el.stroke.width > 0 && !clip ? `inset 0 0 0 ${el.stroke.width}px ${el.stroke.color}` : undefined,
    },
  };
}

/* ---------------- Textures ---------------- */

const textureCache = new Map<string, string>();

/** Background (CSS `background` value) for a decorative texture on a w×h box. */
export function textureCss(t: LowerThirdTexture, w: number, h: number): string {
  const color = t.color ?? "#ffffff";
  const op = t.opacity ?? 0.18;
  switch (t.kind) {
    case "stripes": {
      const s = t.scale ?? 26;
      return `repeating-linear-gradient(120deg, ${alpha(color, op)} 0 ${s * 0.35}px, transparent ${s * 0.35}px ${s}px)`;
    }
    case "gloss":
      return `linear-gradient(180deg, ${alpha(color, op)} 0%, ${alpha(color, op * 0.35)} 45%, transparent 52%, transparent 100%)`;
    case "dots": {
      const s = t.scale ?? 14;
      const r = round(s * 0.22);
      return `radial-gradient(circle, ${alpha(color, op)} ${r}px, transparent ${round(r + 0.8)}px) 0 0 / ${s}px ${s}px`;
    }
    case "facets":
    case "curves": {
      const key = `${t.kind}|${color}|${op}|${t.scale ?? 0}|${Math.round(w)}|${Math.round(h)}`;
      let url = textureCache.get(key);
      if (!url) {
        const svg = t.kind === "facets" ? facetsSvg(w, h, color, op, t.scale ?? 90) : curvesSvg(w, h, color, op);
        url = `url("data:image/svg+xml;utf8,${encodeURIComponent(svg)}")`;
        textureCache.set(key, url);
      }
      return `${url} center / 100% 100% no-repeat`;
    }
  }
}

/** Low-poly mesh: a jittered grid split into triangles with varying light. Deterministic. */
function facetsSvg(w: number, h: number, color: string, op: number, cell: number) {
  const rnd = seeded(Math.round(w * 7 + h * 13));
  const cols = Math.max(2, Math.round(w / cell));
  const rows = Math.max(1, Math.round(h / cell));
  const pts: [number, number][][] = [];
  for (let r = 0; r <= rows; r++) {
    const row: [number, number][] = [];
    for (let c = 0; c <= cols; c++) {
      const edgeX = c === 0 || c === cols;
      const edgeY = r === 0 || r === rows;
      const jx = edgeX ? 0 : (rnd() - 0.5) * (w / cols) * 0.7;
      const jy = edgeY ? 0 : (rnd() - 0.5) * (h / rows) * 0.7;
      row.push([round((c * w) / cols + jx), round((r * h) / rows + jy)]);
    }
    pts.push(row);
  }
  let body = "";
  const tri = (a: [number, number], b: [number, number], c: [number, number]) => {
    const o = round(rnd() * op);
    if (o < 0.01) return;
    body += `<polygon points="${a.join(",")} ${b.join(",")} ${c.join(",")}" fill-opacity="${o}"/>`;
  };
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const [a, b, d, e] = [pts[r][c], pts[r][c + 1], pts[r + 1][c], pts[r + 1][c + 1]];
      if ((r + c) % 2) {
        tri(a, b, e);
        tri(a, e, d);
      } else {
        tri(a, b, d);
        tri(b, e, d);
      }
    }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(w)} ${round(h)}" preserveAspectRatio="none"><g fill="${color}">${body}</g></svg>`;
}

/** Soft sweeping bands, like light trails across a banner. */
function curvesSvg(w: number, h: number, color: string, op: number) {
  const bands = [
    { x: 0.55, ry: 1.6, o: 1 },
    { x: 0.72, ry: 1.9, o: 0.7 },
    { x: 0.86, ry: 2.2, o: 0.5 },
    { x: 0.12, ry: 1.4, o: 0.45 },
  ];
  const body = bands
    .map((b) => `<ellipse cx="${round(w * b.x)}" cy="${round(h * 1.15)}" rx="${round(w * 0.32)}" ry="${round(h * b.ry * 0.5)}" fill="none" stroke="${color}" stroke-opacity="${round(op * b.o)}" stroke-width="${round(h * 0.16)}"/>`)
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${round(w)} ${round(h)}" preserveAspectRatio="none">${body}</svg>`;
}

function seeded(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Colour with alpha multiplied in, for hex (#rgb/#rrggbb) or any CSS colour via color-mix. */
function alpha(color: string, a: number) {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (m) {
    const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
    const n = parseInt(hex, 16);
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${round(a)})`;
  }
  return `color-mix(in srgb, ${color} ${round(a * 100)}%, transparent)`;
}

function round(n: number) {
  return Math.round(n * 100) / 100;
}
