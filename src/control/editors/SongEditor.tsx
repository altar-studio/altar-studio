/* Song and hymn editor: metadata, sections, arrangement with repeats, lines per slide and live
 * slide preview (FR01, FR02, FR04). */
import * as React from "react";
import { ArrowDown, ArrowUp, GripVertical, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Badge, Field, ScrollArea } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { fail, warnEmpty } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api";
import { buildSearchText, songSubtitle } from "@/lib/search";
import type { BackgroundRef, Resource, ScheduleItem, SectionType, SongData, SongSection } from "@/lib/types";
import { cn, uid } from "@/lib/utils";
import { buildItemSlides } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { notifyLibraryChanged } from "../resources/SongsPanel";
import { BackgroundPicker, EditorShell, Section, Segmented, TITLE_FIELD_ID, useDraft } from "./shared";

const SECTION_TYPES: { value: SectionType; label: string; short: string }[] = [
  { value: "verse", label: "Verse", short: "V" },
  { value: "chorus", label: "Chorus", short: "C" },
  { value: "prechorus", label: "Pre-Chorus", short: "PC" },
  { value: "bridge", label: "Bridge", short: "B" },
  { value: "refrain", label: "Refrain", short: "R" },
  { value: "tag", label: "Tag", short: "T" },
  { value: "intro", label: "Intro", short: "I" },
  { value: "ending", label: "Ending", short: "E" },
  { value: "custom", label: "Custom", short: "X" },
];

interface Draft {
  title: string;
  data: SongData;
}

function emptySong(): Draft {
  const v1: SongSection = { id: uid(), type: "verse", label: "Verse 1", short: "V1", text: "" };
  return {
    title: "",
    data: { contentType: "song", authors: [], tags: [], sections: [v1], arrangement: [v1.id], linesPerSlide: 2 },
  };
}

