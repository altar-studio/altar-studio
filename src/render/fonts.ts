/* Bundled slide fonts are declared in globals.css but a browser only fetches a font once text
 * uses it. Slide layout measures text on a canvas, which never triggers that fetch, so load every
 * bundled face up front; otherwise the first layout would wrap lines using a fallback font. */
import { BUNDLED_FONTS } from "./defaults";

const SAMPLE = "AaBbGg 0123 ÀÉÎõü “”";

export async function loadBundledFonts() {
  if (typeof document === "undefined" || !document.fonts) return;
  const faces = BUNDLED_FONTS.flatMap((f) => [`400 32px "${f}"`, `700 32px "${f}"`, `italic 400 32px "${f}"`]);
  // A face that fails to load just falls back; never block the app on it.
  await Promise.allSettled(faces.map((face) => document.fonts.load(face, SAMPLE)));
}
