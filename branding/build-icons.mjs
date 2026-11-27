#!/usr/bin/env node
/*
 * Rebuilds src-tauri/icons and public/favicon.svg from the SVG masters in this folder.
 *
 *   npm run icons
 *
 * app-icon.svg        full-bleed tile: Windows tiles, Linux/window PNGs, large .ico layers
 * app-icon-macos.svg  824px tile on a 1024 canvas (macOS icon grid): large .icns layers
 * app-icon-16/24/32   pixel-snapped versions so the cross stays crisp at small sizes
 */
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const icons = join(root, "src-tauri", "icons");
const cli = join(root, "node_modules", "@tauri-apps", "cli", "tauri.js");
const tmp = mkdtempSync(join(tmpdir(), "altar-icons-"));

function tauriIcon(svg, out, sizes) {
  const args = [cli, "icon", join(here, svg), "-o", join(tmp, out)];
  for (const s of sizes ?? []) args.push("-p", String(s));
  execFileSync(process.execPath, args, { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
}
const png = (out, size) => readFileSync(join(tmp, out, `${size}x${size}.png`));

/** Decode an 8-bit RGBA, non-interlaced PNG (what `tauri icon` writes) to raw RGBA. */
function decodePng(buf) {
  let i = 8, w = 0, h = 0;
  const idat = [];
  while (i < buf.length) {
    const n = buf.readUInt32BE(i), type = buf.toString("ascii", i + 4, i + 8), data = buf.subarray(i + 8, i + 8 + n);
    if (type === "IHDR") {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[9] !== 6 || data[12] !== 0) throw new Error("Expected an 8-bit RGBA non-interlaced PNG");
    } else if (type === "IDAT") idat.push(data);
    i += 12 + n;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 4, out = Buffer.alloc(stride * h);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? out[dst + x - 4] : 0, b = y ? out[dst + x - stride] : 0, c = x >= 4 && y ? out[dst + x - stride - 4] : 0;
      let v = raw[src + x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + x] = v & 255;
    }
  }
  return { w, h, rgba: out };
}

/** Legacy icns pair: per-channel RLE RGB (literal runs only) plus an uncompressed 8-bit alpha mask. */
function legacyIcns(pngBuf, rgbType, maskType) {
  const { w, h, rgba } = decodePng(pngBuf), n = w * h;
  const parts = [];
  for (let c = 0; c < 3; c++) {
    const ch = Buffer.alloc(n);
    for (let i = 0; i < n; i++) ch[i] = rgba[i * 4 + c];
    for (let i = 0; i < n; i += 128) {
      const run = ch.subarray(i, i + 128);
      parts.push(Buffer.from([run.length - 1]), run);
    }
  }
  const mask = Buffer.alloc(n);
  for (let i = 0; i < n; i++) mask[i] = rgba[i * 4 + 3];
  return [[rgbType, Buffer.concat(parts)], [maskType, mask]];
}

try {
  tauriIcon("app-icon.svg", "full");
  tauriIcon("app-icon.svg", "fullp", [48, 64, 256]);
  tauriIcon("app-icon-macos.svg", "mac", [64, 128, 256, 512, 1024]);
  for (const s of [16, 24, 32]) tauriIcon(`app-icon-${s}.svg`, `h${s}`, [s]);

  // PNGs and Windows tiles straight from the full-bleed master.
  for (const f of [
    "128x128.png", "128x128@2x.png", "icon.png", "StoreLogo.png",
    ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((s) => `Square${s}x${s}Logo.png`),
  ]) copyFileSync(join(tmp, "full", f), join(icons, f));
  writeFileSync(join(icons, "32x32.png"), png("h32", 32));

  // .ico with PNG-compressed layers.
  const ico = [png("h16", 16), png("h24", 24), png("h32", 32), png("fullp", 48), png("fullp", 64), png("fullp", 256)];
  const sizes = [16, 24, 32, 48, 64, 256];
  const head = Buffer.alloc(6 + 16 * ico.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(ico.length, 4);
  let offset = head.length;
  ico.forEach((data, i) => {
    const e = 6 + 16 * i;
    head.writeUInt8(sizes[i] % 256, e);
    head.writeUInt8(sizes[i] % 256, e + 1);
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(data.length, e + 8);
    head.writeUInt32LE(offset, e + 12);
    offset += data.length;
  });
  writeFileSync(join(icons, "icon.ico"), Buffer.concat([head, ...ico]));

  // .icns: PNG entries, except 16 and 32 px at 1x, which macOS reads only as RGB + 8-bit mask.
  const icns = [
    ...legacyIcns(png("h16", 16), "is32", "s8mk"), ...legacyIcns(png("h32", 32), "il32", "l8mk"),
    ["ic11", png("h32", 32)], ["ic12", png("mac", 64)],
    ["ic07", png("mac", 128)], ["ic13", png("mac", 256)], ["ic08", png("mac", 256)], ["ic14", png("mac", 512)],
    ["ic09", png("mac", 512)], ["ic10", png("mac", 1024)],
  ].map(([type, data]) => {
    const h = Buffer.alloc(8);
    h.write(type, 0, "ascii");
    h.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([h, data]);
  });
  const total = 8 + icns.reduce((n, b) => n + b.length, 0);
  const ih = Buffer.alloc(8);
  ih.write("icns", 0, "ascii");
  ih.writeUInt32BE(total, 4);
  writeFileSync(join(icons, "icon.icns"), Buffer.concat([ih, ...icns]));

  copyFileSync(join(here, "app-icon-32.svg"), join(root, "public", "favicon.svg"));
  console.log("Icons written to src-tauri/icons and public/favicon.svg");
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
