/* Local media library: images, looping background videos, audio and transparent overlays (FR26, BKG01). */
import * as React from "react";
import { AlertTriangle, Archive, Film, FolderPlus, Image as ImageIcon, ListPlus, MoreHorizontal, Music2, Palette, Plus, Trash2, Wallpaper } from "lucide-react";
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
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/menu";
import { api, assetUrl, errorMessage } from "@/lib/api";
import { mediaItem, findNode, newGroup } from "@/lib/items";
import type { Asset, BackgroundRef, ThemeData } from "@/lib/types";
import { cn, formatBytes, formatDuration, uid } from "@/lib/utils";
import { background, defaultTheme } from "@/render/defaults";
import { VideoFrame } from "@/render/SlideRenderer";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { addToSchedule, pinThemes, SearchBox, stageLibraryItem } from "./common";
import { ensureVideoThumb, importMedia } from "./media";
import { gridColumns, useMultiSelect } from "./multiselect";
import { notifyLibraryChanged } from "./SongsPanel";

type Filter = "all" | "image" | "video" | "audio";

export function MediaPanel() {
  const assets = useWorkspace((s) => s.assets);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [q, setQ] = React.useState("");
  const thumbs = React.useMemo(() => new Set(Object.values(assets).map((a) => a.meta?.thumb).filter(Boolean) as string[]), [assets]);
  const list = Object.values(assets)
    .filter((a) => !a.archived && ["image", "video", "audio"].includes(a.kind) && !thumbs.has(a.hash) && !a.name.startsWith("thumb-"))
    .filter((a) => filter === "all" || a.kind === filter)
    .filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.createdAt - a.createdAt);
  const gridRef = React.useRef<HTMLDivElement>(null);
  const ms = useMultiSelect(
    list.map((a) => a.hash),
    () => gridColumns(gridRef.current),
  );
  const [menu, setMenu] = React.useState<Asset[]>([]);
  const stage = (asset: Asset) => {
    if (asset.kind !== "audio") stageLibraryItem({ ...mediaItem(asset), id: `library:${asset.hash}` });
  };
  const byHash = (hashes: string[]) => hashes.map((h) => assets[h]).filter(Boolean);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 p-2">
        <SearchBox value={q} onChange={setQ} placeholder="Search media" section="media" className="flex-1" />
        <div className="flex rounded-lg bg-panel-sunken p-0.5">
          {(["all", "image", "video", "audio"] as Filter[]).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={cn("rounded-md px-2 py-1 text-[11px] font-medium capitalize", filter === f ? "bg-panel-raised text-foreground" : "text-muted-foreground")}
            >
              {f}
            </button>
          ))}
        </div>
        <Button size="sm" onClick={() => void importMedia()}>
          <Plus /> Import
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {list.length === 0 ? (
          <EmptyState
            icon={<ImageIcon />}
            title="No media yet"
            description="Import PNG/JPEG images, H.264 MP4 backgrounds, MP3/WAV audio, or transparent PNG/WebM/MOV overlays. Files are copied into the workspace."
            action={
              <Button size="sm" onClick={() => void importMedia()}>
                Import media
              </Button>
            }
          />
        ) : (
          <ContextMenu>
            <ContextMenuTrigger asChild>
              <div
                ref={gridRef}
                tabIndex={0}
                role="listbox"
                aria-label="Media"
                aria-multiselectable
                onKeyDown={(e) => {
                  if (e.key === "Insert" && ms.selected.length) {
                    e.preventDefault();
                    addToSchedule(byHash(ms.selected).map(mediaItem));
                    return;
                  }
                  ms.onKeyDown(e, (h) => assets[h] && stage(assets[h]));
                }}
                onContextMenuCapture={() => setMenu([])}
                className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 px-2 pb-2 outline-none"
              >
                {list.map((a) => (
                  <MediaCard
                    key={a.hash}
                    asset={a}
                    selected={ms.has(a.hash)}
                    onClick={(e) => {
                      if (ms.click(a.hash, e)) stage(a);
                    }}
                    onContextMenu={() => setMenu(byHash(ms.contextOn(a.hash)))}
                  />
                ))}
              </div>
            </ContextMenuTrigger>
            {menu.length > 0 && <MediaMenu assets={menu} />}
          </ContextMenu>
        )}
      </ScrollArea>
    </div>
  );
}

