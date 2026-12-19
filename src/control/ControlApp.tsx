import * as React from "react";
import { Toaster } from "sonner";
import { api, errorMessage, listen } from "@/lib/api";
import type { ResourceKind } from "@/lib/types";
import { BRAND, MARK_LIT, MARK_PATHS, MARK_PATHS_COMPACT } from "@/lib/brand";
import { hideSplash } from "@/lib/splash";
import { cn } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/overlay";
import { usePresent, syncLogo } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useAppearance } from "@/state/appearance";
import { useWorkspace } from "@/state/workspace";
import { migrateSampleBible } from "@/lib/bundledBible";
import { migrateLogoAnimation } from "@/lib/logoAnimation";
import { loadBundledFonts } from "@/render/fonts";
import { installKeyboard } from "./keyboard";
import { TopBar } from "./TopBar";
import { PresentPage } from "./present/PresentPage";
import { ServicesPage } from "./services/ServicesPage";
import { SettingsPage } from "./settings/SettingsPage";
import { LibraryPage } from "./resources/LibraryPage";
import { FirstRun } from "./FirstRun";
import { ShortcutsDialog } from "./ShortcutsDialog";
import { OutputsDialog } from "./OutputsDialog";
import { EditorHost } from "./editors/EditorHost";
import { notifyLibraryChanged } from "./resources/SongsPanel";
import { DocumentImportDialog } from "./import/DocumentImportDialog";
import { KitImportHost } from "./resources/ImportKitDialog";
import { FileDropHint, installFileDrop } from "./fileDrop";
import { useSpeech } from "@/state/speech";
import { useAutopilot } from "@/state/autopilot";
import { installAutopilotBridge } from "@/state/autopilotBridge";
import { installCameraWarmup } from "@/render/cameraWarmup";

