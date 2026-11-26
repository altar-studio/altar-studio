/* Preflight (FR15, FR30): list missing files, decode problems, unavailable fonts, text overflow,
 * unresolved scripture and unmapped cameras — each tied to an item with a remedy. */
import * as React from "react";
import { AlertTriangle, CheckCircle2, ListChecks, Loader2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge, ScrollArea } from "@/components/ui/misc";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Tip } from "@/components/ui/overlay";
import { api } from "@/lib/api";
import { flattenItems, KIND_LABEL } from "@/lib/items";
import type { ScheduleItem, ScriptureSnapshot } from "@/lib/types";
import { buildItemSlides } from "@/render/layout";
import { usePresent } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useWorkspace } from "@/state/workspace";

export interface Issue {
  severity: "error" | "warning";
  item?: ScheduleItem;
  message: string;
  remedy?: { label: string; run: () => void };
}

function fontAvailable(family: string) {
  if (/Variable$/.test(family)) return true; // bundled with the app
  const c = document.createElement("canvas").getContext("2d")!;
  const text = "abcdefghijklmnopqrstuvwxyz0123456789";
  return ["monospace", "serif"].some((fb) => {
    c.font = `40px ${fb}`;
    const base = c.measureText(text).width;
    c.font = `40px "${family}", ${fb}`;
    return c.measureText(text).width !== base;
  });
}

export async function runPreflight(): Promise<Issue[]> {
  const svc = useService.getState().current;
  const ws = useWorkspace.getState();
  const lc = ws.layout();
  const issues: Issue[] = [];
  if (!svc) return issues;
  const edit = (item: ScheduleItem) => () => {
    useService.getState().select(item.id);
    usePresent.getState().stageNode(item.id);
    useUI.getState().openEditor({ kind: "scheduleItem", itemId: item.id });
  };
  const items = flattenItems(svc.data.items).map((f) => f.item);
  const hashes = new Set<string>();
  const collect = (v: unknown) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) return v.forEach(collect);
    for (const [k, val] of Object.entries(v)) {
      if ((k === "assetHash" || k === "logoHash") && typeof val === "string") hashes.add(val);
      else collect(val);
    }
  };
  for (const item of items) {
    collect(item);
    const slides = buildItemSlides(item, lc);
    const notReady = slides.filter((s) => !s.ready);
    if (notReady.length) issues.push({ severity: "error", item, message: `${notReady.length} slide(s) not ready: ${notReady[0].notReadyReason}`, remedy: { label: "Edit item", run: edit(item) } });
    const overflow = slides.filter((s) => s.warnings.some((w) => /exceeds/.test(w)));
    if (overflow.length) issues.push({ severity: "warning", item, message: `Text overflows the safe area on ${overflow.length} slide(s)`, remedy: { label: "Edit item", run: edit(item) } });
    if (item.kind === "scripture") {
      const s = item.snapshot as ScriptureSnapshot;
      if (!ws.bibles.some((b) => b.id === s.translation))
        issues.push({ severity: "warning", item, message: `Translation “${s.attribution ?? s.translation}” is not installed here — the prepared verses still present, but new lookups need the pack.`, remedy: { label: "Bibles", run: () => useUI.getState().setPage("settings") } });
    }
    if (item.layout && item.layout.mode !== "full" && !ws.feeds[item.layout.feedId ?? ""])
      issues.push({ severity: "error", item, message: "Camera layout has no mapped camera on this computer", remedy: { label: "Map camera", run: edit(item) } });
    if (item.kind === "feed" && !ws.feeds[(item.snapshot as { feedId: string }).feedId])
      issues.push({ severity: "error", item, message: `Camera “${(item.snapshot as { label?: string }).label ?? item.title}” must be mapped to a local source`, remedy: { label: "Feeds", run: () => useUI.getState().setSection("feeds") } });
    if (item.transition?.enabled) {
      const id = item.transition.breakerId ?? ws.settings.church.transitionBreakerId;
      if (!id || !ws.breakers[id]) issues.push({ severity: "warning", item, message: "Timed transition has no breaker template; it will be skipped", remedy: { label: "Edit item", run: edit(item) } });
    }
  }
  // Missing or undecodable media.
  const missing = new Set(await api.assetCheck([...hashes]));
  for (const h of hashes) {
    const a = ws.assets[h];
    const owner = items.find((i) => JSON.stringify(i).includes(h));
    if (missing.has(h)) issues.push({ severity: "error", item: owner, message: `Media file is missing (${a?.name ?? h.slice(0, 10)})`, remedy: owner ? { label: "Edit item", run: edit(owner) } : undefined });
    else if (a?.meta?.error) issues.push({ severity: "error", item: owner, message: `${a.name}: ${String(a.meta.error)}` });
  }
  // Fonts used by themes in this service.
  const themeIds = new Set(items.map((i) => i.themeId).filter(Boolean) as string[]);
  Object.values(ws.settings.defaultThemes).forEach((t) => t && themeIds.add(t));
  for (const id of themeIds) {
    const t = ws.themes[id]?.data;
    if (!t) continue;
    for (const f of new Set([t.text.fontFamily, t.heading.fontFamily])) {
      if (!fontAvailable(f)) issues.push({ severity: "warning", message: `Font “${f}” (theme ${ws.themes[id].title}) is not installed; a fallback font will be used`, remedy: { label: "Edit theme", run: () => useUI.getState().openEditor({ kind: "theme", id }) } });
    }
  }
  if (!ws.settings.church.logoBreakerId && !ws.settings.church.logoHash)
    issues.push({ severity: "warning", message: "No logo is configured for Ctrl+L", remedy: { label: "Church profile", run: () => useUI.getState().setPage("settings") } });
  return issues;
}

