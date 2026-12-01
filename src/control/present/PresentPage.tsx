/* Operator workspace: schedule tree left, Main View centre, resources below, Preview/Live right,
 * emergency controls always visible (spec "Control workspace"). */
import { ResizableGroup, ResizableHandle, ResizablePanel } from "@/components/ui/resizable";
import { ScheduleTree } from "./ScheduleTree";
import { MainView } from "./MainView";
import { LiveScriptureRail } from "./LiveScriptureRail";
import { LivePanel } from "./LivePanel";
import { ControlBar } from "./ControlBar";
import { ResourceBand } from "../resources/ResourceBand";

export function PresentPage() {
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1 p-1.5 pb-0">
        <ResizableGroup orientation="horizontal" id="present-h">
          <ResizablePanel defaultSize="72" minSize="50">
            <ResizableGroup orientation="vertical" id="present-left-v">
              <ResizablePanel defaultSize="60" minSize="25">
                <ResizableGroup orientation="horizontal" id="present-top-h">
                  <ResizablePanel defaultSize="27" minSize="16" maxSize="45">
                    <ScheduleTree />
                  </ResizablePanel>
                  <ResizableHandle />
                  <ResizablePanel defaultSize="73" minSize="35">
                    <div className="flex h-full min-w-0 gap-1.5">
                      <div className="h-full min-w-0 flex-1">
                        <MainView />
                      </div>
                      <LiveScriptureRail />
                    </div>
                  </ResizablePanel>
                </ResizableGroup>
              </ResizablePanel>
              <ResizableHandle />
              <ResizablePanel defaultSize="40" minSize="20">
                <ResourceBand />
              </ResizablePanel>
            </ResizableGroup>
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="28" minSize="22" maxSize="45">
            <LivePanel />
          </ResizablePanel>
        </ResizableGroup>
      </div>
      <ControlBar />
    </div>
  );
}

export function PanelShell({
  title,
  icon,
  actions,
  children,
  className,
  focusId,
  active,
}: {
  title: React.ReactNode;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  focusId?: string;
  active?: boolean;
}) {
  return (
    <section
      data-section={focusId}
      className={
        "flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-panel transition-colors " +
        (active ? "border-primary/50 shadow-[0_0_0_1px_rgba(71,120,255,0.25)] " : "border-hairline ") +
        (className ?? "")
      }
    >
      <header className="flex h-9 shrink-0 items-center gap-2 border-b border-hairline px-3">
        {icon && <span className="text-muted-foreground [&_svg]:size-3.5">{icon}</span>}
        <h2 className="min-w-0 flex-1 truncate text-[11.5px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h2>
        {actions && <div className="flex items-center gap-0.5">{actions}</div>}
      </header>
      <div className="relative min-h-0 flex-1">{children}</div>
    </section>
  );
}

import type * as React from "react";
