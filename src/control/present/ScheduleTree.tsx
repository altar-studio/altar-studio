/* Schedule tree: standalone items and one level of named groups, drag-and-drop and keyboard
 * reordering, expand/collapse, staging on click (SCH01–SCH06, FR09, FR10). */
import * as React from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  BookOpen,
  ChevronRight,
  CopyPlus,
  FolderPlus,
  GripVertical,
  HandHeart,
  Image as ImageIcon,
  ListTree,
  Mic2,
  Music,
  Pencil,
  Plus,
  Presentation,
  RefreshCw,
  ScrollText,
  Sparkles,
  StickyNote,
  Timer,
  Trash2,
  Ungroup,
  Video,
  Volume2,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { Tip } from "@/components/ui/overlay";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { api, errorMessage } from "@/lib/api";
import { KIND_LABEL, findNode, newGroup, noteItem } from "@/lib/items";
import type { FxType, ItemKind, ScheduleGroup, ScheduleItem, ScheduleNode } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FX_OPTIONS } from "@/render/fx";
import { useWorkspace } from "@/state/workspace";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { PanelShell } from "./PresentPage";
import { PreflightButton } from "./Preflight";

export const KIND_ICON: Record<ItemKind, React.ComponentType<{ className?: string }>> = {
  song: Music,
  hymn: Music,
  scripture: BookOpen,
  prayer: HandHeart,
  sermon: Mic2,
  slides: Presentation,
  media: ImageIcon,
  feed: Video,
  breaker: Zap,
  note: StickyNote,
  audio: Volume2,
  deck: Presentation,
};

interface FlatRow {
  id: string;
  depth: 0 | 1;
  node: ScheduleNode;
  parentId: string | null;
}

function flatten(items: ScheduleNode[]): FlatRow[] {
  const rows: FlatRow[] = [];
  for (const n of items) {
    rows.push({ id: n.id, depth: 0, node: n, parentId: null });
    if (n.type === "group" && !n.collapsed) n.children.forEach((c) => rows.push({ id: c.id, depth: 1, node: c, parentId: n.id }));
  }
  return rows;
}

