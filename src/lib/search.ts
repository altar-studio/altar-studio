/* Search text builders: songs are found by title, first line, lyrics, author, tags, hymn number
 * and hymnal (FR01). */
import type { PresentationData, ResourceKind, SongData } from "./types";

export function buildSearchText(kind: ResourceKind, title: string, data: unknown): string {
  if (kind === "song") {
    const d = data as SongData;
    const lyrics = d.sections.map((s) => s.text.replace(/^---$/gm, "")).join("\n");
    return [
      title,
      d.authors.join(" "),
      d.tags.join(" "),
      d.hymnNumber ? `#${d.hymnNumber} hymn${d.hymnNumber} ${d.hymnNumber}` : "",
      d.hymnal ?? "",
      d.ccli ?? "",
      d.contentType,
      lyrics,
    ].join("\n");
  }
  if (kind === "presentation") {
    const d = data as PresentationData;
    return [title, d.subtype, ...(d.references ?? []), ...d.slides.map((s) => [s.heading, s.body, s.response, s.scripture, s.reference].filter(Boolean).join(" "))].join("\n");
  }
  return title;
}

export function firstLine(d: SongData): string {
  for (const s of d.sections) {
    const line = s.text.split(/\r?\n/).find((l) => l.trim() && l.trim() !== "---");
    if (line) return line.trim();
  }
  return "";
}

export function songSubtitle(d: SongData): string {
  const parts = [d.authors.join(", ")];
  if (d.contentType === "hymn") parts.push(d.hymnNumber ? `Hymn #${d.hymnNumber}${d.hymnal ? ` (${d.hymnal})` : ""}` : "Hymn");
  const first = firstLine(d);
  if (first) parts.push(first);
  return parts.filter(Boolean).join(" · ");
}
