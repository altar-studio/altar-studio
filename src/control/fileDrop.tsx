/* Files dropped on the control window: theme kits (.altartheme) open the kit import dialog and
 * lower-third packs (.altarlt) install as from Import pack…. The window takes drops as web drops
 * (native drops are off so its own drag and drop keeps working), so a kit's bytes are saved to a
 * temporary file for the importer first. Drop targets inside the window that handle a drop
 * themselves (they call preventDefault) are left alone. */
import { PackageOpen } from "lucide-react";
import { toast } from "sonner";
import { create } from "zustand";
import { api, errorMessage } from "@/lib/api";
import { LT_PACK_EXT } from "@/lib/ltpack";
import { installLtPack } from "./services/ltPacks";
import { openKitImport, THEME_KIT_EXT } from "./resources/themeKits";

const useFileDrag = create<{ over: boolean }>(() => ({ over: false }));

const ext = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const hasFiles = (dt: DataTransfer | null) => !!dt && [...dt.types].includes("Files");

/** Handle dropped files. Exported for tests and for other drop surfaces. */
export async function importDroppedFiles(files: File[]) {
  const kits = files.filter((f) => ext(f.name) === THEME_KIT_EXT);
  const packs = files.filter((f) => ext(f.name) === LT_PACK_EXT);
  if (!kits.length && !packs.length) {
    toast.message("Nothing to import", { description: "Drop a theme kit (.altartheme) or a lower-third pack (.altarlt). Add media in Library → Media." });
    return;
  }
  for (const f of packs) {
    try {
      const res = await installLtPack(new Uint8Array(await f.arrayBuffer()));
      if (res.installed)
        toast.success(`Installed “${res.pack.manifest.name}”`, { description: `${res.installed} lower third${res.installed === 1 ? "" : "s"}${res.updated ? ` (${res.updated} updated)` : ""}` });
    } catch (e) {
      toast.error(`Could not import ${f.name} — nothing was changed`, { description: errorMessage(e) });
    }
  }
  if (kits.length) {
    if (kits.length > 1) toast.message(`${kits.length} theme kits dropped`, { description: `Importing “${kits[0].name}”. Drop the others one at a time.` });
    try {
      await openKitImport(await api.themeKitStage(kits[0]), { staged: true });
    } catch (e) {
      toast.error("This theme kit can't be imported", { description: errorMessage(e) });
    }
  }
}

/** Listen for file drops on the window. Returns a function that stops listening. */
export function installFileDrop(): () => void {
  let depth = 0;
  const leave = () => {
    depth = 0;
    useFileDrag.setState({ over: false });
  };
  const onEnter = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    depth++;
    useFileDrag.setState({ over: true });
  };
  const onLeave = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    if (--depth <= 0) leave();
  };
  const onOver = (e: DragEvent) => {
    if (e.defaultPrevented || !hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer!.dropEffect = "copy";
  };
  const onDrop = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    leave();
    if (e.defaultPrevented) return;
    // Without this the window would navigate to the dropped file.
    e.preventDefault();
    void importDroppedFiles([...e.dataTransfer!.files]);
  };
  window.addEventListener("dragenter", onEnter);
  window.addEventListener("dragleave", onLeave);
  window.addEventListener("dragover", onOver);
  window.addEventListener("drop", onDrop);
  window.addEventListener("dragend", leave);
  return () => {
    window.removeEventListener("dragenter", onEnter);
    window.removeEventListener("dragleave", onLeave);
    window.removeEventListener("dragover", onOver);
    window.removeEventListener("drop", onDrop);
    window.removeEventListener("dragend", leave);
  };
}

/** While files are dragged over the window: what can be dropped. */
export function FileDropHint() {
  const over = useFileDrag((s) => s.over);
  if (!over) return null;
  return (
    <div className="pointer-events-none fixed inset-0 z-[100] flex items-end justify-center p-6">
      <div className="flex items-center gap-2 rounded-lg border border-primary/60 bg-panel px-4 py-2.5 text-[12.5px] shadow-lg">
        <PackageOpen className="size-4 text-primary" />
        Drop to import a theme kit (.altartheme) or a lower-third pack (.altarlt)
      </div>
    </div>
  );
}
