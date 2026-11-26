/* Feeds: local cameras, IP cameras and the phone companion (FEED01–FEED06, CAM01). */
import * as React from "react";
import { Camera, ListPlus, MoreHorizontal, Pencil, Plus, Smartphone, Trash2, Video, Wifi } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { itemFromResource } from "@/lib/items";
import type { FeedData, Resource } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BackgroundLayer, ScaledCanvas } from "@/render/SlideRenderer";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { isIriun } from "@/render/camera";
import { addToSchedule, stageLibraryItem } from "./common";

export function FeedsPanel({ active }: { active: boolean }) {
  const feeds = useWorkspace((s) => s.feeds);
  const list = Object.values(feeds).sort((a, b) => a.title.localeCompare(b.title));
  const [selected, setSelected] = React.useState<string | null>(null);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 p-2">
        <div className="flex-1 text-[11.5px] text-muted-foreground">
          Camera inputs are video-only. Selecting a feed previews it in Main View; it only reaches the audience when you go live.
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm">
              <Plus /> Add feed
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "feed", subtype: "local" })}>
              <Camera /> Local camera or capture device
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "feed", subtype: "iriun" })}>
              <Smartphone /> Phone via Iriun Webcam
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "feed", subtype: "ip" })}>
              <Wifi /> Network (RTSP) camera
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "feed", subtype: "phone" })}>
              <Smartphone /> Phone companion
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {list.length === 0 ? (
          <EmptyState icon={<Video />} title="No camera feeds" description="Add a USB webcam or capture device, an RTSP network camera, or pair the phone companion." />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2 px-2 pb-2">
            {list.map((f) => (
              <FeedCard key={f.id} feed={f} active={active} selected={selected === f.id} onSelect={() => setSelected(f.id)} />
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

function FeedCard({ feed, active, selected, onSelect }: { feed: Resource<FeedData>; active: boolean; selected: boolean; onSelect: () => void }) {
  const d = feed.data;
  const Icon = d.type === "local" ? (isIriun(d.deviceLabel) ? Smartphone : Camera) : d.type === "ip" ? Wifi : Smartphone;
  return (
    <div
      onClick={() => {
        onSelect();
        const item = itemFromResource(feed);
        if (item) stageLibraryItem({ ...item, id: `library:${feed.id}` });
      }}
      onDoubleClick={() => {
        const item = itemFromResource(feed);
        if (item) addToSchedule([item]);
      }}
      className={cn("group flex flex-col overflow-hidden rounded-lg border-2 bg-panel-sunken", selected ? "border-primary" : "border-transparent hover:border-hairline-strong")}
    >
      <div className="relative aspect-video bg-black">
        {/* Live thumbnails only while this section is visible, sharing the capture session. */}
        <ScaledCanvas canvas={{ w: 1920, h: 1080 }} className="absolute inset-0">
          <BackgroundLayer
            bg={{ type: "camera", color: "#000", feed: d, feedId: feed.id, fit: d.fit, dim: 0, loop: false, muted: true, key: feed.id }}
            mode={active && d.type === "local" ? "preview" : "thumb"}
          />
        </ScaledCanvas>
        <Badge variant={d.type === "local" ? "success" : "secondary"} className="absolute top-1.5 left-1.5">
          {d.type === "local" ? "Local" : d.type === "ip" ? "RTSP" : "Phone"}
        </Badge>
      </div>
      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <Icon className="size-3.5 text-muted-foreground" />
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-[12px] font-medium">{feed.title}</span>
          <span className="truncate text-[10.5px] text-muted-foreground">
            {d.type === "local" ? (isIriun(d.deviceLabel) ? "Phone via Iriun Webcam" : d.deviceLabel || "Camera") : d.type === "ip" ? "Needs native RTSP decoder" : "Pair from the phone app"}
            {d.mirror ? " · mirrored" : ""}
          </span>
        </div>
        <Button
          size="icon-xs"
          variant="ghost"
          onClick={(e) => {
            e.stopPropagation();
            const item = itemFromResource(feed);
            if (item) addToSchedule([item]);
          }}
          aria-label="Add to schedule"
        >
          <ListPlus />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" onClick={(e) => e.stopPropagation()} aria-label="More">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "feed", id: feed.id })}>
              <Pencil /> Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={async () => {
                await api.libraryDelete([feed.id]);
                await useWorkspace.getState().reloadKind("feed");
              }}
            >
              <Trash2 /> Remove
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
