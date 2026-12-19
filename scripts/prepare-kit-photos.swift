// Prepare theme kit photos (themes plan: "crop to 16:9, grade to the kit's palette, set Darken
// for 4.5 : 1, export 1080p and 4K").
//
//   swift scripts/prepare-kit-photos.swift ../theme-kits
//
// Reads <dir>/photos.json: [{ kit, key, source, tint, strength, focusY }] with sources in
// <dir>/_originals. For each photo: crops to 16:9 (around focusY, 0 top .. 1 bottom), blends a
// monochrome tint of the kit's colour in at `strength`, and writes <dir>/<kit>/<key>.jpg (1920x1080,
// what the kit ships), <dir>/<kit>/<key>-4k.jpg (3840x2160, or the largest the photo allows) and
// <dir>/<kit>/<key>-web.jpg (1280x720, for the website's kit previews).
// Then prints the dim (black overlay) white text needs for 4.5 : 1 over 95 % of the 1080p frame,
// and saves those needs in <dir>/photo-dims.json.
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers

struct Entry: Decodable { let kit, key, source, tint: String; let strength, focusY: Double }

let dir = URL(fileURLWithPath: CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "../theme-kits")
let entries = try JSONDecoder().decode([Entry].self, from: Data(contentsOf: dir.appendingPathComponent("photos.json")))
let ctx = CIContext(options: [.workingColorSpace: CGColorSpace(name: CGColorSpace.sRGB)!])
let srgb = CGColorSpace(name: CGColorSpace.sRGB)!

func hex(_ s: String) -> CIColor {
  let v = Int(s.dropFirst(), radix: 16)!
  return CIColor(red: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255)
}

func write(_ img: CIImage, to url: URL, quality: Double = 0.86) throws {
  guard let cg = ctx.createCGImage(img, from: img.extent, format: .RGBA8, colorSpace: srgb),
        let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { throw NSError(domain: "write", code: 1) }
  CGImageDestinationAddImage(dest, cg, [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary)
  guard CGImageDestinationFinalize(dest) else { throw NSError(domain: "write", code: 2) }
}

func lin(_ c: Double) -> Double { c <= 0.03928 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4) }

/// Smallest dim (0..0.9, step 0.05) at which white reaches 4.5 : 1 over 95 % of pixels.
func neededDim(_ img: CIImage) -> (dim: Double, p95: Double) {
  let small = img.transformed(by: CGAffineTransform(scaleX: 160 / img.extent.width, y: 90 / img.extent.height))
  var px = [UInt8](repeating: 0, count: 160 * 90 * 4)
  ctx.render(small, toBitmap: &px, rowBytes: 160 * 4, bounds: CGRect(x: 0, y: 0, width: 160, height: 90), format: .RGBA8, colorSpace: srgb)
  var vals: [(Double, Double, Double)] = []
  for i in stride(from: 0, to: px.count, by: 4) { vals.append((Double(px[i]) / 255, Double(px[i + 1]) / 255, Double(px[i + 2]) / 255)) }
  func lum(_ v: (Double, Double, Double), _ k: Double) -> Double { 0.2126 * lin(v.0 * k) + 0.7152 * lin(v.1 * k) + 0.0722 * lin(v.2 * k) }
  let p95 = vals.map { lum($0, 1) }.sorted()[Int(Double(vals.count) * 0.95)]
  for step in 0...18 {
    let d = Double(step) * 0.05
    let ls = vals.map { lum($0, 1 - d) }.sorted()
    if 1.05 / (ls[Int(Double(ls.count) * 0.95)] + 0.05) >= 4.5 { return (d, p95) }
  }
  return (0.9, p95)
}

var needs: [String: Double] = [:]
print("kit/key".padding(toLength: 36, withPad: " ", startingAt: 0), "4K size     dim  (95th-percentile luminance)")
for e in entries {
  guard let src = CIImage(contentsOf: dir.appendingPathComponent("_originals").appendingPathComponent(e.source), options: [.applyOrientationProperty: true]) else {
    print("✗ cannot read \(e.source)"); continue
  }
  let ext = src.extent
  let h = min(ext.height, ext.width * 9 / 16), w = h * 16 / 9
  // Core Image's origin is bottom-left; focusY counts from the top.
  let y = ext.minY + (ext.height - h) * (1 - e.focusY)
  let crop = src.cropped(to: CGRect(x: ext.minX + (ext.width - w) / 2, y: y, width: w, height: h))
    .transformed(by: CGAffineTransform(translationX: -(ext.minX + (ext.width - w) / 2), y: -y))
  let tinted = crop.applyingFilter("CIColorMonochrome", parameters: [kCIInputColorKey: hex(e.tint), kCIInputIntensityKey: e.strength])
  let out = dir.appendingPathComponent(e.kit)
  try FileManager.default.createDirectory(at: out, withIntermediateDirectories: true)
  func scaled(_ width: CGFloat) -> CIImage {
    let s = width / tinted.extent.width
    let img = tinted.applyingFilter("CILanczosScaleTransform", parameters: [kCIInputScaleKey: s, kCIInputAspectRatioKey: 1])
    // Whole pixels, exactly 16:9.
    return img.cropped(to: CGRect(x: 0, y: 0, width: width.rounded(.down), height: (width * 9 / 16).rounded(.down)))
  }
  let hd = scaled(1920)
  let uhd = scaled(min(3840, tinted.extent.width))
  try write(hd, to: out.appendingPathComponent("\(e.key).jpg"))
  try write(uhd, to: out.appendingPathComponent("\(e.key)-4k.jpg"))
  // The website's previews (build-theme-kits.ts copies it next to the catalog).
  try write(scaled(1280), to: out.appendingPathComponent("\(e.key)-web.jpg"), quality: 0.72)
  let need = neededDim(hd)
  needs["\(e.kit)/\(e.key)"] = need.dim
  print("\(e.kit)/\(e.key)".padding(toLength: 36, withPad: " ", startingAt: 0), "\(Int(uhd.extent.width))x\(Int(uhd.extent.height))".padding(toLength: 11, withPad: " ", startingAt: 0), String(format: "%.2f (%.3f)", need.dim, need.p95))
}
// build-theme-kits.ts checks each slot's dim against these.
let enc = JSONEncoder()
enc.outputFormatting = [.prettyPrinted, .sortedKeys]
try enc.encode(needs).write(to: dir.appendingPathComponent("photo-dims.json"))
