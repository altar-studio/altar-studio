/* The verses of a scripture range that is Live, listed beside Main View. It shows only while a
 * range of more than one verse is Live. Staging never applies here: one click, or one Enter on a
 * verse, sends that verse Live straight away. */
import * as React from "react";
import { BookOpen } from "lucide-react";
import { ScrollArea } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import type { LiveTarget, RenderSlide } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { usePresent } from "@/state/present";
import { useWorkspace } from "@/state/workspace";

/** The live scripture range, or null when what is Live is not a range of verses. */
function useLiveRange(): LiveTarget | null {
  const enabled = useWorkspace((s) => s.settings.scriptureRangeStaging !== false);
  const live = usePresent((s) => s.live?.live ?? null);
  return enabled && live?.kind === "scripture" && live.slides.length > 1 ? live : null;
}

/** A slide's verse text without the reference in front of it ("John 3:16 — For God…"). */
function verseText(s: RenderSlide) {
  const at = s.plain.indexOf(" — ");
  return at >= 0 ? s.plain.slice(at + 3) : s.plain;
}

export function LiveScriptureRail() {
  const live = useLiveRange();
  const listRef = React.useRef<HTMLDivElement>(null);

  // Keep the live verse in view as Live steps through the range.
  React.useEffect(() => {
    if (!live) return;
    listRef.current?.querySelector(`[data-verse="${live.index}"]`)?.scrollIntoView({ block: "nearest" });
  }, [live?.itemId, live?.index]);

  if (!live) return null;

  const go = (index: number) => {
    void api.liveGoto(uid(), live.itemId, index).catch((e) => usePresent.getState().flash(errorMessage(e), "error"));
  };

  // Arrow keys move between verses; Enter (a button's own activation) sends the focused one Live.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("[data-verse]") ?? []);
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    const from = at >= 0 ? at : live.index;
    const next = rows[Math.max(0, Math.min(rows.length - 1, from + (e.key === "ArrowDown" ? 1 : -1)))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };

  return (
    <section
      className="flex h-full w-56 shrink-0 flex-col overflow-hidden rounded-xl border border-live/40 bg-panel"
      aria-label={`Live scripture: ${live.title}`}
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-hairline px-3">
        <BookOpen className="size-3.5 shrink-0 text-live" />
        <h2 className="min-w-0 flex-1 truncate font-display text-[12.5px] font-semibold" title={live.title}>
          {live.title}
        </h2>
        <span className="shrink-0 font-mono text-[10.5px] text-muted-foreground">
          {live.index + 1}/{live.slides.length}
        </span>
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div ref={listRef} onKeyDown={onKeyDown} className="flex flex-col gap-1 p-1.5">
          {live.slides.map((s, i) => {
            const on = i === live.index;
            return (
              <button
                key={s.id}
                type="button"
                data-verse={i}
                onClick={() => go(i)}
                aria-current={on ? "true" : undefined}
                aria-label={`Send ${s.label} Live`}
                className={cn(
                  "flex flex-col gap-0.5 rounded-lg border-2 px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  on ? "border-live bg-live/10" : "border-transparent bg-panel-sunken hover:border-hairline-strong",
                )}
              >
                <span className="flex items-center gap-1.5">
                  <span className={cn("font-mono text-[11px] font-semibold", on ? "text-live" : "text-muted-foreground")}>{s.label}</span>
                  {on && <span className="ml-auto rounded bg-live px-1 py-px text-[9px] font-bold tracking-wider text-white uppercase">Live</span>}
                </span>
                <span className="line-clamp-4 text-[12px] leading-snug">{verseText(s)}</span>
              </button>
            );
          })}
        </div>
      </ScrollArea>
    </section>
  );
}
