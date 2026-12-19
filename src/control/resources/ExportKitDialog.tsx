/* Export kit…: save library themes, breakers and lower thirds as a theme kit (.altartheme) for
 * another computer or church (themes plan, phase 2). Starting from an installed kit keeps its
 * kit id, so the file updates that kit wherever it is installed; a new kit gets its own id. */
import * as React from "react";
import { Package } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox, Field } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/overlay";
import { api, errorMessage } from "@/lib/api";
import type { Resource } from "@/lib/types";
import { useService } from "@/state/service";
import { useWorkspace } from "@/state/workspace";
import { kitIdOf, type InstalledKit } from "@/themes/kitLibrary";
import { buildKitExport, KIT_EXPORT_PARTS, newKitId, nextVersion, validKitId, type KitExportPart } from "@/themes/kitExport";
import { useInstalledKits } from "./KitFilter";
import { lookFromLibrary, saveThemeKit } from "./themeKits";

const PART_LABEL: Record<KitExportPart, string> = { song: "Songs", scripture: "Scripture", presentation: "Sermons & prayers", announcement: "Announcements" };
const NONE = "__none";

/** A kit item's title without its kit's name ("Holy Communion · Songs" → "Songs"), and that kit name. */
function shortTitle(r: Resource): { title: string; from?: string } {
  const d = r.data as { kit?: { name: string }; pack?: { name: string } };
  const from = d.kit?.name ?? d.pack?.name;
  return from && r.title.startsWith(`${from} · `) ? { title: r.title.slice(from.length + 3), from } : { title: r.title, from };
}

interface Draft {
  source: string; // "new" or a kit id
  keepId: boolean;
  name: string;
  version: string;
  author: string;
  description: string;
  themes: Set<string>;
  breakers: Set<string>;
  lowerThirds: Set<string>;
  defaults: Partial<Record<KitExportPart, string>>;
  logo: string;
  sample: string;
}

function draftFor(source: string, kits: InstalledKit[]): Draft {
  const ws = useWorkspace.getState();
  const author = ws.settings.church.name ?? "";
  const kit = kits.find((k) => k.id === source);
  if (kit) {
    const ids = new Set([kit.id]);
    const of = (m: Record<string, Resource>) => new Set(Object.values(m).filter((r) => kitIdOf(r, ids) === kit.id).map((r) => r.id));
    const look = lookFromLibrary(kit.id);
    const sampleId = `kit:${kit.id}:sample`;
    // Altar Studio's own kits are saved as a new kit by default, so a church's changes never replace them elsewhere.
    const keepId = !kit.id.startsWith("altar.");
    return {
      source,
      keepId,
      name: keepId ? kit.name : `${kit.name} (${author || "our version"})`,
      version: keepId ? nextVersion(kit.version) : "1.0.0",
      author,
      description: "",
      themes: of(ws.themes as Record<string, Resource>),
      breakers: of(ws.breakers as Record<string, Resource>),
      lowerThirds: of(ws.lowerThirds as Record<string, Resource>),
      defaults: look.themes,
      logo: look.logoBreakerId ?? NONE,
      sample: useService.getState().list.some((s) => s.id === sampleId) ? sampleId : NONE,
    };
  }
  const { defaultThemes, church } = ws.settings;
  const themes = new Set(Object.values(defaultThemes).filter((id): id is string => !!id && !!ws.themes[id]));
  const breakers = new Set([church.logoBreakerId, church.transitionBreakerId].filter((id): id is string => !!id && !!ws.breakers[id]));
  return {
    source,
    keepId: false,
    name: "",
    version: "1.0.0",
    author,
    description: "",
    themes,
    breakers,
    lowerThirds: new Set(),
    defaults: { song: defaultThemes.song, scripture: defaultThemes.scripture, presentation: defaultThemes.presentation },
    logo: church.logoBreakerId && breakers.has(church.logoBreakerId) ? church.logoBreakerId : NONE,
    sample: NONE,
  };
}

