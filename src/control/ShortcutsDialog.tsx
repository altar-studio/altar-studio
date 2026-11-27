import { Keyboard } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { Kbd } from "@/components/ui/misc";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { SHORTCUTS } from "./keyboard";

export function ShortcutsDialog() {
  const open = useUI((s) => s.shortcutsOpen);
  const setOpen = useUI((s) => s.setShortcutsOpen);
  const interval = useWorkspace((s) => s.settings.enterIntervalMs);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Keyboard className="size-4" /> Keyboard shortcuts
          </DialogTitle>
          <DialogDescription>
            Shortcuts work only in this window. While you are typing in a field, only F1, Escape, Ctrl+L, Ctrl+Tab and Ctrl/Cmd+Enter work. Press Enter once to preview, then again within {interval} ms to go live.
          </DialogDescription>
        </DialogHeader>
        <div className="overflow-hidden rounded-lg border border-hairline">
          <table className="w-full text-[12.5px]">
            <thead className="bg-panel-sunken text-left text-[11px] tracking-wider text-muted-foreground uppercase">
              <tr>
                <th className="px-3 py-2 font-semibold">Keys</th>
                <th className="px-3 py-2 font-semibold">Action</th>
                <th className="px-3 py-2 font-semibold">Where</th>
              </tr>
            </thead>
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.keys + s.action} className="border-t border-hairline">
                  <td className="px-3 py-1.5">
                    <span className="flex flex-wrap gap-1">
                      {s.keys.split(" / ").map((k) => (
                        <Kbd key={k}>{k}</Kbd>
                      ))}
                    </span>
                  </td>
                  <td className="px-3 py-1.5">{s.action}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{s.scope}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
