/* Lower-third library, field values and live cues: Preview, Show, Update Live, Hide, Hide All,
 * Retrigger (LTH01–LTH06). */
import * as React from "react";
import { Eye, EyeOff, FileUp, Layers, MoreHorizontal, Package, PackageOpen, Pencil, Plus, RefreshCw, RotateCcw, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Checkbox, EmptyState, Field, ScrollArea, Switch, Label } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { api, assetUrl, errorMessage, pickFiles } from "@/lib/api";
import type { LowerThirdData, LowerThirdField, OverlayCue, OverlayKey, Resource, ScriptureSnapshot } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { defaultLowerThird, defaultOverlayKey, ltMotionOf, OVERLAY_PREVIEW_BG } from "@/render/defaults";
import { guessKey, loadVideoFrame } from "@/render/keyer";
import { hiddenByLogo } from "@/render/ltImage";
import { LowerThirdLayer, ScaledCanvas } from "@/render/SlideRenderer";
import { canvasFor } from "@/render/layout";
import { usePresent } from "@/state/present";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { ImageFieldInput } from "../editors/LogoPicker";
import { exportLtPack, importLtPacks } from "../services/ltPacks";
import { KitFilter, KitHeading, useInstalledKits } from "./KitFilter";
import { groupByKit, useKitFilter } from "./themeKits";

export function LowerThirdsPanel() {
  const lts = useWorkspace((s) => s.lowerThirds);
  const all = Object.values(lts).sort((a, b) => a.title.localeCompare(b.title));
  const kits = useInstalledKits();
  const filter = useKitFilter((s) => s.value);
  const groups = groupByKit(all, kits, filter);
  const headings = filter === "all" && kits.length > 0;
  const list = groups.flatMap((g) => g.items);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const selected = (selectedId && lts[selectedId]) || list[0] || null;
  const [exporting, setExporting] = React.useState(false);

  return (
    <div className="flex h-full min-h-0">
      <div className="flex w-[44%] min-w-[220px] flex-col border-r border-hairline">
        <div className="flex items-center gap-1.5 p-2">
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted-foreground">Templates</span>
          <KitFilter className="h-6 max-w-36 min-w-0 shrink px-2" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="xs" className="shrink-0">
                <Plus /> New
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "lowerthird", subtype: "speaker" })}>Speaker name & role</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "lowerthird", subtype: "announcement" })}>Announcement</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "lowerthird", subtype: "scripture" })}>Scripture</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void importOverlay()}>
                <FileUp /> Import PNG / WebM / MOV / MP4…
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void importLtPacks().then((id) => id && setSelectedId(id))}>
                <PackageOpen /> Import pack (.altarlt)…
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!all.length} onSelect={() => setExporting(true)}>
                <Package /> Export pack…
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <ScrollArea className="min-h-0 flex-1">
          {list.length === 0 ? (
            <EmptyState icon={<Layers />} title="No lower thirds" description="Design names, roles and announcements, or import transparent artwork." />
          ) : (
            <div className="flex flex-col gap-1 px-2 pb-2">
              {groups.map((g) => (
                <React.Fragment key={g.kit?.id ?? "own"}>
                  {headings && <KitHeading kit={g.kit} count={g.items.length} />}
                  {g.items.map((r) => (
                    <button
                      key={r.id}
                      onClick={() => setSelectedId(r.id)}
                      onDoubleClick={() => useUI.getState().openEditor({ kind: "lowerthird", id: r.id })}
                      className={cn("flex items-center gap-2 overflow-hidden rounded-lg border-2 bg-panel-sunken text-left", selected?.id === r.id ? "border-primary" : "border-transparent hover:border-hairline-strong")}
                    >
                      <div className="checkerboard relative aspect-video w-24 shrink-0">
                        <LtThumb data={r.data} />
                      </div>
                      <div className="min-w-0 flex-1 py-1">
                        <div className="truncate text-[12px] font-medium">{r.title}</div>
                        <div className="truncate text-[10.5px] text-muted-foreground">{r.data.pack ? r.data.pack.name : r.data.source === "imported" ? "Imported" : `${r.data.fields.length} fields`}</div>
                      </div>
                      <LiveDot id={r.id} />
                    </button>
                  ))}
                </React.Fragment>
              ))}
            </div>
          )}
        </ScrollArea>
      </div>
      <div className="min-w-0 flex-1">{selected ? <CueControl key={selected.id} template={selected} /> : null}</div>
      {exporting && <ExportPackDialog templates={all} initial={selected?.id} onClose={() => setExporting(false)} />}
    </div>
  );
}

