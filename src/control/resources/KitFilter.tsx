/* The Kits filter shared by Themes, Breakers and Lower Thirds, its group headings, and Remove kit
 * (themes plan, phase 2). */
import * as React from "react";
import { Check, ChevronDown, ListFilter, Package, Sparkles, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/misc";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useWorkspace } from "@/state/workspace";
import { installedKits, usesAfter, type InstalledKit, type KitRemovalPlan } from "@/themes/kitLibrary";
import { ExportKitDialog } from "./ExportKitDialog";
import { applyKit, lookFromLibrary, planKitRemoval, removeKit, useKitFilter } from "./themeKits";

/** The library's kits, kept current with the workspace. */
export function useInstalledKits(): InstalledKit[] {
  const themes = useWorkspace((s) => s.themes);
  const breakers = useWorkspace((s) => s.breakers);
  return React.useMemo(() => installedKits(themes, breakers), [themes, breakers]);
}

/** "All items ▾" / "Kit name ▾": choose which items the panel shows, and act on the chosen kit.
 *  Shows nothing while no kit is installed. */
export function KitFilter({ className }: { className?: string }) {
  const kits = useInstalledKits();
  const { value, set } = useKitFilter();
  const [removing, setRemoving] = React.useState<InstalledKit | null>(null);
  const [exporting, setExporting] = React.useState<InstalledKit | null>(null);
  const chosen = kits.find((k) => k.id === value) ?? null;
  // A removed kit no longer filters.
  React.useEffect(() => {
    if (value !== "all" && value !== "own" && !chosen) set("all");
  }, [value, chosen, set]);
  if (!kits.length) return null;
  const label = chosen ? chosen.name : value === "own" ? "Your own items" : "All items";
  const item = (v: string, text: string) => (
    <DropdownMenuItem key={v} onSelect={() => set(v)}>
      {value === v ? <Check /> : <span className="size-3.5" />} {text}
    </DropdownMenuItem>
  );
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="sm" variant={chosen || value === "own" ? "secondary" : "ghost"} className={cn("max-w-48 gap-1", className)} aria-label="Kits filter">
            <ListFilter /> <span className="min-w-0 truncate">{label}</span> <ChevronDown className="opacity-60" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-64">
          {item("all", "All items")}
          {item("own", "Your own items")}
          <DropdownMenuSeparator />
          <DropdownMenuLabel>Kits</DropdownMenuLabel>
          {kits.map((k) => item(k.id, k.name))}
          {chosen && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={async () => {
                  await applyKit(lookFromLibrary(chosen.id));
                  toast.success(`Applied “${chosen.name}”`, {
                    description: "Its themes are the workspace defaults. Existing service items keep the theme they were prepared with.",
                  });
                }}
              >
                <Sparkles /> Apply kit
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExporting(chosen)}>
                <Package /> Export kit…
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setRemoving(chosen)}>
                <Trash2 /> Remove kit…
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {removing && <RemoveKitDialog kit={removing} onClose={() => setRemoving(null)} />}
      {exporting && <ExportKitDialog initialKit={exporting.id} onClose={() => setExporting(null)} />}
    </>
  );
}

/** A heading above a kit's items in a list or grid ("All items" view). */
export function KitHeading({ kit, count, className }: { kit: InstalledKit | null; count: number; className?: string }) {
  return (
    <div className={cn("col-span-full flex items-center gap-1.5 pt-2 pb-0.5 text-[11px] font-medium text-muted-foreground", className)}>
      {kit ? <Package className="size-3" /> : null}
      <span className="truncate">{kit ? kit.name : "Your own"}</span>
      {kit && <span className="font-normal opacity-70">{kit.version}</span>}
      <span className="font-normal opacity-70">· {count}</span>
    </div>
  );
}

const KIND: Record<string, [string, string]> = {
  theme: ["theme", "themes"],
  breaker: ["breaker", "breakers"],
  lowerthird: ["lower third", "lower thirds"],
};
const count = (n: number, kind: string) => `${n} ${KIND[kind]?.[n === 1 ? 0 : 1] ?? kind}`;

