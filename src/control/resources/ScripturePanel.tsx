/* Scripture: smart reference entry (REF01–REF06), chapter browser and keyword search (FR06–FR08). */
import * as React from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { AlertCircle, BookOpen, CheckCircle2, HandHeart, ListPlus, Mic, Mic2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ResizableGroup, ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { api, errorMessage } from "@/lib/api";
import { BOOK_BY_ID, formatReference, inRanges, matchBooks, mergeRanges, parseReference, passageId, resolveBook, validateReference, type RefStatus, type VerseRanges } from "@/lib/bible";
import { scriptureItem } from "@/lib/items";
import type { BiblePack, ScheduleItem, ScriptureSnapshot, VerseRow } from "@/lib/types";
import { cn } from "@/lib/utils";
import { installBundledKjv } from "@/lib/bundledBible";
import { targetForItem, usePresent } from "@/state/present";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { loadPassage, passageItem, startScriptureDrag } from "@/lib/scriptureRefs";
import { addToSchedule, SearchBox, useDebounced } from "./common";
import { DocumentScriptures, useOpenDocuments } from "./DocumentScriptures";
import { HeardScriptures, ListenButton, useScriptureSide, useShowHeard } from "./Listening";
import { useSpeech } from "@/state/speech";
import type { StagedEntry } from "@/state/present";

/** The last reference, translation, tab and keyword query outlive the panel, so switching
 * sections or pages never clears what the operator typed. */
interface ScriptureMemory {
  text: string;
  translation?: string;
  mode: "browse" | "search";
  passage: ScriptureSnapshot | null;
  query: string;
  /** Reference (translation + parsed state) most recently auto-staged. */
  handled?: string;
}
const useScriptureMemory = create<ScriptureMemory>(() => ({ text: "", mode: "browse", passage: null, query: "" }));
const remember = (patch: Partial<ScriptureMemory>) => useScriptureMemory.setState(patch);

/** Put a reference in the reference box without staging it: the sermon or prayer stays in Main
 *  View until the operator edits the reference or presses Enter. Marked handled with the same key
 *  the reference box uses, so its auto-stage skips it. */
function prefillReference(text: string, pack: BiblePack | null) {
  const st = validateReference(text, pack);
  remember({ text, handled: `${pack?.id}|${st.state}|${st.state === "complete" ? st.canonical : text}` });
}

/** The Bible the Scripture panel shows: chosen there, else the default, else the first installed. */
export function currentBiblePack(): BiblePack | null {
  const { bibles, settings } = useWorkspace.getState();
  const translation = useScriptureMemory.getState().translation ?? settings.defaultTranslation ?? bibles[0]?.id;
  return bibles.find((b) => b.id === translation) ?? bibles[0] ?? null;
}

export function ScripturePanel() {
  const bibles = useWorkspace((s) => s.bibles);
  const settings = useWorkspace((s) => s.settings);
  const { text, mode, passage } = useScriptureMemory();
  const translation = useScriptureMemory((s) => s.translation) ?? settings.defaultTranslation ?? bibles[0]?.id;
  const pack = bibles.find((b) => b.id === translation) ?? bibles[0] ?? null;
  const setText = React.useCallback((t: string) => remember({ text: t }), []);
  const setPassage = React.useCallback((p: ScriptureSnapshot | null) => remember({ passage: p }), []);
  const setMode = (m: ScriptureMemory["mode"]) => remember({ mode: m });
  const setTranslation = (t: string) => remember({ translation: t });
  const [installing, setInstalling] = React.useState(false);
  const openDocs = useOpenDocuments();
  const showHeard = useShowHeard();

  if (!bibles.length) {
    return (
      <EmptyState
        icon={<BookOpen />}
        title="No Bible pack installed"
        description="Install the bundled King James Version, or another approved altar-bible/1 pack in Settings → Bibles. Packs stay on this computer."
        action={
          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={installing}
              onClick={async () => {
                setInstalling(true);
                try {
                  const p = await installBundledKjv();
                  await useWorkspace.getState().reloadBibles();
                  await useWorkspace.getState().updateSettings({ defaultTranslation: p.id });
                  toast.success(`Installed ${p.name}`);
                } catch (e) {
                  toast.error("Could not install", { description: errorMessage(e) });
                } finally {
                  setInstalling(false);
                }
              }}
            >
              {installing ? "Installing…" : "Install King James Version"}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => useUI.getState().setPage("settings")}>
              Open Settings
            </Button>
          </div>
        }
      />
    );
  }

  return (
    <ResizableGroup
      orientation="horizontal"
      id="scripture-split"
      onLayoutChanged={(layout) => {
        if (layout.docs) saveDocSplit(layout.docs);
      }}
    >
    <ResizablePanel id="lookup" minSize="30">
    <div className="flex h-full min-w-0 flex-col">
      <div className="@container flex flex-wrap items-start gap-2 border-b border-hairline p-2">
        <ReferenceField pack={pack} text={text} setText={setText} onPassage={setPassage} />
        <SimpleSelect
          size="default"
          className="w-[132px] min-w-0 shrink"
          value={pack?.id}
          onChange={(v) => setTranslation(v)}
          options={bibles.map((b) => ({ value: b.id, label: `${b.abbreviation} · ${b.name}` }))}
        />
        <Button
          variant="secondary"
          disabled={!passage}
          onClick={() => passage && addToSchedule([scriptureItem(passage)])}
          title="Add this passage to the schedule"
          aria-label="Add to schedule"
        >
          <ListPlus /> <span className="hidden @[37rem]:inline">Add</span>
        </Button>
        <ListenButton />
      </div>
      <div className="flex items-center gap-1 px-2 pt-1.5">
        {(["browse", "search"] as const).map((m) => (
          <button
            key={m}
            onClick={() => setMode(m)}
            className={cn("rounded-md px-2 py-1 text-[11.5px] font-medium", mode === m ? "bg-panel-raised text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            {m === "browse" ? "Chapter" : "Keyword search"}
          </button>
        ))}
        {pack?.rights?.attribution && <span className="ml-auto truncate text-[10.5px] text-muted-foreground">{pack.rights.copyright ?? pack.rights.attribution}</span>}
      </div>
      <div className="min-h-0 flex-1">
        {mode === "browse" ? (
          <ChapterBrowser pack={pack} text={text} onPick={(ref) => setText(ref)} />
        ) : (
          <KeywordSearch pack={pack} onPick={(ref) => setText(ref)} onBrowse={() => setMode("browse")} />
        )}
      </div>
    </div>
    </ResizablePanel>
    {(openDocs.length > 0 || showHeard) && (
      <>
        <ResizableHandle className="before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-hairline" aria-label="Resize the scripture list" />
        <ResizablePanel id="docs" defaultSize={String(loadDocSplit())} minSize="22" maxSize="70">
          <ScriptureSide
            openDocs={openDocs}
            showHeard={showHeard}
            pack={pack}
            onPick={(t) => prefillReference(t, pack)}
            onOpenChapter={(t) => {
              // A chapter heard without a verse: open it and let the operator type the verse.
              setText(t);
              requestAnimationFrame(() => document.querySelector<HTMLInputElement>('[data-section="scripture"] input[data-scripture-ref="true"]')?.focus());
            }}
          />
        </ResizablePanel>
      </>
    )}
    </ResizableGroup>
  );
}

/** Right half: the open sermon's scriptures, the scriptures heard while listening, or both as tabs. */
function ScriptureSide({
  openDocs,
  showHeard,
  pack,
  onPick,
  onOpenChapter,
}: {
  openDocs: StagedEntry[];
  showHeard: boolean;
  pack: BiblePack | null;
  onPick: (text: string) => void;
  onOpenChapter: (text: string) => void;
}) {
  const tab = useScriptureSide((s) => s.tab);
  const seen = useScriptureSide((s) => s.seen);
  const newest = useSpeech((s) => s.heard[0]?.key ?? null);
  const heardCount = useSpeech((s) => s.heard.length);
  const both = openDocs.length > 0 && showHeard;
  const active = both ? tab : openDocs.length ? "docs" : "heard";
  if (!both) {
    return active === "docs" ? <DocumentScriptures entries={openDocs} pack={pack} onPick={onPick} /> : <HeardScriptures pack={pack} onOpenChapter={onOpenChapter} />;
  }
  const first = openDocs[0];
  const docTitle = openDocs.length === 1 ? first.item.title : `${openDocs.length} documents`;
  const DocIcon = openDocs.every((e) => e.item.kind === "prayer") ? HandHeart : Mic2;
  const unseen = active === "docs" && newest !== null && newest !== seen;
  const tabClass = (on: boolean) =>
    cn("flex h-7 min-w-0 items-center gap-1.5 rounded-md px-2 text-[12px] font-medium", on ? "bg-panel-raised text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground");
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-9 shrink-0 items-center gap-0.5 border-b border-hairline px-1.5" role="tablist" aria-label="Scripture lists">
        <button role="tab" aria-selected={active === "docs"} className={tabClass(active === "docs")} onClick={() => useScriptureSide.setState({ tab: "docs" })} title={docTitle}>
          <DocIcon className="size-3.5 shrink-0 text-brand" />
          <span className="truncate">{docTitle}</span>
        </button>
        <button role="tab" aria-selected={active === "heard"} className={tabClass(active === "heard")} onClick={() => useScriptureSide.setState({ tab: "heard" })}>
          <Mic className="size-3.5 shrink-0" />
          Heard
          <span className="text-[10.5px] text-muted-foreground">{heardCount}</span>
          {unseen && <span className="size-1.5 rounded-full bg-success" aria-label="New" />}
        </button>
      </div>
      <div className="min-h-0 flex-1">
        {active === "docs" ? <DocumentScriptures entries={openDocs} pack={pack} header={false} onPick={onPick} /> : <HeardScriptures pack={pack} header={false} onOpenChapter={onOpenChapter} />}
      </div>
    </div>
  );
}

/** Width of the sermon/prayer scripture list, in percent, remembered on this computer. */
function loadDocSplit(): number {
  try {
    const v = Number(localStorage.getItem("scripture.docSplit"));
    return v >= 22 && v <= 70 ? v : 50;
  } catch {
    return 50;
  }
}
function saveDocSplit(v: number) {
  try {
    localStorage.setItem("scripture.docSplit", String(Math.round(v)));
  } catch {
    /* storage unavailable: keep the default next time */
  }
}

/* ---------------- Smart reference field ---------------- */

function ReferenceField({
  pack,
  text,
  setText,
  onPassage,
}: {
  pack: BiblePack | null;
  text: string;
  setText: (t: string) => void;
  onPassage: (p: ScriptureSnapshot | null) => void;
}) {
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [sugIndex, setSugIndex] = React.useState(0);
  const [focused, setFocused] = React.useState(false);
  const revision = React.useRef(0);
  const pending = React.useRef<Promise<boolean> | null>(null);
  const section = useUI((s) => s.section);
  const nonce = useUI((s) => s.searchFocusNonce);

  React.useEffect(() => {
    if (section === "scripture") inputRef.current?.focus();
  }, [section, nonce]);

  const status: RefStatus = React.useMemo(() => validateReference(text, pack), [text, pack]);
  const parsed = React.useMemo(() => parseReference(text), [text]);
  const bookResolved = pack ? resolveBook(parsed.bookText, pack) : null;
  const suggestions = React.useMemo(
    () => (parsed.part === "book" && parsed.bookText && !(bookResolved && parsed.chapter !== undefined) ? matchBooks(parsed.bookText, pack).slice(0, 8) : []),
    [parsed.bookText, parsed.part, parsed.chapter, pack, bookResolved],
  );
  React.useEffect(() => setSugIndex(0), [parsed.bookText]);

  /** Stage the passage for the current text; results for superseded text are discarded (REF05). */
  const stage = React.useCallback(
    async (st: RefStatus): Promise<boolean> => {
      const rev = ++revision.current;
      if (st.state !== "complete" || !pack) {
        // Keep the prior display, marked stale, never as a keyboard target (REF04).
        usePresent.getState().setStale(st.state === "empty" ? null : st.state === "invalid" ? st.message : "Reference is incomplete");
        return false;
      }
      try {
        const snap: ScriptureSnapshot = await loadPassage(pack, {
          translation: pack.id,
          book: st.book.id,
          chapter: st.chapter,
          start: st.start,
          end: st.end,
          ranges: st.ranges.length > 1 ? st.ranges : undefined,
        });
        if (rev !== revision.current) return false;
        // Stable identity for the same passage so the Enter gesture can pin it.
        const item: ScheduleItem = passageItem(snap);
        const cur = usePresent.getState().staged;
        const keepLayout = cur?.source === "scripture" ? cur.entries[0]?.item.layout : undefined;
        usePresent.getState().stageItem({ ...item, layout: keepLayout }, "scripture", st.canonical);
        onPassage(snap);
        return true;
      } catch (e) {
        if (rev === revision.current) usePresent.getState().setStale(errorMessage(e));
        return false;
      }
    },
    [pack, onPassage],
  );

  // Short debounce reduces churn while typing; Enter flushes immediately.
  const debounced = useDebounced(status, 100);
  React.useEffect(() => {
    // Each reference stages once. A remembered reference shown again after a page change (or
    // refocused) never re-stages over what the operator staged since; editing it or Enter does.
    const key = `${pack?.id}|${debounced.state}|${debounced.state === "complete" ? debounced.canonical : text}`;
    if (key === useScriptureMemory.getState().handled) return;
    remember({ handled: key });
    if (!focused && debounced.state === "empty") return;
    pending.current = stage(debounced);
  }, [debounced, stage, focused]);

  const acceptBook = (bookId: string) => {
    const b = pack?.structure.books.find((x) => x.id === bookId);
    const name = b?.name ?? BOOK_BY_ID.get(bookId)?.name ?? bookId;
    const rest = text.slice(parsed.bookText.length + (text.length - text.trimStart().length)).trim();
    setText(`${name} ${rest}`);
  };

  const onKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    const native = e.nativeEvent;
    if (native.isComposing) return;
    // Ctrl+Tab and Ctrl+L are handled by the window (section switch / logo).
    if (e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowDown" && suggestions.length) {
      e.preventDefault();
      setSugIndex((i) => Math.min(suggestions.length - 1, i + 1));
      return;
    }
    if (e.key === "ArrowUp" && suggestions.length) {
      e.preventDefault();
      setSugIndex((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      (document.querySelector("[data-mainview]") as HTMLElement | null)?.focus();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      advancePart(e.shiftKey ? -1 : 1);
      return;
    }
    if (e.key === " " && !e.shiftKey) {
      // Space keeps spaces inside unresolved multiword or numbered book names (REF03).
      const el = e.currentTarget;
      const atEnd = el.selectionStart === text.length;
      if (!atEnd) return;
      if (parsed.part === "book") {
        const exact = pack ? resolveBook(parsed.bookText, pack) : null;
        const multiPrefix = matchBooks(parsed.bookText + " ", pack).length > 0 && !matchBooks(parsed.bookText, pack).some((m) => m.exact);
        if (exact && !multiPrefix && parsed.chapter === undefined) {
          e.preventDefault();
          acceptBook(exact.id);
        }
        return;
      }
      if (parsed.part === "chapter" && status.state !== "invalid" && parsed.chapter && !parsed.hasColon) {
        e.preventDefault();
        setText(text.trimEnd() + ":");
        return;
      }
      if (parsed.part === "start" && parsed.start !== undefined) {
        e.preventDefault();
        advancePart(1);
      }
      return;
    }
    if (e.key === "-" && parsed.part === "start" && parsed.start === undefined) {
      e.preventDefault(); // a hyphen needs a valid start verse first
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (native.repeat) return;
      // Enter on an incomplete or ambiguous book accepts a suggestion and never arms the gesture.
      if (suggestions.length && parsed.chapter === undefined) {
        acceptBook(suggestions[sugIndex].book.id);
        return;
      }
      const st = validateReference(text, pack);
      if (st.state !== "complete") {
        usePresent.getState().setStale(st.state === "invalid" || st.state === "incomplete" ? st.message : null);
        usePresent.getState().flash(st.state === "empty" ? "Type a reference" : st.message, "error");
        return;
      }
      // Flush: make sure the staged passage matches this exact text before previewing.
      const staged = usePresent.getState().staged;
      const expectedId = passageId(pack?.id ?? "", st.book.id, st.chapter, st.ranges);
      if (staged?.entries[0]?.item.id !== expectedId || usePresent.getState().stale) {
        const ok = await stage(st);
        if (!ok) return;
      }
      await usePresent.getState().enterGesture(native, "scripture");
    }
  };

  /** Tab / Space cycle: book → chapter → verse → book. The end verse is entered by typing `-`. */
  const advancePart = (dir: 1 | -1) => {
    const el = inputRef.current!;
    if (dir === 1) {
      if (parsed.part === "book" || parsed.chapter === undefined) {
        const pick = suggestions[sugIndex]?.book ?? (pack ? resolveBook(parsed.bookText, pack) : null);
        if (pick) acceptBook(pick.id);
        return;
      }
      if (parsed.part === "chapter") {
        if (!parsed.hasColon && status.state !== "invalid") setText(text.trimEnd() + ":");
        return;
      }
      if (parsed.part === "start" && !parsed.hasHyphen) {
        // Wrap to Book: select the book text for replacement.
        requestAnimationFrame(() => el.setSelectionRange(0, parsed.bookText.length));
        return;
      }
      requestAnimationFrame(() => el.setSelectionRange(0, parsed.bookText.length));
    } else {
      requestAnimationFrame(() => el.setSelectionRange(0, parsed.bookText.length));
    }
  };

  const parts = [
    { label: "Book", value: bookResolved?.name ?? parsed.bookText, active: parsed.part === "book" },
    { label: "Chapter", value: parsed.chapter && !Number.isNaN(parsed.chapter) ? String(parsed.chapter) : "", active: parsed.part === "chapter" },
    {
      label: parsed.hasComma ? "Verses" : "Verse",
      // With a comma list, show every verse typed so far ("1-2, 4, 6").
      value: parsed.hasComma
        ? parsed.segments.map((g) => (g.start === undefined ? "…" : g.hyphen ? `${g.start}-${g.end ?? "…"}` : String(g.start))).join(", ")
        : parsed.start
          ? String(parsed.start)
          : "",
      active: parsed.part === "start" || (parsed.hasComma && parsed.part === "end"),
    },
    ...(parsed.hasComma ? [] : [{ label: "To", value: parsed.end ? String(parsed.end) : parsed.hasHyphen ? "…" : "", active: parsed.part === "end" }]),
  ];

  return (
    <div className="relative min-w-[230px] flex-1">
      <div
        className={cn(
          "flex h-10 items-center gap-2 rounded-lg border bg-panel-sunken px-3 transition-colors",
          status.state === "invalid" ? "border-destructive" : status.state === "complete" ? "border-success/60" : focused ? "border-primary" : "border-input",
        )}
      >
        <BookOpen className="size-4 shrink-0 text-muted-foreground" />
        <input
          ref={inputRef}
          data-scripture-ref="true"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => void onKeyDown(e)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 120)}
          placeholder="Type a reference — e.g. John 3:16-18, gen 3 4, 1 Samuel 2:1"
          className="h-full min-w-0 flex-1 bg-transparent font-display text-[15px] font-medium outline-none placeholder:font-sans placeholder:text-[12.5px] placeholder:font-normal placeholder:text-muted-foreground/70"
          aria-label="Scripture reference"
          aria-invalid={status.state === "invalid"}
          aria-autocomplete="list"
          aria-expanded={suggestions.length > 0}
          spellCheck={false}
          autoComplete="off"
        />
        {status.state === "complete" ? (
          <CheckCircle2 className="size-4 text-success" aria-label="Valid reference" />
        ) : status.state === "invalid" ? (
          <AlertCircle className="size-4 text-destructive" aria-label="Invalid reference" />
        ) : null}
      </div>
      <div className="mt-1 flex items-center gap-1.5 px-1 text-[10.5px]">
        {parts.map((p) => (
          <span
            key={p.label}
            className={cn("rounded px-1.5 py-px", p.active ? "bg-primary/20 text-brand" : "bg-panel-raised text-muted-foreground", !p.value && "opacity-60")}
          >
            {p.label}: <span className="font-semibold text-foreground">{p.value || "—"}</span>
          </span>
        ))}
        <span
          className={cn("ml-auto truncate", status.state === "invalid" ? "text-destructive" : status.state === "incomplete" ? "text-warning" : "text-muted-foreground")}
          role="status"
          aria-live="polite"
        >
          {status.state === "complete"
            ? `${status.canonical} — Enter to preview, Enter twice for live`
            : status.state === "empty"
              ? "Tab or Space moves between parts"
              : status.message}
        </span>
      </div>
      {focused && suggestions.length > 0 && (
        <div className="absolute top-11 left-0 z-30 w-72 overflow-hidden rounded-lg border border-hairline-strong bg-popover p-1 shadow-xl" role="listbox">
          {suggestions.map((s, i) => (
            <button
              key={s.book.id}
              role="option"
              aria-selected={i === sugIndex}
              onMouseDown={(e) => {
                e.preventDefault();
                acceptBook(s.book.id);
                inputRef.current?.focus();
              }}
              className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12.5px]", i === sugIndex ? "bg-primary text-white" : "hover:bg-accent")}
            >
              <span className="flex-1">{s.book.name}</span>
              <span className="font-mono text-[10px] opacity-60">{s.book.id}</span>
            </button>
          ))}
          <div className="px-2 pt-1 text-[10px] text-muted-foreground">↑↓ choose · Tab accept</div>
        </div>
      )}
    </div>
  );
}

