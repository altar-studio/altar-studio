/* Feed setup: local cameras, RTSP network cameras and phone companion pairing (FEED01–FEED06, CAM01). */
import * as React from "react";
import { Camera, Info, ShieldAlert, Smartphone, Wifi } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Label, ScrollArea, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { api, errorMessage } from "@/lib/api";
import type { FeedData, Resource } from "@/lib/types";
import { uid } from "@/lib/utils";
import { listCameras } from "@/render/camera";
import { BackgroundLayer, ScaledCanvas } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { AssetPicker, AssetThumb, EditorShell, Section, Segmented, useDraft } from "./shared";

export function FeedEditor({ id, subtype, onClose }: { id?: string; subtype?: string; onClose: () => void }) {
  const [loaded, setLoaded] = React.useState<Resource<FeedData> | null>(null);
  const type = (subtype as FeedData["type"]) ?? "local";
  const { draft, set, reset } = useDraft({ title: type === "local" ? "Camera" : type === "ip" ? "Network camera" : "Phone camera", data: { type, mirror: false, fit: "fill", fallback: { type: "black" } } as FeedData });
  const [devices, setDevices] = React.useState<MediaDeviceInfo[]>([]);
  const [pick, setPick] = React.useState(false);
  const d = draft.data;
  const fallbackAsset = useWorkspace((s) => (d.fallback.assetHash ? s.assets[d.fallback.assetHash] : undefined));

  React.useEffect(() => {
    if (!id) return;
    api.libraryGet<FeedData>(id).then((r) => {
      setLoaded(r);
      reset({ title: r.title, data: r.data });
    });
  }, [id, reset]);
  React.useEffect(() => {
    if (d.type === "local") listCameras().then(setDevices).catch(() => setDevices([]));
  }, [d.type]);

  const setData = (patch: Partial<FeedData>) => set((x) => ({ ...x, data: { ...x.data, ...patch } }));

  const save = async () => {
    if (d.type === "phone") return onClose();
    if (d.type === "local" && !d.deviceId && devices.length > 1) return toast.error("Choose a camera device");
    if (d.type === "ip") {
      if (!d.url || !/^rtsp:\/\//i.test(d.url)) return toast.error("Enter an rtsp:// address");
      if (/^rtsp:\/\/[^/@]+:[^/@]+@/i.test(d.url)) return toast.error("Remove the password from the address", { description: "Credentials are never stored in the workspace, backups or packages." });
    }
    try {
      await api.librarySave<FeedData>({ id: loaded?.id ?? uid(), kind: "feed", title: draft.title.trim() || "Camera", subtitle: d.type, searchText: draft.title, data: d }, loaded?.revision);
      await useWorkspace.getState().reloadKind("feed");
      toast.success("Feed saved");
      onClose();
    } catch (e) {
      toast.error("Could not save", { description: errorMessage(e) });
    }
  };

  return (
    <EditorShell
      open
      wide={false}
      onClose={onClose}
      title={loaded ? `Edit feed: ${loaded.title}` : d.type === "local" ? "Add a local camera" : d.type === "ip" ? "Add a network camera" : "Pair the phone companion"}
      subtitle="Feeds are video-only. Previewing never sends the camera to the audience."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {d.type === "phone" ? "Close" : "Cancel"}
          </Button>
          {d.type !== "phone" && <Button onClick={() => void save()}>Save feed</Button>}
        </>
      }
    >
      <ScrollArea className="h-full">
        {d.type === "phone" ? (
          <div className="flex flex-col gap-4 p-6">
            <div className="flex items-start gap-3 rounded-lg border border-hairline bg-panel-sunken p-4">
              <Smartphone className="mt-0.5 size-5 text-[#8fadff]" />
              <div className="text-[13px]">
                <div className="font-semibold">Phone companion pairing</div>
                <p className="mt-1 text-muted-foreground">
                  The companion app sends encrypted WebRTC video over your local network after you scan a short-lived, single-use QR invitation and approve the device here. No cloud account or internet connection is used.
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-lg border border-warning/30 bg-warning/5 p-4 text-[13px]">
              <Info className="mt-0.5 size-5 text-warning" />
              <div>
                <div className="font-semibold text-warning">Not available in this build</div>
                <p className="mt-1 text-muted-foreground">
                  The phone sender app and the desktop signaling listener are still in prototype. Until then, phones that appear as a webcam (for example through a USB or virtual-camera app) can be added as a local camera.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-[1fr_300px]">
            <div className="p-4">
              <div className="overflow-hidden rounded-lg border border-hairline">
                <ScaledCanvas canvas={{ w: 1920, h: 1080 }} className="aspect-video w-full">
                  <BackgroundLayer bg={{ type: "camera", color: "#000", feed: d, fit: d.fit, dim: 0, loop: false, muted: true, key: "edit" }} mode="preview" />
                </ScaledCanvas>
              </div>
              {d.type === "ip" && (
                <div className="mt-3 flex items-start gap-2 rounded-md bg-panel-sunken p-3 text-[12px] text-muted-foreground">
                  <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                  RTSP playback needs the supervised native decoder (H.264 over RTSP/TCP), which is not bundled in this build, so no preview appears yet. The camera can be configured and scheduled now; it will be marked not ready until the decoder is installed.
                </div>
              )}
            </div>
            <div className="border-l border-hairline">
              <Section title="Feed">
                <Field label="Name">
                  <Input value={draft.title} onChange={(e) => set((x) => ({ ...x, title: e.target.value }))} />
                </Field>
                {d.type === "local" && (
                  <Field label="Device" hint={devices.length ? undefined : "No cameras found, or camera permission was denied."}>
                    <SimpleSelect
                      size="default"
                      value={d.deviceId}
                      placeholder="Choose a camera"
                      onChange={(v) => setData({ deviceId: v, deviceLabel: devices.find((x) => x.deviceId === v)?.label })}
                      options={devices.map((x, i) => ({ value: x.deviceId || `default-${i}`, label: x.label || `Camera ${i + 1}` }))}
                    />
                  </Field>
                )}
                {d.type === "ip" && (
                  <Field label="RTSP address" hint="Do not include a password in the address.">
                    <Input value={d.url ?? ""} onChange={(e) => setData({ url: e.target.value })} placeholder="rtsp://192.168.1.20:554/stream1" className="font-mono text-[12px]" />
                  </Field>
                )}
                <Field label="Resolution">
                  <SimpleSelect
                    size="sm"
                    value={d.height ? String(d.height) : "auto"}
                    onChange={(v) => setData(v === "auto" ? { width: undefined, height: undefined } : { width: Math.round((Number(v) * 16) / 9), height: Number(v) })}
                    options={[{ value: "auto", label: "Best available" }, { value: "720", label: "1280×720" }, { value: "1080", label: "1920×1080" }]}
                  />
                </Field>
                <Field label="Frame rate">
                  <SimpleSelect size="sm" value={d.frameRate ? String(d.frameRate) : "auto"} onChange={(v) => setData({ frameRate: v === "auto" ? undefined : Number(v) })} options={[{ value: "auto", label: "Default" }, { value: "25", label: "25 fps" }, { value: "30", label: "30 fps" }, { value: "60", label: "60 fps" }]} />
                </Field>
                <Field label="Fit">
                  <Segmented value={d.fit} onChange={(v) => setData({ fit: v })} options={[{ value: "fill", label: "Fill" }, { value: "fit", label: "Fit" }]} />
                </Field>
                <Label className="gap-2">
                  <Switch checked={d.mirror} onCheckedChange={(v) => setData({ mirror: v })} /> Mirror horizontally
                </Label>
              </Section>
              <Section title="If the camera is lost">
                <Segmented value={d.fallback.type} onChange={(v) => setData({ fallback: { ...d.fallback, type: v } })} options={[{ value: "black", label: "Black" }, { value: "image", label: "Still image" }]} />
                {d.fallback.type === "image" && (
                  <div className="flex items-center gap-2">
                    <AssetThumb asset={fallbackAsset} className="aspect-video w-24 rounded" />
                    <Button size="xs" variant="secondary" onClick={() => setPick(true)}>
                      Choose still…
                    </Button>
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">After 2 seconds without frames the pane shows this fallback, and the camera is never returned to Live automatically.</p>
              </Section>
            </div>
          </div>
        )}
      </ScrollArea>
      <AssetPicker open={pick} onOpenChange={setPick} kinds={["image"]} onPick={(a) => setData({ fallback: { type: "image", assetHash: a.hash } })} />
    </EditorShell>
  );
}

export { Camera, Wifi };