function summary(items: { kind: string }[]) {
  return ["theme", "breaker", "lowerthird"]
    .map((k) => [k, items.filter((r) => r.kind === k).length] as const)
    .filter(([, n]) => n)
    .map(([k, n]) => count(n, k))
    .join(", ");
}

/** Kept items by where they are used, so a sample service using a dozen items is one line. */
function usedIn<T extends { id: string }>(items: T[], uses: Map<string, string[]>): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of items) for (const where of uses.get(r.id) ?? []) out.set(where, [...(out.get(where) ?? []), r]);
  return out;
}

export function RemoveKitDialog({ kit, onClose }: { kit: InstalledKit; onClose: () => void }) {
  const [plan, setPlan] = React.useState<KitRemovalPlan | null>(null);
  const [deleteSample, setDeleteSample] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    planKitRemoval(kit)
      .then((p) => {
        if (!live) return;
        setPlan(p);
        setDeleteSample(!!p.sample?.unchanged);
      })
      .catch((e) => {
        toast.error("Could not check where the kit is used", {
          description: errorMessage(e),
        });
        onClose();
      });
    return () => {
      live = false;
    };
  }, [kit, onClose]);

  const uses = plan ? usesAfter(plan, deleteSample) : new Map<string, string[]>();
  const toArchive = plan ? plan.items.filter((r) => !uses.has(r.id)) : [];
  const toKeep = plan ? plan.items.filter((r) => uses.has(r.id)) : [];

  const run = async () => {
    if (!plan) return;
    setBusy(true);
    try {
      const { archived, kept } = await removeKit(plan, deleteSample);
      const ids = archived.map((r) => r.id);
      toast.success(archived.length ? `Removed “${kit.name}”` : `Nothing removed from “${kit.name}”`, {
        description: [
          archived.length ? `${summary(archived)} archived.` : "",
          kept.length ? `${summary(kept)} kept because ${kept.length === 1 ? "it is" : "they are"} in use.` : "",
          deleteSample && plan.sample ? "Sample service deleted." : "",
        ]
          .filter(Boolean)
          .join(" "),
        ...(ids.length
          ? {
              action: {
                label: "Undo",
                onClick: () =>
                  void Promise.all(ids.map((id) => api.libraryRestore(id))).then(() => {
                    const ws = useWorkspace.getState();
                    return Promise.all([ws.reloadKind("theme"), ws.reloadKind("breaker"), ws.reloadKind("lowerthird")]);
                  }),
              },
            }
          : {}),
      });
      onClose();
    } catch (e) {
      toast.error("Could not remove the kit", { description: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Remove “{kit.name}”?</DialogTitle>
          <DialogDescription>
            Archives the kit's themes, breakers and lower thirds that nothing uses. Items still used by a service, song, presentation or setting stay.
          </DialogDescription>
        </DialogHeader>
        {!plan ? (
          <p className="py-4 text-[12px] text-muted-foreground">Checking where the kit is used…</p>
        ) : (
          <div className="flex flex-col gap-3 text-[12px]">
            {plan.sample && (
              <label className="flex items-start gap-2">
                <Checkbox checked={deleteSample} onCheckedChange={(v) => setDeleteSample(v === true)} className="mt-0.5" />
                <span>
                  <span className="font-medium">Also delete the sample service “{plan.sample.name}”</span>
                  <span className="block text-muted-foreground">
                    {plan.sample.unchanged ? "It hasn't changed since the kit was installed." : "It has changed since the kit was installed."} Deleting a service can't be undone.
                  </span>
                </span>
              </label>
            )}
            <p>{toArchive.length ? <>Archived: {summary(toArchive)}. Undo restores them.</> : "Nothing will be archived: every item is in use."}</p>
            {toKeep.length > 0 && (
              <div>
                <p className="mb-1">Kept because they are in use:</p>
                <ul className="flex max-h-40 flex-col gap-0.5 overflow-auto text-muted-foreground">
                  {[...usedIn(toKeep, uses)].map(([where, items]) => (
                    <li key={where} title={items.map((r) => r.title).join("\n")}>
                      {where[0].toUpperCase() + where.slice(1)}: {summary(items)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={() => void run()} disabled={busy || !plan || (!toArchive.length && !(deleteSample && plan.sample))}>
            <Trash2 /> Remove kit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
