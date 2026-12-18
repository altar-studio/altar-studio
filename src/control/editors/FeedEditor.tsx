/* Feed setup: local cameras, RTSP network cameras and phone companion pairing (FEED01–FEED06, CAM01). */
import * as React from "react";
import { Camera, Plus, ShieldAlert, Smartphone, Wifi } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, Label, ScrollArea, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { fail, warn, warnEmpty } from "@/lib/alerts";
import { api, errorMessage } from "@/lib/api";
import type { FeedData, Resource } from "@/lib/types";
import { uid } from "@/lib/utils";
import { isIriun, listCameras } from "@/render/camera";
import { BackgroundLayer, ScaledCanvas } from "@/render/SlideRenderer";
import { useWorkspace } from "@/state/workspace";
import { useUI } from "@/state/ui";
import { useCompanion, useCompanionStore } from "@/state/companion";
import { CompanionPairing, DecoderServiceNotice } from "./CompanionPairing";
import { AssetPicker, AssetThumb, EditorShell, Section, Segmented, useDraft } from "./shared";

const FEED_URL_ID = "feed-url";

export function FeedEditor({ id, subtype, onClose }: { id?: string; subtype?: string; onClose: () => void }) {
  const [loaded, setLoaded] = React.useState<Resource<FeedData> | null>(null);
  const iriunMode = subtype === "iriun";
  const type = iriunMode ? "local" : ((subtype as FeedData["type"]) ?? "local");
  const { draft, set, reset } = useDraft({
    title: iriunMode ? "Phone (Iriun)" : type === "local" ? "Camera" : type === "ip" ? "Network camera" : "Phone camera",
    data: { type, mirror: false, fit: "fill", fallback: { type: "black" } } as FeedData,
  });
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
  const refreshDevices = React.useCallback(() => {
    listCameras()
      .then((list) => {
        setDevices(list);
        // Iriun mode: pick the Iriun virtual camera automatically.
        if (iriunMode && !id) {
          const iriun = list.find((x) => isIriun(x.label));
          if (iriun) set((x) => ({ ...x, data: { ...x.data, deviceId: iriun.deviceId, deviceLabel: iriun.label } }));
        }
      })
      .catch(() => setDevices([]));
  }, [iriunMode, id, set]);
  React.useEffect(() => {
    if (d.type === "local") refreshDevices();
  }, [d.type, refreshDevices]);
  const companion = useCompanion();
  const phones = companion?.devices ?? [];
  const [pairing, setPairing] = React.useState(false);
  const showPairing = d.type === "phone" && (pairing || (companion !== null && phones.length === 0));
  // Choose the only (or a newly paired) phone automatically.
  React.useEffect(() => {
    if (d.type === "phone" && !d.deviceId && phones.length === 1) set((x) => ({ ...x, data: { ...x.data, deviceId: phones[0].id, deviceLabel: phones[0].name } }));
  }, [d.type, d.deviceId, phones, set]);
  const onPaired = React.useCallback(
    (deviceId: string) => {
      const p = findCompanionDevice(deviceId);
      set((x) => ({ ...x, title: x.title === "Phone camera" && p ? p.name : x.title, data: { ...x.data, deviceId, deviceLabel: p?.name } }));
      setPairing(false);
    },
    [set],
  );
  const iriunDevice = devices.find((x) => isIriun(x.label));
  const showIriunHelp = iriunMode || isIriun(d.deviceLabel);

  const setData = (patch: Partial<FeedData>) => set((x) => ({ ...x, data: { ...x.data, ...patch } }));

  const save = async () => {
    if (d.type === "phone" && !d.deviceId) return warn("Choose a paired phone", { description: "Pair a phone first if none is listed." });
    if (d.type === "local" && !d.deviceId && devices.length > 1) return warn("Choose a camera device", { description: "Pick which camera this feed uses, then save again." });
    if (d.type === "ip") {
      if (!d.url?.trim()) return warnEmpty("RTSP address", { description: "Enter the camera's rtsp:// address, then save again.", focus: FEED_URL_ID });
      if (!/^rtsp:\/\//i.test(d.url)) return warn("Enter an rtsp:// address", { description: "The address must start with rtsp://", focus: FEED_URL_ID });
      if (/^rtsp:\/\/[^/@]+:[^/@]+@/i.test(d.url)) return warn("Remove the password from the address", { focus: FEED_URL_ID, description: "Credentials are never stored in the workspace, backups or packages." });
    }
    try {
      await api.librarySave<FeedData>({ id: loaded?.id ?? uid(), kind: "feed", title: draft.title.trim() || "Camera", subtitle: d.type, searchText: draft.title, data: d }, loaded?.revision);
      await useWorkspace.getState().reloadKind("feed");
      // Tell the phone how to film; it keeps these until told otherwise.
      if (d.type === "phone" && d.deviceId) void api.companionConfigure(d.deviceId, { height: d.height, fps: d.frameRate, lens: d.lens }).catch(() => {});
      toast.success("Feed saved");
      onClose();
    } catch (e) {
      fail("Could not save", { description: errorMessage(e) });
    }
  };

  return (
    <EditorShell
      open
      wide={false}
      onClose={onClose}
      title={loaded ? `Edit feed: ${loaded.title}` : iriunMode ? "Add a phone camera (Iriun Webcam)" : d.type === "local" ? "Add a local camera" : d.type === "ip" ? "Add a network camera" : "Add a phone camera (Altar Companion)"}
      subtitle="Feeds are video-only. Previewing never sends the camera to the audience."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>Save feed</Button>
        </>
      }
    >
      <ScrollArea className="h-full">
          <div className="grid grid-cols-[1fr_300px]">
            <div className="p-4">
              <div className="overflow-hidden rounded-lg border border-hairline">
                <ScaledCanvas canvas={{ w: 1920, h: 1080 }} className="aspect-video w-full">
                  <BackgroundLayer bg={{ type: "camera", color: "#000", feed: d, fit: d.fit, dim: 0, loop: false, muted: true, key: "edit" }} mode="preview" />
                </ScaledCanvas>
              </div>
              {showIriunHelp && (
                <div className="mt-3 flex flex-col gap-2 rounded-md border border-hairline bg-panel-sunken p-3 text-[12px]">
                  <div className="flex items-center gap-2 font-semibold">
                    <Smartphone className="size-4 text-brand" /> Iriun Webcam
                    {iriunDevice ? (
                      <span className="ml-auto rounded bg-success/15 px-1.5 py-px text-[10.5px] font-semibold text-success">Driver found</span>
                    ) : (
                      <span className="ml-auto rounded bg-warning/15 px-1.5 py-px text-[10.5px] font-semibold text-warning">Not detected</span>
                    )}
                  </div>
                  <ol className="list-decimal space-y-0.5 pl-4 text-muted-foreground">
                    <li>Install Iriun Webcam on this computer and open it.</li>
                    <li>Open the Iriun app on the phone, on the same Wi-Fi network (or connect by USB).</li>
                    <li>The preview here shows the phone camera once the Iriun PC app says “Connected”.</li>
                  </ol>
                  <p className="text-muted-foreground">
                    Set resolution in the Iriun PC app (1080p recommended). Keep the phone app in the foreground and the screen on. Only video is used — Iriun’s microphone is never opened.
                  </p>
                  {!iriunDevice && (
                    <Button size="xs" variant="secondary" className="self-start" onClick={refreshDevices}>
                      Search again
                    </Button>
                  )}
                </div>
              )}
              {d.type === "ip" && (
                <div className="mt-3 flex flex-col gap-2">
                  <DecoderServiceNotice />
                  <div className="flex items-start gap-2 rounded-md bg-panel-sunken p-3 text-[12px] text-muted-foreground">
                    <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" />
                    Altar Studio’s camera decoder plays the camera’s H.264 stream over RTSP/TCP without re-encoding it. Set the camera to H.264 (not H.265). Cameras that need a password aren’t supported yet.
                  </div>
                </div>
              )}
              {d.type === "phone" && (
                <div className="mt-3 flex flex-col gap-2">
                  {showPairing ? (
                    <CompanionPairing onPaired={onPaired} />
                  ) : (
                    <>
                      <DecoderServiceNotice />
                      <div className="flex items-start gap-2 rounded-md bg-panel-sunken p-3 text-[12px] text-muted-foreground">
                        <Smartphone className="mt-0.5 size-4 shrink-0 text-brand" />
                        <div>
                          Open Altar Companion on the phone and tap the computer to start sending. Keep the app open; the screen can dim. The phone shows a red border when it is live and amber in Preview.{" "}
                          <button
                            className="text-brand underline-offset-2 hover:underline"
                            onClick={() => {
                              onClose();
                              setTimeout(() => useUI.getState().openEditor({ kind: "feed", subtype: "iriun" }), 0);
                            }}
                          >
                            Use Iriun Webcam instead
                          </button>
                        </div>
                      </div>
                    </>
                  )}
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
                {d.type === "phone" && (
                  <Field label="Phone" hint={phones.length ? undefined : "No phones paired yet."}>
                    <SimpleSelect
                      size="default"
                      value={d.deviceId}
                      placeholder="Choose a paired phone"
                      onChange={(v) => setData({ deviceId: v, deviceLabel: phones.find((x) => x.id === v)?.name })}
                      options={phones.map((x) => ({ value: x.id, label: `${x.name}${x.connected ? " · connected" : ""}` }))}
                    />
                    {!showPairing && (
                      <Button size="xs" variant="secondary" className="mt-1.5 self-start" onClick={() => setPairing(true)}>
                        <Plus /> Pair another phone
                      </Button>
                    )}
                  </Field>
                )}
                {d.type === "ip" && (
                  <Field label="RTSP address" hint="Do not include a password in the address.">
                    <Input id={FEED_URL_ID} value={d.url ?? ""} onChange={(e) => setData({ url: e.target.value })} placeholder="rtsp://192.168.1.20:554/stream1" className="font-mono text-[12px]" />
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
                {d.type === "phone" && (
                  <Field label="Lens">
                    <Segmented value={d.lens ?? "back"} onChange={(v) => setData({ lens: v })} options={[{ value: "back", label: "Back" }, { value: "wide", label: "Wide" }, { value: "front", label: "Front" }]} />
                  </Field>
                )}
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
      </ScrollArea>
      <AssetPicker open={pick} onOpenChange={setPick} kinds={["image"]} onPick={(a) => setData({ fallback: { type: "image", assetHash: a.hash } })} />
    </EditorShell>
  );
}

export { Camera, Wifi };

function findCompanionDevice(id: string) {
  return useCompanionStore.getState().state?.devices.find((d) => d.id === id);
}
