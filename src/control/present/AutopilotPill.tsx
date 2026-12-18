/* Autopilot in the control bar: always visible while it is on ("Autopilot · The Word · slide 4 of
 * 12"), with its switches per resource type, pause (A), show and the off switch in one popover.
 * Altar Studio enforces every safety rule itself; this is where the operator sees and controls it. */
import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, Loader2, Pause, Play, Power, Radio, RotateCcw, SquareArrowOutUpRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/misc";
import { Popover, PopoverContent, PopoverTrigger, Tip } from "@/components/ui/overlay";
import { errorMessage, inTauri, type AutopilotKind, type AutopilotKindTrack, type AutopilotStatus } from "@/lib/api";
import { cn } from "@/lib/utils";
import { autopilotActive, useAutopilot, type AutopilotType, type OnMode } from "@/state/autopilot";
import { usePresent } from "@/state/present";
import { useUI } from "@/state/ui";
import { Segmented } from "../editors/shared";

const TYPES: { type: AutopilotType; name: string; kinds: string[] }[] = [
  { type: "word", name: "The Word", kinds: ["sermon"] },
  { type: "songs", name: "Songs & hymns", kinds: ["song", "hymn"] },
];

/** A status message as a sentence (Rust's messages have no full stop). */
const sentence = (m: string) => (/[.!?]$/.test(m) ? m : `${m}.`);

const failed = (s: AutopilotStatus) => s.phase === "stopped" || s.phase === "notInstalled" || s.phase === "error";

/** Pause or resume Autopilot (A, and the popover). */
export function toggleAutopilotPause() {
  const s = useAutopilot.getState();
  if (!autopilotActive(s.status)) return;
  void s.togglePause().catch((e) => toast.error("Could not pause Autopilot", { description: errorMessage(e) }));
}

export function AutopilotPill() {
  const status = useAutopilot((s) => s.status);
  const live = usePresent((s) => s.live?.live);
  const [open, setOpen] = React.useState(false);
  const on = status.types.word !== "off" || status.types.songs !== "off";

  // Say it once when Autopilot stops by itself: the operator is in manual control.
  const reported = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (status.phase !== "stopped" || reported.current === status.message) return;
    reported.current = status.message ?? "";
    toast.error("Autopilot stopped", {
      description: `${sentence(status.message ?? "It ended unexpectedly")} You are in manual control.`,
      action: { label: "Restart", onClick: () => void useAutopilot.getState().restart() },
    });
  }, [status.phase, status.message]);

  const followed = TYPES.find((t) => live && t.kinds.includes(live.kind) && status.types[t.type] !== "off");
  const label = !on
    ? "Autopilot"
    : status.phase === "starting"
      ? "Autopilot starting…"
      : status.phase === "waiting"
        ? "Autopilot waiting to connect…"
      : status.phase === "disconnected"
        ? "Autopilot reconnecting…"
        : status.phase === "stopped"
          ? "Autopilot stopped"
          : status.phase === "notInstalled"
            ? "Autopilot not installed"
            : status.phase === "error"
              ? "Autopilot could not start"
              : status.paused
                ? "Autopilot paused"
                : followed && live
                  ? `Autopilot · ${followed.name} · slide ${live.index + 1} of ${live.slides.length}`
                  : "Autopilot · idle";
  const warn = on && (failed(status) || status.phase === "disconnected" || status.paused || !!status.listening?.silent || status.listening?.state === "error");

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tip label={on ? "Autopilot: pause, switches and status" : "Autopilot follows the service by listening"} shortcut={on ? "A = pause or resume" : undefined}>
        <PopoverTrigger asChild>
          <Button
            variant={on ? "outline" : "ghost"}
            className={cn(
              "h-9 max-w-80 gap-2 rounded-full px-3 text-[12px]",
              on && (warn ? "border-warning/50 text-foreground" : "border-success/40 text-foreground"),
            )}
            aria-label={label}
          >
            {on && (status.phase === "starting" || status.phase === "waiting") ? (
              <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
            ) : on && warn ? (
              status.paused ? <Pause className="size-3.5 text-warning" /> : <AlertTriangle className="size-3.5 text-warning" />
            ) : on ? (
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-success" />
              </span>
            ) : (
              <Radio className="size-3.5" />
            )}
            <span className="truncate font-medium">{label}</span>
            {on && status.listening?.recording && (
              <span className="flex shrink-0 items-center gap-1 text-[10.5px] font-semibold tracking-wide text-live" title="Autopilot is recording this service">
                <span className="size-1.5 rounded-full bg-live" />
                REC
              </span>
            )}
          </Button>
        </PopoverTrigger>
      </Tip>
      <PopoverContent side="top" align="end" className="w-[22rem] p-0">
        <AutopilotPanel status={status} />
      </PopoverContent>
    </Popover>
  );
}

