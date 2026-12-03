/* Listening: the Listen toggle in the Scripture panel, the Heard list beside the chapter browser
 * and the listening pill in the control bar. References come from offline speech-to-text
 * (state/speech.ts) and never go on screen by themselves: the operator double-clicks or presses
 * Enter twice, exactly as with a sermon's scripture list. */
import * as React from "react";
import { create } from "zustand";
import { toast } from "sonner";
import { AlertTriangle, BookMarked, Download, Loader2, Mic, Radio, RotateCcw, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/misc";
import { Popover, PopoverAnchor, PopoverContent, Tip } from "@/components/ui/overlay";
import { api, errorMessage, pickFiles } from "@/lib/api";
import { passageId, validateReference } from "@/lib/bible";
import { loadPassage, passageItem, startScriptureDrag, type PassageRef } from "@/lib/scriptureRefs";
import type { BiblePack, ScriptureSnapshot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { targetForItem, usePresent } from "@/state/present";
import { autopilotActive, useAutopilot } from "@/state/autopilot";
import { useSpeech, type HeardReference } from "@/state/speech";
import { useUI } from "@/state/ui";

/** Which list the Scripture panel's right half shows when a sermon is open while listening. */
export const useScriptureSide = create<{ tab: "docs" | "heard"; seen: string | null }>(() => ({ tab: "heard", seen: null }));

const isOn = (state: string) => state === "listening" || state === "loading";

/** True while there is something to show in the Heard list. */
export function useShowHeard() {
  const autopilot = useAutopilot((s) => autopilotActive(s.status));
  return useSpeech((s) => autopilot || s.status.state !== "off" || s.heard.length > 0 || s.lines.length > 0);
}

/* ---------------- Actions ---------------- */

function openListeningSettings() {
  useUI.getState().openSettings("listening");
}

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.userAgent);
const IS_WINDOWS = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
/** Where the operator allows microphone access, on systems that ask. */
export const PRIVACY_PATH = IS_MAC ? "System Settings → Privacy & Security → Microphone" : IS_WINDOWS ? "Settings → Privacy & security → Microphone" : null;
export const SILENT_TITLE = "No sound from the microphone";
/** The title, naming the input when known ("No sound from Microphone (Iriun Webcam)"). */
export const silentTitle = (input?: string | null) => (input ? `No sound from ${input}` : SILENT_TITLE);
/** A virtual input with nothing connected (a phone-webcam or streaming app) is often the system
 * default on Windows, and sends only zeros, just like a blocked or muted microphone. */
export const SILENT_DETAIL = PRIVACY_PATH
  ? `The input may be muted, unplugged or a virtual input with nothing connected, so choose another input. Or Altar Studio may not be allowed to use it (${PRIVACY_PATH}).`
  : "The input may be muted, unplugged or a virtual input with nothing connected, so choose another input.";

export function openMicrophonePrivacy() {
  return api.speechOpenPrivacy().catch((e) => toast.error("Could not open the privacy settings", { description: errorMessage(e) }));
}

/** Listening, but nothing at all is arriving from the input. */
export function SilentWarning({ compact = false }: { compact?: boolean }) {
  const input = useSpeech((s) => s.status.input);
  return (
    <div className={cn("flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 text-[11.5px]", compact ? "px-2.5 py-2" : "m-1.5 mb-0 px-3 py-2.5")} role="alert">
      <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-foreground">{silentTitle(input)}</div>
        <div className="leading-snug text-muted-foreground">{SILENT_DETAIL}</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {!compact && (
            <Button size="xs" variant="secondary" onClick={openListeningSettings}>
              Choose another input
            </Button>
          )}
          {PRIVACY_PATH && (
            <Button size="xs" variant={compact ? "secondary" : "ghost"} onClick={() => void openMicrophonePrivacy()}>
              Open privacy settings
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Start or stop listening (Listen button, M, the control bar). */
export async function toggleListening() {
  const s = useSpeech.getState();
  if (isOn(s.status.state)) return s.stop().catch((e) => toast.error("Could not stop listening", { description: errorMessage(e) }));
  if (autopilotActive(useAutopilot.getState().status)) {
    toast.message("Autopilot is listening", { description: "Its Heard list shows here. Turn Autopilot off to use Listen." });
    return;
  }
  const model = s.models.find((m) => m.id === s.model);
  if (model && !model.installed) {
    toast.message(`Listening needs the ${model.name} speech model`, {
      description: `A one-time ${model.downloadMb} MB download.`,
      action: { label: "Set up", onClick: openListeningSettings },
    });
    return;
  }
  try {
    await s.start();
    useScriptureSide.setState({ tab: "heard" });
  } catch (e) {
    toast.error("Could not start listening", { description: errorMessage(e), action: { label: "Settings", onClick: openListeningSettings } });
  }
}

export async function downloadSpeechModel(id: string): Promise<boolean> {
  const s = useSpeech.getState();
  try {
    await s.downloadModel(id);
    const chosen = useSpeech.getState().models.find((m) => m.id === useSpeech.getState().model);
    if (!chosen?.installed) s.setModel(id);
    toast.success(`${useSpeech.getState().models.find((m) => m.id === id)?.name ?? "Speech model"} is ready`);
    return true;
  } catch (e) {
    const message = errorMessage(e);
    if (message !== "Download cancelled") toast.error("Could not download the speech model", { description: message });
    return false;
  }
}

export async function installSpeechModelFromFile(): Promise<boolean> {
  const [path] = await pickFiles({ title: "Install a speech model", filters: [{ name: "Speech model archive", extensions: ["bz2"] }] });
  if (!path) return false;
  const t = toast.loading("Installing the speech model…");
  try {
    const before = new Set(useSpeech.getState().models.filter((m) => m.installed).map((m) => m.id));
    await useSpeech.getState().installModel(path);
    const added = useSpeech.getState().models.find((m) => m.installed && !before.has(m.id));
    const chosen = useSpeech.getState().models.find((m) => m.id === useSpeech.getState().model);
    if (added && !chosen?.installed) useSpeech.getState().setModel(added.id);
    toast.success(`Installed ${added?.name ?? "the speech model"}`, { id: t });
    return true;
  } catch (e) {
    toast.error("Could not install", { id: t, description: errorMessage(e) });
    return false;
  }
}

/* ---------------- Small pieces ---------------- */

/** Input level as rising bars; `level` is 0..1 (-60 to 0 dBFS). */
export function LevelMeter({ level, bars = 5, className }: { level: number; bars?: number; className?: string }) {
  return (
    <span className={cn("inline-flex h-3 shrink-0 items-end gap-[2px]", className)} aria-hidden>
      {Array.from({ length: bars }, (_, i) => (
        <span
          key={i}
          className={cn("w-[3px] rounded-[1px] transition-colors duration-75", level > (i + 1) / (bars + 1) ? "bg-success" : "bg-muted-foreground/25")}
          style={{ height: `${35 + (65 * i) / Math.max(1, bars - 1)}%` }}
        />
      ))}
    </span>
  );
}

export function DownloadProgress({ received, total, onCancel }: { received: number; total: number; onCancel?: () => void }) {
  const pct = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
  const mb = (n: number) => `${Math.round(n / 1_048_576)} MB`;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-panel-sunken" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full rounded-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
      </div>
      <span className="shrink-0 text-[11px] text-muted-foreground tabular-nums">{total > 0 ? `${mb(received)} of ${mb(total)}` : "Connecting…"}</span>
      {onCancel && (
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  );
}

/* ---------------- Listen button ---------------- */

export function ListenButton() {
  const autopilot = useAutopilot((s) => autopilotActive(s.status));
  if (autopilot) return <AutopilotListening />;
  return <ListenToggle />;
}

/** While Autopilot is on, it does the listening: Listen is off and says why. */
function AutopilotListening() {
  return (
    <Tip label="Autopilot is listening. Turn Autopilot off in the control bar to use Listen.">
      <span className="inline-flex">
        <Button variant="secondary" disabled aria-label="Autopilot is listening" className="gap-1.5 px-2 @[37rem]:px-3">
          <Radio />
          <span className="hidden @[37rem]:inline">Autopilot is listening</span>
        </Button>
      </span>
    </Tip>
  );
}

function ListenToggle() {
  const status = useSpeech((s) => s.status);
  const level = useSpeech((s) => s.level);
  const silent = useSpeech((s) => s.silent && s.status.state === "listening");
  const chosen = useSpeech((s) => s.models.find((m) => m.id === s.model));
  const [setupOpen, setSetupOpen] = React.useState(false);
  const on = isOn(status.state);
  const error = status.state === "error";

  const onClick = () => {
    if (!on && chosen && !chosen.installed) return setSetupOpen(true);
    void toggleListening();
  };

  return (
    <Popover open={setupOpen} onOpenChange={setSetupOpen}>
      <PopoverAnchor asChild>
        <span className="inline-flex">
          <Tip label={silent ? `${silentTitle(status.input)}. ${SILENT_DETAIL}` : on ? "Stop listening" : error ? (status.message ?? "Listening stopped") : "Listen for Bible references in the sermon"} shortcut="M">
            <Button
              variant="secondary"
              aria-pressed={on}
              aria-label={on ? "Stop listening" : "Listen"}
              onClick={onClick}
              className={cn(
                "gap-1.5 px-2 @[37rem]:px-3",
                on && (silent ? "bg-warning/15 text-warning hover:bg-warning/25" : "bg-success/15 text-success hover:bg-success/25"),
                error && "text-warning",
              )}
            >
              {status.state === "loading" ? <Loader2 className="animate-spin" /> : error || silent ? <AlertTriangle /> : <Mic />}
              {/* In a narrow toolbar (the scripture lists open beside it) only the icon and meter show. */}
              <span className="hidden @[37rem]:inline">{status.state === "loading" ? "Starting…" : silent ? "No sound" : status.state === "listening" ? "Listening" : "Listen"}</span>
              {status.state === "listening" && !silent && <LevelMeter level={level} />}
            </Button>
          </Tip>
        </span>
      </PopoverAnchor>
      <PopoverContent align="end" className="w-80">
        <ModelSetup
          onReady={() => {
            setSetupOpen(false);
            void toggleListening();
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

/** First use: the chosen model is not on this computer yet. */
function ModelSetup({ onReady }: { onReady: () => void }) {
  const models = useSpeech((s) => s.models);
  const model = useSpeech((s) => s.model);
  const download = useSpeech((s) => s.download);
  const m = models.find((x) => x.id === model) ?? models[0];
  if (!m) return null;
  return (
    <div className="flex flex-col gap-3 text-[12.5px]">
      <div className="flex items-center gap-2 font-semibold">
        <Mic className="size-4 text-brand" /> Listening needs a speech model
      </div>
      <p className="leading-relaxed text-muted-foreground">
        Speech is turned into text on this computer, so the {m.name} model is downloaded once ({m.downloadMb} MB). Audio and text never leave this computer.
      </p>
      {download?.id === m.id ? (
        <DownloadProgress received={download.received} total={download.total} onCancel={() => void useSpeech.getState().cancelDownload()} />
      ) : (
        <div className="flex gap-2">
          <Button size="sm" disabled={!!download} onClick={async () => (await downloadSpeechModel(m.id)) && onReady()}>
            <Download /> Download
          </Button>
          <Button size="sm" variant="ghost" onClick={async () => (await installSpeechModelFromFile()) && onReady()}>
            <Upload /> From file…
          </Button>
        </div>
      )}
      <button className="self-start text-[11.5px] text-primary hover:underline" onClick={openListeningSettings}>
        Other models and audio inputs
      </button>
    </div>
  );
}

/* ---------------- Heard list ---------------- */

interface Row {
  heard: HeardReference;
  /** Canonical text in the open Bible, or as heard. */
  label: string;
  passage?: PassageRef;
  /** "Romans 8": no verse was spoken. */
  chapterOnly: boolean;
  problem?: string;
}

function toRow(heard: HeardReference, pack: BiblePack | null): Row {
  const { ref } = heard;
  if (!ref.verses.length) {
    const book = pack?.structure.books.find((b) => b.id === ref.book.id);
    const problem = !pack ? undefined : !book ? `${ref.book.name} is not in ${pack.abbreviation}` : ref.chapter > book.verses.length ? `${ref.book.name} has ${book.verses.length} chapters` : undefined;
    return { heard, label: ref.text, chapterOnly: true, problem };
  }
  const st = validateReference(ref.text, pack);
  if (st.state === "complete") {
    const passage: PassageRef = { translation: pack!.id, book: st.book.id, chapter: st.chapter, start: st.start, end: st.end, ranges: st.ranges.length > 1 ? st.ranges : undefined };
    return { heard, label: st.canonical, passage, chapterOnly: false };
  }
  return { heard, label: ref.text, chapterOnly: false, problem: st.state === "empty" ? "Empty reference" : st.message };
}

const rowId = (r: Row) => (r.passage ? passageId(r.passage.translation, r.passage.book, r.passage.chapter, r.passage.ranges ?? [[r.passage.start, r.passage.end]]) : `heard:${r.heard.key}`);

/** The words around the reference, with the reference itself emphasised. */
function Quote({ heard }: { heard: HeardReference }) {
  const { line, ref } = heard;
  let a = Math.max(0, ref.start - 28);
  let b = Math.min(line.length, ref.end + 28);
  if (a > 0) a = line.indexOf(" ", a) + 1 || a;
  if (b < line.length) b = line.lastIndexOf(" ", b) > ref.end ? line.lastIndexOf(" ", b) : b;
  return (
    <span className="truncate text-[11.5px] text-muted-foreground italic">
      “{a > 0 && "…"}
      {line.slice(a, ref.start)}
      <span className="font-medium text-foreground not-italic">{line.slice(ref.start, ref.end)}</span>
      {line.slice(ref.end, b)}
      {b < line.length && "…"}”
    </span>
  );
}

function ago(at: number, now: number) {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 45) return "now";
  return `${Math.max(1, Math.round(s / 60))} min`;
}

type Loaded = Record<string, ScriptureSnapshot | { error: string }>;

export function HeardScriptures({ pack, header = true, onOpenChapter }: { pack: BiblePack | null; header?: boolean; onOpenChapter: (text: string) => void }) {
  const viaAutopilot = useAutopilot((s) => autopilotActive(s.status));
  const autopilotListening = useAutopilot((s) => s.status.listening?.state);
  const heard = useSpeech((s) => s.heard);
  const status = useSpeech((s) => s.status);
  const lines = useSpeech((s) => s.lines);
  const level = useSpeech((s) => s.level);
  const silent = useSpeech((s) => s.silent && s.status.state === "listening");
  const live = usePresent((s) => s.live);
  const rows = React.useMemo(() => heard.map((h) => toRow(h, pack)), [heard, pack]);
  const [loaded, setLoaded] = React.useState<Loaded>({});
  const [active, setActive] = React.useState(0);
  const [now, setNow] = React.useState(Date.now());
  const listRef = React.useRef<HTMLDivElement>(null);
  const requested = React.useRef(new Set<string>());

  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(t);
  }, []);
  React.useEffect(() => {
    requested.current = new Set();
    setLoaded({});
  }, [pack?.id]);
  // Load each passage once; the list grows while the preacher speaks.
  React.useEffect(() => {
    if (!pack) return;
    for (const r of rows) {
      if (!r.passage) continue;
      const id = rowId(r);
      if (requested.current.has(id)) continue;
      requested.current.add(id);
      loadPassage(pack, r.passage)
        .then((snap) => setLoaded((m) => ({ ...m, [id]: snap })))
        .catch((e) => setLoaded((m) => ({ ...m, [id]: { error: errorMessage(e) } })));
    }
  }, [rows, pack]);
  React.useEffect(() => setActive((i) => Math.min(i, Math.max(0, rows.length - 1))), [rows.length]);
  // Newest reference seen: clears the dot on the Heard tab.
  React.useEffect(() => useScriptureSide.setState({ seen: heard[0]?.key ?? null }), [heard]);

  const targetOf = (r: Row) => {
    const snap = loaded[rowId(r)];
    if (!snap || "error" in snap) return null;
    return targetForItem(passageItem(snap));
  };
  const goLive = (r: Row) => {
    if (r.chapterOnly && !r.problem) return onOpenChapter(`${r.heard.ref.book.name} ${r.heard.ref.chapter}:`);
    const t = targetOf(r);
    if (t) void usePresent.getState().goLive(t);
    else usePresent.getState().flash(r.problem ?? "Scripture is still loading", "error");
  };
  const focusRow = (i: number) => {
    const j = Math.max(0, Math.min(rows.length - 1, i));
    setActive(j);
    listRef.current?.querySelector<HTMLElement>(`[data-heard-ref="${j}"]`)?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent, i: number, r: Row) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      e.stopPropagation();
      focusRow(i + (e.key === "ArrowDown" ? 1 : -1));
      return;
    }
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    // Handled here so the gesture targets this passage, not the slide selected in Main View.
    e.preventDefault();
    e.stopPropagation();
    if (r.chapterOnly || e.ctrlKey || e.metaKey) return goLive(r);
    const t = targetOf(r);
    if (!t) return usePresent.getState().flash(r.problem ?? "Scripture is still loading", "error");
    void usePresent.getState().enterGesture(e.nativeEvent, "heard-scripture", t);
  };

  const liveId = live?.live?.itemId;
  const previewId = live?.preview?.itemId;
  const on = isOn(status.state) || (viaAutopilot && isOn(autopilotListening ?? "off"));
  const latest = lines[lines.length - 1];

  return (
    <div className="flex h-full min-h-0 flex-col" data-heard-scriptures>
      {header && (
        <div className="flex h-9 shrink-0 items-center gap-2 border-b border-hairline px-3">
          <Mic className={cn("size-3.5 shrink-0", on ? "text-success" : "text-muted-foreground")} />
          <span className="text-[12px] font-semibold">Heard</span>
          <span className="text-[10.5px] text-muted-foreground">
            {viaAutopilot
              ? autopilotListening === "listening"
                ? "Autopilot is listening"
                : "Autopilot is starting…"
              : status.state === "listening"
                ? "listening"
                : status.state === "loading"
                  ? "starting…"
                  : "stopped"}
          </span>
          <span className="ml-auto shrink-0 text-[10.5px] text-muted-foreground">
            {rows.length} {rows.length === 1 ? "scripture" : "scriptures"}
          </span>
        </div>
      )}
      {silent && <SilentWarning />}
      {rows.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 text-center text-[12px] text-muted-foreground">
          <BookMarked className="size-5 opacity-60" />
          {on ? "Listening for Bible references…" : "References heard while listening appear here."}
          <span className="text-[11px] opacity-80">Try saying “John three sixteen”.</span>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div ref={listRef} className="flex flex-col gap-px p-1.5" aria-label="Scriptures heard">
            {rows.map((r, i) => {
              const id = rowId(r);
              const snap = loaded[id];
              const ready = snap && !("error" in snap) ? snap : null;
              const problem = r.problem ?? (snap && "error" in snap ? snap.error : undefined);
              const itemId = ready ? passageItem(ready).id : null;
              const isLive = !!itemId && itemId === liveId;
              const isPreview = !!itemId && itemId === previewId && !isLive;
              const low = r.heard.ref.confidence === "low";
              return (
                <div
                  key={id}
                  data-heard-ref={i}
                  tabIndex={i === active ? 0 : -1}
                  draggable={!!ready}
                  onDragStart={(e) => {
                    if (!r.passage || !ready) return e.preventDefault();
                    startScriptureDrag(e, r.passage, r.label);
                  }}
                  onFocus={() => setActive(i)}
                  onClick={() => setActive(i)}
                  onDoubleClick={() => goLive(r)}
                  onKeyDown={(e) => onKeyDown(e, i, r)}
                  title={
                    problem ??
                    (r.chapterOnly
                      ? "No verse was heard. Double-click or press Enter to open the chapter."
                      : low
                        ? "Heard without a clear reference. Check it before projecting."
                        : "Double-click or press Enter twice to project · drag to the schedule")
                  }
                  className={cn(
                    "relative flex cursor-default flex-col gap-0.5 rounded-lg border-l-2 px-2.5 py-1.5 outline-none select-none",
                    isLive ? "border-live bg-live/12" : isPreview ? "border-preview bg-preview/10" : "border-transparent",
                    i === active ? "bg-panel-raised" : "hover:bg-panel-raised/60",
                    "focus-visible:ring-2 focus-visible:ring-primary/60",
                    (problem || low || r.chapterOnly) && "opacity-60",
                  )}
                >
                  <div className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate font-display text-[13px] font-semibold">{r.label}</span>
                    {r.heard.ref.inferred && !r.chapterOnly && <span className="shrink-0 text-[10px] text-muted-foreground">from context</span>}
                    {isLive && <span className="rounded bg-live px-1.5 py-px text-[9.5px] font-bold tracking-wide text-white">LIVE</span>}
                    {isPreview && <span className="rounded bg-preview px-1.5 py-px text-[9.5px] font-bold tracking-wide text-black">PREVIEW</span>}
                    {problem && <AlertTriangle className="size-3.5 shrink-0 text-warning" aria-label={problem} />}
                    <span className={cn("shrink-0 text-[10px] tabular-nums", now - r.heard.at < 45_000 ? "text-success" : "text-muted-foreground")}>{ago(r.heard.at, now)}</span>
                  </div>
                  <Quote heard={r.heard} />
                  <span className="truncate text-[11.5px] leading-snug text-muted-foreground">
                    {problem ?? (r.chapterOnly ? "Chapter only. Open it to choose a verse." : ready ? ready.verses.map((v) => v.text).join(" ") : "Loading…")}
                  </span>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
      <div className="flex h-8 shrink-0 items-center gap-2 border-t border-hairline px-3 text-[11px] text-muted-foreground">
        {silent ? <AlertTriangle className="size-3 text-warning" /> : status.state === "listening" ? <LevelMeter level={level} /> : <Mic className="size-3 opacity-60" />}
        <span className={cn("min-w-0 flex-1 truncate", latest && !latest.final && "italic")} title={latest?.text}>
          {silent ? silentTitle(status.input) : (latest?.text ?? (on ? "Waiting for speech…" : "Not listening · press Listen or M"))}
        </span>
        {(rows.length > 0 || lines.length > 0) && (
          <Button size="xs" variant="ghost" onClick={() => useSpeech.getState().clear()}>
            Clear
          </Button>
        )}
      </div>
    </div>
  );
}

/* ---------------- Control bar ---------------- */

/** Always-visible proof the microphone is on, with the latest reference heard. */
export function ListeningPill() {
  const status = useSpeech((s) => s.status);
  const level = useSpeech((s) => s.level);
  const latest = useSpeech((s) => s.heard[0]);
  const silent = useSpeech((s) => s.silent && s.status.state === "listening");

  // Warn once per session when nothing at all is arriving.
  const warned = React.useRef(0);
  React.useEffect(() => {
    if (!silent || warned.current === status.session) return;
    warned.current = status.session;
    toast.warning(silentTitle(status.input), {
      description: SILENT_DETAIL,
      duration: 12_000,
      action: { label: "Choose input", onClick: openListeningSettings },
      cancel: PRIVACY_PATH ? { label: "Privacy settings", onClick: () => void openMicrophonePrivacy() } : undefined,
    });
  }, [silent, status.session, status.input]);

  const reported = React.useRef(0);
  React.useEffect(() => {
    if (status.state !== "error" || reported.current === status.session) return;
    reported.current = status.session;
    toast.error("Listening stopped", { description: status.message ?? undefined, action: { label: "Settings", onClick: openListeningSettings } });
  }, [status]);

  if (status.state === "off") return null;
  const error = status.state === "error";
  const showHeard = () => {
    const ui = useUI.getState();
    ui.setPage("present");
    ui.setSection("scripture");
    useScriptureSide.setState({ tab: "heard" });
  };

  return (
    <div className={cn("flex h-9 items-center rounded-full border bg-panel pl-1", error || silent ? "border-warning/50" : "border-success/40")}>
      <Tip label={error ? (status.message ?? "Listening stopped") : silent ? `${silentTitle(status.input)}. ${SILENT_DETAIL}` : "Show the scriptures heard"}>
        <button className="flex h-full items-center gap-2 rounded-full px-2 text-[12px] outline-none focus-visible:ring-2 focus-visible:ring-primary/60" onClick={showHeard}>
          {status.state === "loading" ? (
            <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
          ) : error || silent ? (
            <AlertTriangle className="size-3.5 text-warning" />
          ) : (
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
              <span className="relative inline-flex size-2 rounded-full bg-success" />
            </span>
          )}
          <span className="font-medium">{status.state === "loading" ? "Starting…" : error ? "Not listening" : silent ? "No sound" : "Listening"}</span>
          {status.state === "listening" && !silent && <LevelMeter level={level} />}
          {latest && !error && !silent && <span className="hidden max-w-44 truncate text-muted-foreground min-[1440px]:inline">· {latest.ref.text}</span>}
        </button>
      </Tip>
      <Tip label={error ? "Try again" : "Stop listening"} shortcut="M">
        <Button variant="ghost" size="icon-xs" className="mr-1 rounded-full" onClick={() => void toggleListening()} aria-label={error ? "Try listening again" : "Stop listening"}>
          {error ? <RotateCcw /> : <X />}
        </Button>
      </Tip>
    </div>
  );
}
