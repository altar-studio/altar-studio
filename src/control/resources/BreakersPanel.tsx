/* Service breakers (held) and transition breakers (timed) (BRK01–BRK06). */
import * as React from "react";
import { Copy, ListPlus, MoreHorizontal, Pencil, Plus, Send, Star, Timer, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { api } from "@/lib/api";
import { itemFromResource } from "@/lib/items";
import type { BreakerData, Resource, ScheduleItem } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { breakerSlide } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { usePresent } from "@/state/present";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { addToSchedule, stageLibraryItem } from "./common";
import { KitFilter, KitHeading, useInstalledKits } from "./KitFilter";
import { ensureVideoThumb } from "./media";
import { gridColumns, useMultiSelect } from "./multiselect";
import { groupByKit, useKitFilter } from "./themeKits";

const scheduleItems = (list: Resource<BreakerData>[]) => list.map((b) => itemFromResource(b)).filter((x): x is ScheduleItem => !!x);

async function archiveBreakers(list: Resource<BreakerData>[]) {
  const ids = list.map((b) => b.id);
  await api.libraryDelete(ids);
  await useWorkspace.getState().reloadKind("breaker");
  toast.success(list.length > 1 ? `Archived ${list.length} breakers` : "Breaker archived", {
    action: {
      label: "Undo",
      onClick: () => void Promise.all(ids.map((id) => api.libraryRestore(id))).then(() => useWorkspace.getState().reloadKind("breaker")),
    },
  });
}

async function duplicateBreakers(list: Resource<BreakerData>[]) {
  for (const b of list) await api.librarySave({ ...b, id: uid(), title: `${b.title} (copy)` });
  await useWorkspace.getState().reloadKind("breaker");
}

export function BreakersPanel() {
  const breakers = useWorkspace((s) => s.breakers);
  const church = useWorkspace((s) => s.settings.church);
  const kits = useInstalledKits();
  const filter = useKitFilter((s) => s.value);
  const groups = groupByKit(Object.values(breakers).sort((a, b) => a.title.localeCompare(b.title)), kits, filter);
  const headings = filter === "all" && kits.length > 0;
  // In display order, so keyboard selection follows the groups.
  const list = groups.flatMap((g) => g.items);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const ms = useMultiSelect(
    list.map((b) => b.id),
    () => gridColumns(gridRef.current),
  );
  const [menu, setMenu] = React.useState<Resource<BreakerData>[]>([]);
  const byId = (ids: string[]) => ids.map((id) => breakers[id]).filter(Boolean) as Resource<BreakerData>[];
  const stage = (b: Resource<BreakerData>) => {
    const item = itemFromResource(b);
    if (item) stageLibraryItem({ ...item, id: `library:${b.id}` });
  };
  const n = menu.length;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 p-2">
        <div className="flex-1 text-[11.5px] text-muted-foreground">
          Held breakers stay on screen until you continue. Timed breakers bridge section changes (e.g. a 1.5 s logo).
        </div>
        <KitFilter />
        <Button size="sm" onClick={() => useUI.getState().openEditor({ kind: "breaker" })}>
          <Plus /> New breaker
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {list.length === 0 ? (
          <EmptyState icon={<Zap />} title="No breakers" description="Create a church logo screen, a welcome slide or a timed logo transition." />
        ) : (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                ref={gridRef}
                tabIndex={0}
                role="listbox"
                aria-label="Breakers"
                aria-multiselectable
                onKeyDown={(e) => {
                  if (e.key === "Insert" && ms.selected.length) {
                    e.preventDefault();
                    addToSchedule(scheduleItems(byId(ms.selected)));
                    return;
                  }
                  ms.onKeyDown(e, (id) => breakers[id] && stage(breakers[id] as Resource<BreakerData>));
                }}
                onContextMenuCapture={() => setMenu([])}
                className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-2 px-2 pb-2 outline-none"
              >
                {groups.map((g) => (
                  <React.Fragment key={g.kit?.id ?? "own"}>
                    {headings && <KitHeading kit={g.kit} count={g.items.length} />}
                    {g.items.map((b) => (
                      <BreakerCard
                        key={b.id}
                        breaker={b}
                        isLogo={church.logoBreakerId === b.id}
                        isTransition={church.transitionBreakerId === b.id}
                        selected={ms.has(b.id)}
                        onClick={(e) => {
                          if (ms.click(b.id, e)) stage(b);
                        }}
                        onContextMenu={() => setMenu(byId(ms.contextOn(b.id)))}
                      />
                    ))}
                  </React.Fragment>
                ))}
              </div>
            </ContextMenuTrigger>
            {n > 0 && (
              <ContextMenuContent className="w-60">
                {n > 1 && <ContextMenuLabel>{n} breakers selected</ContextMenuLabel>}
                <ContextMenuItem onSelect={() => addToSchedule(scheduleItems(menu))} shortcut="Insert">
                  <ListPlus /> {n > 1 ? `Add ${n} to schedule` : "Add to schedule"}
                </ContextMenuItem>
                {n === 1 && (
                  <ContextMenuItem onSelect={() => useUI.getState().openEditor({ kind: "breaker", id: menu[0].id })}>
                    <Pencil /> Edit
                  </ContextMenuItem>
                )}
                <ContextMenuItem onSelect={() => void duplicateBreakers(menu)}>
                  <Copy /> {n > 1 ? `Duplicate ${n}` : "Duplicate"}
                </ContextMenuItem>
                <ContextMenuSeparator />
                <ContextMenuItem variant="destructive" onSelect={() => void archiveBreakers(menu)}>
                  <Trash2 /> {n > 1 ? `Archive ${n} breakers` : "Archive"}
                </ContextMenuItem>
              </ContextMenuContent>
            )}
          </ContextMenu>
        )}
      </ScrollArea>
    </div>
  );
}