function AutopilotPanel({ status }: { status: AutopilotStatus }) {
  const modes = useAutopilot((s) => s.modes);
  const on = status.types.word !== "off" || status.types.songs !== "off";
  const active = autopilotActive(status);
  const act = (what: string, p: Promise<unknown>) => void p.catch((e) => toast.error(`Could not ${what}`, { description: errorMessage(e) }));

  return (
    <div className="flex flex-col text-[12.5px]">
      <div className="flex items-center gap-2 border-b border-hairline px-3.5 py-2.5">
        <Radio className="size-4 text-brand" />
        <span className="font-semibold">Autopilot</span>
        <span className="rounded bg-primary/15 px-1.5 py-px text-[10px] font-semibold tracking-wide text-brand uppercase">Beta</span>
        <span className="ml-auto truncate text-[11px] text-muted-foreground">{statusLine(status)}</span>
      </div>

      <div className="flex flex-col gap-2.5 px-3.5 py-3">
        {TYPES.map(({ type, name }) => {
          const mode = status.types[type];
          return (
            <div key={type} className="flex flex-wrap items-center gap-2.5">
              <Switch checked={mode !== "off"} onCheckedChange={(v) => act("switch Autopilot", useAutopilot.getState().setOn(type, v))} aria-label={`Autopilot for ${name}`} />
              <span className={cn("flex-1", mode === "off" && "text-muted-foreground")}>{name}</span>
              <Segmented<OnMode>
                value={mode === "off" ? modes[type] : mode}
                onChange={(m) => act("change the mode", useAutopilot.getState().setMode(type, m))}
                options={[
                  { value: "suggest", label: "Suggest" },
                  { value: "auto", label: "Auto" },
                ]}
              />
              {mode === "auto" && status.track && <EarnedLine kinds={type === "songs" ? ["hymns", "songs"] : ["word"]} status={status} />}
            </div>
          );
        })}
        <p className="text-[11px] leading-snug text-muted-foreground">
          Suggest puts the next slide in Preview for you to take (GO LIVE, or PageDown). Auto moves it Live itself for each kind that has earned it on this computer (its suggestions were
          right often enough), and suggests for the rest; scriptures inside The Word go Live in Auto as before. Always within the safety rules: one slide at a time, never during Black,
          Logo or Clear Text, never past the last slide, and it holds back whenever you act.
        </p>
      </div>

      <RunsOn status={status} />

      {on && <Listening status={status} />}

      {status.stats && (status.stats.suggestions > 0 || status.stats.moves > 0 || status.stats.missed > 0) && <Score stats={status.stats} />}

      {on && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-hairline px-3.5 py-2.5">
          {status.phase === "notInstalled" ? (
            <Button size="sm" onClick={() => openDownload(status.downloadUrl)}>
              <Download /> Get Autopilot
            </Button>
          ) : failed(status) && !status.remote ? (
            <Button size="sm" onClick={() => act("restart Autopilot", useAutopilot.getState().restart())}>
              <RotateCcw /> Restart
            </Button>
          ) : (
            <>
              <Button size="sm" variant="secondary" disabled={!active} onClick={toggleAutopilotPause}>
                {status.paused ? <Play /> : <Pause />} {status.paused ? "Resume" : "Pause"}
              </Button>
              <Button size="sm" variant="secondary" disabled={status.phase !== "connected"} onClick={() => act("show Autopilot", useAutopilot.getState().show())}>
                <SquareArrowOutUpRight /> Show Autopilot
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => act("turn Autopilot off", useAutopilot.getState().turnOff())}>
            <Power /> Turn off
          </Button>
        </div>
      )}
    </div>
  );
}

export const KIND_NAME: Record<AutopilotKind, string> = { hymns: "Hymns", songs: "Songs", word: "The Word's slides" };

/** Where a kind stands: moving Live, or how far it is from earning it. */
export function earnedText(t: AutopilotKindTrack): string {
  if (t.allowed) return "moves Live (allowed in Settings)";
  if (t.earned) return `moves Live (${t.right} of the last ${t.outcomes} right)`;
  if (t.outcomes === 0) return `suggesting until ${t.need} suggestions are decided`;
  if (t.outcomes < t.need) return `suggesting: ${t.right} of ${t.outcomes} right so far, ${t.need - t.outcomes} more to go`;
  return `suggesting: ${Math.round((t.right / Math.max(1, t.outcomes)) * 100)}% right, needs 90%`;
}

/** In Auto, which kinds of a type move Live and which still suggest. */
function EarnedLine({ kinds, status }: { kinds: AutopilotKind[]; status: AutopilotStatus }) {
  return (
    <div className="-mt-1.5 flex w-full basis-full flex-col pl-11 text-[11px] leading-snug">
      {kinds.map((k) => {
        const t = status.track?.[k];
        if (!t) return null;
        const moves = t.allowed || t.earned;
        return (
          <span key={k} className={moves ? "text-success" : "text-muted-foreground"}>
            {KIND_NAME[k]}: {earnedText(t)}
          </span>
        );
      })}
    </div>
  );
}

