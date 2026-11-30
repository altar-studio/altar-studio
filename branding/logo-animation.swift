/*
 * Renders the 5-second Altar Studio logo animation (1920×1080, 60 fps, H.264 MP4) from the
 * stacked lockup master, lockup-stacked-on-dark.svg. macOS only: it draws with Core Graphics
 * and encodes with AVFoundation, so no ffmpeg or npm packages are needed.
 *
 *   npm run logo-video                      writes src/assets/media/altar-studio-logo.mp4
 *   swift -O branding/logo-animation.swift --still 3.5 out.png    one frame, for checking
 *
 * Story: one slide appears and splits into the operator's four-slide grid, with light coming
 * through the gutters as the cross opens. The bottom-right slide goes live (blue), the mark
 * rises into the stacked lockup and the wordmark comes in under it. It holds, then fades back
 * to the empty background, so the first and last frames match and the video loops cleanly.
 */
import AVFoundation
import CoreGraphics
import CoreVideo
import Foundation
import ImageIO
import UniformTypeIdentifiers

let W = 1920, H = 1080, FPS: Int32 = 60
let DURATION = 5.0
let FRAMES = Int(DURATION * Double(FPS))

let here = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let root = here.deletingLastPathComponent()

/* ---------------- Brand colours (branding/README.md) ---------------- */

struct RGB { var r, g, b: Double }
func hex(_ v: UInt32) -> RGB { RGB(r: Double((v >> 16) & 255) / 255, g: Double((v >> 8) & 255) / 255, b: Double(v & 255) / 255) }
func mix(_ a: RGB, _ b: RGB, _ t: Double) -> RGB { RGB(r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t) }

let PAPER = hex(0xF5F7FA), BLUE = hex(0x4778FF), SLATE = hex(0x9AA1B2)
let BG_CENTRE = hex(0x1A1C26), BG_EDGE = hex(0x07080C) // charcoal (#191a22) falling off to near black
let LIGHT = RGB(r: 1.0, g: 0.96, b: 0.9) // warm white through the gutters

/* ---------------- Timing ---------------- */

func clamp01(_ x: Double) -> Double { min(1, max(0, x)) }
func prog(_ t: Double, _ a: Double, _ b: Double) -> Double { clamp01((t - a) / (b - a)) }
func lerp(_ a: Double, _ b: Double, _ t: Double) -> Double { a + (b - a) * t }
func outCubic(_ x: Double) -> Double { 1 - pow(1 - x, 3) }
func inCubic(_ x: Double) -> Double { x * x * x }
func inOutCubic(_ x: Double) -> Double { x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2 }
func outBack(_ x: Double, _ s: Double = 1.3) -> Double { 1 + (s + 1) * pow(x - 1, 3) + s * pow(x - 1, 2) }

/* ---------------- SVG paths ---------------- */

/// Parses SVG path data (M L H V Q C A Z, absolute or relative) into a CGPath.
func svgPath(_ d: String) -> CGPath {
  var tokens: [String] = []
  var cur = ""
  for ch in d {
    if ch.isLetter && ch != "e" && ch != "E" {
      if !cur.isEmpty { tokens.append(cur); cur = "" }
      tokens.append(String(ch))
    } else if ch == " " || ch == "," {
      if !cur.isEmpty { tokens.append(cur); cur = "" }
    } else if ch == "-" && !cur.isEmpty && !cur.hasSuffix("e") && !cur.hasSuffix("E") {
      tokens.append(cur); cur = "-"
    } else if ch == "." && cur.contains(".") {
      tokens.append(cur); cur = "."
    } else {
      cur.append(ch)
    }
  }
  if !cur.isEmpty { tokens.append(cur) }

  let p = CGMutablePath()
  var i = 0, cmd: Character = "M"
  var pt = CGPoint.zero, start = CGPoint.zero
  func num() -> Double { defer { i += 1 }; return Double(tokens[i])! }
  while i < tokens.count {
    if let c = tokens[i].first, c.isLetter { cmd = c; i += 1; if c == "Z" || c == "z" { p.closeSubpath(); pt = start; continue } }
    let rel = cmd.isLowercase
    let o = rel ? pt : .zero
    switch cmd.uppercased().first! {
    case "M":
      pt = CGPoint(x: o.x + num(), y: o.y + num()); start = pt; p.move(to: pt)
      cmd = rel ? "l" : "L" // further pairs are line-tos
    case "L": pt = CGPoint(x: o.x + num(), y: o.y + num()); p.addLine(to: pt)
    case "H": pt = CGPoint(x: (rel ? pt.x : 0) + num(), y: pt.y); p.addLine(to: pt)
    case "V": pt = CGPoint(x: pt.x, y: (rel ? pt.y : 0) + num()); p.addLine(to: pt)
    case "Q":
      let c1 = CGPoint(x: o.x + num(), y: o.y + num())
      pt = CGPoint(x: o.x + num(), y: o.y + num()); p.addQuadCurve(to: pt, control: c1)
    case "C":
      let c1 = CGPoint(x: o.x + num(), y: o.y + num()), c2 = CGPoint(x: o.x + num(), y: o.y + num())
      pt = CGPoint(x: o.x + num(), y: o.y + num()); p.addCurve(to: pt, control1: c1, control2: c2)
    case "A":
      let rx = num(), ry = num(), rot = num(), large = num() != 0, sweep = num() != 0
      let end = CGPoint(x: o.x + num(), y: o.y + num())
      addArc(p, from: pt, to: end, rx: rx, ry: ry, rotation: rot, large: large, sweep: sweep)
      pt = end
    default: fatalError("Unsupported path command \(cmd)")
    }
  }
  return p
}

