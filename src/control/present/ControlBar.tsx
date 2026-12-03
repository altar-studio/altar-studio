/* Emergency and output controls that always remain visible (spec "Control workspace"). */
import { Ban, CircleStop, EyeOff, Layers, LogIn, MonitorX, Type, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tip } from "@/components/ui/overlay";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/menu";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { usePresent, syncLogo } from "@/state/present";
import { useWorkspace } from "@/state/workspace";
import { breakerSlide } from "@/render/layout";
import { uid } from "@/lib/utils";
import { Logo } from "../ControlApp";
import { ListeningPill } from "../resources/Listening";
import { AutopilotPill } from "./AutopilotPill";

export function ControlBar() {
  const live = usePresent((s) => s.live);
  const breakers = useWorkspace((s) => s.breakers);
  const mode = live?.mode ?? "content";
  const clear = !!live?.clearText;
  const overlaysHidden = !!live?.hideOverlays;

  const goBreaker = async (id: string) => {
    const ws = useWorkspace.getState();
    const lc = ws.layout();
    const b = ws.breakers[id];
    if (!b) return;
    const slide = breakerSlide(`breaker-${id}`, b.title, b.data, lc);
    await usePresent.getState().goLive(
      { itemId: `breaker-${id}`, title: b.title, kind: "breaker", sourceRevision: b.revision, slides: [slide], index: 0 },
      { skipTransition: true },
    );
  };

  return (
    <div className="flex h-14 shrink-0 items-center gap-2 border-t border-hairline bg-panel-sunken px-3" role="toolbar" aria-label="Output controls">
      <ModeButton
        active={mode === "black"}
        onClick={() => void usePresent.getState().setMode(mode === "black" ? "content" : "black")}
        label="Black"
        shortcut="B"
        icon={<Ban />}
        activeClass="bg-white text-black hover:bg-white/90"
      />
      <ModeButton
        active={clear}
        onClick={() => void usePresent.getState().toggleClearText()}
        label="Clear Text"
        shortcut="C"
        icon={<Type />}
        activeClass="bg-warning text-black hover:bg-warning/90"
      />
      <ModeButton
        active={mode === "logo"}
        onClick={() => {
          if (mode === "logo") void usePresent.getState().setMode("content");
          else void syncLogo().then(() => usePresent.getState().setMode("logo"));
        }}
        label="Logo"
        shortcut="Ctrl+L"
        icon={<Logo compact mono className="size-4" />}
        activeClass="bg-primary text-white hover:bg-primary/90"
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="secondary" className="h-10 gap-2 px-3.5">
            <Zap /> Breaker
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start" className="w-60">
          <DropdownMenuLabel>Hold a service breaker</DropdownMenuLabel>
          {Object.values(breakers).length === 0 && <div className="px-2 py-1.5 text-xs text-muted-foreground">No breakers yet — create one in Breakers.</div>}
          {Object.values(breakers)
            .sort((a, b) => a.title.localeCompare(b.title))
            .map((b) => (
              <DropdownMenuItem key={b.id} onSelect={() => void goBreaker(b.id)}>
                <Zap /> {b.title}
                <span className="ml-auto text-[10px] opacity-60">{b.data.mode === "timed" ? `${b.data.durationMs} ms` : "held"}</span>
              </DropdownMenuItem>
            ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <ModeButton
        active={false}
        onClick={() => void usePresent.getState().stopMedia()}
        label="Stop Media"
        shortcut="Shift+Space"
        icon={<CircleStop />}
        activeClass=""
      />
      <ModeButton
        active={overlaysHidden}
        onClick={() => void api.liveHideOverlays(!overlaysHidden)}
        label="Hide Overlays"
        shortcut="H = remove all lower thirds"
        icon={overlaysHidden ? <EyeOff /> : <Layers />}
        activeClass="bg-warning text-black hover:bg-warning/90"
      />

      <div className="mx-1 h-8 w-px bg-hairline" />
      <Tip label="Return to the committed content" shortcut="R">
        <Button
          variant="outline"
          className={cn("h-10 px-3.5", mode !== "content" && "border-primary text-foreground")}
          onClick={() => void usePresent.getState().setMode("content")}
          disabled={mode === "content"}
        >
          <LogIn /> Return
        </Button>
      </Tip>

      <div className="ml-auto flex items-center gap-2">
        <AutopilotPill />
        <ListeningPill />
        <StatusText />
        <Tip label="Clear live content to black">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              usePresent.getState().cancelGesture("clear");
              void api.liveClear();
            }}
            aria-label="Clear live"
          >
            <MonitorX />
          </Button>
        </Tip>
      </div>
    </div>
  );
}

function ModeButton({
  active,
  onClick,
  label,
  shortcut,
  icon,
  activeClass,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  shortcut: string;
  icon: React.ReactNode;
  activeClass: string;
}) {
  return (
    <Tip label={label} shortcut={shortcut}>
      <Button
        variant="secondary"
        className={cn("h-10 gap-2 px-3.5", active && activeClass)}
        onClick={onClick}
        aria-pressed={active}
      >
        {icon}
        <span>{label}</span>
      </Button>
    </Tip>
  );
}

function StatusText() {
  const live = usePresent((s) => s.live);
  const aud = live?.audience;
  return (
    <div className="flex flex-col items-end text-[10.5px] leading-tight text-muted-foreground">
      <span>
        Audience: <span className="text-foreground">{aud ? aud.monitorName || "External display" : "Rehearsal (no output)"}</span>
      </span>
      <span>
        {live?.live ? `${live.live.title} · ${live.live.index + 1}/${live.live.slides.length}` : "Nothing live"} · media {live?.media.state ?? "—"}
      </span>
    </div>
  );
}

export { uid };
import type * as React from "react";
