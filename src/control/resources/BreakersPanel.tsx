/* Service breakers (held) and transition breakers (timed) (BRK01–BRK06). */
import { Copy, ListPlus, MoreHorizontal, Pencil, Plus, Send, Star, Timer, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { itemFromResource } from "@/lib/items";
import type { BreakerData, Resource } from "@/lib/types";
import { uid } from "@/lib/utils";
import { breakerSlide } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { usePresent } from "@/state/present";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { addToSchedule, stageLibraryItem } from "./common";

export function BreakersPanel() {
  const breakers = useWorkspace((s) => s.breakers);
  const church = useWorkspace((s) => s.settings.church);
  const list = Object.values(breakers).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 p-2">
        <div className="flex-1 text-[11.5px] text-muted-foreground">
          Held breakers stay on screen until you continue. Timed breakers bridge section changes (e.g. a 1.5 s logo).
        </div>
        <Button size="sm" onClick={() => useUI.getState().openEditor({ kind: "breaker" })}>
          <Plus /> New breaker
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {list.length === 0 ? (
          <EmptyState icon={<Zap />} title="No breakers" description="Create a church logo screen, a welcome slide or a timed logo transition." />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2 px-2 pb-2">
            {list.map((b) => (
              <BreakerCard key={b.id} breaker={b} isLogo={church.logoBreakerId === b.id} isTransition={church.transitionBreakerId === b.id} />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

function BreakerCard({ breaker, isLogo, isTransition }: { breaker: Resource<BreakerData>; isLogo: boolean; isTransition: boolean }) {
  useWorkspace((s) => s.renderVersion);
  const slide = breakerSlide(`breaker-${breaker.id}`, breaker.title, breaker.data, useWorkspace.getState().layout());
  const goLive = () =>
    void usePresent.getState().goLive({ itemId: `breaker-${breaker.id}`, title: breaker.title, kind: "breaker", sourceRevision: breaker.revision, slides: [slide], index: 0 }, { skipTransition: true });
  const setChurch = (patch: Record<string, unknown>) => {
    const ws = useWorkspace.getState();
    void ws.updateSettings({ church: { ...ws.settings.church, ...patch } });
  };
  return (
    <div
      className="group flex flex-col overflow-hidden rounded-lg border-2 border-transparent bg-panel-sunken hover:border-hairline-strong"
      onClick={() => {
        const item = itemFromResource(breaker);
        if (item) stageLibraryItem({ ...item, id: `library:${breaker.id}` });
      }}
      onDoubleClick={() => {
        const item = itemFromResource(breaker);
        if (item) addToSchedule([item]);
      }}
    >
      <div className="relative">
        <SlideView slide={slide} className="aspect-video w-full" />
        <div className="absolute top-1.5 left-1.5 flex gap-1">
          {breaker.data.mode === "timed" ? (
            <Badge className="gap-1">
              <Timer /> {(breaker.data.durationMs / 1000).toFixed(1)} s
            </Badge>
          ) : (
            <Badge variant="secondary">Held</Badge>
          )}
          {isLogo && <Badge variant="default">Ctrl+L</Badge>}
          {isTransition && <Badge variant="default">Default transition</Badge>}
        </div>
        {!slide.ready && <Badge variant="destructive" className="absolute right-1.5 bottom-1.5">{slide.notReadyReason}</Badge>}
      </div>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <span className="min-w-0 flex-1 truncate text-[12px] font-medium">{breaker.title}</span>
        <Button size="xs" variant="live" onClick={(e) => (e.stopPropagation(), goLive())} disabled={!slide.ready}>
          <Send /> Live
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" onClick={(e) => e.stopPropagation()} aria-label="Breaker actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuItem
              onSelect={() => {
                const item = itemFromResource(breaker);
                if (item) addToSchedule([item]);
              }}
            >
              <ListPlus /> Add to schedule
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "breaker", id: breaker.id })}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={async () => {
                await api.librarySave({ ...breaker, id: uid(), title: `${breaker.title} (copy)` });
                await useWorkspace.getState().reloadKind("breaker");
              }}
            >
              <Copy /> Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                setChurch({ logoBreakerId: breaker.id });
                toast.success("Ctrl+L now shows this breaker");
              }}
            >
              <Star /> Use as logo (Ctrl+L)
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() => {
                setChurch({ transitionBreakerId: breaker.id, transitionMs: breaker.data.mode === "timed" ? breaker.data.durationMs : 1500 });
                toast.success("Default transition template set");
              }}
            >
              <Timer /> Use as default transition
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={async () => {
                await api.libraryDelete([breaker.id]);
                await useWorkspace.getState().reloadKind("breaker");
              }}
            >
              <Trash2 /> Archive
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
