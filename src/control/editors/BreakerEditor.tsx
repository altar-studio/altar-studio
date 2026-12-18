/* Breaker template editor: held or timed, logo, colour/image/video background, title (BRK01, BRK02). */
import * as React from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, ScrollArea, Slider } from "@/components/ui/misc";
import { fail, warnEmpty } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api";
import type { BreakerData, Resource } from "@/lib/types";
import { uid } from "@/lib/utils";
import { defaultBreaker } from "@/render/defaults";
import { breakerSlide } from "@/render/layout";
import { SlideView } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { AssetPicker, AssetThumb, BackgroundPicker, ColorInput, EditorShell, Section, Segmented, TITLE_FIELD_ID, useDraft } from "./shared";

export function BreakerEditor({ id, onClose }: { id?: string; onClose: () => void }) {
  const [loaded, setLoaded] = React.useState<Resource<BreakerData> | null>(null);
  const church = useWorkspace((s) => s.settings.church);
  const { draft, set, undo, redo, canUndo, canRedo, reset, dirty } = useDraft({ title: "", data: defaultBreaker({ logoHash: church.logoHash }) });
  const [pick, setPick] = React.useState(false);
  const logo = useWorkspace((s) => (draft.data.logoHash ? s.assets[draft.data.logoHash] : undefined));
  React.useEffect(() => {
    if (!id) return;
    api.libraryGet<BreakerData>(id).then((r) => {
      setLoaded(r);
      reset({ title: r.title, data: r.data });
    });
  }, [id, reset]);
  const d = draft.data;
  const setData = (patch: Partial<BreakerData>, merge = false) => set((x) => ({ ...x, data: { ...x.data, ...patch } }), { merge });
  const lc = useWorkspace((s) => s.layout)();
  const slide = breakerSlide("editor", draft.title, d, lc);

  const save = async () => {
    if (!draft.title.trim()) return warnEmpty("Name", { description: "Name the breaker, then save again.", focus: TITLE_FIELD_ID });
    try {
      await api.librarySave<BreakerData>({ id: loaded?.id ?? uid(), kind: "breaker", title: draft.title.trim(), subtitle: d.mode === "timed" ? "Timed" : "Held", searchText: `${draft.title} ${d.title ?? ""}`, data: d }, loaded?.revision);
      await useWorkspace.getState().reloadKind("breaker");
      toast.success("Breaker saved");
      onClose();
    } catch (e) {
      fail("Could not save", { description: errorMessage(e) });
    }
  };

  return (
    <EditorShell
      open
      onClose={() => (!dirty || window.confirm("Discard unsaved changes?")) && onClose()}
      title={loaded ? `Edit breaker: ${loaded.title}` : "New breaker"}
      subtitle="Held breakers stay until you continue. Timed breakers show briefly before the next item goes live."
      history={{ undo, redo, canUndo, canRedo }}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>Save breaker</Button>
        </>
      }
    >
      <div className="grid h-full grid-cols-[1fr_360px]">
        <div className="flex flex-col items-center justify-center gap-2 bg-panel-sunken/40 p-6">
          <div className="w-full max-w-[860px] overflow-hidden rounded-lg shadow-2xl shadow-black/50">
            <SlideView slide={slide} mode="preview" className="aspect-video w-full" />
          </div>
          {!slide.ready && <span className="text-xs text-destructive">{slide.notReadyReason}</span>}
        </div>
        <ScrollArea className="border-l border-hairline">
          <Section title="Breaker">
            <Field label="Name">
              <Input id={TITLE_FIELD_ID} value={draft.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }), { merge: true })} autoFocus={!id} placeholder="e.g. Winners Chapel logo" />
            </Field>
            <Field label="Behaviour">
              <Segmented value={d.mode} onChange={(v) => setData({ mode: v })} options={[{ value: "held", label: "Held until continue" }, { value: "timed", label: "Timed transition" }]} />
            </Field>
            {d.mode === "timed" && (
              <Field label={`Duration ${d.durationMs} ms`} hint="Starts at the first displayed frame; Black or a newer live command cancels it.">
                <div className="flex items-center gap-2">
                  <Slider min={300} max={10000} step={100} value={[d.durationMs]} onValueChange={([v]) => setData({ durationMs: v }, true)} />
                  <Input type="number" value={d.durationMs} onChange={(e) => setData({ durationMs: Math.max(100, Number(e.target.value) || 1500) }, true)} className="h-7 w-20" />
                </div>
              </Field>
            )}
          </Section>
          <Section title="Logo">
            <div className="flex items-center gap-2">
              <AssetThumb asset={logo} className="aspect-video w-28 rounded-md" />
              <div className="flex flex-col gap-1">
                <Button size="xs" variant="secondary" onClick={() => setPick(true)}>
                  Choose logo…
                </Button>
                {d.logoHash && (
                  <Button size="xs" variant="ghost" onClick={() => setData({ logoHash: undefined })}>
                    Remove
                  </Button>
                )}
              </div>
            </div>
            <p className="-mt-1 text-[11px] text-muted-foreground/80">An image, or a video that fills the whole screen as a silent loop.</p>
            {logo?.kind !== "video" && (
              <Field label={`Logo size ${d.logoScale}% of height`}>
                <Slider min={10} max={90} value={[d.logoScale]} onValueChange={([v]) => setData({ logoScale: v }, true)} />
              </Field>
            )}
          </Section>
          <Section title="Text">
            <Field label="Title">
              <Input value={d.title ?? ""} onChange={(e) => setData({ title: e.target.value }, true)} />
            </Field>
            <Field label="Subtitle">
              <Input value={d.subtitle ?? ""} onChange={(e) => setData({ subtitle: e.target.value }, true)} />
            </Field>
            <Field label="Text colour">
              <ColorInput value={d.titleColor ?? "#ffffff"} onChange={(c) => setData({ titleColor: c }, true)} />
            </Field>
          </Section>
          <Section title="Background">
            <BackgroundPicker value={d.background} onChange={(b) => b && setData({ background: b })} />
          </Section>
        </ScrollArea>
      </div>
      <AssetPicker open={pick} onOpenChange={setPick} kinds={["image", "video"]} onPick={(a) => setData({ logoHash: a.hash })} />
    </EditorShell>
  );
}
