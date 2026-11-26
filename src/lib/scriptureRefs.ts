/* Scripture passages outside the reference field: dragging highlighted verses into the schedule,
 * and the references found in a sermon or prayer document. */
import type * as React from "react";
import { api } from "./api";
import { findReferences, formatReference, validateReference } from "./bible";
import { newGroup, scriptureItem } from "./items";
import type { BiblePack, PresentationData, ScheduleItem, ScheduleNode, ScriptureSnapshot } from "./types";

export interface PassageRef {
  translation: string;
  book: string;
  chapter: number;
  start: number;
  end: number;
}

const MIME = "application/x-altar-scripture";
/** Marks a multi-verse drag; drop targets can read types (not data) while dragging. */
const RANGE_MIME = "application/x-altar-scripture-range";

export function startScriptureDrag(e: React.DragEvent, ref: PassageRef, label: string) {
  e.dataTransfer.effectAllowed = "copy";
  e.dataTransfer.setData(MIME, JSON.stringify(ref));
  if (ref.end !== ref.start) e.dataTransfer.setData(RANGE_MIME, "1");
  e.dataTransfer.setData("text/plain", label);
  const ghost = document.createElement("div");
  ghost.textContent = label;
  Object.assign(ghost.style, {
    position: "fixed",
    top: "-1000px",
    left: "-1000px",
    padding: "5px 10px",
    borderRadius: "8px",
    background: "#4778FF",
    color: "#fff",
    font: "600 12px system-ui, sans-serif",
    whiteSpace: "nowrap",
  });
  document.body.appendChild(ghost);
  e.dataTransfer.setDragImage(ghost, 14, 14);
  setTimeout(() => ghost.remove(), 0);
}

export const isScriptureDrag = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes(MIME);
export const isRangeDrag = (dt: DataTransfer | null) => !!dt && Array.from(dt.types).includes(RANGE_MIME);

export function readScriptureDrag(dt: DataTransfer): PassageRef | null {
  try {
    const r = JSON.parse(dt.getData(MIME)) as PassageRef;
    return r && typeof r.book === "string" && r.chapter > 0 && r.start > 0 && r.end >= r.start ? r : null;
  } catch {
    return null;
  }
}

export async function loadPassage(pack: BiblePack, ref: PassageRef): Promise<ScriptureSnapshot> {
  const rows = await api.biblePassage(pack.id, ref.book, ref.chapter, ref.start, ref.end);
  if (!rows.length) throw new Error("Those verses are not in this Bible");
  const book = pack.structure.books.find((b) => b.id === ref.book);
  return {
    translation: pack.id,
    translationName: pack.name,
    book: ref.book,
    bookName: book?.name ?? ref.book,
    chapter: ref.chapter,
    start: ref.start,
    end: ref.end,
    verses: rows.map((r) => ({ verse: r.verse, text: r.text })),
    attribution: pack.rights?.attribution ?? pack.abbreviation,
  };
}

/** The item the reference field stages for this passage: same ID, so Live markers line up. */
export function passageItem(snap: ScriptureSnapshot): ScheduleItem {
  return { ...scriptureItem(snap), id: `scripture:${snap.translation}:${snap.book}:${snap.chapter}:${snap.start}-${snap.end}` };
}

/** One verse → a scripture item; a range → a group with one item per verse. */
export function passageNode(snap: ScriptureSnapshot): ScheduleNode {
  if (snap.verses.length <= 1) return scriptureItem(snap);
  const suffix = snap.attribution ?? snap.translation.toUpperCase();
  return newGroup(
    `${formatReference(snap.bookName, snap.chapter, snap.start, snap.end)} (${suffix})`,
    snap.verses.map((v) => scriptureItem({ ...snap, start: v.verse, end: v.verse, verses: [v] })),
  );
}

export interface DocumentReference {
  /** As written in the document. */
  text: string;
  /** Canonical form when it resolves in the pack. */
  canonical?: string;
  ref?: PassageRef;
  problem?: string;
}

/** Bible references in a sermon or prayer, in document order: each slide's scripture reference,
 *  then references written in its heading, body, response and text boxes, then the document's
 *  reference list. Duplicates (same passage) are listed once. */
export function documentReferences(docs: PresentationData[], pack: BiblePack | null): DocumentReference[] {
  const raw: string[] = [];
  for (const d of docs) {
    for (const s of d.slides ?? []) {
      if (s.reference?.trim()) raw.push(s.reference.trim());
      for (const t of [s.heading, s.body, s.response, ...(s.objects ?? []).map((o) => (o.type === "text" ? o.text : undefined))]) {
        if (t) raw.push(...findReferences(t));
      }
    }
    for (const r of d.references ?? []) if (r.trim()) raw.push(r.trim());
  }
  const seen = new Set<string>();
  const out: DocumentReference[] = [];
  for (const text of raw) {
    const st = validateReference(text, pack);
    if (st.state === "complete") {
      const key = `${st.book.id}:${st.chapter}:${st.start}-${st.end}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text, canonical: st.canonical, ref: { translation: pack!.id, book: st.book.id, chapter: st.chapter, start: st.start, end: st.end } });
    } else {
      const key = text.toLowerCase().replace(/\s+/g, " ");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ text, problem: st.state === "empty" ? "Empty reference" : st.message });
    }
  }
  return out;
}
