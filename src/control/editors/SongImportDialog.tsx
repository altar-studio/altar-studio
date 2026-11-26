/* Bulk UTF-8 text and Word (.docx) import with parsing preview, validation and per-file results (FR03).
 * Failed files never leave partial songs: only fully valid songs are committed, in one batch. */
import * as React from "react";
import { AlertTriangle, CheckCircle2, FileText, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge, Checkbox, ScrollArea } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { api, errorMessage, pickFiles } from "@/lib/api";
import { buildSearchText, songSubtitle } from "@/lib/search";
import { parseSongText, songTextFromDocBlocks, type ParsedSong } from "@/lib/songtext";
import { cn, uid } from "@/lib/utils";
import { songSlideChunks } from "@/render/layout";
import { notifyLibraryChanged } from "../resources/SongsPanel";

interface FileResult {
  path: string;
  name: string;
  parsed?: ParsedSong;
  error?: string;
  include: boolean;
  duplicateOf?: string;
}

export function SongImportDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const [results, setResults] = React.useState<FileResult[]>([]);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [active, setActive] = React.useState(0);
  const cancelled = React.useRef(false);

  React.useEffect(() => {
    if (!open) {
      setResults([]);
      setProgress(0);
    }
  }, [open]);

  const choose = async () => {
    const paths = await pickFiles({ title: "Import songs and hymns", multiple: true, filters: [{ name: "Lyrics (text or Word)", extensions: ["txt", "docx"] }] });
    if (!paths.length) return;
    setBusy(true);
    cancelled.current = false;
    const out: FileResult[] = [];
    for (let i = 0; i < paths.length; i++) {
      if (cancelled.current) break;
      const path = paths[i];
      const name = path.split(/[\\/]/).pop() ?? path;
      try {
        const ext = name.split(".").pop()?.toLowerCase();
        let parsed: ParsedSong;
        if (ext === "doc") throw new Error("Legacy .doc files are not supported. Open it in Word and save as .docx.");
        if (ext === "docx") {
          // Blank paragraphs are kept: they are how stanzas are separated in Word.
          const doc = songTextFromDocBlocks(await api.docxExtract(path, true));
          parsed = parseSongText(doc.text, name);
          parsed.warnings.unshift(...doc.warnings);
        } else {
          parsed = parseSongText(await api.readTextFile(path), name);
        }
        let duplicateOf: string | undefined;
        if (parsed.title) {
          const dupes = await api.libraryList({ kind: "song", query: parsed.title, limit: 5 });
          duplicateOf = dupes.find((d) => d.title.toLowerCase() === parsed.title.toLowerCase())?.title;
        }
        out.push({ path, name, parsed, include: parsed.errors.length === 0 && !duplicateOf, duplicateOf });
      } catch (e) {
        out.push({ path, name, error: errorMessage(e), include: false });
      }
      setProgress(Math.round(((i + 1) / paths.length) * 100));
      setResults([...out]);
    }
    setBusy(false);
  };

  const commit = async () => {
    const chosen = results.filter((r) => r.include && r.parsed && !r.parsed.errors.length);
    if (!chosen.length) return;
    try {
      await api.librarySaveBatch(
        chosen.map((r) => ({
          id: uid(),
          kind: "song" as const,
          title: r.parsed!.title,
          subtitle: songSubtitle(r.parsed!.data),
          searchText: buildSearchText("song", r.parsed!.title, r.parsed!.data),
          data: r.parsed!.data,
        })),
      );
      notifyLibraryChanged();
      toast.success(`Imported ${chosen.length} song${chosen.length > 1 ? "s" : ""}`);
      onOpenChange(false);
    } catch (e) {
      toast.error("Import failed — nothing was saved", { description: errorMessage(e) });
    }
  };

  const cur = results[active];
  return (
    <Dialog open={open} onOpenChange={(v) => !busy && onOpenChange(v)}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle>Import songs and hymns</DialogTitle>
          <DialogDescription>
            Word (.docx) or UTF-8 .txt files. In Word, leave a blank line between stanzas; a Title or Heading-styled first line becomes the title. Text files take optional “Title:”, “Author:”, “Number:”, “Order:” lines and section labels such as [Verse 1], [Chorus]. Review every song before importing; possible duplicates are not merged.
          </DialogDescription>
        </DialogHeader>
        {results.length === 0 ? (
          <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-hairline-strong p-10">
            <FileText className="size-8 text-muted-foreground" />
            <Button onClick={() => void choose()} disabled={busy}>
              Choose .docx or .txt files…
            </Button>
          </div>
        ) : (
          <div className="grid h-[420px] grid-cols-[260px_1fr] gap-3">
            <ScrollArea className="rounded-lg border border-hairline">
              <div className="flex flex-col p-1">
                {results.map((r, i) => {
                  const ok = r.parsed && !r.parsed.errors.length;
                  return (
                    <div key={r.path} onClick={() => setActive(i)} className={cn("flex items-center gap-2 rounded-md px-2 py-1.5 text-[12px]", i === active ? "bg-primary/18" : "hover:bg-panel-raised")}>
                      <Checkbox
                        checked={r.include}
                        disabled={!ok}
                        onCheckedChange={(v) => setResults((rs) => rs.map((x, j) => (j === i ? { ...x, include: v === true } : x)))}
                        onClick={(e) => e.stopPropagation()}
                      />
                      {ok ? (r.duplicateOf ? <AlertTriangle className="size-3.5 text-warning" /> : <CheckCircle2 className="size-3.5 text-success" />) : <XCircle className="size-3.5 text-destructive" />}
                      <span className="min-w-0 flex-1 truncate">{r.parsed?.title || r.name}</span>
                    </div>
                  );
                })}
              </div>
            </ScrollArea>
            <ScrollArea className="rounded-lg border border-hairline">
              {cur && (
                <div className="flex flex-col gap-2 p-3 text-[12.5px]">
                  <div className="font-display text-base font-semibold">{cur.parsed?.title || cur.name}</div>
                  {cur.error && <div className="text-destructive">{cur.error}</div>}
                  {cur.duplicateOf && <Badge variant="warning">Possible duplicate of “{cur.duplicateOf}” — not selected by default</Badge>}
                  {cur.parsed?.errors.map((e) => (
                    <div key={e} className="flex items-center gap-1.5 text-destructive">
                      <XCircle className="size-3.5" /> {e}
                    </div>
                  ))}
                  {cur.parsed?.warnings.map((w) => (
                    <div key={w} className="flex items-center gap-1.5 text-warning">
                      <AlertTriangle className="size-3.5" /> {w}
                    </div>
                  ))}
                  {cur.parsed && (
                    <>
                      <div className="text-muted-foreground">
                        {cur.parsed.data.contentType === "hymn" ? "Hymn" : "Song"}
                        {cur.parsed.data.authors.length ? ` · ${cur.parsed.data.authors.join(", ")}` : ""}
                        {cur.parsed.data.hymnNumber ? ` · #${cur.parsed.data.hymnNumber}` : ""}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {cur.parsed.data.arrangement.map((id, k) => (
                          <Badge key={k} variant="secondary">
                            {cur.parsed!.data.sections.find((s) => s.id === id)?.short}
                          </Badge>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        {songSlideChunks(cur.parsed.data).map((c) => (
                          <div key={c.key} className="rounded-md bg-panel-sunken p-2">
                            <div className="mb-1 text-[10px] font-semibold text-muted-foreground">{c.short}</div>
                            <div className="whitespace-pre-wrap">{c.lines.join("\n")}</div>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </div>
              )}
            </ScrollArea>
          </div>
        )}
        <DialogFooter>
          {busy && (
            <>
              <span className="mr-auto text-xs text-muted-foreground">Reading files… {progress}%</span>
              <Button variant="ghost" onClick={() => (cancelled.current = true)}>
                Cancel
              </Button>
            </>
          )}
          {!busy && results.length > 0 && (
            <>
              <span className="mr-auto text-xs text-muted-foreground">
                {results.filter((r) => r.include).length} of {results.length} selected
              </span>
              <Button variant="ghost" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button onClick={() => void commit()} disabled={!results.some((r) => r.include)}>
                Import selected
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
