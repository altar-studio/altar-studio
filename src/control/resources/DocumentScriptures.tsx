/* Right half of the Scripture panel while a sermon (The Word) or prayer is open in Main View: the
 * Bible references in that document, ready to project. Double-click (or Enter twice) sends a
 * passage Live without leaving the document in Main View. */
import * as React from "react";
import { AlertCircle, BookMarked, Mic2, HandHeart } from "lucide-react";
import { ScrollArea } from "@/components/ui/misc";
import { errorMessage } from "@/lib/api";
import { documentReferences, loadPassage, passageItem, startScriptureDrag, type DocumentReference } from "@/lib/scriptureRefs";
import type { BiblePack, PresentationData, ScriptureSnapshot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { passageId, passageRanges } from "@/lib/bible";
import { targetForItem, usePresent, type Staged, type StagedEntry } from "@/state/present";

const DOC_KINDS = new Set(["sermon", "prayer"]);

function docEntries(st: Staged | null): StagedEntry[] {
  return st?.entries.filter((e) => DOC_KINDS.has(e.item.kind)) ?? [];
}

/** Sermon/prayer entries open in Main View. A reference typed mid-sermon stages over it (with a
 *  Back button); the list stays so the planned scriptures are still one click away. */
export function useOpenDocuments(): StagedEntry[] {
  const staged = usePresent((s) => s.staged);
  const previous = usePresent((s) => s.previousStaged);
  return React.useMemo(() => {
    const now = docEntries(staged);
    if (now.length) return now;
    return staged?.source === "scripture" ? docEntries(previous) : [];
  }, [staged, previous]);
}

type Loaded = Record<string, ScriptureSnapshot | { error: string }>;

const refKey = (r: DocumentReference) => (r.ref ? passageId(r.ref.translation, r.ref.book, r.ref.chapter, passageRanges(r.ref)) : `x:${r.text}`);

export function DocumentScriptures({
  entries,
  pack,
  header = true,
  onPick,
}: {
  entries: StagedEntry[];
  pack: BiblePack | null;
  header?: boolean;
  /** A passage was selected: its reference, for the reference box (ready to edit). */
  onPick?: (reference: string) => void;
}) {
  const liveId = usePresent((s) => s.live?.live?.itemId);
  const previewId = usePresent((s) => s.live?.preview?.itemId);
  const docs = React.useMemo(() => entries.map((e) => e.item.snapshot as PresentationData).filter((d) => d && Array.isArray(d.slides)), [entries]);
  const refs = React.useMemo(() => documentReferences(docs, pack), [docs, pack]);
  const [loaded, setLoaded] = React.useState<Loaded>({});
  const [active, setActive] = React.useState(0);
  const listRef = React.useRef<HTMLDivElement>(null);

  const keys = refs.map(refKey).join("|");
  React.useEffect(() => {
    if (!pack) return;
    let alive = true;
    setLoaded({});
    for (const r of refs) {
      if (!r.ref) continue;
      const key = refKey(r);
      loadPassage(pack, r.ref)
        .then((snap) => alive && setLoaded((m) => ({ ...m, [key]: snap })))
        .catch((e) => alive && setLoaded((m) => ({ ...m, [key]: { error: errorMessage(e) } })));
    }
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keys, pack?.id]);
  React.useEffect(() => setActive((i) => Math.min(i, Math.max(0, refs.length - 1))), [refs.length]);

  const first = entries[0];
  const sectionId = first ? (first.groupId ?? first.item.id) : undefined;
  const isPrayer = entries.every((e) => e.item.kind === "prayer");
  const title = entries.length === 1 ? first.item.title : `${entries.length} documents`;

  const targetOf = (r: DocumentReference) => {
    const snap = loaded[refKey(r)];
    if (!snap || "error" in snap) return null;
    return targetForItem(passageItem(snap), sectionId);
  };

  const goLive = (r: DocumentReference) => {
    const t = targetOf(r);
    if (t) void usePresent.getState().goLive(t);
    else usePresent.getState().flash(r.problem ?? "Scripture is still loading", "error");
  };

  const select = (i: number) => {
    setActive(i);
    const r = refs[i];
    if (r) onPick?.(r.canonical ?? r.text);
  };

  const focusRow = (i: number) => {
    const j = Math.max(0, Math.min(refs.length - 1, i));
    setActive(j);
    listRef.current?.querySelector<HTMLElement>(`[data-doc-ref="${j}"]`)?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent, i: number, r: DocumentReference) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      focusRow(i + (e.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    // Handled here, not by the window shortcut handler, so the gesture targets this passage
    // instead of the slide selected in Main View.
    e.preventDefault();
    e.stopPropagation();
    if (e.ctrlKey || e.metaKey) return goLive(r);
    const t = targetOf(r);
    if (!t) {
      usePresent.getState().flash(r.problem ?? "Scripture is still loading", "error");
      return;
    }
    void usePresent.getState().enterGesture(e.nativeEvent, "document-scripture", t);
  };

  const Icon = isPrayer ? HandHeart : Mic2;

  return (
    <div className="flex h-full min-h-0 flex-col" data-document-scriptures>
      {header && (
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <Icon className="size-3.5 shrink-0 text-brand" />
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold" title={title}>
          {title}
        </span>
        <span className="shrink-0 text-[10.5px] text-muted-foreground">
          {refs.length} {refs.length === 1 ? "scripture" : "scriptures"}
        </span>
      </div>
      )}
      {refs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 text-center text-[12px] text-muted-foreground">
          <BookMarked className="size-5 opacity-60" />
          No Bible references found in this {isPrayer ? "prayer" : "sermon"}.
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div ref={listRef} className="flex flex-col gap-px p-1.5" aria-label={`Scriptures in ${title}`}>
            {refs.map((r, i) => {
              const snap = loaded[refKey(r)];
              const ready = snap && !("error" in snap) ? snap : null;
              const problem = r.problem ?? (snap && "error" in snap ? snap.error : undefined);
              const id = ready ? passageItem(ready).id : null;
              const isLive = !!id && id === liveId;
              const isPreview = !!id && id === previewId && !isLive;
              return (
                <div
                  key={refKey(r)}
                  data-doc-ref={i}
                  tabIndex={i === active ? 0 : -1}
                  draggable={!!ready}
                  onDragStart={(e) => {
                    if (!r.ref || !ready) return e.preventDefault();
                    startScriptureDrag(e, r.ref, r.canonical ?? r.text);
                  }}
                  onFocus={() => select(i)}
                  onClick={() => select(i)}
                  onDoubleClick={() => goLive(r)}
                  onKeyDown={(e) => onKeyDown(e, i, r)}
                  title={problem ?? "Double-click or press Enter twice to project · drag to the schedule"}
                  className={cn(
                    "relative flex cursor-default flex-col gap-0.5 rounded-lg border-l-2 px-2.5 py-1.5 outline-none select-none",
                    isLive ? "border-live bg-live/12" : isPreview ? "border-preview bg-preview/10" : "border-transparent",
                    i === active ? "bg-panel-raised" : "hover:bg-panel-raised/60",
                    "focus-visible:ring-2 focus-visible:ring-primary/60",
                    problem && "opacity-55",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-display text-[13px] font-semibold">{r.canonical ?? r.text}</span>
                    {isLive && <span className="rounded bg-live px-1.5 py-px text-[9.5px] font-bold tracking-wide text-white">LIVE</span>}
                    {isPreview && <span className="rounded bg-preview px-1.5 py-px text-[9.5px] font-bold tracking-wide text-black">PREVIEW</span>}
                    {problem && <AlertCircle className="size-3.5 shrink-0 text-warning" aria-label={problem} />}
                  </div>
                  <span className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">
                    {problem ?? (ready ? ready.verses.map((v) => v.text).join(" ") : "Loading…")}
                  </span>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
      <div className="shrink-0 border-t border-hairline px-3 py-1 text-[10.5px] text-muted-foreground">Double-click or Enter twice to project · drag to the schedule</div>
    </div>
  );
}
