/* Theme editor: background, typography, footer/attribution, safe margins and minimum size, with a
 * contrast-checking live preview (FR13, FR14, BKG02). */
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Checkbox, Field, Label, ScrollArea, Slider, Switch } from "@/components/ui/misc";
import { fail, warnEmpty } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api";
import type { Resource, ThemeData } from "@/lib/types";
import { uid } from "@/lib/utils";
import { defaultTheme } from "@/render/defaults";
import { useWorkspace } from "@/state/workspace";
import { ThemePreview } from "../resources/ThemesPanel";
import { BackgroundPicker, ColorInput, EditorShell, Section, Segmented, TextStyleControls, TITLE_FIELD_ID, useDraft } from "./shared";

type Kind = ThemeData["appliesTo"][number];

export function ThemeEditor({ id, subtype, onClose }: { id?: string; subtype?: string; onClose: () => void }) {
  const [loaded, setLoaded] = React.useState<Resource<ThemeData> | null>(null);
  const kind = (subtype as Kind) ?? "song";
  const { draft, set, undo, redo, canUndo, canRedo, reset, dirty } = useDraft({ title: "", data: defaultTheme(kind) });
  React.useEffect(() => {
    if (!id) return;
    api.libraryGet<ThemeData>(id).then((r) => {
      setLoaded(r);
      reset({ title: r.title, data: r.data });
    });
  }, [id, reset]);
  const d = draft.data;
  const setData = (patch: Partial<ThemeData>, merge = false) => set((x) => ({ ...x, data: { ...x.data, ...patch } }), { merge });
  const contrast = contrastRatio(d.text.color, d.background.type === "color" ? (d.background.color ?? "#000") : "#222", d.background.dim);

  const save = async () => {
    if (!draft.title.trim()) return warnEmpty("Name", { description: "Name the theme, then save again.", focus: TITLE_FIELD_ID });
    try {
      await api.librarySave<ThemeData>({ id: loaded?.id ?? uid(), kind: "theme", title: draft.title.trim(), subtitle: d.appliesTo.join(", "), searchText: `${draft.title} ${d.appliesTo.join(" ")}`, data: d }, loaded?.revision);
      await useWorkspace.getState().reloadKind("theme");
      toast.success("Theme saved", { description: "Items using this theme update in Preview; Live changes only when you go live again." });
      onClose();
    } catch (e) {
      fail("Could not save", { description: errorMessage(e) });
    }
  };

  return (
    <EditorShell
      open
      onClose={() => (!dirty || window.confirm("Discard unsaved changes?")) && onClose()}
      title={loaded ? `Edit theme: ${loaded.title}` : "New theme"}
      subtitle="Formatting resolves slide override → item theme → workspace default."
      history={{ undo, redo, canUndo, canRedo }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>Save theme</Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[1fr_380px]">
        <div className="flex flex-col items-center justify-center gap-3 bg-panel-sunken/40 p-6">
          <div className="w-full max-w-[860px] overflow-hidden rounded-lg shadow-2xl shadow-black/50">
            <ThemePreview theme={d} className="aspect-video w-full" />
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            Estimated text contrast
            <Badge variant={contrast >= 4.5 ? "success" : contrast >= 3 ? "warning" : "destructive"}>{contrast.toFixed(1)} : 1</Badge>
            {contrast < 4.5 && <span>Increase darkening or change the text colour for readability.</span>}
          </div>
        </div>
        <ScrollArea className="border-l border-hairline">
          <Section title="Theme">
            <Field label="Name">
              <Input id={TITLE_FIELD_ID} value={draft.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }), { merge: true })} autoFocus={!id} />
            </Field>
            <Field label="Use for">
              <div className="flex flex-wrap gap-3">
                {(["song", "scripture", "presentation", "announcement"] as Kind[]).map((k) => (
                  <Label key={k} className="gap-1.5 capitalize">
                    <Checkbox
                      checked={d.appliesTo.includes(k)}
                      onCheckedChange={(v) => setData({ appliesTo: v ? [...d.appliesTo, k] : d.appliesTo.filter((x) => x !== k) })}
                    />
                    {k}
                  </Label>
                ))}
              </div>
            </Field>
          </Section>
          <Section title="Background">
            <BackgroundPicker value={d.background} onChange={(b) => b && setData({ background: b })} allowCamera />
          </Section>
          <Section title="Main text">
            <TextStyleControls value={d.text} onChange={(t) => setData({ text: t }, true)} />
            {d.appliesTo.includes("scripture") && (
              <Label className="gap-2">
                <Switch checked={d.verseNumbers} onCheckedChange={(v) => setData({ verseNumbers: v })} /> Show verse numbers
              </Label>
            )}
          </Section>
          <Section title="Headings">
            <TextStyleControls value={d.heading} onChange={(t) => setData({ heading: t }, true)} compact />
          </Section>
          <Section title="Reference & attribution footer">
            <Label className="gap-2">
              <Switch checked={d.footer.show} onCheckedChange={(v) => setData({ footer: { ...d.footer, show: v } })} /> Show footer
            </Label>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Size">
                <Input type="number" value={d.footer.fontSize} onChange={(e) => setData({ footer: { ...d.footer, fontSize: Number(e.target.value) || 28 } }, true)} className="h-7" />
              </Field>
              <Field label="Colour">
                <ColorInput value={d.footer.color} onChange={(c) => setData({ footer: { ...d.footer, color: c } }, true)} className="h-7" />
              </Field>
            </div>
            <Segmented value={d.footer.align} onChange={(v) => setData({ footer: { ...d.footer, align: v } })} options={[{ value: "left", label: "Left" }, { value: "center", label: "Centre" }, { value: "right", label: "Right" }]} />
          </Section>
          <Section title="Safe area">
            {(["top", "right", "bottom", "left"] as const).map((k) => (
              <Field key={k} label={`${k[0].toUpperCase() + k.slice(1)} margin ${d.margins[k]}%`}>
                <Slider min={0} max={30} value={[d.margins[k]]} onValueChange={([v]) => setData({ margins: { ...d.margins, [k]: v } }, true)} />
              </Field>
            ))}
            <Field label={`Minimum font size ${d.minFontSize}px`} hint="Text shrinks to fit down to this size; beyond it the slide is flagged instead of clipped.">
              <Slider min={20} max={100} value={[d.minFontSize]} onValueChange={([v]) => setData({ minFontSize: v }, true)} />
            </Field>
          </Section>
        </ScrollArea>
      </div>
    </EditorShell>
  );
}

/** WCAG relative-luminance contrast between text and an approximated background. */
function contrastRatio(fg: string, bg: string, dim: number) {
  const lum = (hex: string) => {
    const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
    if (!m) return 0;
    const [r, g, b] = [m[1], m[2], m[3]].map((x) => {
      const c = parseInt(x, 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const l1 = lum(fg);
  const l2 = lum(bg) * (1 - dim);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
