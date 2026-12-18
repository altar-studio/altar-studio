/* Document import workflow (DOC02): choose a document and a target, review detected blocks beside
 * their source, correct roles, split/merge/reorder/exclude, preview the generated resources, then
 * commit them together (atomic batch, undoable as one import). */
import * as React from "react";
import { ArrowDown, ArrowUp, BookOpen, CheckCircle2, CircleDashed, FileText, HandHeart, Merge, Mic2, Music, Scissors, Shuffle, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Checkbox, Label, ScrollArea } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { SimpleSelect } from "@/components/ui/menu";
import { api, errorMessage, inTauri, pickFiles } from "@/lib/api";
import { validateReference } from "@/lib/bible";
import { extractDocument, generate, proposeRoles, type BlockRole, type Extracted, type Generated, type ImportTarget, type ReviewBlock } from "@/lib/docparse";
import { itemFromResource, newGroup, scriptureItem } from "@/lib/items";
import { defaultParserFor, PARSERS, parserById, parserOptions } from "@/lib/parsers";
import { loadPassage } from "@/lib/scriptureRefs";
import { buildSearchText, songSubtitle } from "@/lib/search";
import type { PresentationData, Resource, ScheduleItem, SongData } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { buildItemSlides } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { notifyLibraryChanged } from "../resources/SongsPanel";

const TARGETS: { value: ImportTarget; label: string; icon: React.ComponentType<{ className?: string }>; hint: string }[] = [
  { value: "word", label: "The Word", icon: Mic2, hint: "Teaching outline → theme and series, sections, one slide per point ending with its scriptures" },
  { value: "prayer", label: "Prayer", icon: HandHeart, hint: "Prayer lines → Prayer 1, 2… each with its scripture" },
  { value: "song", label: "Song", icon: Music, hint: "Verses, choruses and bridges" },
  { value: "hymn", label: "Hymn", icon: BookOpen, hint: "Numbered verses and refrain, hymn number" },
  { value: "mixed", label: "Mixed service", icon: Shuffle, hint: "Several prayers, hymns and sermon sections" },
];

const ROLE_OPTIONS: { value: BlockRole; label: string }[] = [
  { value: "title", label: "Title" },
  { value: "heading", label: "Heading / section" },
  { value: "point", label: "Point / prayer" },
  { value: "body", label: "Body text" },
  { value: "lyrics", label: "Lyrics" },
  { value: "scripture", label: "Scripture reference" },
  { value: "verse", label: "Scripture text" },
  { value: "note", label: "Private note" },
  { value: "ignore", label: "Exclude" },
];