export function ExportKitDialog({ initialKit, onClose }: { initialKit?: string; onClose: () => void }) {
  const kits = useInstalledKits();
  const themes = useWorkspace((s) => s.themes);
  const breakers = useWorkspace((s) => s.breakers);
  const lowerThirds = useWorkspace((s) => s.lowerThirds);
  const services = useService((s) => s.list);
  const [d, setD] = React.useState<Draft>(() => draftFor(initialKit && kits.some((k) => k.id === initialKit) ? initialKit : "new", kits));
  const [busy, setBusy] = React.useState(false);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  React.useEffect(() => {
    void useService.getState().loadList();
  }, []);

  const source = kits.find((k) => k.id === d.source);
  const id = source && d.keepId ? source.id : d.name.trim() ? newKitId(d.name) : "";
  const sorted = <T extends Resource>(m: Record<string, T>) => Object.values(m).sort((a, b) => a.title.localeCompare(b.title));
  const chosenThemes = sorted(themes).filter((t) => d.themes.has(t.id));
  const chosenBreakers = sorted(breakers).filter((b) => d.breakers.has(b.id));
  const problem = !d.name.trim()
    ? "Name the kit."
    : !validKitId(id)
      ? "Use letters or digits in the name."
      : !chosenThemes.length && !chosenBreakers.length
        ? "Choose at least one theme or breaker."
        : !d.version.trim()
          ? "Give the kit a version."
          : null;

  const run = async () => {
    setBusy(true);
    try {
      const sample = d.sample === NONE ? null : await api.serviceGet(d.sample);
      const plan = buildKitExport({
        meta: { id, name: d.name.trim(), version: d.version.trim(), author: d.author.trim() || undefined, description: d.description.trim() || undefined },
        themes: chosenThemes,
        breakers: chosenBreakers,
        lowerThirds: sorted(lowerThirds).filter((t) => d.lowerThirds.has(t.id)),
        defaults: Object.fromEntries(Object.entries(d.defaults).filter(([, v]) => v && v !== NONE)),
        logoBreakerId: d.logo === NONE ? undefined : d.logo,
        churchLogoHash: useWorkspace.getState().settings.church.logoHash,
        sample: sample && { name: sample.id === `kit:${d.source}:sample` ? `${d.name.trim()} · Sample service` : sample.name, serviceDate: sample.serviceDate, notes: sample.notes, data: sample.data },
      });
      const res = await saveThemeKit(plan);
      if (!res) return;
      const photos = res.assets ? `${res.assets} media file${res.assets === 1 ? "" : "s"}${res.credited ? ` (${res.credited} credited)` : ""}` : "";
      toast.success(`Exported “${d.name.trim()}” ${d.version.trim()}`, {
        description: [
          [`${plan.resources.length} items`, plan.lowerThirds.length ? `${plan.lowerThirds.length} lower thirds` : "", photos, `${(res.size / 1024 / 1024).toFixed(1)} MB`].filter(Boolean).join(" · ") + ".",
          res.missingAssets.length ? `${res.missingAssets.length} media file${res.missingAssets.length === 1 ? " is" : "s are"} missing from this computer and not included.` : "",
        ]
          .filter(Boolean)
          .join(" "),
      });
      onClose();
    } catch (e) {
      toast.error("Could not export the kit", { description: errorMessage(e) });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (key: "themes" | "breakers" | "lowerThirds", rid: string, on: boolean) =>
    setD((x) => {
      const next = new Set(x[key]);
      if (on) next.add(rid);
      else next.delete(rid);
      return { ...x, [key]: next };
    });
  const list = (key: "themes" | "breakers" | "lowerThirds", label: string, items: Resource[]) => (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="text-[11px] font-medium text-muted-foreground">
        {label} · {d[key].size}
      </div>
      <div className="flex h-36 flex-col gap-0.5 overflow-auto rounded-md border border-hairline p-1">
        {items.length === 0 && <span className="p-1 text-[11px] text-muted-foreground">None in the library</span>}
        {items.map((r) => (
          <label key={r.id} className="flex items-center gap-1.5 rounded px-1 py-0.5 text-[11.5px] hover:bg-accent">
            <Checkbox checked={d[key].has(r.id)} onCheckedChange={(v) => toggle(key, r.id, v === true)} />
            <span className="min-w-0 truncate" title={r.title}>
              {shortTitle(r).title}
              {shortTitle(r).from && <span className="ml-1 text-muted-foreground">· {shortTitle(r).from}</span>}
            </span>
          </label>
        ))}
      </div>
    </div>
  );

  const themeOptions = [{ value: NONE, label: "None" }, ...chosenThemes.map((t) => ({ value: t.id, label: shortTitle(t).title }))];
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Export kit</DialogTitle>
          <DialogDescription>Save themes, breakers and lower thirds as one .altartheme file, with their photos and video, for another computer or church.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-3 text-[12px]">
          <div className="grid grid-cols-[1fr_1fr_7rem] gap-2">
            <Field label="Start from">
              <SimpleSelect
                value={d.source}
                onChange={(v) => setD(draftFor(v, kits))}
                options={[{ value: "new", label: "A new kit" }, ...kits.map((k) => ({ value: k.id, label: k.name }))]}
              />
            </Field>
            <Field label="Name">
              <Input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Grace Church · Easter" autoFocus />
            </Field>
            <Field label="Version">
              <Input value={d.version} onChange={(e) => set({ version: e.target.value })} />
            </Field>
            <Field label="Author">
              <Input value={d.author} onChange={(e) => set({ author: e.target.value })} />
            </Field>
            <Field label="Description" className="col-span-2">
              <Input value={d.description} onChange={(e) => set({ description: e.target.value })} placeholder="Optional" />
            </Field>
          </div>
          {source && (
            <label className="flex items-start gap-2">
              <Checkbox checked={d.keepId} onCheckedChange={(v) => setD((x) => ({ ...x, keepId: v === true, ...(v === true ? { name: source.name, version: nextVersion(source.version) } : {}) }))} className="mt-0.5" />
              <span>
                <span className="font-medium">Update “{source.name}” where it's installed</span>
                <span className="block text-muted-foreground">
                  {d.keepId
                    ? `Keeps its kit id, so importing this file replaces version ${source.version} of the kit.`
                    : "Off: saved as a new kit, installed beside the original."}
                </span>
              </span>
            </label>
          )}
          <div className="grid grid-cols-3 gap-2">
            {list("themes", "Themes", sorted(themes))}
            {list("breakers", "Breakers", sorted(breakers))}
            {list("lowerThirds", "Lower thirds", sorted(lowerThirds))}
          </div>
          <div>
            <div className="mb-1 text-[11px] font-medium text-muted-foreground">Apply kit sets</div>
            <div className="grid grid-cols-5 gap-2">
              {KIT_EXPORT_PARTS.map((part) => (
                <Field key={part} label={<span className="text-[11px]">{PART_LABEL[part]}</span>}>
                  <SimpleSelect
                    value={d.defaults[part] && d.themes.has(d.defaults[part]!) ? d.defaults[part] : NONE}
                    onChange={(v) => set({ defaults: { ...d.defaults, [part]: v } })}
                    options={themeOptions}
                  />
                </Field>
              ))}
              <Field label={<span className="text-[11px]">Logo (Ctrl+L)</span>}>
                <SimpleSelect
                  value={d.breakers.has(d.logo) ? d.logo : NONE}
                  onChange={(v) => set({ logo: v })}
                  options={[{ value: NONE, label: "None" }, ...chosenBreakers.map((b) => ({ value: b.id, label: shortTitle(b).title }))]}
                />
              </Field>
            </div>
          </div>
          <Field label="Sample service" hint="Shows the kit in use. It is added once, as a separate service, when the kit is installed.">
            <SimpleSelect value={d.sample} onChange={(v) => set({ sample: v })} options={[{ value: NONE, label: "None" }, ...services.map((s) => ({ value: s.id, label: s.name }))]} />
          </Field>
          <p className="text-[11px] text-muted-foreground">
            Kit id <span className="font-mono">{id || "—"}</span>. Photos imported with a kit keep their credit. Only share photos and video you have the right to share.
          </p>
        </div>
        <DialogFooter className="items-center">
          {problem && <span className="mr-auto text-[11.5px] text-muted-foreground">{problem}</span>}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void run()} disabled={busy || !!problem}>
            <Package /> {busy ? "Exporting…" : "Export kit…"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
