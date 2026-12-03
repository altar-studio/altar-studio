/* Lower-third shape styling: shape (rectangle, slanted, ellipse, polygon), corners, solid or
 * gradient fill, outline, drop shadow and texture. Image elements also pick a logo field. */
import * as React from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Label, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import type { LowerThirdElement, LowerThirdField, LowerThirdGradient, LowerThirdTexture } from "@/lib/types";
import { ColorInput } from "./shared";

type Patch = (p: Partial<LowerThirdElement>, merge?: boolean) => void;

const PRESET_POINTS: Record<string, [number, number][]> = {
  "Arrow tab": [[0, 0], [88, 0], [100, 50], [88, 100], [0, 100]],
  "Notched tab": [[0, 0], [100, 0], [100, 100], [12, 100], [0, 50]],
  Chevron: [[0, 0], [80, 0], [100, 50], [80, 100], [0, 100], [20, 50]],
  "Slant left": [[0, 0], [100, 0], [100, 100], [10, 100]],
  "Slant right": [[0, 0], [90, 0], [100, 100], [0, 100]],
};

export function ShapeControls({ el, onChange, fields }: { el: LowerThirdElement; onChange: Patch; fields: LowerThirdField[] }) {
  const shape = el.shape ?? "rect";
  const fillMode = el.gradient ? (el.gradient.type === "radial" ? "radial" : "linear") : "solid";
  const corners = el.corners ?? [el.radius ?? 0, el.radius ?? 0, el.radius ?? 0, el.radius ?? 0];
  const imageFields = fields.filter((f) => f.type === "image");
  return (
    <>
      {el.type === "image" && (
        <div className="grid grid-cols-2 gap-2">
          <Field label="Image from">
            <SimpleSelect
              size="sm"
              value={el.field ?? ""}
              onChange={(v) => onChange({ field: v || undefined }, false)}
              options={[{ value: "", label: "Fixed image" }, ...imageFields.map((f) => ({ value: f.key, label: `Field: ${f.label}` }))]}
            />
          </Field>
          <Field label="Fit">
            <SimpleSelect size="sm" value={el.fit ?? "contain"} onChange={(v) => onChange({ fit: v }, false)} options={[{ value: "contain", label: "Fit inside" }, { value: "cover", label: "Fill & crop" }]} />
          </Field>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label="Shape">
          <SimpleSelect
            size="sm"
            value={shape}
            onChange={(v) => onChange(v === "polygon" && !el.points ? { shape: v, points: PRESET_POINTS["Arrow tab"] } : { shape: v }, false)}
            options={[
              { value: "rect", label: "Rectangle" },
              { value: "ellipse", label: "Circle / ellipse" },
              { value: "polygon", label: "Polygon" },
            ]}
          />
        </Field>
        {shape === "rect" && (
          <Field label={`Slant ${el.skew ?? 0}°`}>
            <Slider min={-45} max={45} value={[el.skew ?? 0]} onValueChange={([v]) => onChange({ skew: v || undefined })} />
          </Field>
        )}
        {shape === "polygon" && (
          <Field label="Preset">
            <SimpleSelect size="sm" value={undefined} placeholder="Choose…" onChange={(v) => onChange({ points: PRESET_POINTS[v] }, false)} options={Object.keys(PRESET_POINTS).map((k) => ({ value: k, label: k }))} />
          </Field>
        )}
      </div>
      {shape === "polygon" && <PointsInput points={el.points ?? []} onChange={(points) => onChange({ points })} />}
      {shape === "rect" && !el.skew && (
        <Field label="Corner radius (top-left, top-right, bottom-right, bottom-left)">
          <div className="grid grid-cols-4 gap-1.5">
            {corners.map((c, i) => (
              <Input
                key={i}
                type="number"
                min={0}
                value={c}
                className="h-7"
                onChange={(e) => {
                  const next = [...corners] as [number, number, number, number];
                  next[i] = Math.max(0, Number(e.target.value) || 0);
                  onChange(next.every((x) => x === next[0]) ? { radius: next[0], corners: undefined } : { corners: next });
                }}
              />
            ))}
          </div>
        </Field>
      )}
      {shape === "rect" && !el.skew && corners.some((c) => c > 0) && (
        <Field label={`Curve stretch ${(el.cornerAspect ?? 1).toFixed(1)}×`}>
          <Slider min={10} max={40} value={[Math.round((el.cornerAspect ?? 1) * 10)]} onValueChange={([v]) => onChange({ cornerAspect: v === 10 ? undefined : v / 10 })} />
        </Field>
      )}
      <Field label="Fill">
        <SimpleSelect
          size="sm"
          value={fillMode}
          onChange={(v) =>
            onChange(
              v === "solid"
                ? { gradient: undefined }
                : { gradient: { type: v as "linear" | "radial", angle: el.gradient?.angle ?? 90, stops: el.gradient?.stops ?? [{ color: el.fill ?? "#1d4ed8", at: 0 }, { color: "#0b1f5c", at: 100 }] } },
              false,
            )
          }
          options={[
            { value: "solid", label: "Solid colour" },
            { value: "linear", label: "Linear gradient" },
            { value: "radial", label: "Radial gradient" },
          ]}
        />
      </Field>
      {fillMode === "solid" ? (
        <ColorInput value={el.fill ?? (el.type === "image" ? "transparent" : "#000000")} onChange={(c) => onChange({ fill: c })} />
      ) : (
        <GradientInput value={el.gradient!} onChange={(gradient) => onChange({ gradient })} />
      )}
      {!el.skew && shape !== "polygon" && (
        <Toggle label="Outline" on={!!el.stroke} onToggle={(v) => onChange({ stroke: v ? { color: "#ffffff", width: 4 } : undefined }, false)}>
          {el.stroke && (
            <div className="grid grid-cols-[1fr_80px] gap-2">
              <ColorInput value={el.stroke.color} onChange={(c) => onChange({ stroke: { ...el.stroke!, color: c } })} />
              <Input type="number" min={0} value={el.stroke.width} className="h-8" onChange={(e) => onChange({ stroke: { ...el.stroke!, width: Number(e.target.value) || 0 } })} />
            </div>
          )}
        </Toggle>
      )}
      <Toggle label="Drop shadow" on={!!el.shadow} onToggle={(v) => onChange({ shadow: v ? { color: "rgba(0,0,0,0.45)", blur: 18, x: 0, y: 10 } : undefined }, false)}>
        {el.shadow && (
          <>
            <ColorInput value={el.shadow.color} onChange={(c) => onChange({ shadow: { ...el.shadow!, color: c } })} />
            <div className="grid grid-cols-3 gap-2">
              {(["blur", "x", "y"] as const).map((k) => (
                <Field key={k} label={k === "blur" ? "Blur" : k.toUpperCase()}>
                  <Input type="number" value={el.shadow![k]} className="h-7" onChange={(e) => onChange({ shadow: { ...el.shadow!, [k]: Number(e.target.value) || 0 } })} />
                </Field>
              ))}
            </div>
          </>
        )}
      </Toggle>
      <Field label="Texture">
        <SimpleSelect
          size="sm"
          value={el.texture?.kind ?? "none"}
          onChange={(v) => onChange({ texture: v === "none" ? undefined : { ...el.texture, kind: v as LowerThirdTexture["kind"] } }, false)}
          options={[
            { value: "none", label: "None" },
            { value: "facets", label: "Low-poly facets" },
            { value: "stripes", label: "Diagonal stripes" },
            { value: "gloss", label: "Gloss highlight" },
            { value: "curves", label: "Light curves" },
            { value: "dots", label: "Halftone dots" },
          ]}
        />
      </Field>
      {el.texture && (
        <div className="grid grid-cols-[1fr_1fr] gap-2">
          <ColorInput value={el.texture.color ?? "#ffffff"} onChange={(c) => onChange({ texture: { ...el.texture!, color: c } })} />
          <Field label={`Strength ${Math.round((el.texture.opacity ?? 0.18) * 100)}%`}>
            <Slider min={0} max={100} value={[Math.round((el.texture.opacity ?? 0.18) * 100)]} onValueChange={([v]) => onChange({ texture: { ...el.texture!, opacity: v / 100 } })} />
          </Field>
        </div>
      )}
    </>
  );
}

function Toggle({ label, on, onToggle, children }: { label: string; on: boolean; onToggle: (v: boolean) => void; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <Label className="gap-2">
        <Switch checked={on} onCheckedChange={onToggle} /> {label}
      </Label>
      {children}
    </div>
  );
}

function GradientInput({ value, onChange }: { value: LowerThirdGradient; onChange: (g: LowerThirdGradient) => void }) {
  const setStop = (i: number, p: Partial<LowerThirdGradient["stops"][number]>) => onChange({ ...value, stops: value.stops.map((s, j) => (j === i ? { ...s, ...p } : s)) });
  return (
    <div className="flex flex-col gap-2 rounded-md bg-panel-sunken p-2">
      {value.type !== "radial" && (
        <Field label={`Angle ${value.angle ?? 90}°`}>
          <Slider min={0} max={360} value={[value.angle ?? 90]} onValueChange={([v]) => onChange({ ...value, angle: v })} />
        </Field>
      )}
      {value.stops.map((s, i) => (
        <div key={i} className="grid grid-cols-[1fr_64px_auto] items-center gap-1.5">
          <ColorInput value={s.color} onChange={(c) => setStop(i, { color: c })} />
          <Input type="number" min={0} max={100} value={s.at} className="h-8" onChange={(e) => setStop(i, { at: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} />
          <Button size="icon-xs" variant="ghost" aria-label="Remove colour stop" disabled={value.stops.length <= 2} onClick={() => onChange({ ...value, stops: value.stops.filter((_, j) => j !== i) })}>
            <Trash2 />
          </Button>
        </div>
      ))}
      <Button size="xs" variant="ghost" onClick={() => onChange({ ...value, stops: [...value.stops, { color: value.stops.at(-1)?.color ?? "#ffffff", at: 100 }] })}>
        <Plus /> Colour stop
      </Button>
    </div>
  );
}

/** Polygon corners as "x,y" pairs in percent of the element box. */
function PointsInput({ points, onChange }: { points: [number, number][]; onChange: (p: [number, number][]) => void }) {
  const fmt = (p: [number, number][]) => p.map(([x, y]) => `${x},${y}`).join("  ");
  const [text, setText] = React.useState(fmt(points));
  React.useEffect(() => setText(fmt(points)), [points]);
  return (
    <Field label="Corners (x,y in % of the box)" hint="Example: 0,0  90,0  100,100  0,100">
      <Input
        value={text}
        className="h-7 font-mono text-[11px]"
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const pts = text
            .trim()
            .split(/\s+/)
            .map((pair) => pair.split(",").map(Number) as [number, number])
            .filter((p) => p.length === 2 && p.every(Number.isFinite));
          if (pts.length >= 3) onChange(pts);
          else setText(fmt(points));
        }}
      />
    </Field>
  );
}
