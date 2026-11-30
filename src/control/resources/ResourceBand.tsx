/* Lower resource band with searchable content sections in the workspace cycle order. Panels stay
 * mounted so each keeps its search, scroll and selection when switching (SCH06). */
import { BookOpen, HandHeart, Image as ImageIcon, Layers, Megaphone, Mic2, Music, Palette, Presentation, Video, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { SECTIONS, useUI, type SectionId } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";
import { ScripturePanel } from "./ScripturePanel";
import { SongsPanel } from "./SongsPanel";
import { PresentationsPanel } from "./PresentationsPanel";
import { MediaPanel } from "./MediaPanel";
import { FeedsPanel } from "./FeedsPanel";
import { ThemesPanel } from "./ThemesPanel";
import { LowerThirdsPanel } from "./LowerThirdsPanel";
import { BreakersPanel } from "./BreakersPanel";

const ICONS: Record<Exclude<SectionId, "schedule">, React.ComponentType<{ className?: string }>> = {
  scripture: BookOpen,
  songs: Music,
  prayers: HandHeart,
  word: Mic2,
  media: ImageIcon,
  feeds: Video,
  presentations: Presentation,
  announcements: Megaphone,
  themes: Palette,
  lowerthirds: Layers,
  breakers: Zap,
};

export function ResourceBand() {
  const current = useUI((s) => s.resourceSection);
  const section = useUI((s) => s.section);
  const hidden = useWorkspace((s) => s.settings.hiddenSections);
  const tabs = SECTIONS.filter((s) => s.id !== "schedule" && !hidden.includes(s.id)) as { id: Exclude<SectionId, "schedule">; label: string }[];
  const focused = section !== "schedule";

  return (
    <section
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden rounded-xl border bg-panel transition-colors",
        focused ? "border-primary/40" : "border-hairline",
      )}
      aria-label="Resources"
    >
      <nav className="flex h-9 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-hairline px-1.5" role="tablist" aria-label="Resource sections">
        {tabs.map((t) => {
          const Icon = ICONS[t.id];
          const active = current === t.id;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active}
              onClick={() => useUI.getState().setSection(t.id)}
              className={cn(
                "flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors",
                active ? "bg-panel-raised text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Icon className={cn("size-3.5", active && "text-brand")} />
              {t.label}
            </button>
          );
        })}
      </nav>
      <div className="relative min-h-0 flex-1">
        <Pane id="scripture" current={current}>
          <ScripturePanel />
        </Pane>
        <Pane id="songs" current={current}>
          <SongsPanel />
        </Pane>
        <Pane id="prayers" current={current}>
          <PresentationsPanel subtype="prayer" />
        </Pane>
        <Pane id="word" current={current}>
          <PresentationsPanel subtype="sermon" />
        </Pane>
        <Pane id="media" current={current}>
          <MediaPanel />
        </Pane>
        <Pane id="feeds" current={current}>
          <FeedsPanel active={current === "feeds"} />
        </Pane>
        <Pane id="presentations" current={current}>
          <PresentationsPanel subtype="slides" />
        </Pane>
        <Pane id="announcements" current={current}>
          <PresentationsPanel subtype="announcement" />
        </Pane>
        <Pane id="themes" current={current}>
          <ThemesPanel />
        </Pane>
        <Pane id="lowerthirds" current={current}>
          <LowerThirdsPanel />
        </Pane>
        <Pane id="breakers" current={current}>
          <BreakersPanel />
        </Pane>
      </div>
    </section>
  );
}

function Pane({ id, current, children }: { id: string; current: string; children: React.ReactNode }) {
  return (
    <div role="tabpanel" hidden={id !== current} className={cn("absolute inset-0", id !== current && "hidden")} data-section={id}>
      {children}
    </div>
  );
}

import type * as React from "react";