export function ScheduleTree() {
  const current = useService((s) => s.current);
  const selectedNodeId = useService((s) => s.selectedNodeId);
  const section = useUI((s) => s.section);
  const live = usePresent((s) => s.live);
  const stagedNodeId = usePresent((s) => s.staged?.nodeId);
  const [multi, setMulti] = React.useState<Set<string>>(new Set());
  const [renaming, setRenaming] = React.useState<string | null>(null);
  const listRef = React.useRef<HTMLDivElement>(null);

  const rows = React.useMemo(() => flatten(current?.data.items ?? []), [current?.data.items]);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  // Focus the tree when the Schedule section becomes active (Tab cycling).
  React.useEffect(() => {
    if (section === "schedule") listRef.current?.querySelector<HTMLElement>("[data-row-selected=true],[data-row]")?.focus();
  }, [section]);

  const select = (id: string, e?: React.MouseEvent) => {
    if (e && (e.ctrlKey || e.metaKey)) {
      setMulti((m) => {
        const n = new Set(m);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      });
      return;
    }
    setMulti(new Set());
    useService.getState().select(id);
    usePresent.getState().stageNode(id);
  };

  const onDragEnd = (e: DragEndEvent) => {
    const { active, over, delta } = e;
    if (!over || active.id === over.id || !current) return;
    const from = rows.findIndex((r) => r.id === active.id);
    const to = rows.findIndex((r) => r.id === over.id);
    if (from < 0 || to < 0) return;
    const moved = arrayMove(rows, from, to);
    const idx = moved.findIndex((r) => r.id === active.id);
    const row = moved[idx];
    const prev = moved[idx - 1];
    const outdent = delta.x < -40;
    placeAfter(row, prev, outdent, moved);
  };

  const placeAfter = (row: FlatRow, prev: FlatRow | undefined, outdent: boolean, moved: FlatRow[]) => {
    useService.getState().mutate((d) => {
      const f = findNode(d.items, row.id);
      if (!f) return;
      const node = f.node;
      (f.parent ? f.parent.children : d.items).splice(f.index, 1);
      const insertTop = (afterId: string | null) => {
        const i = afterId ? d.items.findIndex((n) => n.id === afterId) + 1 : 0;
        d.items.splice(i, 0, node);
      };
      if (!prev) return insertTop(null);
      if (node.type === "group") {
        // Groups stay at top level: place after the top-level ancestor of prev.
        const anchor = prev.depth === 1 ? prev.parentId : prev.id;
        return insertTop(anchor);
      }
      if (prev.node.type === "group" && !prev.node.collapsed && !outdent) {
        const g = d.items.find((n) => n.id === prev.id) as ScheduleGroup;
        g.children.splice(0, 0, node as ScheduleItem);
        return;
      }
      if (prev.depth === 1 && !outdent) {
        const g = d.items.find((n) => n.id === prev.parentId) as ScheduleGroup;
        const i = g.children.findIndex((c) => c.id === prev.id);
        g.children.splice(i + 1, 0, node as ScheduleItem);
        return;
      }
      // Next row decides: if dropped between a group's children keep it inside.
      const next = moved[moved.findIndex((r) => r.id === row.id) + 1];
      if (!outdent && next && next.depth === 1 && prev.depth === 1) return;
      insertTop(prev.depth === 1 ? prev.parentId : prev.id);
    });
    usePresent.getState().restageCurrent();
  };

  // Keyboard traversal of the tree; arrows never issue live commands (SCH06).
  const onKeyDown = (e: React.KeyboardEvent, row: FlatRow) => {
    const i = rows.findIndex((r) => r.id === row.id);
    const focusRow = (j: number) => {
      const r = rows[j];
      if (!r) return;
      select(r.id);
      requestAnimationFrame(() => listRef.current?.querySelector<HTMLElement>(`[data-row="${r.id}"]`)?.focus());
    };
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (e.altKey) return moveBy(row, 1);
      focusRow(i + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (e.altKey) return moveBy(row, -1);
      focusRow(i - 1);
    } else if (e.key === "ArrowRight" && row.node.type === "group" && row.node.collapsed) {
      e.preventDefault();
      useService.getState().updateGroup(row.id, { collapsed: false });
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      if (row.node.type === "group" && !row.node.collapsed) useService.getState().updateGroup(row.id, { collapsed: true });
      else if (row.parentId) focusRow(rows.findIndex((r) => r.id === row.parentId));
    } else if (e.key === "Delete") {
      e.preventDefault();
      useService.getState().removeNode(row.id);
    } else if (e.key === "F2" && row.node.type === "group") {
      e.preventDefault();
      setRenaming(row.id);
    }
  };

  // Alt+Arrow keyboard reordering.
  const moveBy = (row: FlatRow, dir: 1 | -1) => {
    useService.getState().mutate((d) => {
      const f = findNode(d.items, row.id);
      if (!f) return;
      const list: ScheduleNode[] = f.parent ? f.parent.children : d.items;
      const j = f.index + dir;
      if (j < 0 || j >= list.length) return;
      [list[f.index], list[j]] = [list[j], list[f.index]];
    });
  };

  const liveItemId = live?.live?.itemId;
  const previewItemId = live?.preview?.itemId;

  return (
    <PanelShell
      title="Schedule"
      icon={<ListTree />}
      focusId="schedule"
      active={section === "schedule"}
      actions={
        <>
          <PreflightButton />
          {multi.size > 1 && (
            <Tip label="Group selected items">
              <Button
                variant="ghost"
                size="icon-xs"
                onClick={() => {
                  useService.getState().groupNodes([...multi], "New group");
                  setMulti(new Set());
                }}
              >
                <FolderPlus />
              </Button>
            </Tip>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-xs" aria-label="Add to schedule" disabled={!current}>
                <Plus />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => useService.getState().addNodes([newGroup("New group")])}>
                <FolderPlus /> New group
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => useService.getState().addNodes([noteItem("")])}>
                <StickyNote /> Private note
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => useUI.getState().setImportDocOpen(true)}>
                <ScrollText /> Import service document…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    >
      {!current ? (
        <EmptyState
          icon={<ListTree />}
          title="No service open"
          description="Create or open a service to build its schedule."
          action={
            <Button size="sm" onClick={() => useUI.getState().setPage("services")}>
              Open services
            </Button>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ListTree />}
          title="Empty schedule"
          description="Add songs, scripture, prayers, media and breakers from the resources below — double-click or use Add to schedule."
        />
      ) : (
        <ScrollArea className="h-full">
          <div ref={listRef} className="flex flex-col gap-px p-1.5" role="tree" aria-label="Service schedule" data-gesture-context="schedule">
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={rows.map((r) => r.id)} strategy={verticalListSortingStrategy}>
                {rows.map((row) => (
                  <Row
                    key={row.id}
                    row={row}
                    selected={selectedNodeId === row.id}
                    staged={stagedNodeId === row.id}
                    multi={multi.has(row.id)}
                    liveItemId={liveItemId}
                    previewItemId={previewItemId}
                    renaming={renaming === row.id}
                    onRenameDone={() => setRenaming(null)}
                    onSelect={select}
                    onKeyDown={onKeyDown}
                    onRename={() => setRenaming(row.id)}
                  />
                ))}
              </SortableContext>
            </DndContext>
          </div>
        </ScrollArea>
      )}
    </PanelShell>
  );
}

