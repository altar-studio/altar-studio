/* Keying for imported overlay video that has no alpha channel (MP4/H.264 lower thirds).
 *
 *  black         additive/luma key for artwork rendered on black (alpha = brightest channel)
 *  chroma        green/blue screen with tolerance, softness and spill suppression
 *  matte-right   packed frame: fill on the left half, greyscale alpha matte on the right
 *  matte-bottom  packed frame: fill on the top half, matte on the bottom half
 *
 * Playing outputs key on the GPU (WebGL). Thumbnails key one frame on the CPU so a long template
 * list never exhausts the browser's WebGL context limit. */
import * as React from "react";
import type { OverlayKey } from "@/lib/types";

const MODE_ID: Record<OverlayKey["mode"], number> = { none: 0, black: 1, chroma: 2, "matte-right": 3, "matte-bottom": 4 };

export function hexToRgb(hex: string): [number, number, number] {
  const m = hex.trim().match(/^#?([0-9a-f]{6})$/i);
  if (!m) return [0, 0.69, 0.25];
  const n = parseInt(m[1], 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** Output size of a keyed frame (matte modes use half of the packed source). */
export function keyedSize(key: OverlayKey, w: number, h: number) {
  if (key.mode === "matte-right") return { w: Math.round(w / 2), h };
  if (key.mode === "matte-bottom") return { w, h: Math.round(h / 2) };
  return { w, h };
}

/* ---------------- GPU ---------------- */

const VERT = `attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5); gl_Position = vec4(p, 0.0, 1.0); }`;
const FRAG = `precision mediump float;
varying vec2 v;
uniform sampler2D t;
uniform int mode;
uniform vec3 key;
uniform float tol;
uniform float soft;
uniform float spill;
vec2 cc(vec3 c){ return vec2(-0.168736*c.r - 0.331264*c.g + 0.5*c.b, 0.5*c.r - 0.418688*c.g - 0.081312*c.b); }
void main(){
  vec3 c; float a;
  if (mode == 3) { c = texture2D(t, vec2(v.x * 0.5, v.y)).rgb; a = texture2D(t, vec2(0.5 + v.x * 0.5, v.y)).r; }
  else if (mode == 4) { c = texture2D(t, vec2(v.x, v.y * 0.5)).rgb; a = texture2D(t, vec2(v.x, 0.5 + v.y * 0.5)).r; }
  else {
    c = texture2D(t, v).rgb;
    if (mode == 1) {
      float m = max(c.r, max(c.g, c.b));
      a = clamp((m - tol) / max(soft, 0.001), 0.0, 1.0);
      // Un-premultiply so the keyed pixel over black reproduces the source exactly.
      c = a > 0.001 ? min(c / a, vec3(1.0)) : c;
    } else if (mode == 2) {
      a = smoothstep(tol, tol + max(soft, 0.001), distance(cc(c), cc(key)));
      if (key.g >= key.r && key.g >= key.b) c.g = mix(c.g, min(c.g, max(c.r, c.b)), spill);
      else if (key.b >= key.r && key.b >= key.g) c.b = mix(c.b, min(c.b, max(c.r, c.g)), spill);
      else c.r = mix(c.r, min(c.r, max(c.g, c.b)), spill);
    } else { a = 1.0; }
  }
  gl_FragColor = vec4(c * a, a);
}`;

interface GlKeyer {
  draw: (video: HTMLVideoElement | (HTMLCanvasElement & { videoWidth: number; videoHeight: number }), key: OverlayKey) => void;
  dispose: () => void;
}

export function createGlKeyer(canvas: HTMLCanvasElement): GlKeyer | null {
  const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
  if (!gl) return null;
  const sh = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    return s;
  };
  const prog = gl.createProgram()!;
  gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  const uMode = u("mode");
  const uKey = u("key");
  const uTol = u("tol");
  const uSoft = u("soft");
  const uSpill = u("spill");
  return {
    draw(video, key) {
      const out = keyedSize(key, video.videoWidth, video.videoHeight);
      if (!out.w || !out.h) return;
      if (canvas.width !== out.w || canvas.height !== out.h) {
        canvas.width = out.w;
        canvas.height = out.h;
      }
      gl.viewport(0, 0, out.w, out.h);
      // Throws SecurityError for a cross-origin video without CORS; the caller falls back.
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
      gl.uniform1i(uMode, MODE_ID[key.mode]);
      gl.uniform3fv(uKey, hexToRgb(key.color));
      gl.uniform1f(uTol, key.tolerance);
      gl.uniform1f(uSoft, key.softness);
      gl.uniform1f(uSpill, key.spill);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
    dispose() {
      gl.deleteTexture(tex);
      gl.deleteBuffer(buf);
      gl.deleteProgram(prog);
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}

/* ---------------- CPU (thumbnails, detection) ---------------- */

function chroma(r: number, g: number, b: number): [number, number] {
  return [-0.168736 * r - 0.331264 * g + 0.5 * b, 0.5 * r - 0.418688 * g - 0.081312 * b];
}
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / Math.max(1e-3, e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Key one frame of `video` onto a 2D canvas (max 640 px wide). */
export function keyFrameCpu(video: HTMLVideoElement, key: OverlayKey, canvas: HTMLCanvasElement) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;
  const scale = Math.min(1, 640 / vw);
  const sw = Math.max(2, Math.round(vw * scale));
  const sh = Math.max(2, Math.round(vh * scale));
  const src = document.createElement("canvas");
  src.width = sw;
  src.height = sh;
  const sctx = src.getContext("2d", { willReadFrequently: true })!;
  sctx.drawImage(video, 0, 0, sw, sh);
  const inp = sctx.getImageData(0, 0, sw, sh).data;
  const out = keyedSize(key, sw, sh);
  canvas.width = out.w;
  canvas.height = out.h;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(out.w, out.h);
  const o = img.data;
  const [kr, kg, kb] = hexToRgb(key.color);
  const kc = chroma(kr, kg, kb);
  const spillCh = kg >= kr && kg >= kb ? 1 : kb >= kr && kb >= kg ? 2 : 0;
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const i = (y * sw + x) * 4;
      let r = inp[i] / 255;
      let g = inp[i + 1] / 255;
      let b = inp[i + 2] / 255;
      let a = 1;
      if (key.mode === "matte-right") a = inp[(y * sw + x + out.w) * 4] / 255;
      else if (key.mode === "matte-bottom") a = inp[((y + out.h) * sw + x) * 4] / 255;
      else if (key.mode === "black") {
        const m = Math.max(r, g, b);
        a = Math.min(1, Math.max(0, (m - key.tolerance) / Math.max(key.softness, 1e-3)));
        if (a > 0.001) {
          r = Math.min(1, r / a);
          g = Math.min(1, g / a);
          b = Math.min(1, b / a);
        }
      } else if (key.mode === "chroma") {
        const c = chroma(r, g, b);
        a = smooth(key.tolerance, key.tolerance + key.softness, Math.hypot(c[0] - kc[0], c[1] - kc[1]));
        const ch = [r, g, b];
        const others = ch.filter((_, j) => j !== spillCh);
        ch[spillCh] = ch[spillCh] + (Math.min(ch[spillCh], Math.max(...others)) - ch[spillCh]) * key.spill;
        [r, g, b] = ch;
      }
      const j = (y * out.w + x) * 4;
      o[j] = r * 255;
      o[j + 1] = g * 255;
      o[j + 2] = b * 255;
      o[j + 3] = a * 255;
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Pick a likely keying mode from a frame's borders (black, green/blue screen, packed matte). */
export function guessKey(video: HTMLVideoElement): OverlayKey["mode"] | { mode: "chroma"; color: string } {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const ratio = vw / Math.max(1, vh);
  if (Math.abs(ratio - 32 / 9) < 0.05) return "matte-right";
  if (Math.abs(ratio - 16 / 18) < 0.03) return "matte-bottom";
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 36;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(video, 0, 0, 64, 36);
  const d = ctx.getImageData(0, 0, 64, 36).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = 0; y < 36; y++)
    for (let x = 0; x < 64; x++) {
      if (x > 2 && x < 61 && y > 2 && y < 33) continue;
      const i = (y * 64 + x) * 4;
      r += d[i];
      g += d[i + 1];
      b += d[i + 2];
      n++;
    }
  r /= n;
  g /= n;
  b /= n;
  if (Math.max(r, g, b) < 24) return "black";
  if (g > r + 40 && g > b + 40) return { mode: "chroma", color: toHex(r, g, b) };
  if (b > r + 40 && b > g + 40) return { mode: "chroma", color: toHex(r, g, b) };
  return "none";
}

const toHex = (...v: number[]) => `#${v.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;

/** Load a video far enough to inspect a representative frame. */
export function loadVideoFrame(src: string, at = 0.4, timeoutMs = 6000): Promise<HTMLVideoElement> {
  return new Promise((resolve, reject) => {
    const v = document.createElement("video");
    v.crossOrigin = "anonymous";
    v.muted = true;
    v.preload = "auto";
    v.playsInline = true;
    const timer = setTimeout(() => reject(new Error("timeout")), timeoutMs);
    v.onloadedmetadata = () => {
      v.currentTime = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(v.duration * at, 3) : 0;
    };
    v.onseeked = () => {
      clearTimeout(timer);
      resolve(v);
    };
    v.onerror = () => {
      clearTimeout(timer);
      reject(new Error("video could not be read"));
    };
    v.src = src;
  });
}

/* ---------------- Component ---------------- */

/**
 * A video drawn with a key applied. `live` plays and keys every frame on the GPU, or on the CPU at
 * a lower resolution when WebGL is unavailable; otherwise one representative frame is keyed on the
 * CPU (thumbnails). Falls back to the plain video if keying is not possible (tainted media).
 */
export function KeyedVideo({
  src,
  keying,
  live,
  loop,
  onEnded,
  style,
}: {
  src: string;
  keying: OverlayKey;
  live: boolean;
  loop: boolean;
  onEnded?: () => void;
  style: React.CSSProperties;
}) {
  const vRef = React.useRef<HTMLVideoElement>(null);
  const cRef = React.useRef<HTMLCanvasElement>(null);
  const keyRef = React.useRef(keying);
  keyRef.current = keying;
  const [failed, setFailed] = React.useState(false);
  const [cpu, setCpu] = React.useState(false);

  // Thumbnails: key a representative frame once.
  React.useEffect(() => {
    if (live) return;
    const v = vRef.current;
    const c = cRef.current;
    if (!v || !c) return;
    const draw = () => {
      try {
        keyFrameCpu(v, keyRef.current, c);
      } catch {
        setFailed(true);
      }
    };
    const onMeta = () => {
      v.currentTime = Number.isFinite(v.duration) && v.duration > 0 ? Math.min(v.duration * 0.4, 3) : 0;
    };
    v.addEventListener("loadedmetadata", onMeta);
    v.addEventListener("seeked", draw);
    if (v.readyState >= 2) draw();
    return () => {
      v.removeEventListener("loadedmetadata", onMeta);
      v.removeEventListener("seeked", draw);
    };
  }, [live, src, keying.mode, keying.color, keying.tolerance, keying.softness, keying.spill]);

  // Live: key every frame.
  React.useEffect(() => {
    if (!live) return;
    const v = vRef.current;
    const c = cRef.current;
    if (!v || !c) return;
    const create = (): GlKeyer | null => {
      if (cpu) return { draw: (video, key) => keyFrameCpu(video as HTMLVideoElement, key, c), dispose: () => {} };
      try {
        return createGlKeyer(c);
      } catch {
        return null;
      }
    };
    let keyer = create();
    if (!keyer) {
      setCpu(true);
      return;
    }
    // A GPU process crash also takes the canvas's WebGL context; set it up again once it is back.
    // After repeated crashes the browser refuses WebGL for a while, so do not wait for long.
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const onLost = (e: Event) => {
      e.preventDefault(); // without this the browser never restores it
      keyer = null;
      giveUp = setTimeout(() => setCpu(true), 3000);
    };
    const onRestored = () => {
      clearTimeout(giveUp);
      keyer = create();
      if (keyer) lastTime = -1; // draw the current frame even if the video is paused
      else setCpu(true);
    };
    c.addEventListener("webglcontextlost", onLost);
    c.addEventListener("webglcontextrestored", onRestored);
    let raf = 0;
    let lastTime = -1;
    let lastKey = "";
    const tick = () => {
      raf = requestAnimationFrame(tick);
      if (!keyer) return;
      const k = keyRef.current;
      const sig = JSON.stringify(k);
      if (v.readyState < 2 || (v.currentTime === lastTime && sig === lastKey)) return;
      lastTime = v.currentTime;
      lastKey = sig;
      try {
        keyer.draw(v, k);
      } catch {
        cancelAnimationFrame(raf);
        setFailed(true);
      }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(giveUp);
      c.removeEventListener("webglcontextlost", onLost);
      c.removeEventListener("webglcontextrestored", onRestored);
      keyer?.dispose();
    };
  }, [live, src, cpu]);

  if (failed) return <video src={src} autoPlay={live} muted loop={loop} playsInline onEnded={onEnded} style={style} />;
  return (
    <>
      <video
        ref={vRef}
        src={src}
        crossOrigin="anonymous"
        autoPlay={live}
        muted
        loop={loop}
        playsInline
        preload="auto"
        onEnded={onEnded}
        // Kept in layout (not display:none) so the browser keeps decoding frames.
        style={{ ...style, opacity: 0, pointerEvents: "none" }}
      />
      {/* A canvas keeps its first kind of context, so the CPU needs a new one. */}
      <canvas key={cpu ? "cpu" : "gpu"} ref={cRef} style={style} />
    </>
  );
}