export function SongEditor({ id, onClose, snapshot, onSaveSnapshot }: { id?: string; onClose: () => void; snapshot?: Draft; onSaveSnapshot?: (d: Draft) => void }) {
  const [loaded, setLoaded] = React.useState<Resource<SongData> | null>(null);
  const { draft, set, undo, redo, canUndo, canRedo, reset, dirty } = useDraft<Draft>(snapshot ?? emptySong());
  const [active, setActive] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (!id) return;
    api.libraryGet<SongData>(id).then((r) => {
      setLoaded(r);
      reset({ title: r.title, data: r.data });
      setActive(r.data.sections[0]?.id ?? null);
    });
  }, [id, reset]);

  const d = draft.data;
  const setData = (patch: Partial<SongData>, merge = false) => set((x) => ({ ...x, data: { ...x.data, ...patch } }), { merge });
  const setSection = (sid: string, patch: Partial<SongSection>, merge = true) =>
    setData({ sections: d.sections.map((s) => (s.id === sid ? { ...s, ...patch } : s)) }, merge);

  const addSection = (type: SectionType) => {
    const t = SECTION_TYPES.find((x) => x.value === type)!;
    const n = d.sections.filter((s) => s.type === type).length + 1;
    const numbered = type === "verse" || n > 1;
    const s: SongSection = { id: uid(), type, label: numbered ? `${t.label} ${n}` : t.label, short: numbered ? `${t.short}${n}` : t.short, text: "" };
    setData({ sections: [...d.sections, s], arrangement: [...d.arrangement, s.id] });
    setActive(s.id);
  };
  const removeSection = (sid: string) => setData({ sections: d.sections.filter((s) => s.id !== sid), arrangement: d.arrangement.filter((a) => a !== sid) });

  const preview = React.useMemo(() => {
    const item: ScheduleItem = { type: "item", id: "song-preview", kind: d.contentType === "hymn" ? "hymn" : "song", title: draft.title || "Untitled", snapshot: d };
    return buildItemSlides(item, useWorkspace.getState().layout());
  }, [d, draft.title]);

  const save = async () => {
    if (!draft.title.trim()) return warnEmpty("Title", { description: "Give the song a title, then save again.", focus: TITLE_FIELD_ID });
    if (!d.sections.some((s) => s.text.trim())) return warnEmpty("Lyrics", { description: "Add at least one section with lyrics, then save again." });
    if (onSaveSnapshot) {
      onSaveSnapshot({ title: draft.title.trim(), data: d });
      onClose();
      return;
    }
    setSaving(true);
    try {
      if (!loaded) {
        const dupes = await api.libraryList({ kind: "song", query: draft.title, limit: 5 });
        const dup = dupes.find((x) => x.title.trim().toLowerCase() === draft.title.trim().toLowerCase());
        if (dup && !window.confirm(`A song called “${dup.title}” already exists. Save this as a separate song? (Songs are never merged automatically.)`)) {
          setSaving(false);
          return;
        }
      }
      await api.librarySave<SongData>(
        {
          id: loaded?.id ?? uid(),
          kind: "song",
          title: draft.title.trim(),
          subtitle: songSubtitle(d),
          searchText: buildSearchText("song", draft.title, d),
          data: d,
        },
        loaded?.revision,
      );
      notifyLibraryChanged();
      toast.success("Song saved", { description: "Services keep their prepared copy until you choose Update from library." });
      onClose();
    } catch (e) {
      fail("Could not save", { description: errorMessage(e) });
    } finally {
      setSaving(false);
    }
  };

  const activeSection = d.sections.find((s) => s.id === active) ?? d.sections[0];

  return (
    <EditorShell
      open
      onClose={() => (!dirty || window.confirm("Discard unsaved changes?")) && onClose()}
      title={onSaveSnapshot ? `Edit service copy: ${draft.title}` : loaded ? `Edit ${d.contentType}: ${loaded.title}` : "New song or hymn"}
      subtitle="Sections are written once and reused by the arrangement. A line with --- forces a slide break."
      history={{ undo, redo, canUndo, canRedo }}
      footer={
        <>
          <span className="mr-auto text-xs text-muted-foreground">{preview.length} slides</span>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : onSaveSnapshot ? "Apply to service item" : "Save song"}
          </Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[300px_1fr_360px]">
        <ScrollArea className="border-r border-hairline">
          <Section title="Details">
            <Field label="Title">
              <Input id={TITLE_FIELD_ID} value={draft.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }), { merge: true })} autoFocus={!id} />
            </Field>
            <Field label="Type">
              <Segmented value={d.contentType} onChange={(v) => setData({ contentType: v })} options={[{ value: "song", label: "Song" }, { value: "hymn", label: "Hymn" }]} />
            </Field>
            {d.contentType === "hymn" && (
              <div className="grid grid-cols-[1fr_80px] gap-2">
                <Field label="Hymnal">
                  <Input value={d.hymnal ?? ""} onChange={(e) => setData({ hymnal: e.target.value || undefined }, true)} />
                </Field>
                <Field label="Number">
                  <Input value={d.hymnNumber ?? ""} onChange={(e) => setData({ hymnNumber: e.target.value || undefined }, true)} />
                </Field>
              </div>
            )}
            <Field label="Authors" hint="Separate with semicolons">
              <Input value={d.authors.join("; ")} onChange={(e) => setData({ authors: e.target.value.split(";").map((s) => s.trim()).filter(Boolean) }, true)} />
            </Field>
            <Field label="Copyright notice">
              <Input value={d.copyright ?? ""} onChange={(e) => setData({ copyright: e.target.value || undefined }, true)} />
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="CCLI number">
                <Input value={d.ccli ?? ""} onChange={(e) => setData({ ccli: e.target.value || undefined }, true)} />
              </Field>
              <Field label="Language">
                <Input value={d.language ?? ""} onChange={(e) => setData({ language: e.target.value || undefined }, true)} placeholder="en" />
              </Field>
            </div>
            <Field label="Tags" hint="Comma separated">
              <Input value={d.tags.join(", ")} onChange={(e) => setData({ tags: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) }, true)} />
            </Field>
          </Section>
          <Section title="Look">
            <ThemeSelect value={d.themeId} onChange={(v) => setData({ themeId: v })} kind="song" />
            <Field label="Background override">
              <BackgroundPicker value={d.background} onChange={(b: BackgroundRef | undefined) => setData({ background: b })} allowNone />
            </Field>
          </Section>
        </ScrollArea>

        <div className="flex min-h-0 flex-col">
          <div className="border-b border-hairline p-4">
            <div className="mb-2 flex items-center gap-2">
              <h3 className="flex-1 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Arrangement</h3>
              <Field label="" className="flex-row items-center">
                <Segmented
                  value={String(d.linesPerSlide) as "0" | "1" | "2" | "4"}
                  onChange={(v) => setData({ linesPerSlide: Number(v) as SongData["linesPerSlide"] })}
                  options={[
                    { value: "1", label: "1 line" },
                    { value: "2", label: "2 lines" },
                    { value: "4", label: "4 lines" },
                    { value: "0", label: "Whole section" },
                  ]}
                />
              </Field>
            </div>
            <ArrangementEditor data={d} onChange={(arrangement) => setData({ arrangement })} />
          </div>
          <div className="flex min-h-0 flex-1">
            <ScrollArea className="w-48 shrink-0 border-r border-hairline">
              <div className="flex flex-col gap-1 p-2">
                {d.sections.map((s, i) => (
                  <div key={s.id} onClick={() => setActive(s.id)} className={cn("group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px]", activeSection?.id === s.id ? "bg-primary/18" : "hover:bg-panel-raised")}>
                    <Badge variant="secondary">{s.short}</Badge>
                    <span className="min-w-0 flex-1 truncate">{s.label}</span>
                    <button className="opacity-0 group-hover:opacity-100" onClick={(e) => (e.stopPropagation(), i > 0 && setData({ sections: swap(d.sections, i, i - 1) }))} aria-label="Move up">
                      <ArrowUp className="size-3" />
                    </button>
                    <button className="opacity-0 group-hover:opacity-100" onClick={(e) => (e.stopPropagation(), i < d.sections.length - 1 && setData({ sections: swap(d.sections, i, i + 1) }))} aria-label="Move down">
                      <ArrowDown className="size-3" />
                    </button>
                  </div>
                ))}
                <SimpleSelect<SectionType>
                  size="sm"
                  value={undefined}
                  placeholder="+ Add section"
                  onChange={(v) => addSection(v)}
                  options={SECTION_TYPES.map((t) => ({ value: t.value, label: t.label }))}
                />
              </div>
            </ScrollArea>
            {activeSection && (
              <div className="flex min-w-0 flex-1 flex-col gap-3 p-4">
                <div className="grid grid-cols-[1fr_140px_80px_auto] items-end gap-2">
                  <Field label="Label">
                    <Input value={activeSection.label} onChange={(e) => setSection(activeSection.id, { label: e.target.value })} />
                  </Field>
                  <Field label="Type">
                    <SimpleSelect size="default" value={activeSection.type} onChange={(v) => setSection(activeSection.id, { type: v }, false)} options={SECTION_TYPES.map((t) => ({ value: t.value, label: t.label }))} />
                  </Field>
                  <Field label="Short">
                    <Input value={activeSection.short} onChange={(e) => setSection(activeSection.id, { short: e.target.value.toUpperCase().slice(0, 4) })} />
                  </Field>
                  <Button variant="ghost" size="icon" onClick={() => removeSection(activeSection.id)} aria-label="Delete section">
                    <Trash2 />
                  </Button>
                </div>
                <Textarea
                  value={activeSection.text}
                  onChange={(e) => setSection(activeSection.id, { text: e.target.value })}
                  className="min-h-0 flex-1 resize-none font-display text-[15px] leading-relaxed"
                  placeholder={"Type the lyrics, one line per line.\nUse --- on its own line to force a slide break."}
                  spellCheck
                />
                <p className="text-[11px] text-muted-foreground">Editing this section updates every place it appears in the arrangement.</p>
              </div>
            )}
          </div>
        </div>

        <ScrollArea className="border-l border-hairline bg-panel-sunken/40">
          <div className="flex flex-col gap-2 p-3">
            <div className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Slides</div>
            {preview.map((s) => (
              <div key={s.id} className="overflow-hidden rounded-md border border-hairline">
                <SlideView slide={s} className="aspect-video w-full" showOverflow />
                <div className="flex items-center gap-2 px-2 py-1 text-[10.5px]">
                  <span className="font-semibold">{s.label}</span>
                  {s.warnings.length > 0 && <span className="truncate text-warning">{s.warnings[0]}</span>}
                </div>
              </div>
            ))}
          </div>
        </ScrollArea>
      </div>
    </EditorShell>
  );
}

