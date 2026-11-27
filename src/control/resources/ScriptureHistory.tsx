/* Scripture history under The Word: every passage sent Live (from the reference field, the
 * schedule or a sermon's scripture list), newest first. Click to open it in Main View,
 * double-click to send it Live again, drag it to the schedule or add it with the button. */
import * as React from "react";
import { BookOpen, History, ListPlus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/misc";
import { Tip } from "@/components/ui/overlay";
import { confirmDialog } from "@/lib/api";
import { scriptureItem } from "@/lib/items";
import { passageItem, startScriptureDrag } from "@/lib/scriptureRefs";
import { cn } from "@/lib/utils";
import { targetForItem, usePresent } from "@/state/present";
import { useScriptureHistory, type ScriptureHistoryEntry } from "@/state/scriptureHistory";
import { addToSchedule } from "./common";

function when(at: number) {
  const d = new Date(at);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  const yesterday = new Date(today.getTime() - 86_400_000);
  if (d.toDateString() === yesterday.toDateString()) return `Yesterday ${time}`;
  return `${d.toLocaleDateString([], { day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" })} ${time}`;
}

export function ScriptureHistory() {
  const entries = useScriptureHistory((s) => s.entries);
  const loaded = useScriptureHistory((s) => s.loaded);
  const liveItemId = usePresent((s) => s.live?.live?.itemId);
  const [selected, setSelected] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");

  React.useEffect(() => void useScriptureHistory.getState().load(), []);

  const list = React.useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return entries;
    return entries.filter((e) => e.reference.toLowerCase().includes(needle) || e.snapshot.verses.some((v) => v.text.toLowerCase().includes(needle)));
  }, [entries, q]);

  const open = (e: ScriptureHistoryEntry) => {
    setSelected(e.id);
    usePresent.getState().stageItem(passageItem(e.snapshot), "library", e.reference);
  };
  const goLive = (e: ScriptureHistoryEntry) => {
    setSelected(e.id);
    const t = targetForItem(passageItem(e.snapshot));
    if (t) void usePresent.getState().goLive(t);
  };

  return (
    <div className="flex h-full min-h-0 flex-col" aria-label="Scripture history">
      <div className="flex h-9 shrink-0 items-center gap-2 border-y border-hairline bg-panel-sunken/50 px-3">
        <History className="size-3.5 shrink-0 text-brand" />
        <span className="text-[12px] font-semibold">Scripture history</span>
        <span className="text-[10.5px] text-muted-foreground">{entries.length ? `${entries.length} sent live` : "scriptures sent live"}</span>
        <div className="ml-auto flex h-6 w-40 items-center gap-1 rounded-md border border-hairline bg-panel px-1.5">
          <Search className="size-3 shrink-0 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter history"
            className="h-full min-w-0 flex-1 bg-transparent text-[11.5px] outline-none placeholder:text-muted-foreground"
            aria-label="Filter scripture history"
          />
          {q && (
            <button onClick={() => setQ("")} aria-label="Clear filter" className="text-muted-foreground hover:text-foreground">
              <X className="size-3" />
            </button>
          )}
        </div>
        <Tip label="Clear scripture history">
          <Button
            size="icon-xs"
            variant="ghost"
            disabled={!entries.length}
            aria-label="Clear scripture history"
            onClick={async () => {
              if (await confirmDialog("Clear the scripture history? Services and the library are not changed.")) void useScriptureHistory.getState().clear();
            }}
          >
            <Trash2 />
          </Button>
        </Tip>
      </div>
      {list.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-4 py-4 text-center text-[12px] text-muted-foreground">
          <BookOpen className="size-5 opacity-60" />
          {!loaded ? "Loading…" : q ? "No scriptures match." : "Scriptures you send Live appear here, ready to show again."}
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-px p-1.5" role="listbox" aria-label="Scriptures sent live">
            {list.map((e) => {
              const isLive = liveItemId === passageItem(e.snapshot).id;
              const s = e.snapshot;
              return (
                <div
                  key={e.id}
                  role="option"
                  aria-selected={selected === e.id}
                  tabIndex={0}
                  draggable
                  onDragStart={(ev) => startScriptureDrag(ev, { translation: s.translation, book: s.book, chapter: s.chapter, start: s.start, end: s.end, ranges: s.ranges }, e.reference)}
                  onClick={() => open(e)}
                  onDoubleClick={() => goLive(e)}
                  onKeyDown={(ev) => {
                    if (ev.key !== "Enter") return;
                    ev.preventDefault();
                    ev.stopPropagation();
                    if (ev.ctrlKey || ev.metaKey) goLive(e);
                    else open(e);
                  }}
                  title="Click to open in Main View · double-click to send Live · drag to the schedule"
                  className={cn(
                    "group flex cursor-default items-start gap-2 rounded-lg border-l-2 px-2.5 py-1.5 outline-none select-none focus-visible:ring-2 focus-visible:ring-primary/60",
                    isLive ? "border-live bg-live/10" : "border-transparent",
                    selected === e.id ? "bg-panel-raised" : "hover:bg-panel-raised/60",
                  )}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 truncate font-display text-[13px] font-semibold">{e.reference}</span>
                      {isLive && <span className="rounded bg-live px-1.5 py-px text-[9.5px] font-bold tracking-wide text-white">LIVE</span>}
                      {e.count > 1 && <span className="shrink-0 rounded bg-panel-raised px-1 text-[10px] text-muted-foreground">×{e.count}</span>}
                      <span className="ml-auto shrink-0 font-mono text-[10.5px] text-muted-foreground">{when(e.at)}</span>
                    </div>
                    <span className="line-clamp-2 text-[11.5px] leading-snug text-muted-foreground">{s.verses.map((v) => v.text).join(" ")}</span>
                  </div>
                  <div className="flex shrink-0 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100">
                    <Tip label="Add to schedule">
                      <Button size="icon-xs" variant="ghost" aria-label="Add to schedule" onClick={(ev) => (ev.stopPropagation(), addToSchedule([scriptureItem(s)]))}>
                        <ListPlus />
                      </Button>
                    </Tip>
                    <Tip label="Remove from history">
                      <Button size="icon-xs" variant="ghost" aria-label="Remove from history" onClick={(ev) => (ev.stopPropagation(), void useScriptureHistory.getState().remove(e.id))}>
                        <X />
                      </Button>
                    </Tip>
                  </div>
                </div>
              );
            })}
          </div>
        </ScrollArea>
      )}
    </div>
  );
}