export function ControlApp() {
  React.useEffect(() => installFileDrop(), []);
  const ready = useWorkspace((s) => s.ready);
  const error = useWorkspace((s) => s.error);
  const info = useWorkspace((s) => s.info);
  const page = useUI((s) => s.page);
  const scheme = useAppearance((s) => s.scheme);
  const [firstRun, setFirstRun] = React.useState(false);

  React.useEffect(() => {
    let cleanup: (() => void) | undefined;
    (async () => {
      await document.fonts.ready;
      // Slide text is measured on a canvas, so every bundled font must be loaded first.
      await loadBundledFonts();
      await useWorkspace.getState().init();
      const ws = useWorkspace.getState();
      if (!ws.ready) return;
      cleanup = await usePresent.getState().init();
      // An AI assistant prepared something through the MCP server: show it without a restart.
      const stopLibrary = await listen<{ kind: ResourceKind }>("library:changed", ({ kind }) => {
        void useWorkspace.getState().reloadKind(kind);
        notifyLibraryChanged();
      });
      const stopPresent = cleanup;
      cleanup = () => {
        stopPresent?.();
        stopLibrary();
      };
      void useSpeech.getState().init().catch((e) => console.error("Listening unavailable:", errorMessage(e)));
      void useAutopilot
        .getState()
        .init()
        .then(() => installAutopilotBridge())
        .catch((e) => console.error("Autopilot unavailable:", errorMessage(e)));
      await useService.getState().loadList();
      if (ws.info?.firstRun) {
        setFirstRun(true);
        return;
      }
      await openLastService();
      void syncLogo();
      void migrateSampleBible().catch((e) => console.error("KJV upgrade failed:", errorMessage(e)));
      void migrateLogoAnimation().catch((e) => console.error("Logo animation install failed:", errorMessage(e)));
    })()
      .catch((e) => console.error(errorMessage(e)))
      // The splash screen covers this whole startup, so the operator lands on a ready workspace.
      .finally(hideSplash);
    const unKeys = installKeyboard();
    // Cameras the service uses stay running here and in the outputs, so going to one is instant.
    const unWarm = installCameraWarmup((cb) =>
      usePresent.subscribe((st, prev) => (st.live?.audience?.session !== prev.live?.audience?.session ? cb() : undefined)),
    );
    return () => {
      unKeys();
      unWarm();
      cleanup?.();
    };
  }, []);

  // Keep the logo breaker in sync with the church profile.
  const church = useWorkspace((s) => s.settings.church);
  const breakers = useWorkspace((s) => s.breakers);
  React.useEffect(() => {
    if (ready) void syncLogo();
  }, [ready, church.logoBreakerId, church.logoHash, breakers]);

  // Rebuild staged slides when rendering inputs change (themes, assets, aspect).
  const renderVersion = useWorkspace((s) => s.renderVersion);
  React.useEffect(() => {
    usePresent.getState().restageCurrent();
  }, [renderVersion]);

  // Flush pending saves before the window closes.
  React.useEffect(() => {
    const h = () => void useService.getState().flush();
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  if (error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="font-display text-xl font-semibold">Altar Studio could not open its workspace</div>
        <div className="max-w-lg text-sm text-muted-foreground">{error}</div>
      </div>
    );
  }
  if (!ready) {
    return (
      <div className="flex h-full items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Logo className="size-12 animate-pulse" />
          <div className="text-xs text-muted-foreground">Opening workspace…</div>
        </div>
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div className="flex h-full flex-col bg-workspace">
        <TopBar />
        <main className="relative min-h-0 flex-1">
          {page === "present" && <PresentPage />}
          {page === "library" && <LibraryPage />}
          {page === "services" && <ServicesPage />}
          {page === "settings" && <SettingsPage />}
        </main>
      </div>
      {firstRun && info && (
        <FirstRun
          info={info}
          onDone={async () => {
            setFirstRun(false);
            await api.settingsSet("firstRunComplete", true);
            await useWorkspace.getState().init();
            await useService.getState().loadList();
            await openLastService();
            void syncLogo();
          }}
        />
      )}
      <EditorHost />
      <ShortcutsDialog />
      <OutputsDialog />
      <DocumentImportDialog />
      <KitImportHost />
      <FileDropHint />
      <Toaster
        theme={scheme}
        position="bottom-right"
        offset={{ bottom: 64, right: 16 }}
        toastOptions={{ classNames: { toast: "!bg-popover !border-hairline-strong !text-foreground", description: "!text-muted-foreground" } }}
      />
    </TooltipProvider>
  );
}

async function openLastService() {
  const svc = useService.getState();
  const last = await api.settingsGet<string>("lastServiceId");
  const list = svc.list;
  const id = list.find((s) => s.id === last)?.id ?? list[0]?.id;
  if (id) await svc.open(id);
}

/** Pins the logo colours for a surface that is always dark, whatever the interface scheme. */
const DARK_TONE = { "--logo-ink": BRAND.paper, "--logo-muted": BRAND.mutedOnDark } as React.CSSProperties;

/**
 * The Altar Studio mark, in --logo-ink so it follows the light/dark interface. `compact` uses the
 * 16 px pixel-snapped geometry; `mono` paints it in currentColor; `tone="dark"` pins dark-surface colours.
 */
export function Logo({ className, compact, mono, tone }: { className?: string; compact?: boolean; mono?: boolean; tone?: "dark" }) {
  return (
    <svg viewBox="0 0 100 100" className={className} style={tone === "dark" ? DARK_TONE : undefined} aria-hidden>
      {(compact ? MARK_PATHS_COMPACT : MARK_PATHS).map((d, i) => (
        <path key={i} d={d} style={{ fill: mono ? "currentColor" : i === MARK_LIT ? BRAND.blue : "var(--logo-ink)" }} />
      ))}
    </svg>
  );
}

/** The "altar studio" wordmark, always set in the brand font; size it with a text-* class. */
export function Wordmark({ className, tone }: { className?: string; tone?: "dark" }) {
  return (
    <span
      className={cn("font-brand leading-none tracking-[-0.01em] whitespace-nowrap", className)}
      style={tone === "dark" ? DARK_TONE : undefined}
    >
      <span className="font-medium text-[var(--logo-ink)]">altar</span>{" "}
      <span className="font-normal text-[var(--logo-muted)]">studio</span>
    </span>
  );
}