/// SVG elliptical arc (endpoint form) as cubic Béziers.
func addArc(_ p: CGMutablePath, from a: CGPoint, to b: CGPoint, rx rx0: Double, ry ry0: Double, rotation: Double, large: Bool, sweep: Bool) {
  var rx = abs(rx0), ry = abs(ry0)
  if rx == 0 || ry == 0 { p.addLine(to: b); return }
  let phi = rotation * .pi / 180, cp = cos(phi), sp = sin(phi)
  let dx = (a.x - b.x) / 2, dy = (a.y - b.y) / 2
  let x1 = cp * dx + sp * dy, y1 = -sp * dx + cp * dy
  let lam = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry)
  if lam > 1 { rx *= sqrt(lam); ry *= sqrt(lam) }
  let num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1
  let den = rx * rx * y1 * y1 + ry * ry * x1 * x1
  var k = sqrt(max(0, num / den))
  if large == sweep { k = -k }
  let cxp = k * rx * y1 / ry, cyp = -k * ry * x1 / rx
  let cx = cp * cxp - sp * cyp + (a.x + b.x) / 2, cy = sp * cxp + cp * cyp + (a.y + b.y) / 2
  func ang(_ ux: Double, _ uy: Double, _ vx: Double, _ vy: Double) -> Double { atan2(ux * vy - uy * vx, ux * vx + uy * vy) }
  let t1 = ang(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry)
  var dt = ang((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry)
  if !sweep && dt > 0 { dt -= 2 * .pi } else if sweep && dt < 0 { dt += 2 * .pi }
  let segs = max(1, Int(ceil(abs(dt) / (.pi / 2))))
  let step = dt / Double(segs), alpha = 4.0 / 3.0 * tan(step / 4)
  func point(_ t: Double) -> (CGPoint, CGPoint) {
    let ct = cos(t), st = sin(t)
    let pos = CGPoint(x: cx + rx * ct * cp - ry * st * sp, y: cy + rx * ct * sp + ry * st * cp)
    let der = CGPoint(x: -rx * st * cp - ry * ct * sp, y: -rx * st * sp + ry * ct * cp)
    return (pos, der)
  }
  var t = t1
  for _ in 0..<segs {
    let (p0, d0) = point(t), (p1, d1) = point(t + step)
    p.addCurve(to: p1, control1: CGPoint(x: p0.x + alpha * d0.x, y: p0.y + alpha * d0.y), control2: CGPoint(x: p1.x - alpha * d1.x, y: p1.y - alpha * d1.y))
    t += step
  }
}

/* ---------------- Artwork from the lockup master ---------------- */

