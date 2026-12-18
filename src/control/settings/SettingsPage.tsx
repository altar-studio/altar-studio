/* Settings: church profile, displays, presentation behaviour, confidence, Bibles, workspace storage
 * and backups, shortcuts and about (spec "Navigation and first run"). */
import * as React from "react";
import { Archive, BookOpen, Building2, Download, ExternalLink, FileInput, FolderOpen, Info, Keyboard, Mic, Monitor, Moon, Paintbrush, PanelBottom, Presentation, Radio, RotateCcw, Sparkles, ScreenShare, Square, Sun, Trash2, Upload, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge, Field, Kbd, Label, ScrollArea, Slider, Switch } from "@/components/ui/misc";
import { SimpleSelect } from "@/components/ui/menu";
import { playAlert, useAlertSounds } from "@/lib/alerts";
import { api, confirmDialog, errorMessage, inTauri, pickFiles, pickSavePath } from "@/lib/api";
import { formatBytes, cn, isWindows } from "@/lib/utils";
import { BUNDLED_BIBLES, installBundledBible } from "@/lib/bundledBible";
import { FX_OPTIONS } from "@/render/fx";
import { ltMotionOf } from "@/render/defaults";
import { LT_SPEEDS, LT_TEXT_EFFECTS } from "@/render/ltMotion";
import { LtMotionPreview } from "./LtMotionPreview";
import { useWorkspace } from "@/state/workspace";
import { SECTIONS, useUI } from "@/state/ui";
import { DEFAULT_SPEECH_MODEL, useSpeech } from "@/state/speech";
import { useAutopilot } from "@/state/autopilot";
import { DEFAULT_SUNG_COLOR } from "@/state/sungLine";
import { KIND_NAME, earnedText } from "../present/AutopilotPill";
import type { AutopilotKind, McpStatus } from "@/lib/api";
import { DownloadProgress, LevelMeter, SilentWarning, downloadSpeechModel, installSpeechModelFromFile, toggleListening } from "../resources/Listening";
import { OutputsPanel } from "../OutputsDialog";
import { SHORTCUTS } from "../keyboard";
import { AssetPicker, AssetThumb, FontChoiceFields } from "../editors/shared";
import { canZoomInterface, DEFAULT_INTERFACE, UI_FONTS, UI_HEADING_FONTS, UI_SCALES, useAppearance, type UiFontId, type UiHeadingFontId } from "@/state/appearance";
import type { AppSettings, FontChoice, GraphicsInfo, GraphicsMode, LowerThirdMotion, SplitCameraFit } from "@/lib/types";
import { DEFAULT_PARSER_ID, PARSERS, parserOptions, type ParserDef, type ParserOption } from "@/lib/parsers";
import { Logo, Wordmark } from "../ControlApp";

const TABS = [
  { id: "church", label: "Church profile", icon: Building2 },
  { id: "appearance", label: "Appearance & fonts", icon: Paintbrush },
  { id: "displays", label: "Displays", icon: Monitor },
  { id: "presentation", label: "Presentation", icon: Presentation },
  { id: "lowerthirds", label: "Lower thirds", icon: PanelBottom },
  { id: "confidence", label: "Stage display", icon: ScreenShare },
  { id: "bibles", label: "Bibles", icon: BookOpen },
  { id: "listening", label: "Listening", icon: Mic },
  { id: "autopilot", label: "Autopilot", icon: Radio },
  { id: "assistant", label: "AI assistant", icon: Sparkles },
  { id: "import", label: "Document import", icon: FileInput },
  { id: "workspace", label: "Workspace & backups", icon: Archive },
  { id: "shortcuts", label: "Shortcuts", icon: Keyboard },
  { id: "about", label: "About", icon: Info },
] as const;

