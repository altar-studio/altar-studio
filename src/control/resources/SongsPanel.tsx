/* Songs and hymns library (FR01–FR04). */
import * as React from "react";
import { Copy, FileUp, ListPlus, MoreHorizontal, Music, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { EmptyState, ScrollArea } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Tip } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import { itemFromResource } from "@/lib/items";
import type { Resource, SongData } from "@/lib/types";
import { uid } from "@/lib/utils";
import { useUI } from "@/state/ui";
import { addToSchedule, ListRow, SearchBox, stageLibraryItem, useDebounced, useListKeys } from "./common";
import { SongImportDialog } from "../editors/SongImportDialog";

export function useLibraryList<T>(kind: Resource["kind"], query: string, refreshKey: number, withData = false) {
  const [items, setItems] = React.useState<Resource<T>[]>([]);
  const [loading, setLoading] = React.useState(false);
  const dq = useDebounced(query, 120);
  React.useEffect(() => {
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
  }, [kind, dq, refreshKey, withData]);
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
  const [selected, setSelected] = React.useState<string | null>(null);
  const [importOpen, setImportOpen] = React.useState(false);

  const stage = async (id: string) => {
    setSelected(id);
    try {
      const r = await api.libraryGet<SongData>(id);
      const item = itemFromResource(r);
      if (item) stageLibraryItem({ ...item, id: `library:${r.id}` });
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
  const add = async (id: string) => {
    const r = await api.libraryGet(id);
    const item = itemFromResource(r);
    if (item) addToSchedule([item]);
  };
  const duplicate = async (id: string) => {
    const r = await api.libraryGet<SongData>(id);
    await api.librarySave({ ...r, id: uid(), title: `${r.title} (copy)`, revision: undefined });
    notifyLibraryChanged();
  };
  const archive = async (id: string) => {
    await api.libraryDelete([id]);
    notifyLibraryChanged();
    toast.success("Moved to archive", { action: { label: "Undo", onClick: () => void api.libraryRestore(id).then(notifyLibraryChanged) } });
  };

  const onKeys = useListKeys(items.map((i) => i.id), selected, (id) => void stage(id), (id) => void add(id));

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
          <div className="flex flex-col gap-px px-1.5 pb-2" role="listbox" aria-label="Songs and hymns" onKeyDown={onKeys}>
            {items.map((r) => (
              <ListRow key={r.id} selected={selected === r.id} onClick={() => void stage(r.id)} onDoubleClick={() => void add(r.id)}>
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
        )}
      </ScrollArea>
      <SongImportDialog open={importOpen} onOpenChange={setImportOpen} />
    </div>
  );
}