function MediaCard({
  asset,
  selected,
  onClick,
  onContextMenu,
}: {
  asset: Asset;
  selected: boolean;
  onClick: (e: React.MouseEvent) => void;
  onContextMenu: () => void;
}) {
  const thumbAsset = useWorkspace((s) => (asset.meta?.thumb ? s.assets[asset.meta.thumb as string] : undefined));
  const src = asset.kind === "image" ? assetUrl(thumbAsset?.path ?? asset.path) : assetUrl(thumbAsset?.path);
  const video = asset.kind === "video" ? assetUrl(asset.path) : undefined;
  const Icon = asset.kind === "video" ? Film : asset.kind === "audio" ? Music2 : ImageIcon;
  // Hovering a video plays a muted preview in its card.
  const [hover, setHover] = React.useState(false);
  React.useEffect(() => ensureVideoThumb(asset), [asset]);
  return (
    <div
      role="option"
      aria-selected={selected}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onDoubleClick={() => addToSchedule([mediaItem(asset)])}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("application/x-altar-asset", asset.hash)}
      className={cn("group relative flex flex-col overflow-hidden rounded-lg border-2 bg-panel-sunken select-none", selected ? "border-primary bg-primary/10" : "border-transparent hover:border-hairline-strong")}
    >
      <div className={cn("relative flex aspect-video items-center justify-center overflow-hidden", asset.meta?.hasAlpha ? "checkerboard" : "bg-black")}>
        {src ? (
          <img src={src} className="h-full w-full object-cover" draggable={false} />
        ) : video ? (
          <VideoFrame src={video} className="h-full w-full object-cover" />
        ) : (
          <Icon className="size-8 text-muted-foreground/50" />
        )}
        {video && hover && <VideoFrame src={video} playing className="absolute inset-0 h-full w-full object-cover" />}
        {asset.kind === "video" && asset.meta?.duration ? (
          <span className="absolute right-1 bottom-1 rounded bg-black/70 px-1 font-mono text-[10px]">{formatDuration(asset.meta.duration)}</span>
        ) : null}
        {asset.meta?.error ? (
          <span className="absolute top-1 left-1" title={String(asset.meta.error)}>
            <AlertTriangle className="size-4 text-destructive" />
          </span>
        ) : null}
      </div>
      <div className="flex items-center gap-1 px-1.5 py-1">
        <Icon className="size-3 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-[11px] font-medium" title={asset.name}>
          {asset.name}
        </span>
        {asset.meta?.hasAlpha && <Badge variant="outline">α</Badge>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" className="opacity-0 group-hover:opacity-100 data-[state=open]:opacity-100" onClick={(e) => e.stopPropagation()} aria-label="Media actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            <DropdownMenuLabel>
              {asset.kind} · {formatBytes(asset.size)}
              {asset.meta?.width ? ` · ${asset.meta.width}×${asset.meta.height}` : ""}
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => addToSchedule([mediaItem(asset)])}>
              <ListPlus /> Add to schedule{asset.kind === "audio" ? " (audio cue)" : ""}
            </DropdownMenuItem>
            {(asset.kind === "image" || asset.kind === "video") && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Use as background</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => applyItemBackground(asset)}>
                  <Wallpaper /> For the selected schedule item
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void newThemeFrom(asset)}>
                  <Palette /> In a new theme…
                </DropdownMenuItem>
              </>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void archiveAssets([asset])}>
              <Archive /> Archive
            </DropdownMenuItem>
            <DropdownMenuItem variant="destructive" onSelect={() => void deleteAssets([asset])}>
              <Trash2 /> Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

