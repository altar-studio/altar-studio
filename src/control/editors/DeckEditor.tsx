/* Imported PowerPoint deck: slide grid, hidden-slide inclusion, fidelity report (PPT01, PPT05). */
import * as React from "react";
import { AlertTriangle, EyeOff, Film, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Checkbox, ScrollArea } from "@/components/ui/misc";
import { api, errorMessage } from "@/lib/api";
import type { DeckData, Resource, ScheduleItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { buildItemSlides } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { notifyLibraryChanged } from "../resources/SongsPanel";
import { EditorShell } from "./shared";

export function DeckEditor({ id, onClose }: { id: string; onClose: () => void }) {
  const [deck, setDeck] = React.useState<Resource<DeckData> | null>(null);
  const lc = useWorkspace((s) => s.layout)();
  React.useEffect(() => {
    api.libraryGet<DeckData>(id).then(setDeck).catch((e) => toast.error(errorMessage(e)));
  }, [id]);
  const allSlides = React.useMemo(() => {
    if (!deck) return [];
    const all: DeckData = { ...deck.data, slides: deck.data.slides.map((s) => ({ ...s, include: true })) };
    const item: ScheduleItem = { type: "item", id: "deck-preview", kind: "deck", title: deck.title, snapshot: all };
    return buildItemSlides(item, lc);
  }, [deck, lc]);
  if (!deck) return null;
  const d = deck.data;
  const animated = d.slides.filter((s) => s.hasAnimation || s.hasTransition).length;

  const save = async () => {
    try {
      await api.librarySave({ ...deck, subtitle: `${d.slides.filter((s) => s.include).length} slides · PowerPoint` }, deck.revision);
      notifyLibraryChanged();
      toast.success("Deck updated");
      onClose();
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  return (
    <EditorShell
      open
      onClose={onClose}
      title={`PowerPoint: ${deck.title}`}
      subtitle={`${d.filename} · ${d.slides.length} slides · ${Math.round(d.width)}×${Math.round(d.height)} · source file kept unchanged`}
      footer={
        <>
          <span className="mr-auto text-xs text-muted-foreground">{d.slides.filter((s) => s.include).length} slides included</span>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => void save()}>Save</Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[1fr_340px]">
        <ScrollArea className="bg-panel-sunken/40">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3 p-4">
            {d.slides.map((s, i) => (
              <label key={s.index} className={cn("flex cursor-pointer flex-col overflow-hidden rounded-md border-2", s.include ? "border-transparent" : "border-dashed border-hairline-strong opacity-50")}>
                {allSlides[i] && <SlideView slide={allSlides[i]} className="aspect-video w-full" />}
                <div className="flex items-center gap-1.5 px-2 py-1 text-[11px]">
                  <Checkbox
                    checked={s.include}
                    onCheckedChange={(v) => setDeck({ ...deck, data: { ...d, slides: d.slides.map((x) => (x.index === s.index ? { ...x, include: v === true } : x)) } })}
                  />
                  <span className="font-mono">{s.index}</span>
                  {s.hidden && (
                    <Badge variant="secondary" className="gap-0.5">
                      <EyeOff /> Hidden
                    </Badge>
                  )}
                  {(s.hasAnimation || s.hasTransition) && (
                    <Badge variant="warning" className="gap-0.5">
                      <Sparkles /> Animated
                    </Badge>
                  )}
                  {s.media.length > 0 && (
                    <Badge variant="outline" className="gap-0.5">
                      <Film /> {s.media.length}
                    </Badge>
                  )}
                </div>
              </label>
            ))}
          </div>
        </ScrollArea>
        <ScrollArea className="border-l border-hairline">
          <div className="flex flex-col gap-4 p-4 text-[12.5px]">
            <div className="rounded-lg border border-warning/30 bg-warning/5 p-3">
              <div className="flex items-center gap-1.5 font-semibold text-warning">
                <AlertTriangle className="size-4" /> Static playback in this build
              </div>
              <p className="mt-1 text-muted-foreground">
                Slides are rebuilt from the deck’s text, pictures and backgrounds. Animated builds, transitions and embedded video play once the bundled presentation engine is installed; until then {animated} animated slide{animated === 1 ? "" : "s"} show their final state. Nothing is replaced silently: this report lists every affected slide.
              </p>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Fonts used</div>
              <div className="flex flex-wrap gap-1">{d.fonts.length ? d.fonts.map((f) => <Badge key={f} variant="secondary" className="normal-case">{f}</Badge>) : <span className="text-muted-foreground">Theme fonts only</span>}</div>
            </div>
            <div>
              <div className="mb-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Import report</div>
              {d.warnings.length === 0 ? (
                <span className="text-muted-foreground">No issues found.</span>
              ) : (
                <ul className="flex flex-col gap-1">
                  {d.warnings.map((w, i) => (
                    <li key={i} className="flex gap-1.5">
                      <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                      {w}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </ScrollArea>
      </div>
    </EditorShell>
  );
}