export function SettingsPage() {
  type TabId = (typeof TABS)[number]["id"];
  const isTab = (t: string | null): t is TabId => TABS.some((x) => x.id === t);
  const [tab, setTab] = React.useState<TabId>(() => {
    const requested = useUI.getState().settingsTab;
    return isTab(requested) ? requested : "church";
  });
  // Another part of the app asked for a tab (for example the Listen button's setup link).
  const requested = useUI((s) => s.settingsTab);
  React.useEffect(() => {
    if (!requested) return;
    if (isTab(requested)) setTab(requested);
    useUI.setState({ settingsTab: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requested]);
  return (
    <div className="flex h-full">
      <nav className="flex w-60 shrink-0 flex-col gap-0.5 border-r border-hairline bg-panel-sunken/50 p-3">
        <h1 className="mb-3 px-2 font-display text-lg font-semibold">Settings</h1>
        {TABS.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={cn("flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px]", tab === t.id ? "bg-panel-raised font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
          >
            <t.icon className="size-4" /> {t.label}
          </button>
        ))}
      </nav>
      <ScrollArea className="min-w-0 flex-1">
        <div className="mx-auto max-w-3xl p-8">
          {tab === "church" && <ChurchSettings />}
          {tab === "appearance" && <AppearanceSettings />}
          {tab === "displays" && (
            <Page title="Displays" description="Assign the audience projector and an optional stage display. Identify shows a numbered test pattern on every screen.">
              <OutputsPanel />
              {inTauri && isWindows && <GraphicsSettings />}
            </Page>
          )}
          {tab === "presentation" && <PresentationSettings />}
          {tab === "lowerthirds" && <LowerThirdSettings />}
          {tab === "confidence" && <ConfidenceSettings />}
          {tab === "bibles" && <BibleSettings />}
          {tab === "listening" && <ListeningSettings />}
          {tab === "autopilot" && <AutopilotSettings />}
          {tab === "assistant" && <AssistantSettings />}
          {tab === "import" && <ImportSettings />}
          {tab === "workspace" && <WorkspaceSettings />}
          {tab === "shortcuts" && <ShortcutSettings />}
          {tab === "about" && <About />}
        </div>
      </ScrollArea>
    </div>
  );
}

function Page({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h2 className="font-display text-xl font-semibold">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </div>
  );
}

function Card({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-4 rounded-xl border border-hairline bg-panel p-5", className)}>{children}</div>;
}

/** Which graphics card draws the app, on Windows computers with two. Saved per computer. */
function GraphicsSettings() {
  const [info, setInfo] = React.useState<GraphicsInfo | null>(null);
  const refresh = () => api.graphicsGet().then(setInfo);
  React.useEffect(() => {
    refresh().catch((e) => console.error("Graphics setting unavailable:", errorMessage(e)));
  }, []);
  if (!info) return null;
  return (
    <Card>
      <Field label="Graphics card" hint="For computers with two graphics cards: built-in graphics and a dedicated NVIDIA, AMD or Intel card. The dedicated card is better for video, and uses more battery.">
        <SimpleSelect<GraphicsMode>
          value={info.mode}
          onChange={(v) =>
            void api
              .graphicsSet(v)
              .then(refresh)
              .catch((e) => toast.error("Could not save the graphics card", { description: errorMessage(e) }))
          }
          options={[
            { value: "auto", label: "Dedicated card when plugged in" },
            { value: "dedicated", label: "Always the dedicated card" },
            { value: "system", label: "Let Windows choose" },
          ]}
        />
      </Field>
      <p className={cn("text-xs", info.restartNeeded ? "text-warning" : "text-muted-foreground")}>
        {info.restartNeeded
          ? `Close and reopen Altar Studio to switch to ${info.dedicated ? "Windows' choice" : "the dedicated card"}.`
          : `In use now: ${info.dedicated ? "the dedicated card" : "Windows' choice, usually the built-in graphics"}.`}
      </p>
    </Card>
  );
}

function ChurchSettings() {
  const settings = useWorkspace((s) => s.settings);
  const breakers = useWorkspace((s) => s.breakers);
  const logo = useWorkspace((s) => (settings.church.logoHash ? s.assets[settings.church.logoHash] : undefined));
  const [pick, setPick] = React.useState(false);
  const set = (patch: Partial<typeof settings.church>) => void useWorkspace.getState().updateSettings({ church: { ...settings.church, ...patch } });
  const breakerOptions = [{ value: "__none", label: "None" }, ...Object.values(breakers).map((b) => ({ value: b.id, label: `${b.title} (${b.data.mode})` }))];
  return (
    <Page title="Church profile" description="Logos and breakers come from this profile — no church identity is built into the app.">
      <Card>
        <Field label="Church name">
          <Input value={settings.church.name} onChange={(e) => set({ name: e.target.value })} />
        </Field>
        <Field label="Logo" hint="An image, or a video that plays as a silent loop.">
          <div className="flex items-center gap-3">
            <AssetThumb asset={logo} className="aspect-video w-40 rounded-md" />
            <Button variant="secondary" size="sm" onClick={() => setPick(true)}>
              Choose logo…
            </Button>
          </div>
        </Field>
      </Card>
      <Card>
        <Field label="Logo breaker (Ctrl+L)" hint="Ctrl+L holds this screen until you return or go live with something else.">
          <SimpleSelect size="default" value={settings.church.logoBreakerId ?? "__none"} onChange={(v) => set({ logoBreakerId: v === "__none" ? undefined : v })} options={breakerOptions} />
        </Field>
        <Field label="Default transition breaker" hint="Used where a timed transition is enabled without its own template (e.g. a 1.5 second logo).">
          <SimpleSelect size="default" value={settings.church.transitionBreakerId ?? "__none"} onChange={(v) => set({ transitionBreakerId: v === "__none" ? undefined : v })} options={breakerOptions} />
        </Field>
        <Field label={`Default transition duration ${settings.church.transitionMs} ms`}>
          <Slider min={300} max={5000} step={100} value={[settings.church.transitionMs]} onValueChange={([v]) => set({ transitionMs: v })} />
        </Field>
      </Card>
      <AssetPicker open={pick} onOpenChange={setPick} kinds={["image", "video"]} onPick={(a) => set({ logoHash: a.hash })} />
    </Page>
  );
}

const FONT_KINDS: { key: keyof NonNullable<AppSettings["fonts"]>; label: string; hint: string; heading: boolean; sample: string; fallback: { text: string; heading: string } }[] = [
  { key: "song", label: "Songs & hymns", hint: "Lyrics on every song and hymn slide.", heading: false, sample: "Amazing grace, how sweet the sound", fallback: { text: "Outfit Variable", heading: "Outfit Variable" } },
  { key: "scripture", label: "Scripture", hint: "Verse text projected from the Bible.", heading: false, sample: "The LORD is my shepherd; I shall not want.", fallback: { text: "Georgia", heading: "Outfit Variable" } },
  { key: "presentation", label: "Prayers, The Word & slides", hint: "Body text and headings. A presentation can still choose its own fonts in its editor.", heading: true, sample: "Walk in the light as He is in the light", fallback: { text: "Inter Variable", heading: "Outfit Variable" } },
];

function AppearanceSettings() {
  const scheme = useAppearance((s) => s.scheme);
  const fonts = useWorkspace((s) => s.settings.fonts);
  const update = useWorkspace((s) => s.updateSettings);
  const setFont = (key: (typeof FONT_KINDS)[number]["key"], f: FontChoice | undefined) => void update({ fonts: { ...(fonts ?? {}), [key]: f } });
  return (
    <Page title="Appearance & fonts" description="The look of this control window, and the fonts used on the audience slides.">
      <SectionHeading title="Interface" description="Only this control window. Slides, Preview, Live and the output screens are not affected." />
      <Card>
        <div className="text-sm font-medium">Interface theme</div>
        <p className="-mt-2 text-xs text-muted-foreground">Dark is easier on the eyes in a dim sanctuary. Slides, Preview and Live always show their real colours.</p>
        <div className="grid grid-cols-2 gap-3">
          {(["dark", "light"] as const).map((m) => (
            <button
              key={m}
              onClick={() => useAppearance.getState().setScheme(m)}
              aria-pressed={scheme === m}
              className={cn("flex flex-col gap-2 rounded-lg border-2 p-2 text-left", scheme === m ? "border-primary" : "border-hairline hover:border-hairline-strong")}
            >
              <div className={cn("flex h-16 gap-1.5 rounded-md p-1.5", m === "dark" ? "bg-[#191a22]" : "bg-[#eef0f5]")}>
                <div className={cn("w-1/3 rounded", m === "dark" ? "bg-[#242630]" : "bg-white")} />
                <div className={cn("flex flex-1 flex-col gap-1 rounded p-1", m === "dark" ? "bg-[#242630]" : "bg-white")}>
                  <div className="h-1.5 w-2/3 rounded bg-[#4778ff]" />
                  <div className={cn("h-1.5 w-1/2 rounded", m === "dark" ? "bg-[#454959]" : "bg-[#c3c8d4]")} />
                </div>
              </div>
              <span className="flex items-center gap-1.5 text-[13px] font-medium">
                {m === "dark" ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
                {m === "dark" ? "Dark (default)" : "Light"}
              </span>
            </button>
          ))}
        </div>
      </Card>
      <InterfaceFontSettings />
      <AlertSoundSettings />
      <SectionHeading title="Slide fonts" description="What the audience sees. The interface font above never changes these." className="mt-2" />
      {FONT_KINDS.map((k) => (
        <Card key={k.key}>
          <div className="flex items-start gap-2">
            <div className="flex-1">
              <div className="text-sm font-medium">{k.label} font style</div>
              <p className="text-xs text-muted-foreground">{k.hint} Choices left on “Theme” follow each theme.</p>
            </div>
            {fonts?.[k.key] && (
              <Button size="xs" variant="ghost" onClick={() => setFont(k.key, undefined)}>
                <RotateCcw /> Use theme fonts
              </Button>
            )}
          </div>
          <FontChoiceFields value={fonts?.[k.key]} onChange={(f) => setFont(k.key, f)} heading={k.heading} samples={{ text: k.sample, heading: "Sunday Service" }} fallback={k.fallback} />
        </Card>
      ))}
    </Page>
  );
}

function SectionHeading({ title, description, className }: { title: string; description: string; className?: string }) {
  return (
    <div className={cn("-mb-3", className)}>
      <h3 className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground/80">{description}</p>
    </div>
  );
}

/** The app's own fonts and zoom. Stored per computer with the colour scheme, not in the workspace. */
function InterfaceFontSettings() {
  const ui = useAppearance((s) => s.ui);
  const setInterface = useAppearance((s) => s.setInterface);
  const changed = ui.font !== DEFAULT_INTERFACE.font || ui.headingFont !== DEFAULT_INTERFACE.headingFont || ui.scale !== DEFAULT_INTERFACE.scale;
  const fonts = Object.entries(UI_FONTS) as [UiFontId, (typeof UI_FONTS)[UiFontId]][];
  const headings = Object.entries(UI_HEADING_FONTS) as [UiHeadingFontId, (typeof UI_HEADING_FONTS)[UiHeadingFontId]][];
  return (
    <Card>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <div className="text-sm font-medium">Interface font</div>
          <p className="text-xs text-muted-foreground">Menus, panels, lists, dialogs and labels. Songs, scripture and presentations keep their own fonts.</p>
        </div>
        {changed && (
          <Button size="xs" variant="ghost" onClick={() => useAppearance.getState().resetInterface()}>
            <RotateCcw /> Reset to default
          </Button>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(7.25rem,1fr))] gap-2" role="radiogroup" aria-label="Interface font">
        {fonts.map(([id, f]) => (
          <button
            key={id}
            role="radio"
            aria-checked={ui.font === id}
            onClick={() => setInterface({ font: id })}
            className={cn("flex flex-col items-start gap-1 rounded-lg border-2 px-3 py-2.5 text-left", ui.font === id ? "border-primary bg-primary/5" : "border-hairline hover:border-hairline-strong")}
          >
            <span className="text-[24px] leading-none" style={{ fontFamily: f.stack }}>
              Aa
            </span>
            <span className="mt-1 text-[13px] font-medium" style={{ fontFamily: f.stack }}>
              {f.label}
            </span>
            <span className="text-[11px] leading-tight text-muted-foreground">{f.note}</span>
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Headings" hint="Page and dialog titles, service and item names.">
          <SimpleSelect
            size="default"
            value={ui.headingFont}
            onChange={(v) => setInterface({ headingFont: v })}
            options={headings.map(([id, f]) => ({
              value: id,
              // "Same as interface font" inherits, so it previews the current body font.
              label: <span style={f.stack ? { fontFamily: f.stack } : undefined}>{f.note ? `${f.label} (${f.note.toLowerCase()})` : f.label}</span>,
            }))}
          />
        </Field>
        <Field
          label="Interface size"
          hint={canZoomInterface ? "Zooms this window, so text and controls grow together." : "Available in the desktop app. In a browser, use the browser's own zoom."}
        >
          <div className="flex rounded-md bg-panel-sunken p-0.5" role="radiogroup" aria-label="Interface size">
            {UI_SCALES.map((s) => (
              <button
                key={s.value}
                role="radio"
                aria-checked={ui.scale === s.value}
                disabled={!canZoomInterface}
                onClick={() => setInterface({ scale: s.value })}
                className={cn(
                  "flex h-8 flex-1 items-center justify-center gap-1 rounded text-[12px] disabled:pointer-events-none disabled:opacity-50",
                  ui.scale === s.value ? "bg-panel-raised font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {s.label}
                <span className="text-[10.5px] opacity-60">{Math.round(s.value * 100)}%</span>
              </button>
            ))}
          </div>
        </Field>
      </div>
    </Card>
  );
}

/** A sound with warnings and errors (src/lib/alerts.ts). Per computer: its sound may also go to the room. */
function AlertSoundSettings() {
  const on = useAlertSounds((s) => s.on);
  return (
    <Card>
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <div className="text-sm font-medium">Alert sounds</div>
          <p className="text-xs text-muted-foreground">
            A short sound with warnings, such as saving with an empty name, and with errors. This computer only: turn it off if its sound also goes to the room.
          </p>
        </div>
        <Switch checked={on} onCheckedChange={(v) => useAlertSounds.getState().setOn(v)} aria-label="Alert sounds" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        <Button size="xs" variant="secondary" onClick={() => playAlert("warning", true)}>
          <Volume2 /> Play warning
        </Button>
        <Button size="xs" variant="secondary" onClick={() => playAlert("error", true)}>
          <Volume2 /> Play error
        </Button>
      </div>
    </Card>
  );
}

function PresentationSettings() {
  const s = useWorkspace((x) => x.settings);
  const update = useWorkspace((x) => x.updateSettings);
  return (
    <Page title="Presentation" description="How Preview and Live respond to the keyboard, and default layout safety.">
      <Card>
        <Field label={`Double-Enter interval ${s.enterIntervalMs} ms`} hint="Enter once sends to Preview immediately; a second distinct Enter within this time goes Live.">
          <Slider min={200} max={1000} step={25} value={[s.enterIntervalMs]} onValueChange={([v]) => void update({ enterIntervalMs: v })} />
        </Field>
        <Label className="gap-2">
          <Switch checked={s.sectionBoundaryTransitions} onCheckedChange={(v) => void update({ sectionBoundaryTransitions: v })} />
          Apply the default transition whenever Live moves to a different schedule group
        </Label>
      </Card>
      <Card>
        <div className="text-sm font-medium">Scripture</div>
        <Label className="gap-2">
          <Switch checked={!!s.scriptureSplitView} onCheckedChange={(v) => void update({ scriptureSplitView: v })} />
          Split the Live output when scripture goes Live
        </Label>
        <p className="-mt-2 pl-11 text-xs text-muted-foreground">
          The slide on screen (a sermon point, a prayer, the camera) stays in one part of the screen and the scripture takes the other, until something
          that is not scripture goes Live. Items with their own camera layout keep it.
        </p>
        {s.scriptureSplitView && (
          <div className="grid grid-cols-2 gap-4 pl-11">
            <Field label="Scripture side">
              <SimpleSelect
                size="sm"
                value={s.scriptureSplitSide ?? "right"}
                onChange={(v) => void update({ scriptureSplitSide: v as "left" | "right" })}
                options={[
                  { value: "right", label: "Right" },
                  { value: "left", label: "Left" },
                ]}
              />
            </Field>
            <Field label="Scripture width">
              <SimpleSelect
                size="sm"
                value={String(s.scriptureSplitRatio ?? 0.5)}
                onChange={(v) => void update({ scriptureSplitRatio: Number(v) })}
                options={[
                  { value: "0.5", label: "Half (50:50)" },
                  { value: "0.6", label: "Wider (60:40)" },
                  { value: "0.4", label: "Narrower (40:60)" },
                ]}
              />
            </Field>
          </div>
        )}
        <Field
          label="Camera in a split view"
          hint="How a camera or video sits in its side of the screen, in the scripture split and in items with a camera layout."
        >
          <SimpleSelect
            size="sm"
            value={s.splitCameraFit ?? "fill"}
            onChange={(v) => void update({ splitCameraFit: v as SplitCameraFit })}
            options={[
              { value: "fill", label: "Fill the side (crops the edges)" },
              { value: "fit", label: "Whole picture, slide background around it" },
              { value: "framed", label: "Framed copy of the slide" },
            ]}
          />
        </Field>
        <Label className="gap-2">
          <Switch checked={s.scriptureRangeStaging !== false} onCheckedChange={(v) => void update({ scriptureRangeStaging: v })} />
          List the verses beside Main View when a scripture range goes Live
        </Label>
      </Card>
      <Card>
        <div className="text-sm font-medium">Transition effect</div>
        <p className="-mt-2 text-xs text-muted-foreground">
          Plays on the audience screen when Live switches to a different item or presentation. Schedule items and groups can override it (right-click → Transition effect).
        </p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Effect">
            <SimpleSelect size="default" value={s.itemTransition.type} onChange={(v) => void update({ itemTransition: { ...s.itemTransition, type: v } })} options={FX_OPTIONS} />
          </Field>
          <Field label={`Duration ${s.itemTransition.durationMs} ms`}>
            <Slider min={150} max={2000} step={50} disabled={s.itemTransition.type === "cut"} value={[s.itemTransition.durationMs]} onValueChange={([v]) => void update({ itemTransition: { ...s.itemTransition, durationMs: v } })} />
          </Field>
        </div>
        <Label className="gap-2">
          <Switch checked={!!s.itemTransition.betweenSlides} disabled={s.itemTransition.type === "cut"} onCheckedChange={(v) => void update({ itemTransition: { ...s.itemTransition, betweenSlides: v } })} />
          Also use it when stepping between slides of the same item
        </Label>
      </Card>
      <Card>
        <Field label={`Minimum font size ${s.minFontSize}px`} hint="Text shrinks to fit down to this size; beyond it the slide is flagged instead of clipped.">
          <Slider min={20} max={100} value={[s.minFontSize]} onValueChange={([v]) => void update({ minFontSize: v })} />
        </Field>
        <Field label="Output aspect ratio">
          <SimpleSelect size="default" value={s.aspect} onChange={(v) => void update({ aspect: v, resolution: v === "4:3" ? { w: 1440, h: 1080 } : { w: 1920, h: 1080 } })} options={[{ value: "16:9", label: "16:9" }, { value: "4:3", label: "4:3" }]} />
        </Field>
      </Card>
      <Card>
        <div className="text-sm font-medium">Workspace sections</div>
        <p className="-mt-2 text-xs text-muted-foreground">Hidden sections are skipped when cycling with Tab.</p>
        <div className="grid grid-cols-2 gap-2">
          {SECTIONS.filter((x) => x.id !== "schedule").map((sec) => (
            <Label key={sec.id} className="gap-2">
              <Switch
                checked={!s.hiddenSections.includes(sec.id)}
                onCheckedChange={(v) => void update({ hiddenSections: v ? s.hiddenSections.filter((h) => h !== sec.id) : [...s.hiddenSections, sec.id] })}
              />
              {sec.label}
            </Label>
          ))}
        </div>
      </Card>
    </Page>
  );
}

function LowerThirdSettings() {
  const s = useWorkspace((x) => x.settings);
  const update = useWorkspace((x) => x.updateSettings);
  const m = ltMotionOf(s);
  const set = (patch: Partial<LowerThirdMotion>) => void update({ lowerThirdMotion: { ...m, ...patch } });
  return (
    <Page title="Lower thirds" description="How every lower third comes on and goes off: overlays from the Lower thirds panel, and presentations shown as a lower third. Changes apply the next time a lower third is shown.">
      <Card>
        <LtMotionPreview motion={m} />
      </Card>
      <Card>
        <Label className="gap-2">
          <Switch checked={m.enabled} onCheckedChange={(v) => set({ enabled: v })} />
          Animate lower thirds
        </Label>
        <p className="-mt-2 pl-11 text-xs text-muted-foreground">Off: lower thirds appear and disappear at once, and their text shows all at once.</p>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Text effect" hint="How the text comes in. It clears word by word the same way; typewriter text deletes from the end.">
            <SimpleSelect size="default" disabled={!m.enabled} value={m.text} onChange={(v) => set({ text: v })} options={LT_TEXT_EFFECTS} />
          </Field>
          <Field label="Text speed">
            <SimpleSelect size="default" disabled={!m.enabled || m.text === "none"} value={String(m.speed)} onChange={(v) => set({ speed: Number(v) })} options={LT_SPEEDS} />
          </Field>
        </div>
        <Label className="gap-2">
          <Switch disabled={!m.enabled} checked={m.designMotion} onCheckedChange={(v) => set({ designMotion: v })} />
          Use each design&apos;s own entrance and exit
        </Label>
        <p className="-mt-2 pl-11 text-xs text-muted-foreground">
          Every bundled design builds on its own way (Slant Blue slides in along its slant, Citrus Pill stretches from the middle, Breaking Red slams in) and builds off in reverse. Your own
          designs wipe their bars on and pop their badges. Off: each template&apos;s own Fade, Slide or Cut.
        </p>
      </Card>
      <Card>
        <Field label={m.clearAfterSec > 0 ? `Replay every ${m.clearAfterSec} s` : "Replay: never"} hint="Counted from when the text has finished coming in.">
          <Slider min={0} max={120} step={5} value={[m.clearAfterSec]} onValueChange={([v]) => set({ clearAfterSec: v })} />
        </Field>
        <p className="-mt-2 text-xs text-muted-foreground">
          After this long the text clears word by word, the lower third builds off, and a moment later it builds on and brings its text in again, over and over until you take it off. Overlays set
          to keep visible across items, or with their own auto-hide time, stay up instead, as do still templates and lower thirds with animation off. 0 brings lower thirds in once and keeps them
          up.
        </p>
      </Card>
    </Page>
  );
}

/** Every document parser, its options, and which one The Word and Prayer imports use. New parsers
 *  registered in lib/parsers appear here automatically. */
function ImportSettings() {
  const s = useWorkspace((x) => x.settings);
  const update = useWorkspace((x) => x.updateSettings);
  const parsers = s.parsers ?? {};
  const defaults = { word: parsers.defaults?.word ?? DEFAULT_PARSER_ID, prayer: parsers.defaults?.prayer ?? DEFAULT_PARSER_ID };
  const setDefault = (target: "word" | "prayer", id: string) => void update({ parsers: { ...parsers, defaults: { ...defaults, [target]: id } } });
  const setOptions = (p: ParserDef, values: Record<string, boolean | number | string> | undefined) => {
    const options = { ...(parsers.options ?? {}) };
    if (values) options[p.id] = values;
    else delete options[p.id];
    void update({ parsers: { ...parsers, options } });
  };
  return (
    <Page title="Document import" description="How Word documents, PDFs and text files become slides. Pick the parser for each kind of import and adjust how it reads documents.">
      <Card>
        <div className="text-sm font-medium">Default parser</div>
        <div className="grid grid-cols-2 gap-4">
          {(["word", "prayer"] as const).map((t) => (
            <Field key={t} label={t === "word" ? "The Word" : "Prayer"}>
              <SimpleSelect size="default" value={defaults[t]} onChange={(v) => setDefault(t, v)} options={PARSERS.filter((p) => p.targets.includes(t)).map((p) => ({ value: p.id, label: p.name }))} />
            </Field>
          ))}
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">You can still switch parser for a single document in the import window.</p>
      </Card>
      {PARSERS.map((p) => {
        const values = parserOptions(s, p);
        const set = (key: string, v: boolean | number | string) => setOptions(p, { ...(parsers.options?.[p.id] ?? {}), [key]: v });
        return (
          <Card key={p.id}>
            <div className="flex items-start gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-medium">
                  {p.name}
                  {defaults.word === p.id && <Badge variant="secondary">The Word</Badge>}
                  {defaults.prayer === p.id && <Badge variant="secondary">Prayer</Badge>}
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{p.description}</p>
              </div>
              {parsers.options?.[p.id] && (
                <Button size="xs" variant="ghost" onClick={() => setOptions(p, undefined)}>
                  <RotateCcw /> Reset
                </Button>
              )}
            </div>
            {p.options.map((o) => (
              <ParserOptionField key={o.key} option={o} value={values[o.key]} onChange={(v) => set(o.key, v)} />
            ))}
          </Card>
        );
      })}
    </Page>
  );
}

function ParserOptionField({ option: o, value, onChange }: { option: ParserOption; value: boolean | number | string; onChange: (v: boolean | number | string) => void }) {
  if (o.type === "boolean")
    return (
      <div>
        <Label className="gap-2">
          <Switch checked={!!value} onCheckedChange={(v) => onChange(v)} /> {o.label}
        </Label>
        {o.hint && <p className="mt-1 ml-11 text-[11px] text-muted-foreground">{o.hint}</p>}
      </div>
    );
  if (o.type === "number")
    return (
      <Field label={`${o.label}: ${value}`} hint={o.hint}>
        <Slider min={o.min} max={o.max} value={[Number(value)]} onValueChange={([v]) => onChange(v)} />
      </Field>
    );
  return (
    <Field label={o.label} hint={o.hint}>
      <SimpleSelect size="default" value={String(value)} onChange={(v) => onChange(v)} options={o.options} />
    </Field>
  );
}

function ConfidenceSettings() {
  const c = useWorkspace((x) => x.settings.confidence);
  const update = useWorkspace((x) => x.updateSettings);
  const set = (p: Partial<typeof c>) => void update({ confidence: { ...c, ...p } });
  return (
    <Page title="Stage display" description="The confidence output shows current and next text, the item title, a clock and a countdown. It never plays video or audio.">
      <Card>
        <Label className="gap-2">
          <Switch checked={c.showNext} onCheckedChange={(v) => set({ showNext: v })} /> Show next slide
        </Label>
        <Label className="gap-2">
          <Switch checked={c.showClock} onCheckedChange={(v) => set({ showClock: v })} /> Show clock
        </Label>
        <Field label={`Default countdown ${c.countdownMinutes} min`}>
          <Slider min={1} max={60} value={[c.countdownMinutes]} onValueChange={([v]) => set({ countdownMinutes: v })} />
        </Field>
        <Field label={`Text size ${Math.round(c.fontScale * 100)}%`}>
          <Slider min={60} max={160} step={5} value={[Math.round(c.fontScale * 100)]} onValueChange={([v]) => set({ fontScale: v / 100 })} />
        </Field>
      </Card>
    </Page>
  );
}

function BundledBibles() {
  const bibles = useWorkspace((s) => s.bibles);
  const [busy, setBusy] = React.useState<string | null>(null);
  const available = BUNDLED_BIBLES.filter((b) => !bibles.some((p) => p.id === b.id));
  if (!available.length) return null;
  const install = async (id: string, name: string) => {
    setBusy(id);
    const t = toast.loading(`Installing ${name}…`);
    try {
      const p = await installBundledBible(id);
      const ws = useWorkspace.getState();
      await ws.reloadBibles();
      const def = ws.settings.defaultTranslation;
      if (!def || !bibles.some((b) => b.id === def)) await ws.updateSettings({ defaultTranslation: p.id });
      toast.success(`Installed ${p.name}`, { id: t });
    } catch (e) {
      toast.error("Could not install", { id: t, description: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <div className="mb-2 text-sm font-semibold">Included with Altar Studio</div>
      <div className="flex flex-col gap-2">
        {available.map((b) => (
          <div key={b.id} className="flex items-center gap-3">
            <BookOpen className="size-4 text-gold" />
            <div className="min-w-0 flex-1">
              <span className="font-medium">{b.name}</span> <span className="text-xs text-muted-foreground">· {b.language}</span>
              {b.note && <span className="ml-2 text-xs text-warning">{b.note}</span>}
            </div>
            <Button size="sm" variant="secondary" disabled={busy !== null} onClick={() => void install(b.id, b.name)}>
              {busy === b.id ? "Installing…" : "Install"}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function BibleSettings() {
  const bibles = useWorkspace((s) => s.bibles);
  const def = useWorkspace((s) => s.settings.defaultTranslation);
  const install = async () => {
    const [path] = await pickFiles({ title: "Install a Bible", filters: [{ name: "Bible (altar-bible/1 or Bible SuperSearch JSON)", extensions: ["json"] }] });
    if (!path) return;
    const t = toast.loading("Installing Bible pack…");
    try {
      const p = await api.bibleInstall(path);
      await useWorkspace.getState().reloadBibles();
      toast.success(`Installed ${p.name}`, { id: t });
    } catch (e) {
      toast.error("Could not install", { id: t, description: errorMessage(e) });
    }
  };
  return (
    <Page title="Bibles" description="Install only translations you have permission to use. Bibles are stored locally; the app reads altar-bible/1 packs and Bible SuperSearch JSON exports.">
      <div className="flex gap-2">
        <Button onClick={() => void install()}>
          <Upload /> Install pack…
        </Button>
        <Button
          variant="ghost"
          onClick={() =>
            void import("@tauri-apps/plugin-opener")
              .then(({ openUrl }) => openUrl("https://altarstudio.org/download#bibles"))
              .catch((e) => toast.error("Could not open the website", { description: errorMessage(e) }))
          }
        >
          <ExternalLink /> More Bibles on altarstudio.org
        </Button>
      </div>
      <BundledBibles />
      {bibles.map((b) => {
        const chapters = b.structure.books.reduce((n, bk) => n + bk.verses.filter((v) => v > 0).length, 0);
        return (
          <Card key={b.id}>
            <div className="flex items-start gap-3">
              <BookOpen className="mt-0.5 size-5 text-gold" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-semibold">{b.name}</span>
                  <Badge variant="secondary">{b.abbreviation}</Badge>
                  {def === b.id && <Badge>Default</Badge>}
                </div>
                <div className="text-xs text-muted-foreground">
                  {b.language} · version {b.version} · {b.structure.books.length} books · {chapters} chapters
                </div>
                <div className="mt-2 text-xs">{b.rights?.copyright}</div>
                {b.rights?.redistribution && <div className="text-xs text-muted-foreground">{b.rights.redistribution}</div>}
                {(b.rights as { note?: string })?.note && <div className="mt-1 text-xs text-warning">{(b.rights as { note?: string }).note}</div>}
              </div>
              <div className="flex flex-col gap-1">
                {def !== b.id && (
                  <Button size="xs" variant="secondary" onClick={() => void useWorkspace.getState().updateSettings({ defaultTranslation: b.id })}>
                    Make default
                  </Button>
                )}
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={async () => {
                    if (!(await confirmDialog(`Remove ${b.name}? Services keep their prepared verses, but new lookups will need another pack.`))) return;
                    await api.bibleRemove(b.id);
                    await useWorkspace.getState().reloadBibles();
                  }}
                >
                  <Trash2 /> Remove
                </Button>
              </div>
            </div>
          </Card>
        );
      })}
      <Card className="text-xs text-muted-foreground">
        <div className="font-medium text-foreground">Pack format</div>
        <code className="block rounded bg-panel-sunken p-2 font-mono text-[11px] whitespace-pre-wrap">
          {`{ "format": "altar-bible/1", "id": "web", "name": "World English Bible", "abbreviation": "WEB",
  "language": "en", "version": "1.0",
  "rights": { "copyright": "…", "license": "…", "redistribution": "…", "attribution": "WEB" },
  "books": [ { "id": "GEN", "name": "Genesis", "chapters": [ ["verse 1", "verse 2", …], … ] }, … ] }`}
        </code>
      </Card>
    </Page>
  );
}

function ListeningSettings() {
  const models = useSpeech((s) => s.models);
  const model = useSpeech((s) => s.model);
  const devices = useSpeech((s) => s.devices);
  const device = useSpeech((s) => s.device);
  const download = useSpeech((s) => s.download);
  const status = useSpeech((s) => s.status);
  const level = useSpeech((s) => s.level);
  const lastLine = useSpeech((s) => s.lines[s.lines.length - 1]);
  const silent = useSpeech((s) => s.silent && s.status.state === "listening");
  const on = status.state === "listening" || status.state === "loading";
  React.useEffect(() => void useSpeech.getState().refresh().catch(() => {}), []);

  // A new model or input applies at once while listening.
  const restart = () => {
    if (on) void useSpeech.getState().start().catch(() => {});
  };
  const defaultName = devices.find((d) => d.isDefault)?.name;
  const deviceMissing = !!device && !devices.some((d) => d.id === device);

  return (
    <Page
      title="Listening"
      description="Altar Studio can listen to the preacher and list the Bible references it hears in the Scripture panel, ready for you to project. Speech is turned into text on this computer; no audio or text leaves it."
    >
      <Card>
        <div>
          <div className="font-semibold">Speech model</div>
          <div className="text-xs text-muted-foreground">Downloaded once and kept on this computer. English only for now.</div>
        </div>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Speech model">
          {models.map((m) => {
            const selected = m.id === model;
            const busy = download?.id === m.id;
            return (
              <div key={m.id} className={cn("flex items-start gap-3 rounded-lg border p-3", selected && m.installed ? "border-primary/50 bg-primary/5" : "border-hairline")}>
                <input
                  type="radio"
                  name="speech-model"
                  className="mt-1 accent-[var(--color-primary)]"
                  checked={selected}
                  disabled={!m.installed}
                  onChange={() => {
                    useSpeech.getState().setModel(m.id);
                    restart();
                  }}
                  aria-label={m.name}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{m.name}</span>
                    {m.installed ? <Badge variant="success">Installed</Badge> : <Badge variant="secondary">{m.downloadMb} MB</Badge>}
                    {m.id === DEFAULT_SPEECH_MODEL && <Badge>Recommended</Badge>}
                  </div>
                  <div className="text-xs text-muted-foreground">{m.description}</div>
                  {busy && (
                    <div className="mt-2">
                      <DownloadProgress received={download.received} total={download.total} onCancel={() => void useSpeech.getState().cancelDownload()} />
                    </div>
                  )}
                </div>
                {m.installed ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={async () => {
                      if (!(await confirmDialog(`Remove the ${m.name} speech model from this computer? You can download it again later.`))) return;
                      try {
                        await useSpeech.getState().removeModel(m.id);
                      } catch (e) {
                        toast.error("Could not remove", { description: errorMessage(e) });
                      }
                    }}
                  >
                    <Trash2 /> Remove
                  </Button>
                ) : (
                  !busy && (
                    <Button size="xs" variant="secondary" disabled={!!download} onClick={() => void downloadSpeechModel(m.id)}>
                      <Download /> Download
                    </Button>
                  )
                )}
              </div>
            );
          })}
        </div>
        <div className="flex flex-col gap-2 border-t border-hairline pt-3 text-xs text-muted-foreground">
          <div className="flex items-center gap-2">
            <Button size="xs" variant="secondary" onClick={() => void installSpeechModelFromFile()}>
              <Upload /> Install from file…
            </Button>
            <span>For a computer without internet: download a model's file elsewhere, then install it here.</span>
          </div>
          {models.some((m) => !m.installed) && (
            <div className="flex flex-col gap-0.5 font-mono text-[10.5px] break-all select-text">
              {models
                .filter((m) => !m.installed)
                .map((m) => (
                  <span key={m.id}>{m.url}</span>
                ))}
            </div>
          )}
        </div>
      </Card>

      <Card>
        <div>
          <div className="font-semibold">Audio input</div>
          <div className="text-xs text-muted-foreground">
            Best results come from the sound desk: connect its output to this computer (a USB audio interface or line-in) and choose it here. A laptop microphone also hears the room.
          </div>
        </div>
        <div className="flex items-center gap-2">
          <SimpleSelect
            size="default"
            className="w-96"
            value={device ?? "__default"}
            onChange={(v) => {
              useSpeech.getState().setDevice(v === "__default" ? null : v);
              restart();
            }}
            options={[
              { value: "__default", label: `System default${defaultName ? ` (${defaultName})` : ""}` },
              ...devices.map((d) => ({ value: d.id, label: d.name })),
              ...(deviceMissing ? [{ value: device!, label: "Disconnected input (using the system default)" }] : []),
            ]}
          />
          <Button size="sm" variant="ghost" onClick={() => void useSpeech.getState().refresh()}>
            <RotateCcw /> Refresh
          </Button>
        </div>
        <div className="flex items-center gap-3 rounded-lg bg-panel-sunken p-3">
          <Button size="sm" variant={on ? "secondary" : "default"} onClick={() => void toggleListening()}>
            {on ? (
              <>
                <Square /> Stop
              </>
            ) : (
              <>
                <Mic /> Test
              </>
            )}
          </Button>
          <LevelMeter level={status.state === "listening" ? level : 0} bars={12} className="h-4" />
          <span className={cn("min-w-0 flex-1 truncate text-xs", status.state === "error" || silent ? "text-warning" : "text-muted-foreground")} title={lastLine?.text}>
            {status.state === "loading"
              ? "Starting…"
              : silent
                ? "No sound is arriving from this input."
                : status.state === "listening"
                  ? (lastLine?.text ?? "Listening. Say “John three sixteen”.")
                : status.state === "error"
                  ? status.message
                  : "Speak a reference to check the input and the model."}
          </span>
        </div>
        {silent && <SilentWarning compact />}
      </Card>

      <Card className="text-xs text-muted-foreground">
        <div className="font-medium text-foreground">Using it</div>
        <ul className="flex list-disc flex-col gap-1 pl-4">
          <li>
            Press <span className="text-foreground">Listen</span> in the Scripture panel, or <Kbd>M</Kbd> outside text fields, to start or stop.
          </li>
          <li>References appear under Heard, newest first. Double-click or press Enter twice to project; nothing goes on screen by itself.</li>
          <li>“Verse 17” after “John 3:16” is read as John 3:17. A chapter heard without a verse opens in the chapter browser.</li>
          <li>The green light in the control bar shows when the microphone is on.</li>
        </ul>
      </Card>
    </Page>
  );
}

/* ---------------- AI assistant (MCP) ---------------- */

function AssistantSettings() {
  const [st, setSt] = React.useState<McpStatus | null>(null);
  const act = (what: string, p: Promise<McpStatus>) => p.then(setSt).catch((e) => toast.error(`Could not ${what}`, { description: errorMessage(e) }));
  React.useEffect(() => {
    api.mcpStatus().then(setSt).catch((e) => console.error("MCP status unavailable:", errorMessage(e)));
  }, []);
  const copy = (text: string, what: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast.success(`Copied the ${what}`),
      () => toast.error("Could not copy", { description: "Select the text and copy it yourself." }),
    );
  if (!st) return null;
  const claudeCode = `claude mcp add --transport http altar-studio ${st.url} --header "Authorization: Bearer ${st.token}"`;
  const claudeDesktop = JSON.stringify({ mcpServers: { "altar-studio": { command: st.exe, args: ["--mcp-stdio"] } } }, null, 2);
  return (
    <Page
      title="AI assistant"
      description="Let an AI assistant such as Claude prepare material for you: write The Word, prayers and slides, quote scripture exactly, and restyle lower thirds to match your church. It can only prepare: it cannot put anything on the screen or change the schedule."
    >
      <Card>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div className="font-semibold">Allow an assistant to connect</div>
            <div className="text-xs text-muted-foreground">
              Off by default. When on, only programs on this computer that have the key below can connect.
            </div>
          </div>
          <Switch checked={st.enabled} onCheckedChange={(v) => void act(v ? "switch it on" : "switch it off", api.mcpSet(v))} />
        </div>
        {st.error && <div className="text-xs text-destructive">{st.error}</div>}
        {st.enabled && st.running && (
          <div className="flex flex-col gap-3">
            <Field label="Address">
              <div className="flex gap-2">
                <Input readOnly value={st.url} className="font-mono text-xs" />
                <Button size="sm" variant="secondary" onClick={() => void copy(st.url, "address")}>Copy</Button>
              </div>
            </Field>
            <Field label="Key" hint="Treat it like a password. Anyone with it, on this computer, can add and edit your library items.">
              <div className="flex gap-2">
                <Input readOnly type="password" value={st.token} className="font-mono text-xs" />
                <Button size="sm" variant="secondary" onClick={() => void copy(st.token, "key")}>Copy</Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    if (await confirmDialog("Every assistant already connected will need the new key.", "Make a new key?")) void act("make a new key", api.mcpNewToken());
                  }}
                >
                  New key
                </Button>
              </div>
            </Field>
            <Field
              label="Connect Claude Desktop"
              hint="In Claude Desktop open Settings → Developer → Edit Config, paste this into claude_desktop_config.json (add the altar-studio entry if the file already has mcpServers), save and restart Claude Desktop. Altar Studio must be running. It needs no key: it uses this computer's settings."
            >
              <div className="flex gap-2">
                <textarea readOnly value={claudeDesktop} rows={7} className="w-full rounded-md border border-hairline bg-transparent p-2 font-mono text-xs" />
                <Button size="sm" variant="secondary" onClick={() => void copy(claudeDesktop, "Claude Desktop settings")}>Copy</Button>
              </div>
            </Field>
            <Field label="Connect Claude Code" hint="Run this once in a terminal. Other assistants need the address and key above, sent as an Authorization: Bearer header.">
              <div className="flex gap-2">
                <Input readOnly type="password" value={claudeCode} className="font-mono text-xs" />
                <Button size="sm" variant="secondary" onClick={() => void copy(claudeCode, "command")}>Copy</Button>
              </div>
            </Field>
          </div>
        )}
      </Card>
      <Card>
        <div className="text-sm font-medium">What an assistant can do</div>
        <ul className="list-disc pl-5 text-xs text-muted-foreground">
          <li>Look at your themes, songs, presentations and lower thirds, and the church name.</li>
          <li>Look up and search scripture in your installed Bibles, and put passages on slides word for word.</li>
          <li>Add a new sermon (The Word), prayer, slide set, announcement, song or hymn to the library, and edit one when it has the latest version.</li>
          <li>Save a copy of a theme or lower third in your colours and font, or a copy of any song or presentation to adapt. Originals are never changed.</li>
        </ul>
        <div className="text-xs text-muted-foreground">It cannot go Live, change Preview or the schedule, or delete anything.</div>
      </Card>
    </Page>
  );
}

/* ---------------- Autopilot ---------------- */

function AutopilotSettings() {
  const status = useAutopilot((s) => s.status);
  const net = status.network;
  const sungLine = useWorkspace((x) => x.settings.sungLine);
  const update = useWorkspace((x) => x.updateSettings);
  const sungColor = sungLine?.color ?? DEFAULT_SUNG_COLOR;
  const act = (what: string, p: Promise<unknown>) => void p.catch((e) => toast.error(`Could not ${what}`, { description: errorMessage(e) }));
  const remove = async (deviceId: string, name: string) => {
    const ok = await confirmDialog("Autopilot on that computer will no longer be able to connect. Pairing it again needs a new code.", `Remove ${name}?`);
    if (ok) act("remove the computer", useAutopilot.getState().unpair(deviceId));
  };

  return (
    <Page
      title="Autopilot"
      description="Autopilot is a separate app that listens to the service and follows it. Switch it on for The Word or songs and hymns in the control bar. Altar Studio stays in charge of Live and applies its safety rules to everything Autopilot asks."
    >
      <Card>
        <div className="text-sm font-medium">Moving Live in Auto</div>
        <p className="-mt-2 text-xs text-muted-foreground">
          In Auto, Autopilot moves hymns, songs and The Word&apos;s slides Live itself only once that kind has earned it on this computer: {status.track?.hymns.need ?? 30} of its suggestions
          decided, at least 90% of them right (taken; or, once moving Live, kept rather than undone). Until then, and whenever it falls below 80%, it suggests in Preview instead.
          Scriptures inside The Word are not affected.
        </p>
        {(["hymns", "songs", "word"] as AutopilotKind[]).map((kind) => {
          const t = status.track?.[kind];
          if (!t) return null;
          return (
            <div key={kind} className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <div className="min-w-[10rem] flex-1">
                <div className="text-[13px] font-medium">{KIND_NAME[kind]}</div>
                <div className={cn("text-xs", t.allowed || t.earned ? "text-success" : "text-muted-foreground")}>{earnedText(t)}</div>
              </div>
              <Label className="gap-2 text-xs">
                <Switch checked={t.allowed} onCheckedChange={(v) => act("change Auto", api.autopilotAllow(kind, v).then((st) => useAutopilot.setState({ status: st })))} />
                Without a track record
              </Label>
              <Button
                size="sm"
                variant="ghost"
                disabled={t.outcomes === 0 && !t.earned}
                onClick={async () => {
                  const ok = await confirmDialog(`${KIND_NAME[kind]} will suggest again until they earn Auto anew.`, "Start the track record again?");
                  if (ok) act("reset the track record", api.autopilotTrackReset(kind).then((st) => useAutopilot.setState({ status: st })));
                }}
              >
                <RotateCcw /> Start again
              </Button>
            </div>
          );
        })}
      </Card>
      <Card>
        <div className="text-sm font-medium">Songs and hymns on screen</div>
        <Label className="gap-2">
          <Switch checked={!!sungLine?.on} onCheckedChange={(on) => void update({ sungLine: { on, color: sungColor } })} />
          Color the line being sung on the audience screen
        </Label>
        <p className="-mt-2 pl-11 text-xs text-muted-foreground">
          While Autopilot follows a song or hymn, the line the worship leader is singing changes color, about a second after it starts (the time speech recognition needs). A stream that
          shows the audience screen shows it too.
        </p>
        {sungLine?.on && (
          <div className="flex items-center gap-3 pl-11">
            <input
              type="color"
              aria-label="Color of the line being sung"
              className="h-8 w-12 cursor-pointer rounded border border-input bg-transparent"
              value={sungColor}
              onChange={(e) => void update({ sungLine: { on: true, color: e.target.value } })}
            />
            <span className="rounded bg-black px-3 py-1 text-sm font-semibold">
              <span className="text-white">Amazing grace, </span>
              <span style={{ color: sungColor }}>how sweet the sound</span>
            </span>
          </div>
        )}
      </Card>
      <Card>
        <div>
          <div className="font-semibold">Where Autopilot runs</div>
          <div className="text-xs text-muted-foreground">Only one computer listens during a service, so Listen here stops while Autopilot is on.</div>
        </div>
        <div className="flex flex-col gap-2" role="radiogroup" aria-label="Where Autopilot runs">
          {[
            { remote: false, title: "This computer", detail: "Altar Studio starts Autopilot in the background when you switch it on, using this computer's microphone or audio input." },
            {
              remote: true,
              title: "Another computer on this network",
              detail: "For example the sound-desk computer with the desk feed plugged in. Pair it once with a code; everything between the two computers is encrypted.",
            },
          ].map((o) => (
            <label key={o.title} className={cn("flex cursor-default items-start gap-3 rounded-lg border p-3", status.remote === o.remote ? "border-primary/50 bg-primary/5" : "border-hairline")}>
              <input
                type="radio"
                name="autopilot-where"
                className="mt-1 accent-[var(--color-primary)]"
                checked={status.remote === o.remote}
                onChange={() => act("change where Autopilot runs", useAutopilot.getState().setRemote(o.remote))}
              />
              <div className="min-w-0">
                <div className="text-[13px] font-medium">{o.title}</div>
                <div className="text-xs leading-snug text-muted-foreground">{o.detail}</div>
              </div>
            </label>
          ))}
        </div>
      </Card>

      {status.remote && net && (
        <>
          <Card>
            <div>
              <div className="font-semibold">This computer on the network</div>
              <div className="text-xs text-muted-foreground">
                {net.discoverable
                  ? `Autopilot lists it as “${net.name}”. If it does not appear, type one of these addresses into Autopilot.`
                  : "Type one of these addresses into Autopilot."}
              </div>
            </div>
            {net.listening ? (
              <div className="flex flex-wrap gap-2">
                {net.addresses.length === 0 && <span className="text-xs text-warning">This computer is not connected to a network.</span>}
                {net.addresses.map((a) => (
                  <code key={a} className="rounded-md bg-panel-sunken px-2.5 py-1.5 font-mono text-[13px]">
                    {a}:{net.port}
                  </code>
                ))}
              </div>
            ) : (
              <div className="text-xs text-warning">Not listening on the network.</div>
            )}
            {net.message && <div className="text-xs text-warning">{net.message}</div>}
            <div className="text-xs text-muted-foreground">
              The first time, Windows or macOS may ask whether Altar Studio may accept incoming network connections. Allow it on private networks; Autopilot cannot connect otherwise.
            </div>
          </Card>

          <Card>
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <div className="font-semibold">Pair a computer</div>
                <div className="text-xs text-muted-foreground">On the other computer, open Altar Studio Autopilot, choose this computer and enter the code shown here.</div>
              </div>
              {!net.pairing && (
                <Button size="sm" disabled={!net.listening} onClick={() => act("start pairing", useAutopilot.getState().pairStart())}>
                  Pair a computer
                </Button>
              )}
            </div>
            {net.pairing && <PairingCode code={net.pairing.code} expiresAt={net.pairing.expiresAt} />}
          </Card>

          <Card>
            <div className="font-semibold">Paired computers</div>
            {net.paired.length === 0 ? (
              <div className="text-xs text-muted-foreground">None yet.</div>
            ) : (
              <div className="flex flex-col divide-y divide-hairline">
                {net.paired.map((d) => (
                  <div key={d.deviceId} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[13px] font-medium">
                        {d.name}
                        {d.connected && <Badge className="bg-success/15 text-success">Connected</Badge>}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        Paired {new Date(d.pairedAt).toLocaleDateString()}
                        {d.lastSeen && !d.connected ? ` · last connected ${new Date(d.lastSeen).toLocaleString()}` : ""}
                      </div>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => void remove(d.deviceId, d.name)}>
                      <Trash2 /> Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </>
      )}
    </Page>
  );
}

/** The pairing code, large enough to read across a room, with the time left. */
function PairingCode({ code, expiresAt }: { code: string; expiresAt: number }) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const left = Math.max(0, Math.round((expiresAt - now) / 1000));
  React.useEffect(() => {
    // The code has expired: Altar Studio no longer accepts it, so stop showing it.
    if (left === 0) void useAutopilot.getState().pairCancel().catch(() => {});
  }, [left]);
  return (
    <div className="flex items-center gap-4 rounded-lg border border-primary/40 bg-primary/5 px-4 py-3">
      <div className="font-mono text-3xl font-semibold tracking-[0.3em] tabular-nums" aria-label={`Pairing code ${code.split("").join(" ")}`}>
        {code.slice(0, 3)} {code.slice(3)}
      </div>
      <div className="flex-1 text-xs text-muted-foreground">
        Valid for {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}. It works once.
      </div>
      <Button size="sm" variant="ghost" onClick={() => void useAutopilot.getState().pairCancel()}>
        Cancel
      </Button>
    </div>
  );
}

function WorkspaceSettings() {
  const info = useWorkspace((s) => s.info);
  const [backups, setBackups] = React.useState<{ name: string; size: number; modified: number; kind: string }[]>([]);
  const refresh = React.useCallback(() => void api.backupList().then(setBackups).catch(() => {}), []);
  React.useEffect(refresh, [refresh]);
  const exportDiagnostics = async () => {
    const history = await api.historyList(500);
    const live = await api.liveState();
    // User-reviewable diagnostics: command history and output status only — no lyrics, scripture or media.
    const report = {
      app: "Altar Studio",
      version: info?.version,
      createdAt: new Date().toISOString(),
      platform: navigator.userAgent,
      outputs: { audience: !!live.audience, confidence: !!live.confidence, revision: live.revision, mode: live.mode },
      history: history.map((h) => ({ at: new Date(h.at).toISOString(), command: h.command, revision: h.sceneRevision, result: h.result })),
    };
    const json = JSON.stringify(report, null, 2);
    if (!inTauri) {
      console.info(json);
      return toast.success("Diagnostics written to the console");
    }
    const path = await pickSavePath({ title: "Save diagnostics", defaultPath: "altar-diagnostics.json", filters: [{ name: "JSON", extensions: ["json"] }] });
    if (!path) return;
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("write_text_file", { path, contents: json }).catch(async () => {
      await navigator.clipboard.writeText(json);
      toast.info("Copied diagnostics to the clipboard instead");
    });
  };
  return (
    <Page title="Workspace & backups" description="Everything is stored on this computer. Daily backups are kept for 7 days and weekly backups for 4 weeks.">
      <Card>
        <div className="flex items-center gap-3">
          <FolderOpen className="size-5 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="text-xs text-muted-foreground">Workspace folder</div>
            <div className="truncate font-mono text-[12px]">{info?.path}</div>
          </div>
          {inTauri && (
            <Button size="sm" variant="secondary" onClick={() => void api.workspaceReveal()}>
              Open folder
            </Button>
          )}
        </div>
      </Card>
      <Card>
        <div className="flex items-center gap-2">
          <div className="flex-1 text-sm font-medium">Backups</div>
          <Button
            size="sm"
            onClick={async () => {
              try {
                const n = await api.backupCreate();
                toast.success("Backup created", { description: n });
                refresh();
              } catch (e) {
                toast.error(errorMessage(e));
              }
            }}
          >
            <Archive /> Back up now
          </Button>
        </div>
        <div className="flex flex-col divide-y divide-hairline">
          {backups.length === 0 && <span className="py-2 text-xs text-muted-foreground">No backups yet.</span>}
          {backups.map((b) => (
            <div key={b.name} className="flex items-center gap-3 py-2 text-[12.5px]">
              <Badge variant="secondary">{b.kind}</Badge>
              <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{b.name}</span>
              <span className="text-xs text-muted-foreground">{formatBytes(b.size)}</span>
              <span className="text-xs text-muted-foreground">{new Date(b.modified).toLocaleString()}</span>
              <Button
                size="xs"
                variant="ghost"
                onClick={async () => {
                  if (!(await confirmDialog(`Restore ${b.name}? The current data is backed up first, then replaced. The app will reload.`))) return;
                  try {
                    await api.backupRestore(b.name);
                    toast.success("Restored — reloading");
                    setTimeout(() => location.reload(), 600);
                  } catch (e) {
                    toast.error("Restore failed — nothing was changed", { description: errorMessage(e) });
                  }
                }}
              >
                <RotateCcw /> Restore
              </Button>
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <div className="flex items-center gap-3">
          <div className="flex-1">
            <div className="text-sm font-medium">Diagnostics</div>
            <div className="text-xs text-muted-foreground">Command history and output status for troubleshooting. Contains no lyrics, scripture text or media. Review before sharing.</div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void exportDiagnostics()}>
            <Download /> Export…
          </Button>
        </div>
      </Card>
    </Page>
  );
}

function ShortcutSettings() {
  const [q, setQ] = React.useState("");
  const list = SHORTCUTS.filter((s) => !q || `${s.keys} ${s.action} ${s.scope}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <Page title="Keyboard shortcuts" description="Shortcuts only work in the Altar Studio control window and never while typing in a field.">
      <Input placeholder="Search shortcuts" value={q} onChange={(e) => setQ(e.target.value)} />
      <Card className="gap-0 p-0">
        {list.map((s) => (
          <div key={s.keys + s.action} className="flex items-center gap-3 border-b border-hairline px-4 py-2.5 text-[13px] last:border-b-0">
            <span className="flex w-56 flex-wrap gap-1">
              {s.keys.split(" / ").map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
            <span className="flex-1">{s.action}</span>
            <span className="text-xs text-muted-foreground">{s.scope}</span>
          </div>
        ))}
      </Card>
    </Page>
  );
}

function About() {
  const info = useWorkspace((s) => s.info);
  return (
    <Page title="About">
      <Card className="items-center py-10 text-center">
        <Logo className="size-16" />
        <div>
          <Wordmark className="mb-1.5 block text-[28px]" />
          <div className="text-sm text-muted-foreground">by Milton Black</div>
        </div>
        <div className="text-xs text-muted-foreground">Version {info?.version ?? "0.3.0-beta.6"} · Free and open source (MIT licence proposed)</div>
        <p className="max-w-md text-sm text-muted-foreground">
          Prepare and present church services — scripture, songs, hymns, prayers, sermons, media, cameras and breakers — offline, with no account or subscription.
        </p>
        <p className="max-w-md text-xs text-muted-foreground">
          Content packs, fonts, sample media and branding carry their own permissions. EasyWorship is a workflow reference only; Altar Studio uses its own interface and file formats.
        </p>
      </Card>
    </Page>
  );
}
