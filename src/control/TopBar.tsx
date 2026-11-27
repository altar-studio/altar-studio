import { AlertTriangle, Check, CircleHelp, Loader2, MonitorSpeaker, MonitorUp, Moon, Redo2, Sun, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/overlay";
import { cn } from "@/lib/utils";
import { useAppearance } from "@/state/appearance";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI, type Page } from "@/state/ui";
import { Logo } from "./ControlApp";

const PAGES: { id: Page; label: string }[] = [
  { id: "present", label: "Present" },
  { id: "library", label: "Library" },
  { id: "services", label: "Services" },
  { id: "settings", label: "Settings" },
];

export function TopBar() {
  const page = useUI((s) => s.page);
  const setPage = useUI((s) => s.setPage);
  const current = useService((s) => s.current);
  const status = useService((s) => s.saveStatus);
  const saveError = useService((s) => s.saveError);
  const canUndo = useService((s) => s.undoStack.length > 0);
  const canRedo = useService((s) => s.redoStack.length > 0);
  const live = usePresent((s) => s.live);
  const setOutputsOpen = useUI((s) => s.setOutputsOpen);
  const setShortcutsOpen = useUI((s) => s.setShortcutsOpen);

  return (
    <header className="flex h-11 shrink-0 items-center gap-3 border-b border-hairline bg-panel-sunken px-3">
      <div className="flex items-center gap-2 pr-2">
        <Logo className="size-6" />
        <span className="font-display text-[15px] font-semibold tracking-tight">Altar Studio</span>
      </div>
      <nav className="flex items-center gap-0.5 rounded-lg bg-panel p-0.5" aria-label="Primary">
        {PAGES.map((p) => (
          <button
            key={p.id}
            onClick={() => setPage(p.id)}
            className={cn(
              "h-7 rounded-md px-3 text-[12.5px] font-medium transition-colors",
              page === p.id ? "bg-panel-raised text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
            )}
            aria-current={page === p.id ? "page" : undefined}
          >
            {p.label}
          </button>
        ))}
      </nav>

      <div className="flex min-w-0 flex-1 items-center justify-center gap-2">
        {current ? (
          <>
            <button
              className="min-w-0 truncate rounded-md px-2 py-1 font-display text-[13.5px] font-semibold hover:bg-panel"
              onClick={() => setPage("services")}
              title="Open services"
            >
              {current.name}
            </button>
            {current.serviceDate && <span className="text-xs text-muted-foreground">{formatDate(current.serviceDate)}</span>}
            <SaveChip status={status} error={saveError} />
            <div className="ml-1 flex items-center">
              <Tip label="Undo schedule edit" shortcut="Ctrl+Z">
                <Button variant="ghost" size="icon-xs" disabled={!canUndo} onClick={() => useService.getState().undo()} aria-label="Undo">
                  <Undo2 />
                </Button>
              </Tip>
              <Tip label="Redo" shortcut="Ctrl+Y">
                <Button variant="ghost" size="icon-xs" disabled={!canRedo} onClick={() => useService.getState().redo()} aria-label="Redo">
                  <Redo2 />
                </Button>
              </Tip>
            </div>
          </>
        ) : (
          <span className="text-xs text-muted-foreground">No service open</span>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <OutputChip label="Audience" info={live?.audience ?? null} revision={live?.revision ?? 0} onClick={() => setOutputsOpen(true)} />
        <OutputChip label="Stage" info={live?.confidence ?? null} revision={live?.revision ?? 0} onClick={() => setOutputsOpen(true)} />
        <Tip label="Displays and outputs">
          <Button variant="ghost" size="icon-sm" onClick={() => setOutputsOpen(true)} aria-label="Displays and outputs">
            <MonitorUp />
          </Button>
        </Tip>
        <SchemeToggle />
        <Tip label="Keyboard shortcuts" shortcut="F1">
          <Button variant="ghost" size="icon-sm" onClick={() => setShortcutsOpen(true)} aria-label="Keyboard shortcuts">
            <CircleHelp />
          </Button>
        </Tip>
      </div>
    </header>
  );
}

/** Light / dark interface switch (dark by default). */
export function SchemeToggle() {
  const scheme = useAppearance((s) => s.scheme);
  const label = scheme === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return (
    <Tip label={label}>
      <Button variant="ghost" size="icon-sm" onClick={() => useAppearance.getState().toggle()} aria-label={label}>
        {scheme === "dark" ? <Sun /> : <Moon />}
      </Button>
    </Tip>
  );
}

function SaveChip({ status, error }: { status: string; error?: string }) {
  if (status === "idle") return null;
  const map = {
    saving: { icon: <Loader2 className="size-3 animate-spin" />, label: "Saving", cls: "text-muted-foreground" },
    saved: { icon: <Check className="size-3" />, label: "Saved", cls: "text-success" },
    failed: { icon: <AlertTriangle className="size-3" />, label: "Save failed", cls: "text-destructive" },
  } as const;
  const m = map[status as keyof typeof map];
  return (
    <span className={cn("flex items-center gap-1 text-[11px] font-medium", m.cls)} title={error} role="status" aria-live="polite">
      {m.icon}
      {m.label}
    </span>
  );
}

function OutputChip({
  label,
  info,
  revision,
  onClick,
}: {
  label: string;
  info: { monitorName: string; ackRevision: number } | null;
  revision: number;
  onClick: () => void;
}) {
  const synced = info && info.ackRevision >= revision;
  return (
    <button
      onClick={onClick}
      className="flex h-7 items-center gap-1.5 rounded-md border border-hairline bg-panel px-2 text-[11px] font-medium hover:border-hairline-strong"
      title={info ? `${label} on ${info.monitorName || "display"} — last acknowledged revision ${info.ackRevision}` : `${label} output is off`}
    >
      <MonitorSpeaker className="size-3.5 text-muted-foreground" />
      <span className="text-muted-foreground">{label}</span>
      <span
        className={cn(
          "flex items-center gap-1 rounded px-1 text-[10px] font-semibold uppercase",
          !info ? "bg-secondary text-muted-foreground" : synced ? "bg-success/15 text-success" : "bg-warning/15 text-warning",
        )}
      >
        {!info ? "Off" : synced ? "On" : "Sync"}
      </span>
    </button>
  );
}

export function formatDate(d: string) {
  const dt = new Date(`${d}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
}