let svg = try! String(contentsOf: here.appendingPathComponent("lockup-stacked-on-dark.svg"), encoding: .utf8)
let pathRe = try! NSRegularExpression(pattern: #"<path d="([^"]+)" fill="([^"]+)"\s*/>"#)
let parts: [(path: CGPath, fill: String)] = pathRe.matches(in: svg, range: NSRange(svg.startIndex..., in: svg)).map { m in
  (svgPath(String(svg[Range(m.range(at: 1), in: svg)!])), String(svg[Range(m.range(at: 2), in: svg)!]))
}
precondition(parts.count == 6, "Expected 4 slides and 2 wordmark paths in the stacked lockup, found \(parts.count)")
let slides = Array(parts[0..<4]).map(\.path) // top-left, top-right, bottom-left, bottom-right
let altarWord = parts[4].path, studioWord = parts[5].path

// Stacked lockup units: the mark is 200 units square at x 148.7…348.7, y 0…200; the whole lockup
// is 497.4 × 328. Slides are 9-unit gutters apart at full size (18 units here, as the mark is 2×).
let MARK = CGRect(x: 148.7, y: 0, width: 200, height: 200)
let CROSS = CGPoint(x: 248.7, y: 69.06) // where the gutters cross
let LOCKUP_CENTRE = CGPoint(x: 248.7, y: 164)
let HALF_GUTTER = 9.0
let UNIT = 1.32 // pixels per lockup unit once the lockup has settled
let SLIDE_DIR: [(Double, Double)] = [(-1, -1), (1, -1), (-1, 1), (1, 1)]

/* ---------------- One frame's state ---------------- */

struct Frame {
  var zoom = 1.0 // slow drift over the whole piece
  var markScale = 1.0, markAlpha = 0.0, rise = 0.0 // rise: 0 = mark centred alone, 1 = in the lockup
  var gap = 0.0 // 0 = one closed slide, 1 = the mark's gutters
  var live = 0.0, livePulse = 0.0 // bottom-right slide turning blue
  var altar = 0.0, studio = 0.0 // wordmark reveal
  var exit = 0.0
  var light = 0.0 // light through the gutters
  var wash = 0.0 // blue ambience once the slide is live
}

func frameAt(_ t: Double) -> Frame {
  var f = Frame()
  f.zoom = 1 + 0.035 * inOutCubic(prog(t, 0.3, 4.9))
  let appear = prog(t, 0.35, 1.05)
  f.markAlpha = outCubic(prog(t, 0.35, 0.8))
  f.gap = outBack(prog(t, 1.0, 1.75), 1.15)
  f.live = inOutCubic(prog(t, 1.62, 1.9))
  f.livePulse = sin(.pi * prog(t, 1.62, 2.02))
  f.rise = inOutCubic(prog(t, 2.0, 2.85))
  f.markScale = lerp(0.86, 1, outCubic(appear)) * lerp(1.22, 1, f.rise)
  f.altar = outCubic(prog(t, 2.25, 3.0))
  f.studio = outCubic(prog(t, 2.4, 3.15))
  f.exit = inCubic(prog(t, 4.25, 4.85))
  f.light = 0.8 * sin(.pi * 0.5 * prog(t, 1.0, 1.45)) * (1 - inOutCubic(prog(t, 1.5, 2.6)))
  f.wash = (outCubic(prog(t, 1.62, 2.1)) - 0.4 * inOutCubic(prog(t, 2.1, 3.1))) * (1 - inOutCubic(prog(t, 4.2, 4.85)))
  return f
}

/* ---------------- Background: computed per pixel, dithered so gradients don't band ---------------- */

let px = W * H
var bgR = [Float](repeating: 0, count: px), bgG = bgR, bgB = bgR, noise = bgR
do {
  var seed: UInt64 = 0x2545F4914F6CDD1D
  func rnd() -> Float { seed ^= seed << 13; seed ^= seed >> 7; seed ^= seed << 17; return Float(seed % 1_000_000) / 1_000_000 }
  for y in 0..<H {
    for x in 0..<W {
      let dx = Double(x) - 960, dy = Double(y) - 500
      let d = min(1, sqrt(dx * dx + dy * dy) / 1150)
      let c = mix(BG_CENTRE, BG_EDGE, pow(d, 1.35))
      let i = y * W + x
      bgR[i] = Float(c.r); bgG[i] = Float(c.g); bgB[i] = Float(c.b)
      noise[i] = (rnd() + rnd() - 1) / 255 // triangular, ±1 LSB
    }
  }
}

/// Where the mark is on screen at this frame: centre and pixels per lockup unit.
func markPlacement(_ f: Frame) -> (CGPoint, Double) {
  let lockup = UNIT * f.zoom * (1 + 0.04 * f.exit)
  return (CGPoint(x: 960, y: 540 - (LOCKUP_CENTRE.y - MARK.midY) * lockup * f.rise), lockup * f.markScale)
}

func paintBackground(_ f: Frame, _ buf: UnsafeMutablePointer<UInt8>, _ bytesPerRow: Int) {
  let (c, k) = markPlacement(f)
  let cx = Float(c.x), cy = Float(c.y), scale = Float(k)
  let wash = Float(max(0, f.wash) * 0.15), washSigma = Float(430 * k / UNIT)
  let light = Float(f.light)
  // The cross: vertical through the mark's centre, horizontal through the gutter under the top slides.
  let crossY = cy + Float(CROSS.y - MARK.midY) * scale
  let halfW = Float(MARK.width / 2) * scale
  let core = Float(HALF_GUTTER) * scale * 0.9
  let wr = Float(BLUE.r), wg = Float(BLUE.g), wb = Float(BLUE.b)
  let lr = Float(LIGHT.r), lg = Float(LIGHT.g), lb = Float(LIGHT.b)
  for y in 0..<H {
    let row = buf + y * bytesPerRow
    let fy = Float(y) + 0.5
    for x in 0..<W {
      let i = y * W + x
      var r = bgR[i], g = bgG[i], b = bgB[i]
      let fx = Float(x) + 0.5
      if wash > 0.0005 {
        let dx = fx - cx, dy = fy - cy
        let w = wash * expf(-(dx * dx + dy * dy) / (2 * washSigma * washSigma))
        r += wr * w; g += wg * w; b += wb * w
      }
      if light > 0.0005 {
        // Beams along each bar of the cross, spreading and fading once they leave the mark.
        let ax = abs(fx - cx), ay = abs(fy - crossY)
        let beyondV = max(0, abs(fy - cy) - halfW), beyondH = max(0, ax - halfW)
        let sv = core + 0.16 * beyondV, sh = core + 0.16 * beyondH
        let v = expf(-(ax * ax) / (2 * sv * sv)) * expf(-beyondV / (260 * scale / Float(UNIT))) * (core / sv)
        let h = expf(-(ay * ay) / (2 * sh * sh)) * expf(-beyondH / (260 * scale / Float(UNIT))) * (core / sh)
        let dx = fx - cx, dy = fy - crossY
        let halo = 0.22 * expf(-(dx * dx + dy * dy) / (2 * 190 * 190 * scale * scale / Float(UNIT * UNIT)))
        let l = light * min(1.4, v + h + halo)
        r += lr * l; g += lg * l; b += lb * l
      }
      let n = noise[i]
      row[x * 4 + 0] = UInt8(max(0, min(255, (b + n) * 255 + 0.5)))
      row[x * 4 + 1] = UInt8(max(0, min(255, (g + n) * 255 + 0.5)))
      row[x * 4 + 2] = UInt8(max(0, min(255, (r + n) * 255 + 0.5)))
      row[x * 4 + 3] = 255
    }
  }
}

/* ---------------- Logo, drawn over the background with Core Graphics ---------------- */

func colour(_ c: RGB, _ a: Double) -> CGColor { CGColor(srgbRed: c.r, green: c.g, blue: c.b, alpha: a) }

func drawLogo(_ f: Frame, _ ctx: CGContext) {
  ctx.saveGState()
  ctx.translateBy(x: 0, y: CGFloat(H))
  ctx.scaleBy(x: 1, y: -1) // top-left origin, like the SVG
  ctx.setShouldAntialias(true)
  ctx.interpolationQuality = .high

  let fade = 1 - f.exit
  let (c, k) = markPlacement(f)
  let alpha = f.markAlpha * fade
  if alpha > 0.001 {
    // Closed, the slides overlap a little so the seams don't show; a cover hides the centre notch.
    // They fade as one layer, so the overlaps don't show through while they are see-through.
    ctx.saveGState()
    ctx.setAlpha(alpha)
    ctx.beginTransparencyLayer(auxiliaryInfo: nil)
    let inset = (HALF_GUTTER + 0.6) * (1 - f.gap)
    for (i, slide) in slides.enumerated() {
      let (dx, dy) = SLIDE_DIR[i]
      var tf = CGAffineTransform(translationX: c.x, y: c.y).scaledBy(x: k, y: k)
        .translatedBy(x: -MARK.midX - dx * inset, y: -MARK.midY - dy * inset)
      var fill = PAPER
      if i == 3 {
        fill = mix(PAPER, BLUE, f.live)
        let b = slide.boundingBoxOfPath, s = 1 + 0.03 * f.livePulse
        tf = tf.translatedBy(x: b.midX, y: b.midY).scaledBy(x: s, y: s).translatedBy(x: -b.midX, y: -b.midY)
      }
      ctx.addPath(slide.copy(using: &tf)!)
      ctx.setFillColor(colour(fill, 1))
      ctx.fillPath()
    }
    let cover = 1 - clamp01(f.gap / 0.08)
    if cover > 0 {
      var tf = CGAffineTransform(translationX: c.x, y: c.y).scaledBy(x: k, y: k).translatedBy(x: -MARK.midX, y: -MARK.midY)
      ctx.addPath(CGPath(rect: CGRect(x: CROSS.x - 3, y: CROSS.y - 3, width: 6, height: 6), transform: &tf))
      ctx.setFillColor(colour(PAPER, cover))
      ctx.fillPath()
    }
    ctx.endTransparencyLayer()
    ctx.restoreGState()
  }

  // Wordmark under the mark, rising into place.
  let wk = UNIT * f.zoom * (1 + 0.04 * f.exit) // same scale as markPlacement's lockup
  for (word, p, fill) in [(altarWord, f.altar, PAPER), (studioWord, f.studio, SLATE)] where p * fade > 0.001 {
    var tf = CGAffineTransform(translationX: 960, y: 540 + (1 - p) * 26).scaledBy(x: wk, y: wk)
      .translatedBy(x: -LOCKUP_CENTRE.x, y: -LOCKUP_CENTRE.y)
    ctx.addPath(word.copy(using: &tf)!)
    ctx.setFillColor(colour(fill, p * fade))
    ctx.fillPath()
  }
  ctx.restoreGState()
}

func render(_ t: Double, into buf: UnsafeMutableRawPointer, bytesPerRow: Int) {
  let f = frameAt(t)
  paintBackground(f, buf.assumingMemoryBound(to: UInt8.self), bytesPerRow)
  let ctx = CGContext(data: buf, width: W, height: H, bitsPerComponent: 8, bytesPerRow: bytesPerRow,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
  drawLogo(f, ctx)
}

/* ---------------- Output ---------------- */

let args = Array(CommandLine.arguments.dropFirst())

if let i = args.firstIndex(of: "--still") {
  let t = Double(args[i + 1])!, out = URL(fileURLWithPath: args[i + 2])
  let bpr = W * 4
  let buf = UnsafeMutableRawPointer.allocate(byteCount: bpr * H, alignment: 64)
  render(t, into: buf, bytesPerRow: bpr)
  let ctx = CGContext(data: buf, width: W, height: H, bitsPerComponent: 8, bytesPerRow: bpr,
                      space: CGColorSpace(name: CGColorSpace.sRGB)!,
                      bitmapInfo: CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!
  let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
  CGImageDestinationFinalize(dest)
  print("Wrote \(out.path) at \(t) s")
  exit(0)
}

let out = args.first.map { URL(fileURLWithPath: $0) } ?? root.appendingPathComponent("src/assets/media/altar-studio-logo.mp4")
try? FileManager.default.createDirectory(at: out.deletingLastPathComponent(), withIntermediateDirectories: true)
try? FileManager.default.removeItem(at: out)

let writer = try! AVAssetWriter(outputURL: out, fileType: .mp4)
writer.shouldOptimizeForNetworkUse = true // moov first, so it starts playing before it has fully loaded
let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: W,
  AVVideoHeightKey: H,
  AVVideoColorPropertiesKey: [
    AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
  ],
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: 8_000_000,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    AVVideoExpectedSourceFrameRateKey: Int(FPS),
    AVVideoMaxKeyFrameIntervalKey: Int(FPS),
    AVVideoAllowFrameReorderingKey: true,
  ],
])
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: W,
  kCVPixelBufferHeightKey as String: H,
])
writer.add(input)
guard writer.startWriting() else { fatalError("Cannot start writing: \(writer.error?.localizedDescription ?? "unknown error")") }
writer.startSession(atSourceTime: .zero)

for n in 0..<FRAMES {
  while !input.isReadyForMoreMediaData { usleep(2000) }
  var pb: CVPixelBuffer?
  CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &pb)
  guard let buffer = pb else { fatalError("No pixel buffer") }
  CVPixelBufferLockBaseAddress(buffer, [])
  render(Double(n) / Double(FPS), into: CVPixelBufferGetBaseAddress(buffer)!, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer))
  CVPixelBufferUnlockBaseAddress(buffer, [])
  guard adaptor.append(buffer, withPresentationTime: CMTime(value: CMTimeValue(n), timescale: FPS)) else {
    fatalError("Frame \(n) failed: \(writer.error?.localizedDescription ?? "unknown error")")
  }
}
input.markAsFinished()
let done = DispatchSemaphore(value: 0)
writer.finishWriting { done.signal() }
done.wait()
guard writer.status == .completed else { fatalError("Writing failed: \(writer.error?.localizedDescription ?? "unknown error")") }
let size = (try? FileManager.default.attributesOfItem(atPath: out.path)[.size] as? Int) ?? 0
print("Wrote \(out.path): \(FRAMES) frames, \(W)×\(H) @ \(FPS) fps, \(size / 1024) KB")