export function PreflightButton() {
  const [open, setOpen] = React.useState(false);
  const [issues, setIssues] = React.useState<Issue[] | null>(null);
  const svc = useService((s) => s.current);
  const version = useWorkspace((s) => s.renderVersion);
  React.useEffect(() => {
    let alive = true;
    const t = setTimeout(() => void runPreflight().then((i) => alive && setIssues(i)), 600);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [svc, version]);
  const errors = issues?.filter((i) => i.severity === "error").length ?? 0;
  const warnings = issues?.filter((i) => i.severity === "warning").length ?? 0;
  return (
    <>
      <Tip label="Preflight: check the service before going live">
        <Button variant="ghost" size="xs" onClick={() => setOpen(true)} disabled={!svc}>
          {issues === null ? <Loader2 className="animate-spin" /> : errors ? <XCircle className="text-destructive" /> : warnings ? <AlertTriangle className="text-warning" /> : <CheckCircle2 className="text-success" />}
          Preflight
          {errors + warnings > 0 && <Badge variant={errors ? "destructive" : "warning"}>{errors + warnings}</Badge>}
        </Button>
      </Tip>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ListChecks className="size-4" /> Preflight
            </DialogTitle>
            <DialogDescription>Affected items cannot go live until they render correctly; the rest of the service stays usable.</DialogDescription>
          </DialogHeader>
          <ScrollArea className="max-h-[60vh]">
            {issues && issues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-lg bg-success/10 p-4 text-sm text-success">
                <CheckCircle2 className="size-4" /> Everything in this service is ready.
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 pr-2">
                {issues?.map((i, k) => (
                  <div key={k} className="flex items-start gap-2.5 rounded-lg border border-hairline bg-panel-sunken p-2.5 text-[12.5px]">
                    {i.severity === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-destructive" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
                    <div className="min-w-0 flex-1">
                      {i.item && (
                        <div className="text-[11px] text-muted-foreground">
                          {KIND_LABEL[i.item.kind]} · {i.item.title}
                        </div>
                      )}
                      <div>{i.message}</div>
                    </div>
                    {i.remedy && (
                      <Button
                        size="xs"
                        variant="secondary"
                        onClick={() => {
                          setOpen(false);
                          i.remedy!.run();
                        }}
                      >
                        {i.remedy.label}
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </ScrollArea>
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" onClick={() => void runPreflight().then(setIssues)}>
              Run again
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
