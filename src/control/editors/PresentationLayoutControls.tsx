/* Layout controls for presentations (The Word, prayers, slides): where text sits on full-screen
 * slides, and the lower-third band used for streaming over a camera or key colour. */
import { AlignCenter, AlignLeft, AlignRight, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, AlignVerticalJustifyStart, Maximize, PanelBottom } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Label, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import type { HAlign, LowerThirdBand, PresentationLayout, SlideRegion, VAlign } from "@/lib/types";
import { defaultLowerThirdBand } from "@/render/defaults";
import { ColorInput, Section, Segmented } from "./shared";

export const REGION_PRESETS: { value: string; label: string; region?: SlideRegion }[] = [
  { value: "theme", label: "Theme margins" },
  { value: "full", label: "Full width", region: { x: 5, y: 6, w: 90, h: 86 } },
  { value: "left", label: "Left half", region: { x: 5, y: 8, w: 44, h: 84 } },
  { value: "right", label: "Right half", region: { x: 51, y: 8, w: 44, h: 84 } },
  { value: "top", label: "Top half", region: { x: 5, y: 5, w: 90, h: 44 } },
  { value: "bottom", label: "Bottom half", region: { x: 5, y: 51, w: 90, h: 43 } },
  { value: "centre", label: "Centre box", region: { x: 15, y: 18, w: 70, h: 64 } },
];

const same = (a?: SlideRegion, b?: SlideRegion) => !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
export function presetOf(r?: SlideRegion) {
  if (!r) return "theme";
  return REGION_PRESETS.find((p) => same(p.region, r))?.value ?? "custom";
}

const H_OPTS = [
  { value: "left" as HAlign, icon: <AlignLeft />, label: "Left" },
  { value: "center" as HAlign, icon: <AlignCenter />, label: "Centre" },
  { value: "right" as HAlign, icon: <AlignRight />, label: "Right" },
];
const V_OPTS = [
  { value: "top" as VAlign, icon: <AlignVerticalJustifyStart />, label: "Top" },
  { value: "middle" as VAlign, icon: <AlignVerticalJustifyCenter />, label: "Middle" },
  { value: "bottom" as VAlign, icon: <AlignVerticalJustifyEnd />, label: "Bottom" },
];

/** Preset picker plus X/Y/W/H inputs for a text area (percent of the slide). */
export function RegionFields({ value, onChange, allowTheme = true }: { value?: SlideRegion; onChange: (r: SlideRegion | undefined, merge?: boolean) => void; allowTheme?: boolean }) {
  const preset = presetOf(value);
  return (
    <>
      <SimpleSelect
        size="sm"
        value={preset}
        onChange={(v) => onChange(REGION_PRESETS.find((p) => p.value === v)?.region ?? (v === "custom" ? value : undefined))}
        options={[...REGION_PRESETS.filter((p) => allowTheme || p.region), ...(preset === "custom" ? [{ value: "custom", label: "Custom (dragged)" }] : [])]}
      />
      {value && (
        <div className="grid grid-cols-4 gap-2">
          {(["x", "y", "w", "h"] as const).map((k) => (
            <Field key={k} label={`${k.toUpperCase()} %`}>
              <Input type="number" min={0} max={100} value={Math.round(value[k] * 10) / 10} onChange={(e) => onChange({ ...value, [k]: Number(e.target.value) }, true)} className="h-7" />
            </Field>
          ))}
        </div>
      )}
    </>
  );
}