/** Right-click menu for one or several selected media files. */
function MediaMenu({ assets }: { assets: Asset[] }) {
  const n = assets.length;
  const one = n === 1 ? assets[0] : null;
  const visual = assets.filter((a) => a.kind !== "audio");
  return (
    <ContextMenuContent className="w-64">
      <ContextMenuLabel className="truncate normal-case">{one ? one.name : `${n} files selected`}</ContextMenuLabel>
      <ContextMenuItem onSelect={() => addToSchedule(assets.map(mediaItem))} shortcut="Insert">
        <ListPlus /> {n > 1 ? `Add ${n} to schedule` : `Add to schedule${one?.kind === "audio" ? " (audio cue)" : ""}`}
      </ContextMenuItem>
      {visual.length > 1 && (
        <ContextMenuItem onSelect={() => addAsGroup(visual)}>
          <FolderPlus /> Add {visual.length} as one group
        </ContextMenuItem>
      )}
      {one && (one.kind === "image" || one.kind === "video") && (
        <>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => applyItemBackground(one)}>
            <Wallpaper /> Background for the selected schedule item
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void newThemeFrom(one)}>
            <Palette /> Background in a new theme…
          </ContextMenuItem>
        </>
      )}
      <ContextMenuSeparator />
      <ContextMenuItem onSelect={() => void archiveAssets(assets)}>
        <Archive /> {n > 1 ? `Archive ${n} files` : "Archive"}
      </ContextMenuItem>
      <ContextMenuItem variant="destructive" onSelect={() => void deleteAssets(assets)}>
        <Trash2 /> {n > 1 ? `Delete ${n} files` : "Delete"}
      </ContextMenuItem>
    </ContextMenuContent>
  );
}

/** Several pictures or videos as one schedule group (it plays as one item with a slide each). */
function addAsGroup(list: Asset[]) {
  const svc = useService.getState();
  if (!svc.current) {
    toast.error("Open a service first", { description: "Create or open a service in Services." });
    return;
  }
  const g = newGroup("Media", pinThemes(list.map(mediaItem)));
  svc.addNodes([g]);
  svc.select(g.id);
  usePresent.getState().stageNode(g.id);
  toast.success(`Added a group of ${list.length} files`, { duration: 1800 });
}

/** Hides files from the library but keeps them on disk while services may still use them. */
async function archiveAssets(list: Asset[]) {
  for (const a of list) {
    await api.assetArchive(a.hash, true);
    useWorkspace.getState().upsertAsset({ ...a, archived: true });
  }
  const restore = async () => {
    for (const a of list) {
      await api.assetArchive(a.hash, false);
      useWorkspace.getState().upsertAsset({ ...a, archived: false });
    }
  };
  toast.success(list.length > 1 ? `Archived ${list.length} files` : "Archived — files are kept while services reference them", {
    action: { label: "Undo", onClick: () => void restore() },
  });
}

/** Deletes the files from the workspace for good (no archive), so the same name can be imported fresh. */
async function deleteAssets(list: Asset[]) {
  if (!list.length) return;
  const what = list.length > 1 ? `${list.length} files` : `“${list[0].name}”`;
  if (!window.confirm(`Delete ${what}? They are removed from the workspace and can’t be restored. Anything still using them will show missing media.`)) return;
  try {
    await api.assetDelete(list.map((a) => a.hash));
  } catch (e) {
    toast.error("Couldn’t delete", { description: errorMessage(e) });
  }
  // The library re-reads from disk, which also drops each deleted file's poster.
  await useWorkspace.getState().reloadAssets();
  toast.success(list.length > 1 ? `Deleted ${list.length} files` : `Deleted ${list[0].name}`, { duration: 1800 });
}

export function bgFromAsset(asset: Asset): BackgroundRef {
  // Safe defaults: videos loop muted, images fill (BKG01, BKG04).
  return background({ type: asset.kind === "video" ? "video" : "image", assetHash: asset.hash, fit: "fill", dim: 0.25, loop: true, muted: true });
}

/** Background selection changes Preview only until committed (BKG01): it edits the prepared item. */
function applyItemBackground(asset: Asset) {
  const svc = useService.getState();
  const id = svc.selectedNodeId;
  const f = id && svc.current ? findNode(svc.current.data.items, id) : null;
  if (!f || f.node.type !== "item") {
    toast.error("Select a song, scripture or prayer in the schedule first");
    return;
  }
  svc.updateItem(f.node.id, { background: bgFromAsset(asset) });
  usePresent.getState().restageCurrent();
  toast.success(`Background set for “${f.node.title}”`, { description: "Preview it, then go live to show it." });
}

async function newThemeFrom(asset: Asset) {
  const data: ThemeData = { ...defaultTheme("song"), background: bgFromAsset(asset) };
  const r = await api.librarySave<ThemeData>({ id: uid(), kind: "theme", title: asset.name.replace(/\.[^.]+$/, ""), subtitle: "Songs", searchText: asset.name, data });
  await useWorkspace.getState().reloadKind("theme");
  notifyLibraryChanged();
  useUI.getState().openEditor({ kind: "theme", id: r.id });
}
