/* Local media library: images, looping background videos, audio and transparent overlays (FR26, BKG01). */
import * as React from "react";
import { AlertTriangle, Archive, Film, Image as ImageIcon, ListPlus, MoreHorizontal, Music2, Palette, Plus, Wallpaper } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { api, assetUrl } from "@/lib/api";
import { mediaItem, findNode } from "@/lib/items";
import type { Asset, BackgroundRef, ThemeData } from "@/lib/types";
import { cn, formatBytes, formatDuration, uid } from "@/lib/utils";
import { background, defaultTheme } from "@/render/defaults";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { addToSchedule, SearchBox, stageLibraryItem } from "./common";
import { importMedia } from "./media";
import { notifyLibraryChanged } from "./SongsPanel";

type Filter = "all" | "image" | "video" | "audio";

export function MediaPanel() {
  const assets = useWorkspace((s) => s.assets);
  const [filter, setFilter] = React.useState<Filter>("all");
  const [q, setQ] = React.useState("");
  const [selected, setSelected] = React.useState<string | null>(null);
  const thumbs = React.useMemo(() => new Set(Object.values(assets).map((a) => a.meta?.thumb).filter(Boolean) as string[]), [assets]);
  const list = Object.values(assets)
    .filter((a) => !a.archived && ["image", "video", "audio"].includes(a.kind) && !thumbs.has(a.hash) && !a.name.startsWith("thumb-"))
    .filter((a) => filter === "all" || a.kind === filter)
    .filter((a) => !q || a.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.createdAt - a.createdAt);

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
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2 px-2 pb-2">
            {list.map((a) => (
              <MediaCard key={a.hash} asset={a} selected={selected === a.hash} onSelect={() => setSelected(a.hash)} />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

function MediaCard({ asset, selected, onSelect }: { asset: Asset; selected: boolean; onSelect: () => void }) {
  const thumbAsset = useWorkspace((s) => (asset.meta?.thumb ? s.assets[asset.meta.thumb as string] : undefined));
  const src = asset.kind === "image" ? assetUrl(thumbAsset?.path ?? asset.path) : assetUrl(thumbAsset?.path);
  const Icon = asset.kind === "video" ? Film : asset.kind === "audio" ? Music2 : ImageIcon;
  const stage = () => {
    onSelect();
    if (asset.kind !== "audio") stageLibraryItem({ ...mediaItem(asset), id: `library:${asset.hash}` });
  };
  return (
    <div
      onClick={stage}
      onDoubleClick={() => addToSchedule([mediaItem(asset)])}
      draggable
      onDragStart={(e) => e.dataTransfer.setData("application/x-altar-asset", asset.hash)}
      className={cn("group relative flex flex-col overflow-hidden rounded-lg border-2 bg-panel-sunken", selected ? "border-primary" : "border-transparent hover:border-hairline-strong")}
    >
      <div className={cn("relative flex aspect-video items-center justify-center overflow-hidden", asset.meta?.hasAlpha ? "checkerboard" : "bg-black")}>
        {src ? <img src={src} className="h-full w-full object-cover" draggable={false} /> : <Icon className="size-8 text-muted-foreground/50" />}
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
            <DropdownMenuItem
              variant="destructive"
              onSelect={async () => {
                await api.assetArchive(asset.hash, true);
                useWorkspace.getState().upsertAsset({ ...asset, archived: true });
                toast.success("Archived — files are kept while services reference them");
              }}
            >
              <Archive /> Archive
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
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