function swap<T>(arr: T[], i: number, j: number) {
  const a = [...arr];
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

function ArrangementEditor({ data, onChange }: { data: SongData; onChange: (a: string[]) => void }) {
  const [drag, setDrag] = React.useState<number | null>(null);
  const byId = new Map(data.sections.map((s) => [s.id, s]));
  return (
    <div className="flex flex-col gap-2">
      <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-lg border border-dashed border-hairline-strong p-1.5">
        {data.arrangement.length === 0 && <span className="px-1 text-xs text-muted-foreground">Empty — sections play in written order</span>}
        {data.arrangement.map((sid, i) => (
          <span
            key={`${sid}-${i}`}
            draggable
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              if (drag === null || drag === i) return;
              const a = [...data.arrangement];
              const [m] = a.splice(drag, 1);
              a.splice(i, 0, m);
              onChange(a);
              setDrag(null);
            }}
            className="flex cursor-grab items-center gap-1 rounded-md bg-primary/15 py-0.5 pr-1 pl-1 text-[11.5px] font-semibold text-brand"
          >
            <GripVertical className="size-3 opacity-50" />
            {byId.get(sid)?.short ?? "?"}
            <button onClick={() => onChange(data.arrangement.filter((_, j) => j !== i))} aria-label="Remove from arrangement" className="opacity-60 hover:opacity-100">
              <X className="size-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <span className="mr-1 text-[11px] text-muted-foreground">Add:</span>
        {data.sections.map((s) => (
          <Button key={s.id} size="xs" variant="secondary" onClick={() => onChange([...data.arrangement, s.id])}>
            <Plus /> {s.short}
          </Button>
        ))}
        <Button size="xs" variant="ghost" onClick={() => onChange(data.sections.map((s) => s.id))}>
          Reset to written order
        </Button>
      </div>
    </div>
  );
}

export function ThemeSelect({ value, onChange, kind }: { value?: string; onChange: (v: string | undefined) => void; kind: "song" | "scripture" | "presentation" }) {
  const themes = useWorkspace((s) => s.themes);
  const def = useWorkspace((s) => s.settings.defaultThemes[kind]);
  return (
    <Field label="Theme">
      <SimpleSelect
        size="default"
        value={value ?? "__default"}
        onChange={(v) => onChange(v === "__default" ? undefined : v)}
        options={[
          { value: "__default", label: `Workspace default${def && themes[def] ? ` (${themes[def].title})` : ""}` },
          ...Object.values(themes).map((t) => ({ value: t.id, label: t.title })),
        ]}
      />
    </Field>
  );
}