function Row({
  row,
  selected,
  staged,
  multi,
  liveItemId,
  previewItemId,
  renaming,
  onRenameDone,
  onSelect,
  onKeyDown,
  onRename,
}: {
  row: FlatRow;
  selected: boolean;
  staged: boolean;
  multi: boolean;
  liveItemId?: string;
  previewItemId?: string;
  renaming: boolean;
  onRenameDone: () => void;
  onSelect: (id: string, e?: React.MouseEvent) => void;
  onKeyDown: (e: React.KeyboardEvent, row: FlatRow) => void;
  onRename: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: row.id });
  const style = { transform: CSS.Translate.toString(transform), transition };
  const n = row.node;
  const isGroup = n.type === "group";
  const childLive = isGroup && (n as ScheduleGroup).children.some((c) => c.id === liveItemId);
  const isLive = !isGroup && n.id === liveItemId;
  const isPreview = !isGroup && n.id === previewItemId;
  const Icon = isGroup ? ListTree : KIND_ICON[(n as ScheduleItem).kind];
  const item = !isGroup ? (n as ScheduleItem) : null;
  const transitionOn = isGroup ? (n as ScheduleGroup).transition?.enabled : item?.transition?.enabled;

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={setNodeRef}
          style={style}
          data-row={row.id}
          data-row-selected={selected}
          role="treeitem"
          aria-selected={selected}
          aria-expanded={isGroup ? !(n as ScheduleGroup).collapsed : undefined}
          aria-level={row.depth + 1}
          tabIndex={selected ? 0 : -1}
          onClick={(e) => onSelect(row.id, e)}
          onDoubleClick={() => item && useUI.getState().openEditor({ kind: "scheduleItem", itemId: item.id })}
          onKeyDown={(e) => onKeyDown(e, row)}
          className={cn(
            "group relative flex h-9 cursor-default items-center gap-1.5 rounded-lg pr-1.5 outline-none select-none",
            row.depth === 1 ? "ml-4 pl-1" : "pl-0.5",
            isGroup && "mt-1 first:mt-0",
            selected ? "bg-primary/18 text-foreground" : multi ? "bg-primary/10" : "hover:bg-panel-raised",
            staged && !selected && "bg-panel-raised",
            "focus-visible:ring-2 focus-visible:ring-primary/60",
            isDragging && "z-10 opacity-70 shadow-lg",
          )}
        >
          {row.depth === 1 && <span className="absolute top-0 bottom-0 -left-2 w-px bg-hairline-strong" aria-hidden />}
          <span {...attributes} {...listeners} className="flex h-full w-4 cursor-grab items-center justify-center text-muted-foreground/40 opacity-0 group-hover:opacity-100" aria-label="Drag to reorder" tabIndex={-1}>
            <GripVertical className="size-3.5" />
          </span>
          {isGroup ? (
            <button
              className="flex size-5 items-center justify-center rounded text-muted-foreground hover:bg-accent"
              onClick={(e) => {
                e.stopPropagation(); // disclosure never stages the group (SCH02)
                useService.getState().updateGroup(row.id, { collapsed: !(n as ScheduleGroup).collapsed });
              }}
              aria-label={(n as ScheduleGroup).collapsed ? "Expand group" : "Collapse group"}
              tabIndex={-1}
            >
              <ChevronRight className={cn("size-3.5 transition-transform", !(n as ScheduleGroup).collapsed && "rotate-90")} />
            </button>
          ) : null}
          <span
            className={cn(
              "flex size-6 shrink-0 items-center justify-center rounded-md",
              isGroup ? "bg-primary/15 text-[#8fadff]" : "bg-panel-sunken text-muted-foreground",
            )}
          >
            <Icon className="size-3.5" />
          </span>
          {renaming ? (
            <Input
              autoFocus
              defaultValue={isGroup ? (n as ScheduleGroup).name : n.title}
              className="h-6 text-xs"
              onClick={(e) => e.stopPropagation()}
              onBlur={(e) => {
                const v = e.target.value.trim();
                if (v) {
                  if (isGroup) useService.getState().updateGroup(row.id, { name: v });
                  else useService.getState().updateItem(row.id, { title: v });
                }
                onRenameDone();
              }}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Enter") (e.target as HTMLInputElement).blur();
                if (e.key === "Escape") onRenameDone();
              }}
            />
          ) : (
            <div className="flex min-w-0 flex-1 flex-col leading-tight">
              <span className={cn("truncate text-[12.5px]", isGroup ? "font-semibold tracking-wide uppercase" : "font-medium")}>
                {isGroup ? (n as ScheduleGroup).name : n.title}
              </span>
              {item && item.kind !== "note" && (
                <span className="truncate text-[10.5px] text-muted-foreground">
                  {KIND_LABEL[item.kind]}
                  {item.layout && item.layout.mode !== "full" ? ` · ${item.layout.mode === "split" ? "Split camera" : "Camera"}` : ""}
                  {item.durationSec ? ` · ${Math.round(item.durationSec / 60)} min` : ""}
                </span>
              )}
              {item?.kind === "note" && <span className="truncate text-[10.5px] text-warning/80 italic">{item.notes || "Private note — never projected"}</span>}
              {isGroup && (
                <span className="text-[10.5px] text-muted-foreground">{(n as ScheduleGroup).children.length} items</span>
              )}
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1">
            {transitionOn && <Timer className="size-3.5 text-[#8fadff]" aria-label="Timed transition" />}
            <Readiness node={n} />
            {isPreview && <Badge variant="preview">Prev</Badge>}
            {(isLive || childLive) && <Badge variant="live">Live</Badge>}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent>
        {item && (
          <ContextMenuItem onSelect={() => useUI.getState().openEditor({ kind: "scheduleItem", itemId: item.id })}>
            <Pencil /> Edit item…
          </ContextMenuItem>
        )}
        <ContextMenuItem onSelect={onRename} shortcut="F2">
          <Pencil /> Rename
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => useService.getState().duplicateNodeById(row.id)}>
          <CopyPlus /> Duplicate
        </ContextMenuItem>
        {item?.sourceId && (
          <ContextMenuItem onSelect={() => void updateFromLibrary(item)}>
            <RefreshCw /> Update from library…
          </ContextMenuItem>
        )}
        {isGroup ? (
          <ContextMenuItem onSelect={() => useService.getState().ungroup(row.id)}>
            <Ungroup /> Ungroup
          </ContextMenuItem>
        ) : (
          row.depth === 0 && (
            <ContextMenuItem onSelect={() => useService.getState().groupNodes([row.id], "New group")}>
              <FolderPlus /> Put in new group
            </ContextMenuItem>
          )
        )}
        <ContextMenuItem
          onSelect={() => {
            const t = isGroup ? (n as ScheduleGroup).transition : item?.transition;
            const next = { enabled: !t?.enabled, breakerId: t?.breakerId, durationMs: t?.durationMs };
            if (isGroup) useService.getState().updateGroup(row.id, { transition: next });
            else useService.getState().updateItem(row.id, { transition: next });
          }}
        >
          <Timer /> {transitionOn ? "Remove timed transition" : "Add timed transition"}
        </ContextMenuItem>
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <Sparkles /> Transition effect
          </ContextMenuSubTrigger>
          <ContextMenuSubContent>
            {[{ value: "__default", label: isGroup ? "App default" : "Group / app default" }, ...FX_OPTIONS].map((o) => {
              const cur = isGroup ? (n as ScheduleGroup).fx : item?.fx;
              const selected = o.value === "__default" ? !cur : cur?.type === o.value;
              return (
                <ContextMenuItem
                  key={o.value}
                  onSelect={() => {
                    const ms = useWorkspace.getState().settings.itemTransition?.durationMs ?? 500;
                    const fx = o.value === "__default" ? undefined : { type: o.value as FxType, durationMs: cur?.durationMs ?? ms, betweenSlides: cur?.betweenSlides };
                    if (isGroup) useService.getState().updateGroup(row.id, { fx });
                    else useService.getState().updateItem(row.id, { fx });
                  }}
                >
                  <span className="w-3.5">{selected ? "✓" : ""}</span> {o.label}
                </ContextMenuItem>
              );
            })}
          </ContextMenuSubContent>
        </ContextMenuSub>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={() => useService.getState().removeNode(row.id)} shortcut="Del">
          <Trash2 /> Remove
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function Readiness({ node }: { node: ScheduleNode }) {
  const staged = usePresent((s) => s.staged);
  const entry = staged?.entries.find((e) => e.item.id === node.id);
  if (!entry) return null;
  const notReady = entry.slides.filter((s) => !s.ready).length;
  const warn = entry.slides.reduce((n, s) => n + s.warnings.length, 0);
  if (!notReady && !warn) return null;
  return (
    <Tip label={notReady ? `${notReady} slide(s) not ready` : `${warn} warning(s)`}>
      <AlertTriangle className={cn("size-3.5", notReady ? "text-destructive" : "text-warning")} />
    </Tip>
  );
}

/** Explicit "update from library" with a summary of changes (FR11). */
async function updateFromLibrary(item: ScheduleItem) {
  try {
    const r = await api.libraryGet(item.sourceId!);
    if (r.revision === item.sourceRevision) {
      toast.info("Already up to date", { description: `${item.title} matches library revision ${r.revision}.` });
      return;
    }
    const { itemFromResource } = await import("@/lib/items");
    const fresh = itemFromResource(r);
    if (!fresh) return;
    const before = JSON.stringify(item.snapshot);
    const after = JSON.stringify(fresh.snapshot);
    const ok = window.confirm(
      `Update “${item.title}” from library?\n\nService snapshot: revision ${item.sourceRevision}\nLibrary: revision ${r.revision}\nContent size ${before.length} → ${after.length} characters.\n\nLive output is not changed until you send it live again.`,
    );
    if (!ok) return;
    useService.getState().updateItem(item.id, { snapshot: fresh.snapshot, sourceRevision: r.revision, title: r.title });
    usePresent.getState().restageCurrent();
    toast.success("Updated from library");
  } catch (e) {
    toast.error("Could not update", { description: errorMessage(e) });
  }
}