function BreakerCard({
  breaker,
  isLogo,
  isTransition,
  selected,
  onClick,
  onContextMenu,
}: {
  breaker: Resource<BreakerData>;
  isLogo: boolean;
  isTransition: boolean;
  selected: boolean;
  onClick: (e: React.MouseEvent) => void;
  onContextMenu: () => void;
}) {
  useWorkspace((s) => s.renderVersion);
  const slide = breakerSlide(`breaker-${breaker.id}`, breaker.title, breaker.data, useWorkspace.getState().layout());
  // A breaker with a video logo or background plays it, muted, while hovered.
  const logoAsset = useWorkspace((s) => (breaker.data.logoHash ? s.assets[breaker.data.logoHash] : undefined));
  const bg = breaker.data.background;
  const bgAsset = useWorkspace((s) => (bg?.type === "video" && bg.assetHash ? s.assets[bg.assetHash] : undefined));
  const hasVideo = slide.breaker?.logoKind === "video" || slide.background.type === "video";
  const [hover, setHover] = React.useState(false);
  React.useEffect(() => {
    ensureVideoThumb(logoAsset);
    ensureVideoThumb(bgAsset);
  }, [logoAsset, bgAsset]);
  const goLive = () =>
    void usePresent.getState().goLive({ itemId: `breaker-${breaker.id}`, title: breaker.title, kind: "breaker", sourceRevision: breaker.revision, slides: [slide], index: 0 }, { skipTransition: true });
  const setChurch = (patch: Record<string, unknown>) => {
    const ws = useWorkspace.getState();
    void ws.updateSettings({ church: { ...ws.settings.church, ...patch } });
  };
  return (
    <div
      role="option"
      aria-selected={selected}
      className={cn(
        "group flex flex-col overflow-hidden rounded-lg border-2 bg-panel-sunken select-none",
        selected ? "border-primary bg-primary/10" : "border-transparent hover:border-hairline-strong",
      )}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onDoubleClick={() => {
        const item = itemFromResource(breaker);
        if (item) addToSchedule([item]);
      }}
    >
      <div className="relative">
        <SlideView slide={slide} mode={hasVideo && hover ? "preview" : "thumb"} className="aspect-video w-full" />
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
            <DropdownMenuItem onSelect={() => void duplicateBreakers([breaker])}>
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
            <DropdownMenuItem variant="destructive" onSelect={() => void archiveBreakers([breaker])}>
              <Trash2 /> Archive
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
