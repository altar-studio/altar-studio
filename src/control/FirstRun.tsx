/* First run: choose a local workspace, optional sample content, Bible pack and screens (spec
 * "Navigation and first run"). An empty usable workspace never requires an account. */
import * as React from "react";
import { BookOpen, FolderOpen, Monitor, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/overlay";
import { Checkbox, Label } from "@/components/ui/misc";
import { api, errorMessage, inTauri, pickFiles, type WorkspaceInfo } from "@/lib/api";
import { installSampleContent } from "@/lib/sample";
import { BUNDLED_KJV_ID, installBundledKjv } from "@/lib/bundledBible";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { OutputsPanel } from "./OutputsDialog";
import { Logo, Wordmark } from "./ControlApp";

export function FirstRun({ info, onDone }: { info: WorkspaceInfo; onDone: () => void }) {
  const [step, setStep] = React.useState(0);
  const [path, setPath] = React.useState(info.path);
  const [sample, setSample] = React.useState(true);
  const [bible, setBible] = React.useState(true);
  const [busy, setBusy] = React.useState(false);

  const chooseFolder = async () => {
    const [dir] = await pickFiles({ directory: true, title: "Choose a folder for the Altar Studio workspace" });
    if (!dir) return;
    try {
      const target = dir.endsWith("Altar Studio") ? dir : `${dir}${dir.includes("\\") ? "\\" : "/"}Altar Studio`;
      await api.workspaceOpen(target);
      setPath(target);
    } catch (e) {
      toast.error("Could not use that folder", { description: errorMessage(e) });
    }
  };

  const finishContent = async () => {
    setBusy(true);
    try {
      if (sample || bible) {
        // Never install the sample library twice (e.g. when setup is restarted before finishing).
        const already = await api.settingsGet<boolean>("sampleInstalled");
        if (sample && !already) {
          const svc = await installSampleContent({ bible });
          await api.settingsSet("lastServiceId", svc.id);
          await api.settingsSet("sampleInstalled", true);
        } else if (bible) {
          await installBundledKjv();
          await useWorkspace.getState().updateSettings({ defaultTranslation: BUNDLED_KJV_ID });
        }
      }
      await useWorkspace.getState().init();
      await useService.getState().loadList();
      setStep(2);
    } catch (e) {
      toast.error("Setup failed", { description: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open>
      <DialogContent showClose={false} className="max-w-3xl gap-0 overflow-hidden p-0" onEscapeKeyDown={(e) => e.preventDefault()} onInteractOutside={(e) => e.preventDefault()}>
        <div className="flex">
          <aside className="flex w-56 shrink-0 flex-col gap-6 bg-gradient-to-b from-[#1d2547] to-[#151827] p-6">
            <div className="flex items-center gap-2">
              <Logo tone="dark" className="size-7" />
              <div>
                <Wordmark tone="dark" className="block text-[17px]" />
                <div className="text-[11px] text-muted-foreground">by Milton Black</div>
              </div>
            </div>
            <ol className="flex flex-col gap-3 text-[12.5px]">
              {["Workspace", "Content", "Screens"].map((s, i) => (
                <li key={s} className={i === step ? "font-semibold text-foreground" : i < step ? "text-success" : "text-muted-foreground"}>
                  {i + 1}. {s}
                </li>
              ))}
            </ol>
            <p className="mt-auto text-[11px] text-muted-foreground">Free and open source. Works offline. No account required.</p>
          </aside>
          {/* min-w-0: a long workspace path must truncate, not widen this column past the dialog. */}
          <div className="flex min-h-[420px] min-w-0 flex-1 flex-col gap-4 p-6">
            {step === 0 && (
              <>
                <h2 className="font-display text-xl font-semibold">Welcome to Altar Studio</h2>
                <p className="text-sm text-muted-foreground">Your songs, scripture, services and media are stored in a local workspace folder on this computer.</p>
                <div className="flex items-center gap-3 rounded-lg border border-hairline bg-panel-sunken p-3">
                  <FolderOpen className="size-5 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs text-muted-foreground">Workspace folder</div>
                    <div className="truncate font-mono text-[12px]" title={path}>
                      {path}
                    </div>
                  </div>
                  {inTauri && (
                    <Button variant="secondary" size="sm" onClick={() => void chooseFolder()}>
                      Change…
                    </Button>
                  )}
                </div>
                <div className="mt-auto flex justify-end">
                  <Button onClick={() => setStep(1)}>Continue</Button>
                </div>
              </>
            )}
            {step === 1 && (
              <>
                <h2 className="font-display text-xl font-semibold">Starting content</h2>
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-hairline bg-panel-sunken p-3">
                  <Checkbox checked={sample} onCheckedChange={(v) => setSample(v === true)} className="mt-0.5" />
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <Sparkles className="size-4 text-brand" /> Sample service and library
                    </div>
                    <div className="text-xs text-muted-foreground">Public-domain hymns, an original song, prayers, a sermon outline, themes, breakers and lower thirds.</div>
                  </div>
                </label>
                <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-hairline bg-panel-sunken p-3">
                  <Checkbox checked={bible} onCheckedChange={(v) => setBible(v === true)} className="mt-0.5" />
                  <div>
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <BookOpen className="size-4 text-gold" /> King James Version (complete)
                    </div>
                    <div className="text-xs text-muted-foreground">
                      The full public-domain KJV (66 books, 31,102 verses), stored on this computer. Add other approved packs later in Settings → Bibles.
                    </div>
                  </div>
                </label>
                <div className="mt-auto flex justify-between">
                  <Button variant="ghost" onClick={() => setStep(0)}>
                    Back
                  </Button>
                  <Button onClick={() => void finishContent()} disabled={busy}>
                    {busy ? "Preparing…" : sample || bible ? "Install and continue" : "Continue with empty workspace"}
                  </Button>
                </div>
              </>
            )}
            {step === 2 && (
              <>
                <h2 className="flex items-center gap-2 font-display text-xl font-semibold">
                  <Monitor className="size-5" /> Screens
                </h2>
                <p className="text-sm text-muted-foreground">Assign the projector now, or skip and rehearse on this screen. You can change this any time from the toolbar.</p>
                <div className="max-h-[300px] overflow-auto pr-1">
                  <OutputsPanel />
                </div>
                <div className="mt-auto flex justify-end gap-2">
                  <Label className="mr-auto text-xs">Output stays black until you explicitly go live.</Label>
                  <Button onClick={onDone}>Start presenting</Button>
                </div>
              </>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
