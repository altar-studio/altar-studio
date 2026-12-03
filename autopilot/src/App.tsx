/* Autopilot's window: the link to Altar Studio, what is live and its text, what Autopilot hears,
 * what the follower is doing, and (Phase 3) recordings of services and their measurements. */
import * as React from "react";
import { AlertTriangle, Download, EyeOff, Info, Loader2, Mic, Music, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ConnectPanel } from "./Connect";
import { RecordingPill, RecordingsPanel } from "./Recordings";
import { useFollower } from "./follow/driver";
import { api, errorMessage, listen, type InputDevice, type LyricHit, type SpeechModel, type SpeechStatus, type Transcript, type TypeMode, type View } from "./api";

const KIND: Record<string, string> = { sermon: "The Word", song: "Song", hymn: "Hymn", scripture: "Scripture" };
const MODE: Record<TypeMode, string> = { off: "Off", suggest: "Suggest", auto: "Auto" };

interface Line {
  /** The utterance, or a spotted lyric line's own key. */
  key: string;
  text: string;
  final: boolean;
  spotted?: boolean;
}

export function App() {
  const [view, setView] = React.useState<View | null>(null);
  const [speech, setSpeech] = React.useState<SpeechStatus | null>(null);
  const [level, setLevel] = React.useState({ level: 0, silent: false });
  const [lines, setLines] = React.useState<Line[]>([]);
  const [models, setModels] = React.useState<SpeechModel[]>([]);
  const [lyricModel, setLyricModel] = React.useState<SpeechModel | null>(null);
  const [devices, setDevices] = React.useState<InputDevice[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [downloading, setDownloading] = React.useState<{ id: string; received: number; total: number } | null>(null);
  /** Network mode: the connect panel is open while connected. */
  const [choosing, setChoosing] = React.useState(false);
  /** The recordings panel is open in place of Live. */
  const [recordings, setRecordings] = React.useState(false);
  // A new connection closes the panel.
  const target = view?.network?.target;
  React.useEffect(() => setChoosing(false), [target]);

  React.useEffect(() => {
    const offs = [
      listen<View>("autopilot:view", (e) => setView(e.payload)),
      listen<SpeechStatus>("speech:status", (e) => {
        setSpeech(e.payload);
        if (e.payload.state !== "listening") setLevel({ level: 0, silent: false });
      }),
      listen<{ level: number; silent: boolean }>("speech:level", (e) => setLevel({ level: e.payload.level, silent: e.payload.silent })),
      listen<Transcript>("speech:transcript", (e) => {
        const t = e.payload;
        const key = `${t.session}:${t.utterance}`;
        setLines((prev) => [...prev.filter((l) => l.key !== key), { key, text: t.text, final: t.final }].slice(-40));
      }),
      listen<LyricHit>("speech:lyric", (e) => {
        const key = `lyric:${Date.now()}:${e.payload.text}`;
        setLines((prev) => [...prev, { key, text: e.payload.text, final: true, spotted: true }].slice(-40));
      }),
      listen<{ id: string; received: number; total: number }>("speech:download", (e) => setDownloading(e.payload)),
    ];
    void api.view().then(setView);
    void api.listenStatus().then(setSpeech);
    void api.models().then(setModels);
    void api.lyricModel().then(setLyricModel);
    void api.devices().then(setDevices).catch(() => {});
    return () => offs.forEach((p) => void p.then((off) => off()));
  }, []);

  if (!view) return null;
  const connected = view.link === "connected";
  const model = models.find((m) => m.id === view.model);
  const accurate = models.find((m) => m.id === "parakeet-tdt-0.6b-v2-en");

  const step = () => {
    setError(null);
    api.step().catch((e) => setError(errorMessage(e)));
  };
  const choose = (modelId: string, device: string | null) => {
    setError(null);
    api.setListenChoice(modelId, device).catch((e) => setError(errorMessage(e)));
  };
  const download = async (id: string) => {
    setError(null);
    setDownloading({ id, received: 0, total: 0 });
    try {
      setModels(await api.download(id));
      setLyricModel(await api.lyricModel());
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="flex h-screen flex-col bg-workspace text-foreground">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-hairline px-4">
        <Radio className="size-5 text-brand" />
        <div className="font-display text-[15px] font-semibold tracking-tight">Autopilot</div>
        <LinkPill view={view} />
        <div className="ml-auto flex items-center gap-3 text-[11.5px] text-muted-foreground">
          <RecordingPill view={view} onOpen={() => setRecordings(true)} />
          <span>Version {view.version}</span>
          <Button size="sm" variant="ghost" onClick={() => setRecordings((r) => !r)}>
            {recordings ? "Back to Live" : "Recordings"}
          </Button>
          {view.network && view.link !== "standalone" && (
            <Button size="sm" variant="ghost" onClick={() => setChoosing((c) => !c)}>
              {choosing ? "Back to Live" : "Change Altar Studio"}
            </Button>
          )}
          {!view.network && (
            <Button size="sm" variant="ghost" onClick={() => void api.hide()}>
              <EyeOff /> Hide
            </Button>
          )}
        </div>
      </header>

      <main className="grid min-h-0 flex-1 grid-cols-[1.25fr_1fr] gap-3 p-3">
        <section className="flex min-h-0 flex-col rounded-xl border border-hairline bg-panel">
          {recordings ? (
            <>
              <CardTitle>Recordings</CardTitle>
              <RecordingsPanel view={view} models={models} />
            </>
          ) : view.network && (choosing || view.link === "standalone" || view.link === "refused") ? (
            <>
              <CardTitle>Connect to Altar Studio</CardTitle>
              <ConnectPanel view={view} network={view.network} />
            </>
          ) : (
            <>
              <CardTitle>Live in Altar Studio</CardTitle>
              <LiveCard view={view} />
            </>
          )}
        </section>

        <div className="flex min-h-0 flex-col gap-3">
          <section className="rounded-xl border border-hairline bg-panel">
            <CardTitle>Listening</CardTitle>
            <div className="flex flex-col gap-2.5 px-3.5 pb-3.5 text-[12.5px]">
              <ListeningLine speech={speech} level={level} connected={connected} types={view.types} />
              <div className="grid grid-cols-2 gap-2">
                <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                  Speech model
                  <select
                    className="h-8 rounded-md border border-input bg-panel-sunken px-2 text-[12.5px] text-foreground"
                    value={view.modelChoice}
                    onChange={(e) => choose(e.target.value, view.device)}
                  >
                    <option value="auto">Automatic for this computer ({model?.name ?? view.model})</option>
                    {models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                        {m.installed ? "" : ` (${m.downloadMb} MB download)`}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
                  Audio input
                  <select
                    className="h-8 rounded-md border border-input bg-panel-sunken px-2 text-[12.5px] text-foreground"
                    value={view.device ?? ""}
                    onChange={(e) => choose(view.model, e.target.value || null)}
                  >
                    <option value="">System default</option>
                    {devices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {view.modelWarning && (
                <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11.5px]">
                  <AlertTriangle className="mt-px size-3.5 shrink-0 text-warning" />
                  <span className="flex-1">{view.modelWarning}</span>
                </div>
              )}
              {view.modelHint && accurate && !accurate.installed && (
                <div className="flex items-center gap-2 rounded-lg border border-hairline px-2.5 py-2 text-[11.5px]">
                  <Info className="size-3.5 shrink-0 text-brand" />
                  <span className="flex-1">{view.modelHint}</span>
                  <Button size="xs" variant="outline" disabled={!!downloading} onClick={() => void download(accurate.id)}>
                    {downloading?.id === accurate.id ? <Loader2 className="animate-spin" /> : <Download />}
                    {downloading?.id === accurate.id && downloading.total > 0 ? `${Math.round((downloading.received / downloading.total) * 100)}%` : `Download`}
                  </Button>
                </div>
              )}
              {model && !model.installed && (
                <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11.5px]">
                  <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                  <span className="flex-1">The {model.name} model is not on this computer yet.</span>
                  <Button size="xs" disabled={!!downloading} onClick={() => void download(model.id)}>
                    {downloading?.id === model.id ? <Loader2 className="animate-spin" /> : <Download />}
                    {downloading?.id === model.id && downloading.total > 0 ? `${Math.round((downloading.received / downloading.total) * 100)}%` : `Download ${model.downloadMb} MB`}
                  </Button>
                </div>
              )}
              <label className="flex items-start gap-2 text-[12px]">
                <input
                  type="checkbox"
                  className="mt-0.5 accent-brand"
                  checked={view.lyricSpotting}
                  onChange={(e) => {
                    setError(null);
                    api.setLyricSpotting(e.target.checked).catch((err) => setError(errorMessage(err)));
                  }}
                />
                <span className="flex flex-col gap-0.5">
                  <span>Also spot lyric lines</span>
                  <span className="text-[11px] text-muted-foreground">
                    Experimental. Listens for the live song&apos;s own lines as they are sung, beside the speech model, so more of the next slides are suggested in time.
                  </span>
                </span>
              </label>
              {view.lyricSpotting && lyricModel && !lyricModel.installed && (
                <div className="flex items-center gap-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11.5px]">
                  <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                  <span className="flex-1">Lyric spotting needs its model on this computer.</span>
                  <Button size="xs" disabled={!!downloading} onClick={() => void download(lyricModel.id)}>
                    {downloading?.id === lyricModel.id ? <Loader2 className="animate-spin" /> : <Download />}
                    {downloading?.id === lyricModel.id && downloading.total > 0
                      ? `${Math.round((downloading.received / downloading.total) * 100)}%`
                      : `Download ${lyricModel.downloadMb} MB`}
                  </Button>
                </div>
              )}
            </div>
          </section>

          <section className="flex min-h-0 flex-1 flex-col rounded-xl border border-hairline bg-panel">
            <CardTitle>Heard</CardTitle>
            <div className="flex min-h-0 flex-1 flex-col-reverse overflow-y-auto px-3.5 pb-3">
              <div className="flex flex-col gap-1.5 text-[12.5px] leading-snug">
                {lines.length === 0 && <div className="py-6 text-center text-muted-foreground">What Autopilot hears appears here.</div>}
                {lines.map((l) =>
                  l.spotted ? (
                    <div key={l.key} className="flex items-center gap-1.5 text-brand" title="Spotted lyric line">
                      <Music className="size-3 shrink-0" />
                      {l.text}
                    </div>
                  ) : (
                    <div key={l.key} className={cn(!l.final && "text-muted-foreground italic")}>
                      {l.text}
                    </div>
                  ),
                )}
              </div>
            </div>
          </section>

          <section className="rounded-xl border border-hairline bg-panel">
            <CardTitle>Following</CardTitle>
            <FollowingCard view={view} connected={connected} onTest={step} error={error} />
          </section>
        </div>
      </main>

      <footer className="flex h-9 shrink-0 items-center gap-4 border-t border-hairline px-4 text-[11.5px] text-muted-foreground">
        <span>
          The Word: <span className="text-foreground">{MODE[view.types.word]}</span>
        </span>
        <span>
          Songs &amp; hymns: <span className="text-foreground">{MODE[view.types.songs]}</span>
        </span>
        {(view.auto?.hymns || view.auto?.songs || view.auto?.word) && (
          <span title="Kinds that have earned moving Live in Auto (Altar Studio's track record)">
            Moves Live: <span className="text-foreground">{[view.auto.hymns && "hymns", view.auto.songs && "songs", view.auto.word && "The Word's slides"].filter(Boolean).join(", ")}</span>
          </span>
        )}
        {view.paused && <span className="font-medium text-warning">Paused in Altar Studio</span>}
        {view.holdUntil && view.holdUntil > Date.now() && <span>The operator is controlling Live</span>}
      </footer>
    </div>
  );
}

function CardTitle({ children }: { children: React.ReactNode }) {
  return <div className="px-3.5 pt-3 pb-2 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{children}</div>;
}

function LinkPill({ view }: { view: View }) {
  const tone =
    view.link === "connected" ? "border-success/40 text-success" : view.link === "refused" || view.link === "disconnected" ? "border-warning/50 text-warning" : "border-hairline-strong text-muted-foreground";
  const studio = view.network && view.studioName ? view.studioName : "Altar Studio";
  const label =
    view.link === "connected"
      ? view.network
        ? `Connected to ${studio} · Altar Studio ${view.studioVersion ?? ""}`
        : `Connected to Altar Studio ${view.studioVersion ?? ""}`
      : view.link === "connecting"
        ? `Connecting to ${studio}…`
        : view.link === "disconnected"
          ? view.network
            ? `Waiting for ${studio}…`
            : "Reconnecting…"
          : view.link === "refused"
            ? "Not allowed to connect"
            : view.network
              ? "Not connected"
              : "Not started by Altar Studio";
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className={cn("flex h-7 max-w-[24rem] shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11.5px] font-medium whitespace-nowrap", tone)} title={label}>
        {view.link === "connecting" || view.link === "disconnected" ? <Loader2 className="size-3 shrink-0 animate-spin" /> : <span className="size-1.5 shrink-0 rounded-full bg-current" />}
        <span className="truncate">{label}</span>
      </span>
      {view.message && <span className="truncate text-[11.5px] text-muted-foreground">{view.message}</span>}
    </div>
  );
}

/** A slide's lines, with the one being sung highlighted. */
function SlideLines({ text, line }: { text: string; line: number | null }) {
  const lines = text.split("\n").filter((l) => l.trim());
  return (
    <div>
      {lines.map((l, i) => (
        <div key={i} className={cn("rounded px-1 transition-colors", i === line && "bg-brand/25 font-medium text-foreground")}>
          {l}
        </div>
      ))}
    </div>
  );
}

function LiveCard({ view }: { view: View }) {
  const position = useFollower((s) => s.view?.position ?? null);
  const live = view.live;
  const item = view.item && live?.itemId === view.item.itemId ? view.item : null;
  const current = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => current.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }), [live?.index, live?.itemId]);

  if (!live?.itemId) {
    return <div className="flex flex-1 items-center justify-center px-6 pb-6 text-center text-[12.5px] text-muted-foreground">{view.link === "connected" ? "Nothing is live." : "Waiting for Altar Studio."}</div>;
  }
  const followed = live.kind === "sermon" ? view.types.word : live.kind === "song" || live.kind === "hymn" ? view.types.songs : "off";
  const flags = [live.output === "black" && "Black", live.output === "logo" && "Logo", live.clearText && "Clear Text", live.transition && "Breaker running"].filter(Boolean) as string[];
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-baseline gap-2 px-3.5 pb-2">
        <div className="truncate text-[15px] font-semibold">{live.title}</div>
        <div className="shrink-0 text-[11.5px] text-muted-foreground">
          {KIND[live.kind ?? ""] ?? live.kind} · slide {live.index + 1} of {live.count}
        </div>
        <div className="ml-auto shrink-0 text-[11px] text-muted-foreground">{followed === "off" ? "Autopilot idle for this item" : `Autopilot: ${MODE[followed]}`}</div>
      </div>
      {flags.length > 0 && (
        <div className="flex gap-1.5 px-3.5 pb-2">
          {flags.map((f) => (
            <span key={f} className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">
              {f}
            </span>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {item?.slides.map((s, i) => (
          <div
            key={i}
            ref={i === live.index ? current : undefined}
            className={cn("mb-1 rounded-lg border px-3 py-2 text-[12.5px] leading-snug", i === live.index ? "border-live/60 bg-live/10" : "border-transparent", i < live.index && "opacity-55")}
          >
            <div className="mb-0.5 flex gap-2 text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">
              <span>{i + 1}</span>
              <span>{s.section ? `${s.section} · ${s.label}` : s.label}</span>
              {i === live.index && <span className="ml-auto text-live">Live</span>}
            </div>
            {s.text ? <SlideLines text={s.text} line={position && position.itemId === live.itemId && position.slide === i ? position.line : null} /> : <span className="text-muted-foreground">(no text)</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function ListeningLine({ speech, level, connected, types }: { speech: SpeechStatus | null; level: { level: number; silent: boolean }; connected: boolean; types: View["types"] }) {
  const on = types.word !== "off" || types.songs !== "off";
  if (!speech || speech.state === "off") {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Mic className="size-4" /> {connected && !on ? "Not listening: Autopilot is off for every type in Altar Studio." : "Not listening."}
      </div>
    );
  }
  if (speech.state === "error") {
    return (
      <div className="flex items-start gap-2 text-warning">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {speech.message ?? "Listening stopped"}
      </div>
    );
  }
  if (speech.state === "loading") {
    return (
      <div className="flex items-center gap-2 text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Starting…
      </div>
    );
  }
  return (
    <div className={cn("flex items-center gap-2", level.silent ? "text-warning" : "text-success")}>
      {level.silent ? <AlertTriangle className="size-4" /> : <Mic className="size-4" />}
      <span className="font-medium">{level.silent ? `No sound from ${speech.input ?? "the input"}` : "Listening"}</span>
      {!level.silent && <span className="truncate text-muted-foreground">· {speech.input}</span>}
      <span className="ml-auto inline-flex h-3 items-end gap-[2px]" aria-hidden>
        {Array.from({ length: 6 }, (_, i) => (
          <span key={i} className={cn("w-[3px] rounded-sm", level.level * 6 > i ? "bg-success" : "bg-hairline-strong")} style={{ height: `${30 + i * 14}%` }} />
        ))}
      </span>
    </div>
  );
}

/** What the follower is doing, what it remembers, and its recent decisions with Altar Studio's answers. */
function FollowingCard({ view, connected, onTest, error }: { view: View; connected: boolean; onTest: () => void; error: string | null }) {
  const follower = useFollower((s) => s.view);
  const decisions = useFollower((s) => s.decisions);
  const f = follower;
  const line =
    view.types.word === "off"
      ? "Autopilot is off for The Word in Altar Studio."
      : !f || f.state === "idle"
        ? "Waiting for The Word to go Live."
        : f.state === "song"
          ? `Following ${view.live?.title ?? "the song"}${f.position?.line != null ? ` · ${view.item?.slides[f.position.slide]?.label ?? `slide ${f.position.slide + 1}`}, line ${f.position.line + 1}` : ""}`
          : f.state === "word"
          ? `Following The Word${f.planned.length ? ` · ${f.planned.length} planned ${f.planned.length === 1 ? "scripture" : "scriptures"}` : ""}. Listening for scriptures and the next point.`
          : f.state === "reading"
            ? `Reading ${f.passage}${f.verse ? ` · verse ${f.verse}` : ""}`
            : f.state === "commenting"
              ? `Commentary${f.verse ? ` on verse ${f.verse}` : ""}: the verse stays on screen`
              : "Reading finished: back to The Word when the speaker moves on";
  return (
    <div className="flex flex-col gap-2 px-3.5 pb-3.5 text-[12px]">
      <div className="flex items-center gap-2">
        <span className={cn("size-2 shrink-0 rounded-full", f?.state === "reading" ? "bg-success" : f?.state === "commenting" ? "bg-warning" : f && f.state !== "idle" ? "bg-brand" : "bg-hairline-strong")} />
        <span className="font-medium">{line}</span>
      </div>
      {view.types.word === "suggest" && <div className="text-[11px] text-muted-foreground">Suggest mode: scriptures and returns go to Preview for the operator to confirm.</div>}
      {(f?.state === "word" || f?.state === "song") && (
        <div className="text-[11px] text-muted-foreground">The next slide is suggested in Preview; the operator takes it with GO LIVE or PageDown.</div>
      )}
      {f && f.remembered.length > 0 && (
        <div className="text-[11.5px] text-muted-foreground">
          {f.remembered.map((r) => (
            <div key={r.title}>
              Unfinished: <span className="text-foreground">{r.title}</span>, resumes at verse {r.nextVerse}
            </div>
          ))}
        </div>
      )}
      {decisions.length > 0 && (
        <div className="flex max-h-28 flex-col gap-0.5 overflow-y-auto border-t border-hairline pt-2 text-[11.5px]">
          {decisions.map((d, i) => (
            <div key={i} className="flex gap-2">
              <span className="shrink-0 text-muted-foreground tabular-nums">{new Date(d.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
              <span className="min-w-0 flex-1 truncate" title={d.text}>
                {d.text}
              </span>
              <span className={cn("shrink-0", d.ok === false ? "text-warning" : d.ok ? "text-success" : "text-muted-foreground")}>{d.outcome}</span>
            </div>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-hairline pt-2 text-[11px] text-muted-foreground">
        <button className="underline-offset-2 hover:text-foreground hover:underline disabled:opacity-50" disabled={!connected || !view.live?.itemId} onClick={onTest}>
          Test: next slide
        </button>
        {view.lastResult && <span className={cn("truncate", view.lastResult.accepted ? "text-success" : "text-warning")}>{view.lastResult.message}</span>}
        {error && <span className="text-warning">{error}</span>}
      </div>
    </div>
  );
}
