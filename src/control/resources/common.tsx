/* Shared helpers for resource panels. */
import * as React from "react";
import { Search, X } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { findNode } from "@/lib/items";
import type { ItemKind, ScheduleItem } from "@/lib/types";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI, type SectionId } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";

const THEME_KIND: Partial<Record<ItemKind, "song" | "scripture" | "presentation">> = {
  song: "song",
  hymn: "song",
  scripture: "scripture",
  prayer: "presentation",
  sermon: "presentation",
  slides: "presentation",
};

/** Pin the current default theme so later default changes never alter this service (FR13). */
export function pinThemes(items: ScheduleItem[]): ScheduleItem[] {
  const defaults = useWorkspace.getState().settings.defaultThemes;
  return items.map((it) => {
    const k = THEME_KIND[it.kind];
    const snapTheme = (it.snapshot as { themeId?: string } | null)?.themeId;
    return k && !it.themeId && !snapTheme && defaults[k] ? { ...it, themeId: defaults[k] } : it;
  });
}

/** Add items next to the current schedule selection (into its group when a group or child is selected). */
export function addToSchedule(items: ScheduleItem[]) {
  const svc = useService.getState();
  if (!svc.current) {
    toast.error("Open a service first", { description: "Create or open a service in Services." });
    return;
  }
  const pinned = pinThemes(items);
  const sel = svc.selectedNodeId ? findNode(svc.current.data.items, svc.selectedNodeId) : null;
  if (sel?.node.type === "group") svc.addNodes(pinned, { groupId: sel.node.id });
  else if (sel?.parent) svc.addNodes(pinned, { groupId: sel.parent.id, index: sel.index + 1 });
  else if (sel) svc.addNodes(pinned, { index: sel.index + 1 });
  else svc.addNodes(pinned);
  toast.success(items.length === 1 ? `Added “${items[0].title}”` : `Added ${items.length} items`, { duration: 1800 });
}

/** Stage a library item in Main View without adding it to the schedule. */
export function stageLibraryItem(item: ScheduleItem) {
  usePresent.getState().stageItem(item, "library");
}

export function SearchBox({
  value,
  onChange,
  placeholder,
  section,
  className,
  onEnter,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  section?: SectionId;
  className?: string;
  onEnter?: () => void;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  const nonce = useUI((s) => s.searchFocusNonce);
  const active = useUI((s) => s.section);
  React.useEffect(() => {
    if (section && active === section) ref.current?.focus();
  }, [nonce, active, section]);
  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="h-8 pr-7 pl-8"
        onKeyDown={(e) => {
          if (e.key === "Enter" && onEnter) {
            e.preventDefault();
            onEnter();
          }
        }}
      />
      {value && (
        <button className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground hover:text-foreground" onClick={() => onChange("")} aria-label="Clear search">
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

export function useDebounced<T>(value: T, ms = 150) {
  const [v, setV] = React.useState(value);
  React.useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export function ListRow({
  selected,
  onClick,
  onDoubleClick,
  onContextMenu,
  children,
  className,
}: {
  selected?: boolean;
  onClick?: (e: React.MouseEvent) => void;
  onDoubleClick?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="option"
      aria-selected={selected}
      tabIndex={selected ? 0 : -1}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onContextMenu={onContextMenu}
      className={cn(
        "flex cursor-default items-center gap-2.5 rounded-lg px-2.5 py-1.5 outline-none select-none",
        selected ? "bg-primary/18" : "hover:bg-panel-raised",
        "focus-visible:ring-2 focus-visible:ring-primary/60",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** Arrow-key navigation for a listbox of ids. */
export function useListKeys(ids: string[], selected: string | null, onSelect: (id: string) => void, onActivate?: (id: string) => void) {
  return (e: React.KeyboardEvent) => {
    if (!ids.length) return;
    const i = selected ? ids.indexOf(selected) : -1;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      onSelect(ids[Math.min(ids.length - 1, i + 1)]);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      onSelect(ids[Math.max(0, i - 1)]);
    } else if (e.key === "Insert" && selected && onActivate) {
      e.preventDefault();
      onActivate(selected);
    }
  };
}
