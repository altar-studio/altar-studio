/* Display assignment and output windows (FR23, FR24, EXT02, EXT06). */
import * as React from "react";
import { Monitor, MonitorCheck, RefreshCw, ScanEye } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { Badge, Field, Separator } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { api, errorMessage } from "@/lib/api";
import type { MonitorInfo } from "@/lib/types";
import { cn } from "@/lib/utils";
import { usePresent } from "@/state/present";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";

/** Windows reports device paths such as \.\DISPLAY5; show "Display 2" instead. */
export function displayLabel(m: Pick<MonitorInfo, "name" | "index">) {
  return !m.name || m.name.startsWith("\\\\.\\") ? `Display ${m.index + 1}` : m.name;
}

export function OutputsDialog() {
  const open = useUI((s) => s.outputsOpen);
  const setOpen = useUI((s) => s.setOutputsOpen);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Displays and outputs</DialogTitle>
          <DialogDescription>
            Use your operating system’s extended desktop so the audience display shows different content from this control window. Outputs start black until you go live.
          </DialogDescription>
        </DialogHeader>
        <OutputsPanel />
      </DialogContent>
    </Dialog>
  );
}

export function OutputsPanel() {
  const [monitors, setMonitors] = React.useState<MonitorInfo[]>([]);
  const live = usePresent((s) => s.live);
  const settings = useWorkspace((s) => s.settings);
  const update = useWorkspace((s) => s.updateSettings);

  const refresh = React.useCallback(async () => {
    try {
      setMonitors(await api.monitorsList());
    } catch (e) {
      toast.error("Could not list displays", { description: errorMessage(e) });
    }
  }, []);
  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  const assign = async (role: "audience" | "confidence", key: string | undefined) => {
    await update({ displays: { ...settings.displays, [role]: key } });
  };
  const openOutput = async (role: "audience" | "confidence") => {
    const key = settings.displays[role];
    const m = monitors.find((x) => x.key === key);
    if (!m) {
      toast.error("Choose a connected display first");
      return;
    }
    if (m.isControl) {
      const ok = window.confirm("This is the display showing the control window. Use it for output anyway? (Rehearsal works without an output window.)");
      if (!ok) return;
    }
    try {
      await api.outputOpen(role, m.key);
      toast.success(`${role === "audience" ? "Audience" : "Confidence"} output on ${displayLabel(m)}`, { description: "It starts black until you go live." });
    } catch (e) {
      toast.error("Could not open output", { description: errorMessage(e) });
    }
  };

  const minX = Math.min(0, ...monitors.map((m) => m.x));
  const minY = Math.min(0, ...monitors.map((m) => m.y));
  const maxX = Math.max(1, ...monitors.map((m) => m.x + m.width));
  const maxY = Math.max(1, ...monitors.map((m) => m.y + m.height));
  const scale = Math.min(560 / (maxX - minX), 150 / (maxY - minY));

  return (
    <div className="flex flex-col gap-4">
      <div className="relative flex h-[170px] items-center justify-center rounded-lg border border-hairline bg-panel-sunken">
        <div className="relative" style={{ width: (maxX - minX) * scale, height: (maxY - minY) * scale }}>
          {monitors.map((m) => {
            const role = settings.displays.audience === m.key ? "Audience" : settings.displays.confidence === m.key ? "Stage" : null;
            return (
              <div
                key={m.key}
                className={cn(
                  "absolute flex flex-col items-center justify-center rounded-md border-2 text-center text-[11px]",
                  role === "Audience" ? "border-live bg-live/10" : role === "Stage" ? "border-primary bg-primary/10" : "border-hairline-strong bg-panel",
                )}
                style={{ left: (m.x - minX) * scale, top: (m.y - minY) * scale, width: m.width * scale - 4, height: m.height * scale - 4 }}
              >
                <span className="font-display text-lg font-bold">{m.index + 1}</span>
                <span className="max-w-full truncate px-1">{displayLabel(m)}</span>
                {m.isControl && <span className="text-[10px] text-muted-foreground">Control</span>}
                {role && <span className="text-[10px] font-semibold">{role}</span>}
              </div>
            );
          })}
        </div>
        <div className="absolute top-2 right-2 flex gap-1">
          <Button size="xs" variant="secondary" onClick={() => void refresh()}>
            <RefreshCw /> Refresh
          </Button>
          <Button size="xs" variant="secondary" onClick={() => void api.outputIdentify(4)}>
            <ScanEye /> Identify displays
          </Button>
        </div>
      </div>

      {(["audience", "confidence"] as const).map((role) => {
        const info = live?.[role];
        return (
          <div key={role} className="flex items-end gap-3">
            <Field label={role === "audience" ? "Audience display" : "Confidence (stage) display"} className="flex-1">
              <SimpleSelect
                size="default"
                value={settings.displays[role] ?? "__none"}
                onChange={(v) => void assign(role, v === "__none" ? undefined : v)}
                options={[
                  { value: "__none", label: "Not assigned" },
                  ...monitors.map((m) => ({
                    value: m.key,
                    label: `${displayLabel(m)} — ${m.width}×${m.height}${m.scaleFactor !== 1 ? ` @${m.scaleFactor}x` : ""}${m.isControl ? " (control)" : ""}`,
                  })),
                ]}
              />
            </Field>
            {info ? (
              <>
                <Badge variant="success" className="mb-2">
                  <MonitorCheck /> On · rev {info.ackRevision}
                </Badge>
                <Button variant="outline" onClick={() => void api.outputClose(role)}>
                  Close output
                </Button>
              </>
            ) : (
              <Button onClick={() => void openOutput(role)} disabled={!settings.displays[role]}>
                <Monitor /> Open output
              </Button>
            )}
          </div>
        );
      })}
      <Separator />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Output aspect ratio" hint="Content is letterboxed on displays with a different shape.">
          <SimpleSelect
            size="default"
            value={settings.aspect}
            onChange={(v) => void update({ aspect: v, resolution: v === "4:3" ? { w: 1440, h: 1080 } : { w: 1920, h: 1080 } })}
            options={[
              { value: "16:9", label: "16:9 widescreen" },
              { value: "4:3", label: "4:3 standard" },
            ]}
          />
        </Field>
        <div className="rounded-lg border border-hairline bg-panel-sunken p-3 text-[11.5px] text-muted-foreground">
          A preview thumbnail is not proof that a projector is receiving a signal. Check the acknowledged revision and the physical screen. If a display disconnects, its output closes and resumes black after you reassign it.
        </div>
      </div>
    </div>
  );
}
