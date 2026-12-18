/* Prayers, The Word (sermons) and announcement slides; PowerPoint decks under Presentations. */
import * as React from "react";
import { Copy, FileText, FileUp, HandHeart, ListPlus, Megaphone, Mic2, MoreHorizontal, Pencil, Plus, Presentation, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, EmptyState, ScrollArea } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { api, errorMessage, inTauri, pickFiles } from "@/lib/api";
import { itemFromResource } from "@/lib/items";
import type { DeckData, PresentationData, PresentationSubtype, Resource } from "@/lib/types";
import { uid } from "@/lib/utils";
import { useUI, type SectionId } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { ResizableGroup, ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { addToSchedule, ListRow, SearchBox, stageLibraryItem, useListKeys } from "./common";
import { ScriptureHistory } from "./ScriptureHistory";
import { notifyLibraryChanged, useLibraryList, useLibraryRefresh } from "./SongsPanel";

const META: Record<PresentationSubtype, { icon: typeof HandHeart; empty: string; section: SectionId }> = {
  prayer: { icon: HandHeart, empty: "Create prayers — a header, the prayer and its scripture — or import them from a document.", section: "prayers" },
  sermon: { icon: Mic2, empty: "Import sermon notes from DOCX, PDF or TXT, or build an outline with headings and teaching points.", section: "word" },
  slides: { icon: Presentation, empty: "General slides. Import PowerPoint decks here too.", section: "presentations" },
  announcement: {
    icon: Megaphone,
    empty: "Create announcement slides — a heading, the details and a picture — to show before or after the service, or loop as a slideshow.",
    section: "announcements",
  },
};

const SEARCH_LABEL: Record<PresentationSubtype, string> = { sermon: "The Word", prayer: "prayers", slides: "presentations", announcement: "announcements" };

export function PresentationsPanel({ subtype }: { subtype: PresentationSubtype }) {
  const [q, setQ] = React.useState("");
  const refresh = useLibraryRefresh();
  const { items } = useLibraryList<PresentationData>("presentation", q, refresh, true);
  // Only Presentations lists PowerPoint decks; the Prayers, The Word and Announcements panels skip loading them.
  const decks = useLibraryList<DeckData>("deck", q, refresh, true, subtype === "slides").items;
  const list: Resource[] = [...items.filter((r) => r.data.subtype === subtype), ...decks];
  const [selected, setSelected] = React.useState<string | null>(null);
  const meta = META[subtype];
  const Icon = meta.icon;

  const stage = (r: Resource) => {
    setSelected(r.id);
    const item = itemFromResource(r);
    if (item) stageLibraryItem({ ...item, id: `library:${r.id}` });
  };
  const add = (r: Resource) => {
    const item = itemFromResource(r);
    if (item) addToSchedule([item]);
  };
  const onKeys = useListKeys(list.map((r) => r.id), selected, (id) => stage(list.find((r) => r.id === id)!), (id) => add(list.find((r) => r.id === id)!));

  const importDeck = async () => {
    if (!inTauri) return toast.error("PowerPoint import needs the desktop app");
    const [path] = await pickFiles({ title: "Import PowerPoint", filters: [{ name: "PowerPoint", extensions: ["pptx"] }] });
    if (!path) return;
    const t = toast.loading("Importing PowerPoint…");
    try {
      const deck = await api.pptxImport(path);
      await useWorkspace.getState().reloadAssets();
      const title = deck.filename.replace(/\.[^.]+$/, "");
      const r = await api.librarySave<DeckData>({ id: uid(), kind: "deck", title, subtitle: `${deck.slides.length} slides · PowerPoint`, searchText: deck.slides.map((s) => s.texts.map((x) => x.text).join(" ")).join("\n"), data: deck });
      notifyLibraryChanged();
      toast.success(`Imported ${deck.slides.length} slides`, {
        id: t,
        description: deck.warnings.slice(0, 3).join(" · ") || "Add it to the service or preview it now.",
        action: { label: "Add to service", onClick: () => add(r) },
      });
      stage(r);
    } catch (e) {
      toast.error("PowerPoint import failed", { id: t, description: errorMessage(e) });
    }
  };

  const listView = (
      <ScrollArea className="min-h-0 flex-1">
        {list.length === 0 ? (
          <EmptyState icon={<Icon />} title={q ? "No matches" : "Nothing here yet"} description={meta.empty} />
        ) : (
          <div className="flex flex-col gap-px px-1.5 pb-2" role="listbox" onKeyDown={onKeys}>
            {list.map((r) => {
              const isDeck = r.kind === "deck";
              const n = isDeck ? (r.data as DeckData).slides.filter((s) => s.include).length : (r.data as PresentationData).slides.length;
              return (
                <ListRow key={r.id} selected={selected === r.id} onClick={() => stage(r)} onDoubleClick={() => add(r)}>
                  {isDeck ? <Presentation className="size-3.5 text-[#e9884a]" /> : <Icon className="size-3.5 text-muted-foreground" />}
                  <div className="flex min-w-0 flex-1 flex-col leading-tight">
                    <span className="truncate text-[12.5px] font-medium">{r.title}</span>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {(r.data as PresentationData).format === "marquee" ? `Marquee · ${n} announcements` : `${n} slides`}
                      {(r.data as PresentationData).source ? ` · from ${(r.data as PresentationData).source!.filename}` : ""}
                    </span>
                  </div>
                  {isDeck && <Badge variant="outline">PPTX</Badge>}
                  <Button size="icon-xs" variant="ghost" onClick={(e) => (e.stopPropagation(), add(r))} aria-label="Add to schedule">
                    <ListPlus />
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button size="icon-xs" variant="ghost" onClick={(e) => e.stopPropagation()} aria-label="More">
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      {!isDeck && (
                        <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "presentation", id: r.id })}>
                          <Pencil /> Edit
                        </DropdownMenuItem>
                      )}
                      {isDeck && (
                        <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "deck", id: r.id })}>
                          <FileText /> Slides and fidelity report
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem
                        onSelect={async () => {
                          await api.librarySave({ ...r, id: uid(), title: `${r.title} (copy)` });
                          notifyLibraryChanged();
                        }}
                      >
                        <Copy /> Duplicate
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={async () => {
                          await api.libraryDelete([r.id]);
                          notifyLibraryChanged();
                        }}
                      >
                        <Trash2 /> Archive
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </ListRow>
              );
            })}
          </div>
        )}
      </ScrollArea>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 p-2">
        <SearchBox value={q} onChange={setQ} placeholder={`Search ${SEARCH_LABEL[subtype]}…`} section={meta.section} className="flex-1" />
        <Button size="sm" onClick={() => useUI.getState().openEditor({ kind: "presentation", subtype })}>
          <Plus /> New
        </Button>
        {subtype === "announcement" ? null : subtype !== "slides" ? (
          <Button size="sm" variant="secondary" onClick={() => useUI.getState().setImportDocOpen(true, subtype === "sermon" ? "word" : "prayer")}>
            <FileUp /> Import document
          </Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => void importDeck()}>
            <FileUp /> Import PowerPoint
          </Button>
        )}
      </div>
      {subtype === "sermon" ? (
        // The Word: documents above, the scriptures sent Live below.
        <div className="min-h-0 flex-1">
          <ResizableGroup orientation="vertical" id="word-history">
            <ResizablePanel defaultSize="58" minSize="20">
              <div className="flex h-full flex-col">{listView}</div>
            </ResizablePanel>
            <ResizableHandle />
            <ResizablePanel defaultSize="42" minSize="15">
              <ScriptureHistory />
            </ResizablePanel>
          </ResizableGroup>
        </div>
      ) : (
        listView
      )}
    </div>
  );
}
