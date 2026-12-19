/* Themes → Import kit…: what a theme kit holds, before anything is written (themes plan, phase 2). */
import * as React from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import type { ThemeKitImport, ThemeKitInspect } from "@/lib/api";
import { compareVersions } from "@/lib/ltpack";
import type { BreakerData } from "@/lib/types";
import { useService } from "@/state/service";
import { ThemePreview } from "./ThemesPanel";
import { closeKitImport, installThemeKit, kitThemes, useKitImport } from "./themeKits";

const PART: Record<string, string> = { song: "Songs", scripture: "Scripture", presentation: "Sermons & prayers", announcement: "Announcements" };

export function ImportKitDialog({ path, inspect, onClose, onInstalled }: { path: string; inspect: ThemeKitInspect; onClose: () => void; onInstalled?: (res: ThemeKitImport) => void }) {
  const { manifest } = inspect;
  const openService = useService((s) => s.current);
  const [apply, setApply] = React.useState(true);
  const [restyle, setRestyle] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const themes = kitThemes(inspect.resources);
  const breakers = inspect.resources.filter((r) => r.kind === "breaker");
  const photos = inspect.assets.filter((a) => a.present).length;
  const photographers = [...new Set(inspect.credits.map((c) => c.photographer).filter(Boolean))];
  const installed = inspect.installedVersion;
  const older = installed && /^\d/.test(installed) && compareVersions(installed, manifest.version) > 0;

  const run = async () => {
    setBusy(true);
    const res = await installThemeKit(path, { apply, restyle: restyle && !!openService });
    setBusy(false);
    if (res) {
      onInstalled?.(res);
      onClose();
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {manifest.name} <span className="font-normal text-muted-foreground">{manifest.version}</span>
          </DialogTitle>
          <DialogDescription>
            {manifest.author ? `Theme kit by ${manifest.author}. ` : "Theme kit. "}
            {manifest.description}
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-[1.25fr_1fr] gap-4">
          <div className="flex flex-col gap-2">
            {inspect.preview ? (
              <img src={inspect.preview} alt="" className="aspect-video w-full rounded-md object-cover" />
            ) : (
              themes[0] && <ThemePreview theme={themes[0].data} className="aspect-video w-full overflow-hidden rounded-md" />
            )}
            <div className="grid grid-cols-4 gap-1.5">
              {themes.map((t) => (
                <div key={t.id} className="flex flex-col gap-0.5">
                  <ThemePreview theme={t.data} className="aspect-video w-full overflow-hidden rounded-sm" />
                  <span className="truncate text-[10px] text-muted-foreground">{PART[t.data.appliesTo[0]] ?? t.title}</span>
                </div>
              ))}
            </div>
            <p className="text-[10.5px] text-muted-foreground">Photo backgrounds appear once the kit is installed.</p>
          </div>

          <div className="flex min-w-0 flex-col gap-3 text-[12px]">
            <section>
              <h3 className="mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">In this kit</h3>
              <ul className="flex flex-col gap-0.5">
                <li>{themes.length} themes: {themes.map((t) => PART[t.data.appliesTo[0]]).filter(Boolean).join(", ")}</li>
                <li>
                  {breakers.length} breakers: {breakers.map((b) => (b.data as BreakerData).title || "Logo").join(", ")}
                </li>
                {inspect.hasLowerThirds && <li>Lower-third pack</li>}
                {photos > 0 && <li>{photos} background photo{photos === 1 ? "" : "s"}</li>}
                {inspect.sample && <li>Sample service: {inspect.sample}</li>}
              </ul>
            </section>
            {photographers.length > 0 && (
              <section>
                <h3 className="mb-1 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">Photos</h3>
                <ul className="flex flex-col gap-0.5 text-muted-foreground">
                  {photographers.map((p) => (
                    <li key={p}>Photo: {p} on Unsplash</li>
                  ))}
                </ul>
              </section>
            )}
            {manifest.license && <p className="text-[11px] text-muted-foreground">{manifest.license}</p>}
            {installed && (
              <p className="rounded-md bg-panel-raised px-2 py-1.5 text-[11.5px]">
                Version {installed} is installed. Importing updates its {inspect.installedIds.length} items in place; changes you made to them are replaced.
                {older ? " The installed version is newer than this file." : ""}
              </p>
            )}
            {inspect.warnings.map((w) => (
              <p key={w} className="text-[11.5px] text-warning">
                {w}
              </p>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-1.5 border-t border-hairline pt-3 text-[12px]">
          <label className="flex items-start gap-2">
            <Checkbox checked={apply} onCheckedChange={(v) => setApply(v === true)} className="mt-0.5" />
            <span>
              <span className="font-medium">Apply kit</span>
              <span className="block text-muted-foreground">Make its themes the workspace defaults for new songs, scripture and prayers & sermons, and its logo breaker the logo breaker (Ctrl+L).</span>
            </span>
          </label>
          <label className={openService ? "flex items-start gap-2" : "flex items-start gap-2 opacity-50"}>
            <Checkbox checked={restyle && !!openService} disabled={!openService} onCheckedChange={(v) => setRestyle(v === true)} className="mt-0.5" />
            <span>
              <span className="font-medium">Also restyle {openService ? `“${openService.name}”` : "the open service"}</span>
              <span className="block text-muted-foreground">Its songs, scripture, sermons and announcements take the kit's themes. Live changes only when you go live again.</span>
            </span>
          </label>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void run()} disabled={busy}>
            <Download /> {installed ? "Update kit" : "Install kit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The import dialog, once for the whole window (Import kit… and dropped kits). */
export function KitImportHost() {
  const pending = useKitImport((s) => s.pending);
  if (!pending) return null;
  return <ImportKitDialog key={pending.path} path={pending.path} inspect={pending.inspect} onClose={closeKitImport} />;
}
