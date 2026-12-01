/* Settings → Lower thirds: a bundled design playing the current animation on a loop (build on,
 * text in, a short hold, text clears, build off). */
import * as React from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SimpleSelect } from "@/components/ui/menu";
import type { LowerThirdData, LowerThirdMotion } from "@/lib/types";
import { lowerThirdPackDesigns } from "@/lowerthirds/packs";
import { OVERLAY_PREVIEW_BG } from "@/render/defaults";
import { LowerThirdLayer, ScaledCanvas } from "@/render/SlideRenderer";

const CANVAS = { w: 1920, h: 1080 };
/** The preview holds the text this long before clearing, whatever the clear time is set to. */
const HOLD_MS = 2500;

export function LtMotionPreview({ motion }: { motion: LowerThirdMotion }) {
  const designs = React.useMemo(
    () =>
      lowerThirdPackDesigns().map((p) => {
        const t = p.templates[0];
        // The pack reference picks the design's own build, as it does for installed packs.
        const data: LowerThirdData = { ...t.data, pack: { id: p.id, name: p.name, version: p.version, key: t.key } };
        return { value: p.id, label: p.name, data };
      }),
    [],
  );
  const [pick, setPick] = React.useState(designs[0].value);
  const [run, setRun] = React.useState(1);
  const [gone, setGone] = React.useState(false);
  const data = designs.find((d) => d.value === pick)!.data;
  const motionKey = JSON.stringify(motion);

  // Play again a moment after it has built off, and from the start whenever a setting changes.
  React.useEffect(() => {
    if (!gone) return;
    const t = setTimeout(() => {
      setGone(false);
      setRun((n) => n + 1);
    }, 800);
    return () => clearTimeout(t);
  }, [gone]);
  const replay = React.useCallback(() => {
    setGone(false);
    setRun((n) => n + 1);
  }, []);
  React.useEffect(replay, [motionKey, pick, replay]);

  return (
    <div className="flex flex-col gap-3">
      <div className="relative overflow-hidden rounded-md">
        <ScaledCanvas canvas={CANVAS} className="aspect-video w-full" background={OVERLAY_PREVIEW_BG}>
          {!gone && <LowerThirdLayer key={run} cue={{ id: "preview", data, nonce: run, motion }} mode="live" canvas={CANVAS} clearAfterMs={HOLD_MS} onGone={() => setGone(true)} />}
        </ScaledCanvas>
        <span className="absolute top-1.5 left-1.5 rounded bg-preview px-1 text-[9.5px] font-bold text-black uppercase">Preview</span>
      </div>
      <div className="flex items-center gap-2">
        <SimpleSelect size="sm" value={pick} onChange={setPick} options={designs} className="w-44" />
        <Button size="sm" variant="secondary" onClick={replay}>
          <RotateCcw /> Replay
        </Button>
        <span className="ml-auto text-xs text-muted-foreground">The preview clears after {HOLD_MS / 1000} s so you can see the exit.</span>
      </div>
    </div>
  );
}
