/* Songs and hymns library (FR01–FR04). */
import * as React from "react";
import { Copy, FileUp, ListPlus, MoreHorizontal, Music, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, ScrollArea } from "@/components/ui/misc";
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
import { Tip } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import { itemFromResource } from "@/lib/items";
import type { Resource, ScheduleItem, SongData } from "@/lib/types";
import { uid } from "@/lib/utils";
import { useUI } from "@/state/ui";
import { addToSchedule, ListRow, SearchBox, stageLibraryItem, useDebounced } from "./common";
import { useMultiSelect } from "./multiselect";
import { SongImportDialog } from "../editors/SongImportDialog";

/** `enabled: false` skips the query (and returns no items), for a list a panel does not show. */
export function useLibraryList<T>(kind: Resource["kind"], query: string, refreshKey: number, withData = false, enabled = true) {
  const [items, setItems] = React.useState<Resource<T>[]>([]);
  const [loading, setLoading] = React.useState(false);
  const dq = useDebounced(query, 120);
  React.useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    api
      .libraryList<T>({ kind, query: dq.trim() || undefined, withData, limit: 500 })
      .then((r) => alive && setItems(r))
      .catch((e) => toast.error(errorMessage(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [kind, dq, refreshKey, withData, enabled]);
  return { items, loading };
}

/** Bumped whenever a library resource is saved, so panels refresh. */
export const libraryEvents = new EventTarget();
export function useLibraryRefresh() {
  const [n, setN] = React.useState(0);
  React.useEffect(() => {
    const h = () => setN((x) => x + 1);
    libraryEvents.addEventListener("changed", h);
    return () => libraryEvents.removeEventListener("changed", h);
  }, []);
  return n;
}
export function notifyLibraryChanged() {
  libraryEvents.dispatchEvent(new Event("changed"));
}

export function SongsPanel() {
  const [q, setQ] = React.useState("");
  const refresh = useLibraryRefresh();
  const { items, loading } = useLibraryList<SongData>("song", q, refresh);
  const [importOpen, setImportOpen] = React.useState(false);
  const ms = useMultiSelect(items.map((i) => i.id));
  const [menuIds, setMenuIds] = React.useState<string[]>([]);

  const stage = async (id: string) => {
    if (!ms.has(id) || ms.selected.length !== 1) ms.set([id], id);
    try {
      const r = await api.libraryGet<SongData>(id);
      const item = itemFromResource(r);
      if (item) stageLibraryItem({ ...item, id: `library:${r.id}` });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const add = async (id: string) => addMany([id]);
  /** Add songs to the schedule in list order. */
  const addMany = async (ids: string[]) => {
    try {
      const found = await Promise.all(ids.map((id) => api.libraryGet(id)));
      const list = found.map((r) => itemFromResource(r)).filter((x): x is ScheduleItem => !!x);
      if (list.length) addToSchedule(list);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const duplicate = async (id: string) => {
    const r = await api.libraryGet<SongData>(id);
    await api.librarySave({ ...r, id: uid(), title: `${r.title} (copy)`, revision: undefined });
    notifyLibraryChanged();
  };
  const archive = async (id: string) => archiveMany([id]);
  const archiveMany = async (ids: string[]) => {
    await api.libraryDelete(ids);
    notifyLibraryChanged();
    toast.success(ids.length === 1 ? "Moved to archive" : `Moved ${ids.length} songs to archive`, {
      action: { label: "Undo", onClick: () => void Promise.all(ids.map((id) => api.libraryRestore(id))).then(notifyLibraryChanged) },
    });
  };

  const onKeys = (e: React.KeyboardEvent) => {
    if (e.key === "Insert" && ms.selected.length) {
      e.preventDefault();
      void addMany(ms.selected);
      return;
    }
    ms.onKeyDown(e, (id) => void stage(id));
  };
  const n = menuIds.length;

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 p-2">
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder="Search title, first line, lyrics, author, hymn number…"
          section="songs"
          className="flex-1"
          onEnter={() => items[0] && void stage(items[0].id)}
        />
        <Tip label="New song or hymn">
          <Button size="sm" onClick={() => useUI.getState().openEditor({ kind: "song" })}>
            <Plus /> New
          </Button>
        </Tip>
        <Tip label="Import lyrics from Word (.docx) or text files">
          <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
            <FileUp /> Import
          </Button>
        </Tip>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {items.length === 0 && !loading ? (
          <EmptyState
            icon={<Music />}
            title={q ? "No matches" : "No songs yet"}
            description={q ? "Try a hymn number like 23 or words from a verse." : "Create a song or import lyrics from text files."}
          />
        ) : (
          <ContextMenu>
          <ContextMenuTrigger asChild>
          <div className="flex flex-col gap-px px-1.5 pb-2" role="listbox" aria-label="Songs and hymns" aria-multiselectable onKeyDown={onKeys} onContextMenuCapture={() => setMenuIds([])}>
            {items.map((r) => (
              <ListRow
                key={r.id}
                selected={ms.has(r.id)}
                onClick={(e) => {
                  if (ms.click(r.id, e)) void stage(r.id);
                }}
                onDoubleClick={() => void add(r.id)}
                onContextMenu={() => setMenuIds(ms.contextOn(r.id))}
              >
                <Music className="size-3.5 shrink-0 text-muted-foreground" />
                <div className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span className="truncate text-[12.5px] font-medium">{r.title}</span>
                  <span className="truncate text-[11px] text-muted-foreground">{r.subtitle || "—"}</span>
                </div>
                <Tip label="Add to schedule" shortcut="Insert">
                  <Button size="icon-xs" variant="ghost" onClick={(e) => (e.stopPropagation(), void add(r.id))} aria-label="Add to schedule">
                    <ListPlus />
                  </Button>
                </Tip>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="icon-xs" variant="ghost" onClick={(e) => e.stopPropagation()} aria-label="More actions">
                      <MoreHorizontal />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "song", id: r.id })}>
                      <Pencil /> Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void duplicate(r.id)}>
                      <Copy /> Duplicate
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => void archive(r.id)}>
                      <Trash2 /> Archive
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ListRow>
            ))}
          </div>
          </ContextMenuTrigger>
          {n > 0 && (
            <ContextMenuContent className="w-56">
              {n > 1 && <ContextMenuLabel>{n} songs selected</ContextMenuLabel>}
              <ContextMenuItem onSelect={() => void addMany(menuIds)} shortcut="Insert">
                <ListPlus /> {n > 1 ? `Add ${n} to schedule` : "Add to schedule"}
              </ContextMenuItem>
              {n === 1 && (
                <ContextMenuItem onSelect={() => useUI.getState().openEditor({ kind: "song", id: menuIds[0] })}>
                  <Pencil /> Edit
                </ContextMenuItem>
              )}
              <ContextMenuItem onSelect={() => void Promise.all(menuIds.map(duplicate))}>
                <Copy /> {n > 1 ? `Duplicate ${n}` : "Duplicate"}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem variant="destructive" onSelect={() => void archiveMany(menuIds)}>
                <Trash2 /> {n > 1 ? `Archive ${n} songs` : "Archive"}
              </ContextMenuItem>
            </ContextMenuContent>
          )}
          </ContextMenu>
        )}
      </ScrollArea>
      <SongImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
