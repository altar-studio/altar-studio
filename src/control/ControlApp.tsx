import * as React from "react";
import { Toaster } from "sonner";
import { api, errorMessage } from "@/lib/api";
import { TooltipProvider } from "@/components/ui/overlay";
import { usePresent, syncLogo } from "@/state/present";
import { useService } from "@/state/service";
import { useUI } from "@/state/ui";
import { useAppearance } from "@/state/appearance";
import { useWorkspace } from "@/state/workspace";
import { migrateSampleBible } from "@/lib/bundledBible";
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
import { DocumentImportDialog } from "./import/DocumentImportDialog";

export function ControlApp() {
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
      await useService.getState().loadList();
      if (ws.info?.firstRun) {
        setFirstRun(true);
        return;
      }
      await openLastService();
      void syncLogo();
      void migrateSampleBible().catch((e) => console.error("KJV upgrade failed:", errorMessage(e)));
    })().catch((e) => console.error(errorMessage(e)));
    const unKeys = installKeyboard();
    return () => {
      unKeys();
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

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <defs>
        <linearGradient id="altar-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#7da0ff" />
          <stop offset="1" stopColor="#3159e6" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="url(#altar-g)" />
      <path d="M14.5 6.5h3v6h5v3h-5v10h-3v-10h-5v-3h5z" fill="#fff" />
    </svg>
  );
}
