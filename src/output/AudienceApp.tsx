/* Audience window: renders only the committed scene. No dialogs, toolbars, notifications or private
 * notes (EXT01, FR24). Starts black and acknowledges each rendered revision (EXT04). */
import * as React from "react";
import { api, listen } from "@/lib/api";
import type { Frame } from "@/lib/types";
import { useWorkspace } from "@/state/workspace";
import { SceneView } from "@/render/SceneView";
import { canvasFor } from "@/render/layout";
import { windowSession } from "@/lib/role";
import { receiveCameraWarmup } from "@/render/cameraWarmup";

const BLACK: Frame = {
  revision: 0,
  mode: "black",
  clearText: false,
  hideOverlays: false,
  slide: null,
  nextSlide: null,
  itemId: null,
  itemTitle: null,
  index: 0,
  count: 0,
  overlays: [],
  logo: null,
  transition: null,
  media: { state: "playing", nonce: 0, restartNonce: 0, volume: 1, muted: false },
  countdownEnd: null,
  message: null,
};

export function useLiveFrame(role: string) {
  const [frame, setFrame] = React.useState<Frame>(BLACK);
  const session = windowSession;
  React.useEffect(() => {
    let un: (() => void) | undefined;
    let alive = true;
    (async () => {
      un = await listen<Frame>("live:frame", (f) => setFrame(f));
      // A new output requests the current snapshot before being armed.
      const f = await api.liveFrame();
      if (alive) setFrame((cur) => (f.revision >= cur.revision ? f : cur));
    })();
    return () => {
      alive = false;
      un?.();
    };
  }, []);
  // Acknowledge after the frame has been painted.
  React.useEffect(() => {
    const id = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        void api.outputAck(role, session, frame.revision).catch(() => {});
      }),
    );
    return () => cancelAnimationFrame(id);
  }, [frame.revision, role, session]);
  return frame;
}

export function AudienceApp() {
  const frame = useLiveFrame("audience");
  const aspect = useWorkspace((s) => s.settings.aspect);
  const init = useWorkspace((s) => s.initOutput);
  React.useEffect(() => {
    void init();
  }, [init]);
  // Cameras the service uses are kept running, so a switch to one shows a picture at once.
  React.useEffect(() => receiveCameraWarmup(), []);
  React.useEffect(() => {
    const block = (e: KeyboardEvent) => e.preventDefault();
    const ctx = (e: MouseEvent) => e.preventDefault();
    window.addEventListener("keydown", block);
    window.addEventListener("contextmenu", ctx);
    return () => {
      window.removeEventListener("keydown", block);
      window.removeEventListener("contextmenu", ctx);
    };
  }, []);
  return (
    <div className="fixed inset-0 bg-black" style={{ cursor: "none" }}>
      <SceneView frame={frame} mode="audience" canvas={canvasFor(aspect)} className="h-full w-full" />
    </div>
  );
}