/** How Autopilot's suggestions went in this service: the decision log's running score. */
function Score({ stats }: { stats: NonNullable<AutopilotStatus["stats"]> }) {
  const decided = stats.taken + stats.other + stats.expired;
  const pct = decided ? Math.round((stats.taken / decided) * 100) : null;
  const parts = [
    stats.suggestions ? `${stats.suggestions} suggested` : null,
    stats.taken ? `${stats.taken} taken${pct !== null ? ` (${pct}%)` : ""}${stats.takeMs ? `, after ${(stats.takeMs / 1000).toFixed(1)} s` : ""}` : null,
    stats.other ? `${stats.other} went elsewhere` : null,
    stats.expired ? `${stats.expired} not used` : null,
    stats.missed ? `${stats.missed} moves it missed` : null,
    stats.moves ? `${stats.moves} moves by Autopilot` : null,
  ].filter(Boolean);
  return (
    <div className="border-t border-hairline px-3.5 py-2.5 text-[11.5px] text-muted-foreground">
      <span className="font-medium text-foreground">This service:</span> {parts.join(" · ")}
      <div className="mt-0.5 text-[10.5px] opacity-80">Logged on this computer only, to see how often Autopilot is right.</div>
    </div>
  );
}

/** Where Autopilot runs, and in network mode how the other computer reaches this one. */
function RunsOn({ status }: { status: AutopilotStatus }) {
  const net = status.network;
  const act = (what: string, p: Promise<unknown>) => void p.catch((e) => toast.error(`Could not ${what}`, { description: errorMessage(e) }));
  const openSettings = () => useUI.getState().openSettings("autopilot");
  return (
    <div className="flex flex-col gap-2 border-t border-hairline px-3.5 py-2.5 text-[11.5px]">
      <div className="flex items-center gap-2">
        <span className="flex-1 text-muted-foreground">Runs on</span>
        <Segmented<"here" | "network">
          value={status.remote ? "network" : "here"}
          onChange={(v) => act("change where Autopilot runs", useAutopilot.getState().setRemote(v === "network"))}
          options={[
            { value: "here", label: "This computer" },
            { value: "network", label: "Another computer" },
          ]}
        />
      </div>
      {status.remote && net && (
        <div className="flex items-center gap-2 text-muted-foreground">
          <span className="min-w-0 flex-1 truncate">
            {net.pairing
              ? `Pairing code ${net.pairing.code.slice(0, 3)} ${net.pairing.code.slice(3)}`
              : !net.listening
                ? "Not listening on the network"
                : `${net.addresses[0] ?? net.name}${net.port ? `:${net.port}` : ""} · ${net.paired.length} paired`}
          </span>
          <Button size="xs" variant="ghost" onClick={openSettings}>
            {net.paired.length === 0 ? "Pair a computer…" : "Network…"}
          </Button>
        </div>
      )}
    </div>
  );
}

function Listening({ status }: { status: AutopilotStatus }) {
  const l = status.listening;
  if (failed(status)) {
    return (
      <div className="flex items-start gap-2 border-t border-hairline px-3.5 py-2.5 text-[11.5px] text-warning">
        <AlertTriangle className="mt-px size-3.5 shrink-0" />
        <span>{sentence(status.message ?? "Autopilot is not running")} You are in manual control.</span>
      </div>
    );
  }
  const text = !l
    ? status.phase === "connected"
      ? "Waiting for Autopilot to start listening…"
      : status.phase === "waiting" || status.phase === "disconnected"
        ? "Waiting for Autopilot on the other computer to connect…"
        : "Autopilot is starting…"
    : l.state === "listening"
      ? l.silent
        ? `No sound from ${l.input ?? "the input"}`
        : `Listening on ${l.input ?? "the default input"}${l.model ? ` · ${l.model}` : ""}`
      : l.state === "loading"
        ? "Starting to listen…"
        : l.state === "error"
          ? (l.message ?? "Not listening")
          : "Not listening";
  const bad = l?.silent || l?.state === "error";
  return (
    <div className="flex flex-col gap-1 border-t border-hairline px-3.5 py-2.5 text-[11.5px]">
      <span className={bad ? "text-warning" : "text-muted-foreground"}>{text}</span>
      {l?.recording && (
        <span className="flex items-center gap-1.5 text-live">
          <span className="size-1.5 rounded-full bg-live" /> Recording this service, on the Autopilot computer only.
        </span>
      )}
      {l?.warning && (
        <span className="flex items-start gap-1.5 text-warning">
          <AlertTriangle className="mt-px size-3.5 shrink-0" /> {l.warning}
        </span>
      )}
    </div>
  );
}

function statusLine(s: AutopilotStatus): string {
  switch (s.phase) {
    case "off":
      return "Off";
    case "starting":
      return "Starting…";
    case "waiting":
      return "Waiting for the other computer";
    case "connected":
      return s.paused ? "Paused" : s.peer?.local ? "Running on this computer" : `Running on ${s.peer?.host ?? "another computer"}`;
    case "disconnected":
      return "Reconnecting…";
    case "stopped":
      return "Stopped";
    case "notInstalled":
      return "Not installed";
    case "error":
      return "Could not start";
  }
}

function openDownload(url: string) {
  if (!url) return;
  if (!inTauri) {
    window.open(url, "_blank");
    return;
  }
  void import("@tauri-apps/plugin-opener").then(({ openUrl }) => openUrl(url)).catch((e) => toast.error("Could not open the download page", { description: errorMessage(e) }));
}