/* ---------------- Chapter browser ---------------- */

function ChapterBrowser({ pack, text, onPick }: { pack: BiblePack | null; text: string; onPick: (ref: string) => void }) {
  const st = validateReference(text, pack);
  const parsed = parseReference(text);
  const book = pack ? resolveBook(parsed.bookText, pack) : null;
  const structBook = pack?.structure.books.find((b) => b.id === book?.id);
  const chapter = parsed.chapter && !Number.isNaN(parsed.chapter) ? parsed.chapter : undefined;
  const [verses, setVerses] = React.useState<VerseRow[]>([]);
  const anchor = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (!pack || !structBook || !chapter) {
      setVerses([]);
      return;
    }
    const count = structBook.verses[chapter - 1];
    if (!count) {
      setVerses([]);
      return;
    }
    let alive = true;
    api
      .biblePassage(pack.id, structBook.id, chapter, 1, count)
      .then((v) => alive && setVerses(v))
      .catch(() => alive && setVerses([]));
    return () => {
      alive = false;
    };
  }, [pack?.id, structBook?.id, chapter]);

  if (!pack) return null;
  if (!structBook) {
    return (
      <ScrollArea className="h-full">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-1 p-2">
          {pack.structure.books.map((b) => {
            const available = b.verses.some((n) => n > 0);
            return (
              <button
                key={b.id}
                disabled={!available}
                onClick={() => onPick(`${b.name} `)}
                className="truncate rounded-md bg-panel-sunken px-2 py-1.5 text-left text-[12px] hover:bg-panel-raised disabled:opacity-35"
              >
                {b.name}
              </button>
            );
          })}
        </div>
      </ScrollArea>
    );
  }
  if (!chapter) {
    return (
      <ScrollArea className="h-full">
        <div className="p-2">
          <div className="mb-2 text-xs font-semibold">{structBook.name}</div>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(42px,1fr))] gap-1">
            {structBook.verses.map((n, i) => (
              <button
                key={i}
                disabled={!n}
                onClick={() => onPick(`${structBook.name} ${i + 1}:`)}
                className="rounded-md bg-panel-sunken py-1.5 text-center text-[12px] font-medium hover:bg-panel-raised disabled:opacity-30"
              >
                {i + 1}
              </button>
            ))}
          </div>
        </div>
      </ScrollArea>
    );
  }
  const sel: VerseRanges | null = st.state === "complete" ? st.ranges : null;
  /** Ctrl+click adds or removes one verse, making a comma list ("1-2, 4, 6"). */
  const toggleVerse = (verse: number) => {
    const set = new Set<number>();
    for (const [a, b] of sel ?? []) for (let n = a; n <= b; n++) set.add(n);
    if (set.has(verse)) set.delete(verse);
    else set.add(verse);
    if (!set.size) return onPick(`${structBook.name} ${chapter}:`);
    const ranges = mergeRanges([...set].map((n) => [n, n] as [number, number]));
    onPick(formatReference(structBook.name, chapter, ranges[0][0], ranges[ranges.length - 1][1], ranges));
  };
  return (
    <ScrollArea className="h-full">
      <div className="flex flex-col p-2">
        <div className="mb-1 flex items-center gap-2 text-xs">
          <span className="font-semibold">
            {structBook.name} {chapter}
          </span>
          <span className="text-muted-foreground">Click a verse · double-click to send it Live · Shift+click for a range · Ctrl+click to add verses · drag to the schedule</span>
        </div>
        {verses.map((v) => {
          const active = !!sel && inRanges(v.verse, sel);
          return (
            <button
              key={v.verse}
              draggable
              onDragStart={(e) => {
                // Dragging inside the highlight carries the whole range; elsewhere just that verse.
                const ranges: VerseRanges = active && sel ? sel : [[v.verse, v.verse]];
                const a = ranges[0][0];
                const b = ranges[ranges.length - 1][1];
                startScriptureDrag(
                  e,
                  { translation: pack.id, book: structBook.id, chapter, start: a, end: b, ranges: ranges.length > 1 ? ranges : undefined },
                  formatReference(structBook.name, chapter, a, b, ranges),
                );
              }}
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  anchor.current = v.verse;
                  toggleVerse(v.verse);
                } else if (e.shiftKey && anchor.current) {
                  const a = Math.min(anchor.current, v.verse);
                  const b = Math.max(anchor.current, v.verse);
                  onPick(formatReference(structBook.name, chapter, a, b));
                } else {
                  anchor.current = v.verse;
                  onPick(formatReference(structBook.name, chapter, v.verse, v.verse));
                }
              }}
              onDoubleClick={(e) => {
                if (!e.ctrlKey && !e.metaKey && !e.shiftKey) void sendVerseLive(pack, structBook.id, chapter, v.verse);
              }}
              className={cn("flex gap-2 rounded-md px-2 py-1 text-left text-[12.5px] leading-snug", active ? "bg-primary/18" : "hover:bg-panel-raised")}
            >
              <span className="w-6 shrink-0 text-right font-mono text-[10.5px] text-muted-foreground">{v.verse}</span>
              <span>{v.text}</span>
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}

/* ---------------- Keyword search (FR08) ---------------- */

/** How long a click on a search result waits for a second click (Live) before opening its chapter. */
const DOUBLE_CLICK_MS = 400;

function KeywordSearch({ pack, onPick, onBrowse }: { pack: BiblePack | null; onPick: (ref: string) => void; onBrowse: () => void }) {
  const browseTimer = React.useRef<number | undefined>(undefined);
  React.useEffect(() => () => window.clearTimeout(browseTimer.current), []);
  const q = useScriptureMemory((s) => s.query);
  const setQ = (v: string) => remember({ query: v });
  const dq = useDebounced(q, 200);
  const [results, setResults] = React.useState<VerseRow[]>([]);
  React.useEffect(() => {
    if (!pack || dq.trim().length < 2) {
      setResults([]);
      return;
    }
    api.bibleSearch(pack.id, dq, 200).then(setResults).catch(() => setResults([]));
  }, [dq, pack?.id]);
  const name = (id: string) => pack?.structure.books.find((b) => b.id === id)?.name ?? id;
  return (
    <div className="flex h-full flex-col">
      <div className="p-2">
        <SearchBox value={q} onChange={setQ} placeholder={`Search words in ${pack?.abbreviation ?? "the Bible"}`} />
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {results.length === 0 && dq.length >= 2 ? (
          <EmptyState icon={<Search />} title="No verses found" />
        ) : (
          <div className="flex flex-col px-2 pb-2">
            {results.map((r) => (
              <button
                key={`${r.book}${r.chapter}:${r.verse}`}
                onClick={(e) => {
                  window.clearTimeout(browseTimer.current);
                  if (e.detail > 1) return; // the second click of a double-click (sent Live below)
                  onPick(formatReference(name(r.book), r.chapter, r.verse, r.verse));
                  // Open the verse in its chapter once it is clear this was not a double-click.
                  browseTimer.current = window.setTimeout(onBrowse, DOUBLE_CLICK_MS);
                }}
                onDoubleClick={() => {
                  window.clearTimeout(browseTimer.current);
                  if (pack) void sendVerseLive(pack, r.book, r.chapter, r.verse);
                }}
                title="Click to stage · double-click to send Live"
                className="flex flex-col gap-0.5 rounded-md px-2 py-1.5 text-left hover:bg-panel-raised"
              >
                <Badge variant="secondary" className="normal-case">
                  {name(r.book)} {r.chapter}:{r.verse}
                </Badge>
                <span className="text-[12.5px] leading-snug">{highlight(r.text, dq)}</span>
              </button>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

/** Double-click on a verse in a list: send it Live in one step, with the camera layout of the
 *  scripture staged in Main View (the first click has already staged this verse there). */
async function sendVerseLive(pack: BiblePack, book: string, chapter: number, verse: number) {
  try {
    const snap = await loadPassage(pack, { translation: pack.id, book, chapter, start: verse, end: verse });
    const cur = usePresent.getState().staged;
    const layout = cur?.source === "scripture" ? cur.entries[0]?.item.layout : undefined;
    const t = targetForItem({ ...passageItem(snap), layout });
    if (t) await usePresent.getState().goLive(t);
  } catch (e) {
    usePresent.getState().flash(errorMessage(e), "error");
  }
}

function highlight(text: string, q: string) {
  const words = q.split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!words.length) return text;
  const re = new RegExp(`(${words.join("|")})`, "gi");
  return text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="rounded bg-preview/30 px-0.5 text-foreground">{part}</mark> : part));
}
