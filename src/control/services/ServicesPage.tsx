/* Services: create, rename, duplicate, delete, export and import (FR09, portable packages). */
import * as React from "react";
import { CalendarDays, Copy, Download, FolderInput, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/menu";
import { EmptyState, Field, ScrollArea } from "@/components/ui/misc";
import { fail, warnEmpty } from "@/lib/alerts";
import { confirmDialog, errorMessage } from "@/lib/api";
import type { Service } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { formatDate } from "../TopBar";
import { exportServicePackage, importServicePackage } from "./packages";

export function ServicesPage() {
  const list = useService((s) => s.list);
  const current = useService((s) => s.current);
  const [dialog, setDialog] = React.useState<{ mode: "new" | "rename"; service?: Service } | null>(null);
  const [q, setQ] = React.useState("");

  const open = async (id: string) => {
    await useService.getState().open(id);
    useUI.getState().setPage("present");
  };

  const filtered = list.filter((s) => s.name.toLowerCase().includes(q.toLowerCase()));
  const upcoming = filtered.filter((s) => s.serviceDate && s.serviceDate >= new Date().toISOString().slice(0, 10));
  const others = filtered.filter((s) => !upcoming.includes(s));

  return (
    <div className="mx-auto flex h-full max-w-5xl flex-col gap-4 p-6">
      <div className="flex items-end gap-3">
        <div className="flex-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">Services</h1>
          <p className="text-sm text-muted-foreground">Prepare, rehearse and transfer complete services. Everything is saved locally as you work.</p>
        </div>
        <Input placeholder="Search services" value={q} onChange={(e) => setQ(e.target.value)} className="w-56" />
        <Button variant="secondary" onClick={() => void importServicePackage().then((id) => { if (id) void open(id); })}>
          <FolderInput /> Import .altar
        </Button>
        <Button onClick={() => setDialog({ mode: "new" })}>
          <Plus /> New service
        </Button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {list.length === 0 ? (
          <EmptyState
            icon={<CalendarDays />}
            title="No services yet"
            description="Create your first service, then add songs, scripture, prayers and media from the library."
            action={<Button onClick={() => setDialog({ mode: "new" })}>New service</Button>}
          />
        ) : (
          <div className="flex flex-col gap-6 pb-6">
            {upcoming.length > 0 && <Section title="Upcoming" items={upcoming} current={current?.id} onOpen={open} onRename={(s) => setDialog({ mode: "rename", service: s })} />}
            {others.length > 0 && <Section title={upcoming.length ? "Other services" : "All services"} items={others} current={current?.id} onOpen={open} onRename={(s) => setDialog({ mode: "rename", service: s })} />}
          </div>
        )}
      </ScrollArea>
      <ServiceDialog state={dialog} onClose={() => setDialog(null)} onOpen={open} />
    </div>
  );
}

function Section({ title, items, current, onOpen, onRename }: { title: string; items: Service[]; current?: string; onOpen: (id: string) => void; onRename: (s: Service) => void }) {
  return (
    <div>
      <h2 className="mb-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h2>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
        {items.map((s) => (
          <div
            key={s.id}
            className={cn(
              "group flex cursor-default flex-col gap-3 rounded-xl border bg-panel p-4 transition-colors hover:border-hairline-strong",
              current === s.id ? "border-primary/60" : "border-hairline",
            )}
            onDoubleClick={() => onOpen(s.id)}
          >
            <div className="flex items-start gap-2">
              <div className="flex size-10 shrink-0 flex-col items-center justify-center rounded-lg bg-panel-raised leading-none">
                {s.serviceDate ? (
                  <>
                    <span className="text-[9px] font-semibold text-live uppercase">{new Date(`${s.serviceDate}T00:00`).toLocaleDateString(undefined, { month: "short" })}</span>
                    <span className="font-display text-base font-bold">{new Date(`${s.serviceDate}T00:00`).getDate()}</span>
                  </>
                ) : (
                  <CalendarDays className="size-4 text-muted-foreground" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-[15px] font-semibold">{s.name}</div>
                <div className="text-xs text-muted-foreground">{s.serviceDate ? formatDate(s.serviceDate) : "No date"}</div>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon-xs" aria-label="Service actions">
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem onSelect={() => onRename(s)}>
                    <Pencil /> Rename and date…
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void useService.getState().duplicate(s.id).then(() => toast.success("Service duplicated"))}>
                    <Copy /> Duplicate
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void exportServicePackage(s.id)}>
                    <Download /> Export .altar package…
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={async () => {
                      if (await confirmDialog(`Delete “${s.name}”? This cannot be undone (backups keep earlier copies).`)) {
                        try {
                          await useService.getState().remove(s.id);
                        } catch (e) {
                          toast.error(errorMessage(e));
                        }
                      }
                    }}
                  >
                    <Trash2 /> Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>Edited {new Date(s.updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
              <Button size="xs" variant={current === s.id ? "secondary" : "default"} onClick={() => onOpen(s.id)}>
                {current === s.id ? "Current" : "Open"}
              </Button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

const SERVICE_NAME_ID = "service-name";

function ServiceDialog({ state, onClose, onOpen }: { state: { mode: "new" | "rename"; service?: Service } | null; onClose: () => void; onOpen: (id: string) => void }) {
  const [name, setName] = React.useState("");
  const [date, setDate] = React.useState("");
  React.useEffect(() => {
    if (!state) return;
    setName(state.service?.name ?? "Sunday Service");
    setDate(state.service?.serviceDate ?? nextSunday());
  }, [state]);
  const submit = async () => {
    // An empty name used to do nothing at all; say so (and failures used to be silent too).
    if (!name.trim()) return warnEmpty("Name", { description: "Give the service a name.", focus: SERVICE_NAME_ID });
    try {
      if (state?.mode === "new") {
        const s = await useService.getState().create(name.trim(), date || undefined);
        onClose();
        onOpen(s.id);
      } else if (state?.service) {
        const svc = useService.getState();
        if (svc.current?.id === state.service.id) svc.updateMeta({ name: name.trim(), serviceDate: date || null });
        else {
          const { api } = await import("@/lib/api");
          const full = await api.serviceGet(state.service.id);
          await api.serviceSave({ ...full, name: name.trim(), serviceDate: date || null });
        }
        await svc.loadList();
        onClose();
      }
    } catch (e) {
      fail(state?.mode === "new" ? "Could not create the service" : "Could not rename the service", { description: errorMessage(e) });
    }
  };
  return (
    <Dialog open={!!state} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{state?.mode === "new" ? "New service" : "Rename service"}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field label="Name">
            <Input id={SERVICE_NAME_ID} autoFocus value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Date (optional)">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">{state?.mode === "new" ? "Create" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function nextSunday() {
  const d = new Date();
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
  return d.toISOString().slice(0, 10);
}