export function DocumentImportDialog() {
  const open = useUI((s) => s.importDocOpen);
  const setOpen = useUI((s) => s.setImportDocOpen);
  const openTarget = useUI((s) => s.importDocTarget);
  const [target, setTarget] = React.useState<ImportTarget>("prayer");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [doc, setDoc] = React.useState<Extracted | null>(null);
  const [blocks, setBlocks] = React.useState<ReviewBlock[]>([]);
  const [addToService, setAddToService] = React.useState(true);
  const [makeScripture, setMakeScripture] = React.useState(true);
  const cancel = React.useRef({ cancelled: false });
  const bibles = useWorkspace((s) => s.bibles);
  const translation = useWorkspace((s) => s.settings.defaultTranslation);
  const pack = bibles.find((b) => b.id === translation) ?? bibles[0] ?? null;
  const lc = useWorkspace((s) => s.layout)();
  const settings = useWorkspace((s) => s.settings);
  // Sermons and prayers use the parser chosen in Settings → Document import; it can be switched here.
  const parserTarget = target === "prayer" ? "prayer" : "word";
  const usesParser = target === "word" || target === "prayer" || target === "mixed";
  const [parserId, setParserId] = React.useState<string | null>(null);
  const parser = parserId ? parserById(parserId) : defaultParserFor(settings, parserTarget);
  const choice = React.useMemo(() => ({ parser, options: parserOptions(settings, parser) }), [parser, settings]);
  const parserChoices = PARSERS.filter((p) => p.targets.includes(parserTarget));
  const choiceFor = (t: ImportTarget, id: string | null = parserId) => {
    const pt = t === "prayer" ? "prayer" : "word";
    const picked = id ? parserById(id) : null;
    const p = picked && picked.targets.includes(pt) ? picked : defaultParserFor(settings, pt);
    return { parser: p, options: parserOptions(settings, p) };
  };

  React.useEffect(() => {
    if (open) setTarget(openTarget); // starts on the tab it was opened from: The Word or Prayer
    else {
      setDoc(null);
      setBlocks([]);
      setBusy(null);
      setParserId(null);
    }
  }, [open, openTarget]);

  const generated = React.useMemo(() => (doc ? generate(blocks, target, { filename: doc.filename, hash: doc.hash }, choice) : []), [blocks, target, doc, choice]);
  const refs = React.useMemo(() => {
    // One entry per passage: "1Jhn.5:14-15" in a line and "1 John 5:14-15" above its text are the same.
    const seen = new Set<string>();
    const out: { ref: string; status: ReturnType<typeof validateReference> }[] = [];
    for (const r of new Set(generated.flatMap((g) => g.pendingRefs))) {
      const status = validateReference(r, pack);
      const key = status.state === "complete" ? status.canonical : r.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ ref: r, status });
    }
    return out;
  }, [generated, pack]);

  const choose = async () => {
    if (!inTauri) return toast.error("Document import needs the desktop app");
    const [path] = await pickFiles({ title: "Import a document", filters: [{ name: "Documents", extensions: ["docx", "pdf", "txt"] }] });
    if (!path) return;
    cancel.current = { cancelled: false };
    setBusy("Reading document…");
    try {
      const ex = await extractDocument(path, cancel.current, (p) => setBusy(`Reading PDF… ${p}%`), { lyrics: target === "song" || target === "hymn" });
      setDoc(ex);
      setBlocks(proposeRoles(ex.blocks, target, choiceFor(target)));
    } catch (e) {
      toast.error("Could not import this document", { description: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const update = (i: number, patch: Partial<ReviewBlock>) => setBlocks((bs) => bs.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const merge = (i: number) =>
    setBlocks((bs) => (i >= bs.length - 1 ? bs : [...bs.slice(0, i), { ...bs[i], text: `${bs[i].text}\n${bs[i + 1].text}`, refs: [...bs[i].refs, ...bs[i + 1].refs], locator: `${bs[i].locator}–${bs[i + 1].locator}` }, ...bs.slice(i + 2)]));
  const split = (i: number) =>
    setBlocks((bs) => {
      const lines = bs[i].text.split("\n");
      if (lines.length < 2) return bs;
      const mid = Math.ceil(lines.length / 2);
      return [...bs.slice(0, i), { ...bs[i], text: lines.slice(0, mid).join("\n") }, { ...bs[i], id: uid(), text: lines.slice(mid).join("\n") }, ...bs.slice(i + 1)];
    });
  const move = (i: number, d: number) =>
    setBlocks((bs) => {
      const j = i + d;
      if (j < 0 || j >= bs.length) return bs;
      const a = [...bs];
      [a[i], a[j]] = [a[j], a[i]];
      return a;
    });

  const commit = async () => {
    if (!generated.length) return;
    setBusy("Creating resources…");
    try {
      const resources = generated.map((g) => ({
        id: uid(),
        kind: g.kind,
        title: g.title,
        subtitle: g.kind === "song" ? songSubtitle(g.data as SongData) : (g.data as PresentationData).subtype === "prayer" ? "Prayer" : "The Word",
        searchText: buildSearchText(g.kind, g.title, g.data),
        data: g.data,
      }));
      // One transaction: every resource is created, or none (DOC06).
      const saved = await api.librarySaveBatch(resources);
      notifyLibraryChanged();
      const scheduleItems: ScheduleItem[] = [];
      if (addToService && useService.getState().current) {
        for (const r of saved) {
          const it = itemFromResource(r as Resource);
          if (it) scheduleItems.push(it);
        }
        if (makeScripture && pack) {
          for (const { status } of refs) {
            if (status.state !== "complete") continue;
            try {
              const snap = await loadPassage(pack, {
                translation: pack.id,
                book: status.book.id,
                chapter: status.chapter,
                start: status.start,
                end: status.end,
                ranges: status.ranges.length > 1 ? status.ranges : undefined,
              });
              scheduleItems.push(scriptureItem(snap));
            } catch {
              /* stays pending */
            }
          }
        }
        if (scheduleItems.length > 1) useService.getState().addNodes([newGroup(doc!.filename.replace(/\.[^.]+$/, "").toUpperCase(), scheduleItems)]);
        else if (scheduleItems.length) useService.getState().addNodes(scheduleItems);
      }
      const ids = saved.map((r) => r.id);
      toast.success(`Imported ${saved.length} resource${saved.length === 1 ? "" : "s"}`, {
        description: scheduleItems.length ? "Added to the service as a group. Nothing was sent live." : "Saved to the library.",
        duration: 10000,
        action: {
          label: "Undo import",
          onClick: async () => {
            await api.libraryDelete(ids, true);
            notifyLibraryChanged();
            toast("Import undone (schedule entries remain until you remove them)");
          },
        },
      });
      setOpen(false);
    } catch (e) {
      toast.error("Import failed — nothing was created", { description: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
      <DialogContent className="flex h-[88vh] max-w-[min(1320px,96vw)] flex-col gap-0 p-0" onInteractOutside={(e) => e.preventDefault()}>
        <DialogHeader className="border-b border-hairline px-5 py-3">
          <DialogTitle>Import a document</DialogTitle>
          <DialogDescription>DOCX, text PDF or UTF-8 TXT. Parsed locally on this computer — review everything before it is created. Nothing goes live automatically.</DialogDescription>
        </DialogHeader>
        <div className="flex items-center gap-2 border-b border-hairline px-5 py-2.5">
          {TARGETS.map((t) => (
            <button
              key={t.value}
              onClick={() => {
                setTarget(t.value);
                if (doc) setBlocks(proposeRoles(doc.blocks, t.value, choiceFor(t.value)));
              }}
              title={t.hint}
              className={cn("flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium", target === t.value ? "border-primary bg-primary/15 text-foreground" : "border-hairline text-muted-foreground hover:text-foreground")}
            >
              <t.icon className="size-3.5" /> {t.label}
            </button>
          ))}
          {usesParser && (
            <div className="ml-2 flex items-center gap-1.5" title={parser.description}>
              <span className="text-[11px] text-muted-foreground">Parser</span>
              <SimpleSelect
                size="sm"
                className="h-7 w-[150px] text-[12px]"
                value={parser.id}
                options={parserChoices.map((p) => ({ value: p.id, label: p.name }))}
                onChange={(v) => {
                  setParserId(v);
                  if (doc) setBlocks(proposeRoles(doc.blocks, target, choiceFor(target, v)));
                }}
              />
            </div>
          )}
          <div className="ml-auto flex items-center gap-2">
            {doc && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <FileText className="size-3.5" /> {doc.filename}
              </span>
            )}
            <Button size="sm" variant={doc ? "secondary" : "default"} onClick={() => void choose()} disabled={!!busy}>
              {doc ? "Choose another…" : "Choose document…"}
            </Button>
          </div>
        </div>
        {!doc ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
            <FileText className="size-10 text-muted-foreground" />
            <div className="max-w-md text-sm text-muted-foreground">
              {busy ?? "Pick what the document contains, then choose the file. Legacy .doc, macro-enabled and scanned documents are not supported in this release."}
            </div>
            {busy && (
              <Button variant="ghost" size="sm" onClick={() => (cancel.current.cancelled = true)}>
                Cancel
              </Button>
            )}
          </div>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-[1.1fr_1fr]">
            <ScrollArea className="border-r border-hairline">
              <div className="flex flex-col gap-1.5 p-3">
                {doc.warnings.map((w) => (
                  <div key={w} className="rounded-md bg-warning/10 px-2.5 py-1.5 text-[12px] text-warning">
                    {w}
                  </div>
                ))}
                {blocks.map((b, i) => (
                  <div key={b.id} className={cn("group rounded-lg border p-2", b.role === "ignore" ? "border-dashed border-hairline opacity-45" : "border-hairline bg-panel-sunken/60")}>
                    <div className="mb-1 flex items-center gap-1.5">
                      <SimpleSelect size="sm" className="h-6 w-[150px] text-[11px]" value={b.role} onChange={(v) => update(i, { role: v })} options={ROLE_OPTIONS} />
                      <span className="font-mono text-[10px] text-muted-foreground">{b.locator}</span>
                      {b.refs.map((r) => (
                        <Badge key={r} variant="secondary" className="normal-case">
                          {r}
                        </Badge>
                      ))}
                      <div className="ml-auto flex opacity-0 group-hover:opacity-100">
                        <IconBtn label="Move up" onClick={() => move(i, -1)}>
                          <ArrowUp />
                        </IconBtn>
                        <IconBtn label="Move down" onClick={() => move(i, 1)}>
                          <ArrowDown />
                        </IconBtn>
                        <IconBtn label="Merge with next" onClick={() => merge(i)}>
                          <Merge />
                        </IconBtn>
                        <IconBtn label="Split in half" onClick={() => split(i)}>
                          <Scissors />
                        </IconBtn>
                        <IconBtn label={b.role === "ignore" ? "Include" : "Exclude"} onClick={() => update(i, { role: b.role === "ignore" ? "body" : "ignore" })}>
                          <X />
                        </IconBtn>
                      </div>
                    </div>
                    <div className={cn("text-[12.5px] whitespace-pre-wrap", b.role === "title" || b.role === "heading" ? "font-semibold" : "")}>{b.text}</div>
                  </div>
                ))}
              </div>
            </ScrollArea>
            <ScrollArea>
              <div className="flex flex-col gap-4 p-3">
                {generated.map((g) => (
                  <GeneratedPreview key={g.key} g={g} lc={lc} />
                ))}
                {refs.length > 0 && (
                  <div className="rounded-lg border border-hairline p-3">
                    <div className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Scripture references {pack ? `· validated against ${pack.abbreviation}` : ""}</div>
                    <div className="flex flex-col gap-1">
                      {refs.map(({ ref, status }) => (
                        <div key={ref} className="flex items-center gap-2 text-[12.5px]">
                          {status.state === "complete" ? <CheckCircle2 className="size-3.5 text-success" /> : <CircleDashed className="size-3.5 text-warning" />}
                          <span className="font-medium">{ref}</span>
                          <span className="text-muted-foreground">{status.state === "complete" ? "Resolved" : status.state === "empty" ? "" : `Pending — ${status.message}`}</span>
                        </div>
                      ))}
                    </div>
                    <p className="mt-2 text-[11px] text-muted-foreground">Quoted text in the document is kept as written. Scripture items are only created from your installed Bible pack for resolved references.</p>
                  </div>
                )}
              </div>
            </ScrollArea>
          </div>
        )}
        <DialogFooter className="border-t border-hairline px-5 py-3">
          {doc && (
            <div className="mr-auto flex items-center gap-4">
              <Label className="gap-2">
                <Checkbox checked={addToService} onCheckedChange={(v) => setAddToService(v === true)} /> Add to the current service
              </Label>
              {refs.some((r) => r.status.state === "complete") && (
                <Label className="gap-2">
                  <Checkbox checked={makeScripture} onCheckedChange={(v) => setMakeScripture(v === true)} disabled={!addToService} /> Add resolved scripture readings
                </Label>
              )}
            </div>
          )}
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={!!busy}>
            Cancel
          </Button>
          <Button onClick={() => void commit()} disabled={!doc || !generated.length || !!busy}>
            {busy ?? `Create ${generated.length} resource${generated.length === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground [&_svg]:size-3.5">
      {children}
    </button>
  );
}

function GeneratedPreview({ g, lc }: { g: Generated; lc: ReturnType<ReturnType<typeof useWorkspace.getState>["layout"]> }) {
  const slides = React.useMemo(() => {
    const kind = g.kind === "song" ? ((g.data as SongData).contentType === "hymn" ? "hymn" : "song") : (g.data as PresentationData).subtype === "prayer" ? "prayer" : "sermon";
    return buildItemSlides({ type: "item", id: g.key, kind, title: g.title, snapshot: g.data }, lc);
  }, [g, lc]);
  return (
    <div className="rounded-lg border border-hairline">
      <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
        <Badge>{g.kind === "song" ? ((g.data as SongData).contentType === "hymn" ? "Hymn" : "Song") : (g.data as PresentationData).subtype === "prayer" ? "Prayer" : "The Word"}</Badge>
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{g.title}</span>
        <span className="text-[11px] text-muted-foreground">{slides.length} slides</span>
      </div>
      {g.warnings.length > 0 && <div className="px-3 pt-2 text-[11.5px] text-warning">{g.warnings.join(" · ")}</div>}
      <div className="grid grid-cols-3 gap-1.5 p-2">
        {slides.slice(0, 9).map((s) => (
          <SlideView key={s.id} slide={s} className="aspect-video w-full overflow-hidden rounded" />
        ))}
      </div>
    </div>
  );
}