function ExportPackDialog({ templates, initial, onClose }: { templates: Resource<LowerThirdData>[]; initial?: string; onClose: () => void }) {
  const [picked, setPicked] = React.useState<Set<string>>(() => new Set(initial ? [initial] : templates.map((t) => t.id)));
  const [name, setName] = React.useState("My lower thirds");
  const [author, setAuthor] = React.useState(() => useWorkspace.getState().settings.church.name);
  const [version, setVersion] = React.useState("1.0.0");
  const [busy, setBusy] = React.useState(false);
  const chosen = templates.filter((t) => picked.has(t.id));
  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const run = async () => {
    setBusy(true);
    const ok = await exportLtPack(chosen, { name: name.trim() || "Lower thirds", author: author.trim(), version: version.trim() });
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Export lower-third pack</DialogTitle>
          <DialogDescription>Saves the chosen templates and their images as one .altarlt file that any Altar Studio can import.</DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-[1fr_1fr_90px] gap-2">
          <Field label="Pack name">
            <Input value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Author">
            <Input value={author} onChange={(e) => setAuthor(e.target.value)} />
          </Field>
          <Field label="Version">
            <Input value={version} onChange={(e) => setVersion(e.target.value)} />
          </Field>
        </div>
        <ScrollArea className="h-56 rounded-lg border border-hairline">
          <div className="flex flex-col p-1">
            {templates.map((t) => (
              <label key={t.id} className="flex items-center gap-2 rounded-md px-2 py-1 text-[12px] hover:bg-panel-raised">
                <Checkbox checked={picked.has(t.id)} onCheckedChange={(v) => toggle(t.id, v === true)} />
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
                <span className="truncate text-[10.5px] text-muted-foreground">{t.data.pack?.name ?? t.subtitle}</span>
              </label>
            ))}
          </div>
        </ScrollArea>
        <DialogFooter>
          <Button variant="ghost" size="sm" className="mr-auto" onClick={() => setPicked(picked.size === templates.length ? new Set() : new Set(templates.map((t) => t.id)))}>
            {picked.size === templates.length ? "Select none" : "Select all"}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void run()} disabled={busy || !chosen.length}>
            <Package /> Export {chosen.length}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function LiveDot({ id }: { id: string }) {
  const on = usePresent((s) => s.live?.overlays.some((o) => o.id === id));
  return on ? <Badge variant="live" className="mr-2">On air</Badge> : null;
}

function LtThumb({ data }: { data: LowerThirdData }) {
  return (
    <ScaledCanvas canvas={{ w: 1920, h: 1080 }} className="absolute inset-0" background="transparent">
      <LowerThirdLayer cue={{ id: "t", data }} mode="thumb" canvas={{ w: 1920, h: 1080 }} />
    </ScaledCanvas>
  );
}

function CueControl({ template }: { template: Resource<LowerThirdData> }) {
  const [data, setData] = React.useState<LowerThirdData>(() => structuredClone(template.data));
  const [autoHide, setAutoHide] = React.useState<number>(template.data.autoHideMs ?? 0);
  const [keepVisible, setKeepVisible] = React.useState(!!template.data.keepVisible);
  const live = usePresent((s) => s.live);
  const aspect = useWorkspace((s) => s.settings.aspect);
  const onAir = live?.overlays.find((o) => o.id === template.id);
  const hideTimer = React.useRef<ReturnType<typeof setTimeout>>(undefined);

  // Scripture-bound fields follow the committed passage (LTH02) without retriggering the entry animation.
  const liveRef = live?.live;
  React.useEffect(() => {
    if (!liveRef || liveRef.kind !== "scripture") return;
    const slide = liveRef.slides[liveRef.index];
    const ref = slide?.footer?.text?.split("  ·  ")[0] ?? liveRef.title;
    const verse = slide?.text?.lines.join(" ") ?? "";
    const next = {
      ...data,
      fields: data.fields.map((f) => (f.binding === "scripture.reference" ? { ...f, value: ref } : f.binding === "scripture.text" ? { ...f, value: verse } : f.binding === "item.title" ? { ...f, value: liveRef.title } : f)),
    };
    if (JSON.stringify(next.fields) !== JSON.stringify(data.fields)) {
      setData(next);
      if (onAir) void api.liveOverlay("update", cue(next));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveRef?.itemId, liveRef?.index]);

  const cue = (d = data): OverlayCue => {
    const motion = ltMotionOf(useWorkspace.getState().settings);
    return {
      id: template.id,
      revision: template.revision,
      title: template.title,
      data: d,
      itemId: live?.live?.itemId,
      keepVisible,
      nonce: onAir?.nonce,
      // Still templates never animate. Overlays kept visible across items, or with their own
      // auto-hide, don't use the global clear time: they stay up instead of looping.
      motion: { ...motion, enabled: motion.enabled && !d.still, clearAfterSec: keepVisible || autoHide > 0 ? 0 : motion.clearAfterSec },
    };
  };

  const show = async () => {
    try {
      await api.liveOverlay("show", cue());
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (autoHide > 0) {
        const id = template.id;
        hideTimer.current = setTimeout(() => {
          // Only hide if this exact cue instance is still on air (no stale timer can hide a newer cue).
          const cur = usePresent.getState().live?.overlays.find((o) => o.id === id);
          if (cur && cur.nonce === (onAir?.nonce ?? 0) + 1) void api.liveOverlay("hide", { id });
        }, autoHide);
      }
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };

  const overflow = useFieldOverflow(data);

  // A logo picked and adjusted here is saved to the template straight away, so it is there next
  // time; the other fields keep their values here until "Save field values to template".
  const saveImage = async (key: string, patch: Pick<LowerThirdField, "value" | "adjust">) => {
    const apply = (fields: LowerThirdField[]) => fields.map((x) => (x.key === key ? { ...x, ...patch } : x));
    setData((d) => ({ ...d, fields: apply(d.fields) }));
    try {
      await api.librarySave({ ...template, data: { ...template.data, fields: apply(template.data.fields) } });
      await useWorkspace.getState().reloadKind("lowerthird");
    } catch (e) {
      toast.error("Could not save the logo to the template", { description: errorMessage(e) });
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-hairline px-3 py-2">
        <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold">{template.title}</span>
        {onAir && <Badge variant="live">On air</Badge>}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label="Template actions">
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => useUI.getState().openEditor({ kind: "lowerthird", id: template.id })}>
              <Pencil /> Edit template
            </DropdownMenuItem>
            <DropdownMenuItem
              onSelect={async () => {
                await api.librarySave({ ...template, data: { ...data, autoHideMs: autoHide, keepVisible } });
                await useWorkspace.getState().reloadKind("lowerthird");
                toast.success("Field values saved to template");
              }}
            >
              <RefreshCw /> Save values to template
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={async () => {
                await api.libraryDelete([template.id]);
                await useWorkspace.getState().reloadKind("lowerthird");
              }}
            >
              <Trash2 /> Archive
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <div className="flex flex-col gap-3 p-3">
          <div className="checkerboard relative overflow-hidden rounded-md">
            <ScaledCanvas canvas={canvasFor(aspect)} className="aspect-video w-full" background={OVERLAY_PREVIEW_BG}>
              <LowerThirdLayer cue={{ id: "preview", data }} mode="thumb" canvas={canvasFor(aspect)} />
            </ScaledCanvas>
            <span className="absolute top-1.5 left-1.5 rounded bg-preview px-1 text-[9.5px] font-bold text-black uppercase">Preview</span>
          </div>
          {data.fields.map((f, i) => {
            const setValue = (value: string) => setData((d) => ({ ...d, fields: d.fields.map((x, j) => (j === i ? { ...x, value } : x)) }));
            return (
              <Field key={f.key} label={<span className="flex items-center gap-1.5">{f.label}{f.binding && f.binding !== "none" && <Badge variant="secondary" className="normal-case">↔ {f.binding}</Badge>}{overflow[f.key] && <Badge variant="warning">May wrap</Badge>}</span>}>
                {f.type === "image" ? (
                  <ImageFieldInput field={f} data={data} onChange={(patch) => void saveImage(f.key, patch)} />
                ) : (
                  <Input value={f.value} disabled={f.binding === "clock.time"} placeholder={f.binding === "clock.time" ? "Shows the current time" : undefined} onChange={(e) => setValue(e.target.value)} />
                )}
              </Field>
            );
          })}
          <div className="flex items-center gap-4">
            <Label className="gap-2">
              <Switch checked={keepVisible} onCheckedChange={setKeepVisible} /> Keep visible across items
            </Label>
            <Label className="gap-2">
              Auto-hide
              <Input type="number" min={0} step={1} value={autoHide / 1000} onChange={(e) => setAutoHide(Math.max(0, Number(e.target.value) * 1000))} className="h-7 w-16" />
              s
            </Label>
          </div>
        </div>
      </ScrollArea>
      <div className="grid grid-cols-2 gap-1.5 border-t border-hairline p-2">
        {!onAir ? (
          <Button variant="live" className="col-span-2" onClick={() => void show()}>
            <Send /> Show
          </Button>
        ) : (
          <>
            <Button onClick={() => void api.liveOverlay("update", cue())}>
              <Send /> Update Live
            </Button>
            <Button variant="secondary" onClick={() => void api.liveOverlay("hide", { id: template.id })}>
              <EyeOff /> Hide
            </Button>
            <Button variant="secondary" onClick={() => void api.liveOverlay("retrigger", cue())}>
              <RotateCcw /> Retrigger
            </Button>
          </>
        )}
        <Button variant="ghost" className={onAir ? "" : "col-span-2"} onClick={() => void api.liveOverlay("hideAll")}>
          <Eye /> Hide all overlays
        </Button>
      </div>
    </div>
  );
}

/** Flag text fields that may wrap or overflow their box before commit (LTH02). */
function useFieldOverflow(data: LowerThirdData) {
  return React.useMemo(() => {
    const out: Record<string, boolean> = {};
    const ctx = document.createElement("canvas").getContext("2d")!;
    for (const el of data.elements) {
      if (el.type !== "text" || !el.text || hiddenByLogo(el, data)) continue;
      const ls = (el.style?.letterSpacing ?? 0) * (el.style?.fontSize ?? 40);
      const keys = [...el.text.matchAll(/\{\{\s*([\w.]+)\s*\}\}/g)].map((m) => m[1]);
      const text = el.text.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, k) => data.fields.find((f) => f.key === k)?.value ?? "");
      ctx.font = `${el.style?.fontWeight ?? 500} ${el.style?.fontSize ?? 40}px "${el.style?.fontFamily ?? "Inter Variable"}"`;
      const w = ctx.measureText(el.style?.uppercase ? text.toUpperCase() : text).width + ls * text.length;
      const lines = Math.ceil(w / el.w);
      const h = lines * (el.style?.fontSize ?? 40) * (el.style?.lineHeight ?? 1.2);
      if (h > el.h + 1) keys.forEach((k) => (out[k] = true));
    }
    return out;
  }, [data]);
}

async function importOverlay() {
  const paths = await pickFiles({ title: "Import overlay", filters: [{ name: "Overlays", extensions: ["png", "webm", "mov", "mp4", "m4v"] }] });
  if (!paths.length) return;
  const res = await api.assetImport(paths);
  const a = res[0]?.asset;
  if (!a) return toast.error("Import failed", { description: res[0]?.error });
  useWorkspace.getState().upsertAsset(a);
  if (a.kind === "image" && a.ext !== "png") toast.warning("Only PNG images carry transparency");
  // MP4/H.264 has no alpha channel: look at a frame and propose a key (black, green/blue
  // screen or packed alpha matte). The operator can change it in the template editor.
  let key: OverlayKey | undefined;
  if (a.kind === "video" && ["mp4", "m4v"].includes(a.ext.toLowerCase())) {
    const src = assetUrl(a.path);
    let guess: ReturnType<typeof guessKey> = "none";
    try {
      if (src) guess = guessKey(await loadVideoFrame(src));
    } catch {
      guess = "none";
    }
    key = typeof guess === "string" ? defaultOverlayKey(guess) : defaultOverlayKey("chroma", guess.color);
    const label = { none: "", black: "a black background (luma key)", chroma: "a coloured screen (chroma key)", "matte-right": "a side-by-side alpha matte", "matte-bottom": "a stacked alpha matte" }[key.mode];
    if (key.mode === "none") toast.info("MP4 has no transparency", { description: "Choose how to key it under Imported artwork → Keying in the editor." });
    else toast.success("MP4 keying applied", { description: `Detected ${label}. Fine-tune it under Imported artwork → Keying.` });
  }
  const data: LowerThirdData = {
    ...defaultLowerThird("announcement"),
    source: "imported",
    elements: [],
    fields: [],
    imported: { assetHash: a.hash, x: 0, y: 0, w: 1920, h: 1080, loop: false, end: "hold", key },
  };
  const r = await api.librarySave<LowerThirdData>({ id: uid(), kind: "lowerthird", title: a.name.replace(/\.[^.]+$/, ""), subtitle: "Imported", searchText: a.name, data });
  await useWorkspace.getState().reloadKind("lowerthird");
  useUI.getState().openEditor({ kind: "lowerthird", id: r.id });
}

export type { ScriptureSnapshot };
