/* Reusable themes with workspace defaults and per-item overrides (FR13). */
import * as React from "react";
import { Check, Copy, MoreHorizontal, Package, PackageOpen, Palette, Pencil, Plus, Sparkles, Star, Trash2, Wand2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { api, errorMessage, type ThemeKitInspect } from "@/lib/api";
import { findNode } from "@/lib/items";
import type { Resource, ScheduleItem, ThemeData } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { buildItemSlides } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { SearchBox } from "./common";
import { ExportKitDialog } from "./ExportKitDialog";
import { ImportKitDialog } from "./ImportKitDialog";
import { KitFilter, KitHeading, useInstalledKits } from "./KitFilter";
import { applyKit, groupByKit, lookFromLibrary, pickThemeKit, useKitFilter } from "./themeKits";

export function ThemesPanel() {
  const themes = useWorkspace((s) => s.themes);
  const defaults = useWorkspace((s) => s.settings.defaultThemes);
  const [q, setQ] = React.useState("");
  const list = Object.values(themes)
    .filter((t) => !q || t.title.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.title.localeCompare(b.title));
  const kits = useInstalledKits();
  const filter = useKitFilter((s) => s.value);
  const groups = groupByKit(list, kits, filter);
  const headings = filter === "all" && kits.length > 0;

  const [kit, setKit] = React.useState<{ path: string; inspect: ThemeKitInspect } | null>(null);
  const [exporting, setExporting] = React.useState(false);
  const importKit = async () => {
    const path = await pickThemeKit();
    if (!path) return;
    try {
      setKit({ path, inspect: await api.themeKitInspect(path) });
    } catch (e) {
      toast.error("This theme kit can't be imported", { description: errorMessage(e) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      {kit && <ImportKitDialog path={kit.path} inspect={kit.inspect} onClose={() => setKit(null)} />}
      {exporting && <ExportKitDialog initialKit={filter} onClose={() => setExporting(false)} />}
      <div className="flex items-center gap-2 p-2">
        <SearchBox value={q} onChange={setQ} placeholder="Search themes" section="themes" className="flex-1" />
        <KitFilter />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="secondary">
              <Package /> Kits
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void importKit()}>
              <PackageOpen /> Import kit…
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setExporting(true)}>
              <Package /> Export kit…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm">
              <Plus /> New theme
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(["song", "scripture", "presentation", "announcement"] as const).map((k) => (
              <DropdownMenuItem key={k} onSelect={() => useUI.getState().openEditor({ kind: "theme", subtype: k })}>
                <Palette /> For {k === "song" ? "songs" : k === "scripture" ? "scripture" : k === "presentation" ? "prayers & sermons" : "announcements"}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {groups.every((g) => !g.items.length) ? (
          <EmptyState icon={<Palette />} title="No themes" description="Themes set backgrounds, fonts and safe margins for songs, scripture and slides." />
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-2 px-2 pb-2">
            {groups.map((g) => (
              <React.Fragment key={g.kit?.id ?? "own"}>
                {headings && <KitHeading kit={g.kit} count={g.items.length} />}
                {g.items.map((t) => (
                  <ThemeCard key={t.id} theme={t} defaults={defaults} />
                ))}
              </React.Fragment>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}

const SAMPLE_SONG = {
  contentType: "song" as const,
  authors: [],
  tags: [],
  linesPerSlide: 0 as const,
  sections: [{ id: "s", type: "verse" as const, label: "Verse", short: "V", text: "Your light will lead us\nthrough the night" }],
  arrangement: ["s"],
};

export function ThemePreview({ themeId, theme, className }: { themeId?: string; theme?: ThemeData; className?: string }) {
  const renderVersion = useWorkspace((s) => s.renderVersion);
  const slide = React.useMemo(() => {
    const lc = useWorkspace.getState().layout();
    const ctx = theme ? { ...lc, theme: (id?: string) => (id === "__preview" ? theme : lc.theme(id)) } : lc;
    const isScripture = theme?.appliesTo.includes("scripture");
    const item: ScheduleItem = isScripture
      ? {
          type: "item",
          id: "preview",
          kind: "scripture",
          title: "Preview",
          themeId: theme ? "__preview" : themeId,
          snapshot: { translation: "kjv", translationName: "", book: "PSA", bookName: "Psalms", chapter: 23, start: 1, end: 1, verses: [{ verse: 1, text: "The LORD is my shepherd; I shall not want." }], attribution: "KJV" },
        }
      : { type: "item", id: "preview", kind: "song", title: "Sample", themeId: theme ? "__preview" : themeId, snapshot: SAMPLE_SONG };
    return buildItemSlides(item, ctx)[0];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [themeId, theme, renderVersion]);
  if (!slide) return null;
  return <SlideView slide={slide} className={className} />;
}

function ThemeCard({ theme, defaults }: { theme: Resource<ThemeData>; defaults: Record<string, string | undefined> }) {
  const isDefault = (Object.entries(defaults) as [string, string | undefined][]).filter(([, id]) => id === theme.id).map(([k]) => k);
  const setDefault = (k: "song" | "scripture" | "presentation") => {
    const ws = useWorkspace.getState();
    void ws.updateSettings({ defaultThemes: { ...ws.settings.defaultThemes, [k]: theme.id } });
    toast.success(`Default ${k} theme set`, { description: "Existing service items keep the theme they were prepared with." });
  };
  const applyToSelected = () => {
    const svc = useService.getState();
    const f = svc.selectedNodeId && svc.current ? findNode(svc.current.data.items, svc.selectedNodeId) : null;
    if (!f) return toast.error("Select a schedule item or group first");
    if (f.node.type === "group") f.node.children.forEach((c) => svc.updateItem(c.id, { themeId: theme.id }));
    else svc.updateItem(f.node.id, { themeId: theme.id });
    usePresent.getState().restageCurrent();
    toast.success(`Theme applied to “${f.node.type === "group" ? f.node.name : f.node.title}”`, { description: "Live is unchanged until you go live again." });
  };
  return (
    <div className={cn("group flex flex-col overflow-hidden rounded-lg border-2 bg-panel-sunken", isDefault.length ? "border-primary/40" : "border-transparent hover:border-hairline-strong")} onDoubleClick={() => useUI.getState().openEditor({ kind: "theme", id: theme.id })}>
      <ThemePreview themeId={theme.id} className="aspect-video w-full" />
      <div className="flex items-center gap-1 px-2 py-1.5">
        <div className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-[12px] font-medium">{theme.title}</span>
          <span className="truncate text-[10.5px] text-muted-foreground">{theme.data.appliesTo.join(", ")}</span>
        </div>
        {isDefault.map((k) => (
          <Badge key={k} className="gap-0.5">
            <Star className="size-2.5" />
            {k}
          </Badge>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label="Theme actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={applyToSelected}>
              <Wand2 /> Apply to selected schedule item
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "theme", id: theme.id })}>
              <Pencil /> Edit
            </DropdownMenuItem>
            {theme.data.kit && (
              <DropdownMenuItem
                onSelect={async () => {
                  await applyKit(lookFromLibrary(theme.data.kit!.id));
                  toast.success(`Applied “${theme.data.kit!.name}”`, { description: "Its themes are the workspace defaults. Existing service items keep the theme they were prepared with." });
                }}
              >
                <Sparkles /> Apply kit “{theme.data.kit.name}”
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={async () => {
                await api.librarySave({ ...theme, id: uid(), title: `${theme.title} (copy)` });
                await useWorkspace.getState().reloadKind("theme");
              }}
            >
              <Copy /> Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Workspace default for</DropdownMenuLabel>
            {(["song", "scripture", "presentation"] as const).map((k) => (
              <DropdownMenuItem key={k} onSelect={() => setDefault(k)}>
                {defaults[k] === theme.id ? <Check /> : <span className="size-3.5" />} {k === "presentation" ? "Prayers & sermons" : k[0].toUpperCase() + k.slice(1)}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={async () => {
                await api.libraryDelete([theme.id]);
                await useWorkspace.getState().reloadKind("theme");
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