export function PresentationLayoutSection({ value, onChange }: { value?: PresentationLayout; onChange: (l: PresentationLayout, merge?: boolean) => void }) {
  const layout: PresentationLayout = value ?? { mode: "full" };
  const band = defaultLowerThirdBand(layout.lowerThird);
  const setBand = (patch: Partial<LowerThirdBand>, merge = true) => onChange({ ...layout, lowerThird: { ...band, ...patch } }, merge);
  return (
    <Section title="Layout">
      <div className="grid grid-cols-2 gap-1.5">
        <Button size="sm" variant={layout.mode === "full" ? "default" : "secondary"} onClick={() => onChange({ ...layout, mode: "full" })}>
          <Maximize /> Full screen
        </Button>
        <Button size="sm" variant={layout.mode === "lowerthird" ? "default" : "secondary"} onClick={() => onChange({ ...layout, mode: "lowerthird", lowerThird: band })}>
          <PanelBottom /> Lower third
        </Button>
      </div>

      {layout.mode === "full" ? (
        <>
          <Field label="Text area" hint="Drag the dashed box on the slide to move or resize it.">
            <RegionFields value={layout.region} onChange={(r, merge) => onChange({ ...layout, region: r }, merge)} />
          </Field>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Body">
              <Segmented<HAlign> value={layout.align ?? "left"} onChange={(v) => onChange({ ...layout, align: v })} options={H_OPTS} />
            </Field>
            <Field label="Vertical">
              <Segmented<VAlign> value={layout.valign ?? "top"} onChange={(v) => onChange({ ...layout, valign: v })} options={V_OPTS} />
            </Field>
            <Field label="Heading">
              <Segmented<HAlign> value={layout.headingAlign ?? "left"} onChange={(v) => onChange({ ...layout, headingAlign: v })} options={H_OPTS} />
            </Field>
          </div>
          {(layout.align || layout.valign || layout.headingAlign) && (
            <Button size="xs" variant="ghost" className="self-start" onClick={() => onChange({ ...layout, align: undefined, valign: undefined, headingAlign: undefined })}>
              Use theme alignment
            </Button>
          )}
        </>
      ) : (
        <>
          <p className="text-[11px] text-muted-foreground">
            Text sits in a band over the slide background. For streaming, set the background below to a camera feed, or to black / green for an external keyer.
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Position">
              <Segmented<"bottom" | "top">
                value={band.position}
                onChange={(v) => setBand({ position: v }, false)}
                options={[
                  { value: "bottom", label: "Bottom" },
                  { value: "top", label: "Top" },
                ]}
              />
            </Field>
            <Field label="Text">
              <Segmented<HAlign> value={band.align} onChange={(v) => setBand({ align: v }, false)} options={H_OPTS} />
            </Field>
          </div>
          <Field label={`Band height ${band.height}%`}>
            <Slider min={10} max={50} value={[band.height]} onValueChange={([v]) => setBand({ height: v })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Side margin ${band.inset}%`}>
              <Slider min={0} max={25} value={[band.inset]} onValueChange={([v]) => setBand({ inset: v })} />
            </Field>
            <Field label={`Edge distance ${band.offset}%`}>
              <Slider min={0} max={25} value={[band.offset]} onValueChange={([v]) => setBand({ offset: v })} />
            </Field>
            <Field label={`Text size ${band.fontSize}px`}>
              <Slider min={24} max={96} value={[band.fontSize]} onValueChange={([v]) => setBand({ fontSize: v })} />
            </Field>
            <Field label={`Heading size ${band.headingSize}px`}>
              <Slider min={18} max={72} value={[band.headingSize]} onValueChange={([v]) => setBand({ headingSize: v })} />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Band colour">
              <ColorInput value={band.fill} onChange={(c) => setBand({ fill: c })} />
            </Field>
            <Field label={`Opacity ${Math.round(band.opacity * 100)}%`}>
              <Slider min={0} max={100} value={[Math.round(band.opacity * 100)]} onValueChange={([v]) => setBand({ opacity: v / 100 })} />
            </Field>
            <Field label={`Corners ${band.radius}px`}>
              <Slider min={0} max={48} value={[band.radius]} onValueChange={([v]) => setBand({ radius: v })} />
            </Field>
            <Field label="Accent bar">
              <div className="flex items-center gap-2">
                <Switch checked={!!band.accent} onCheckedChange={(on) => setBand({ accent: on ? "#4778FF" : "" }, false)} />
                {band.accent ? <ColorInput value={band.accent} onChange={(c) => setBand({ accent: c })} className="min-w-0 flex-1" /> : null}
              </div>
            </Field>
          </div>
          <Label className="gap-2">
            <Switch checked={band.showHeading} onCheckedChange={(v) => setBand({ showHeading: v }, false)} /> Show slide headings above the text
          </Label>
        </>
      )}
    </Section>
  );
}
