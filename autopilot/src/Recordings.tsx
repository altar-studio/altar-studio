/* Recording services and measuring them (Phase 3). The operator records a service, only with the
 * church's permission; the recording stays on this computer. Measuring replays it through the
 * follower and compares what Autopilot decided with what happened on Live: correct, late and
 * wrong decisions, moves missed, and how far ahead Autopilot was. The audio can be transcribed
 * again with another model, to compare models on this computer (and see whether one falls behind). */
import * as React from "react";
import { AlertTriangle, Circle, FolderOpen, Loader2, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, errorMessage, listen, type RecordingData, type RecordingSummary, type SpeechModel, type TypeMode, type View } from "./api";
import { heardLive, parseEvents, parseTranscription, type Transcription } from "./measure/recording";
import { replay } from "./measure/replay";
import { AREA_NAME, AREAS, score, type Score } from "./measure/score";

const selectClass = "h-8 rounded-md border border-input bg-panel-sunken px-2 text-[12.5px] text-foreground";

export function formatBytes(n: number) {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(n / 1e6))} MB`;
}

export function formatDuration(ms: number) {
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`;
}

/** The red "Recording" pill in the header, with the time so far. */
export function RecordingPill({ view, onOpen }: { view: View; onOpen: () => void }) {
  const [, tick] = React.useState(0);
  React.useEffect(() => {
    if (!view.recording) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [view.recording]);
  if (!view.recording) return null;
  const s = Math.max(0, Math.floor((Date.now() - view.recording.started) / 1000));
  const time = `${Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:` : ""}${String(Math.floor(s / 60) % 60).padStart(Math.floor(s / 3600) ? 2 : 1, "0")}:${String(s % 60).padStart(2, "0")}`;
  return (
    <button onClick={onOpen} className="flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-live/50 px-2.5 text-[11.5px] font-medium text-live" title="Recording this service">
      <span className="size-2 animate-pulse rounded-full bg-live" />
      Recording {time}
    </button>
  );
}

export function RecordingsPanel({ view, models }: { view: View; models: SpeechModel[] }) {
  const [list, setList] = React.useState<RecordingSummary[]>([]);
  const [permission, setPermission] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState<string | null>(null);

  const refresh = React.useCallback(() => void api.recordings().then(setList).catch(() => {}), []);
  React.useEffect(() => {
    refresh();
    const off = listen("recordings:changed", refresh);
    return () => void off.then((f) => f());
  }, [refresh]);
  // The size of the one being recorded grows.
  React.useEffect(refresh, [view.recording?.bytes, refresh]);

  const act = (p: Promise<unknown>) => {
    setError(null);
    p.then(refresh).catch((e) => setError(errorMessage(e)));
  };

  if (open) {
    const r = list.find((x) => x.id === open);
    return <MeasurePanel id={open} summary={r ?? null} models={models} onBack={() => setOpen(null)} />;
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 px-3.5 pb-3.5 text-[12.5px]">
      {view.recording ? (
        <div className="flex items-center gap-3 rounded-lg border border-live/40 bg-live/10 px-3 py-2.5">
          <span className="size-2.5 animate-pulse rounded-full bg-live" />
          <div className="flex-1">
            <div className="font-medium">Recording this service</div>
            <div className="text-[11.5px] text-muted-foreground">
              {formatBytes(view.recording.bytes)} so far · it stays on this computer, and stops by itself after 4 hours.
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={() => act(api.recordingStop())}>
            <Square /> Stop
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 rounded-lg border border-hairline px-3 py-2.5">
          <div className="text-[12px] text-muted-foreground">
            A recording keeps what Autopilot hears, what was live and what it decided, so the service can be replayed later to measure Autopilot and tune it. It stays on this computer; nothing is
            uploaded. About 115 MB an hour.
          </div>
          <label className="flex items-start gap-2 text-[12px]">
            <input type="checkbox" className="mt-0.5 accent-brand" checked={permission} onChange={(e) => setPermission(e.target.checked)} />
            <span>The church has given permission to record this service.</span>
          </label>
          <div>
            <Button size="sm" disabled={!permission} onClick={() => act(api.recordingStart(true).then(() => setPermission(false)))}>
              <Circle className="fill-current text-live" /> Start recording
            </Button>
          </div>
        </div>
      )}
      {error && <div className="text-warning">{error}</div>}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {list.length === 0 && <div className="py-6 text-center text-muted-foreground">No recordings on this computer.</div>}
        {list.map((r) => (
          <div key={r.id} className="mb-1.5 flex items-center gap-2 rounded-lg border border-hairline px-3 py-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="font-medium">{r.started ? new Date(r.started).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : r.id}</span>
                <span className="text-[11.5px] text-muted-foreground">
                  {r.recording ? "recording now" : r.durationMs ? formatDuration(r.durationMs) : "cut short"} · {formatBytes(r.bytes)}
                </span>
              </div>
              <div className="truncate text-[11.5px] text-muted-foreground">{r.titles.length ? r.titles.join(" · ") : "Nothing went live"}</div>
            </div>
            {confirmDelete === r.id ? (
              <>
                <span className="text-[11.5px] text-warning">Delete for good?</span>
                <Button size="xs" variant="destructive" onClick={() => act(api.recordingDelete(r.id).then(() => setConfirmDelete(null)))}>
                  Delete
                </Button>
                <Button size="xs" variant="ghost" onClick={() => setConfirmDelete(null)}>
                  Keep
                </Button>
              </>
            ) : (
              <>
                <Button size="xs" disabled={r.recording} onClick={() => setOpen(r.id)}>
                  Measure
                </Button>
                <Button size="xs" variant="ghost" title="Show in folder" onClick={() => act(api.recordingReveal(r.id))}>
                  <FolderOpen />
                </Button>
                <Button size="xs" variant="ghost" title="Delete" disabled={r.recording} onClick={() => setConfirmDelete(r.id)}>
                  <Trash2 />
                </Button>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

type ModeChoice = "recorded" | TypeMode;

function MeasurePanel({ id, summary, models, onBack }: { id: string; summary: RecordingSummary | null; models: SpeechModel[]; onBack: () => void }) {
  const [data, setData] = React.useState<RecordingData | null>(null);
  const [source, setSource] = React.useState("live");
  const [word, setWord] = React.useState<ModeChoice>("recorded");
  const [songs, setSongs] = React.useState<ModeChoice>("recorded");
  /** Treat every kind as having earned moving Live (Phase 4): what Auto would have done. */
  const [earned, setEarned] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [transcribeWith, setTranscribeWith] = React.useState(models.find((m) => m.installed)?.id ?? "");
  const [progress, setProgress] = React.useState<number | null>(null);

  const load = React.useCallback(() => void api.recordingRead(id).then(setData).catch((e) => setError(errorMessage(e))), [id]);
  React.useEffect(load, [load]);
  React.useEffect(() => {
    const off = listen<{ id: string; progress: number }>("recordings:progress", (e) => e.payload.id === id && setProgress(e.payload.progress));
    return () => void off.then((f) => f());
  }, [id]);

  const events = React.useMemo(() => (data ? parseEvents(data.events) : []), [data]);
  const transcriptions = React.useMemo(() => {
    const out: Record<string, Transcription> = {};
    for (const [model, text] of Object.entries(data?.transcripts ?? {})) out[model] = parseTranscription(text, model);
    return out;
  }, [data]);
  const result: Score | null = React.useMemo(() => {
    if (!events.length) return null;
    const heard = source === "live" ? undefined : transcriptions[source]?.heard;
    const types = { ...(word !== "recorded" && { word }), ...(songs !== "recorded" && { songs }) };
    const opts = { heard, types, auto: earned ? { hymns: true, songs: true, word: true } : undefined };
    return score(events, replay(events, opts), heard ?? heardLive(events), opts);
  }, [events, transcriptions, source, word, songs, earned]);

  const transcribe = () => {
    setError(null);
    setProgress(0);
    api
      .recordingTranscribe(id, transcribeWith)
      .then((model) => {
        load();
        setSource(model);
      })
      .catch((e) => setError(errorMessage(e)))
      .finally(() => setProgress(null));
  };

  const name = (model: string) => models.find((m) => m.id === model)?.name ?? model;
  const tr = source !== "live" ? transcriptions[source] : null;
  const liveModel = typeof data?.meta?.model === "string" ? data.meta.model : null;
  const modeSelect = (value: ModeChoice, set: (m: ModeChoice) => void) => (
    <select className={selectClass} value={value} onChange={(e) => set(e.target.value as ModeChoice)}>
      <option value="recorded">As in the service</option>
      <option value="off">Off</option>
      <option value="suggest">Suggest</option>
      <option value="auto">Auto</option>
    </select>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5 px-3.5 pb-3.5 text-[12.5px]">
      <div className="flex items-center gap-2">
        <Button size="xs" variant="ghost" onClick={onBack}>
          ← Recordings
        </Button>
        <span className="font-medium">{summary?.started ? new Date(summary.started).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : id}</span>
        {result && <span className="text-[11.5px] text-muted-foreground">{formatDuration(result.durationMs)}</span>}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          What Autopilot heard
          <select className={selectClass} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="live">As heard live{liveModel ? ` (${name(liveModel)})` : ""}</option>
            {Object.keys(transcriptions).map((m) => (
              <option key={m} value={m}>
                Transcribed again: {name(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          The Word
          {modeSelect(word, setWord)}
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-muted-foreground">
          Songs &amp; hymns
          {modeSelect(songs, setSongs)}
        </label>
      </div>

      <label className="flex items-center gap-2 text-[11.5px]">
        <input type="checkbox" className="accent-brand" checked={earned} onChange={(e) => setEarned(e.target.checked)} />
        <span>
          As if hymns, songs and The Word had earned Auto <span className="text-muted-foreground">(with a type in Auto: what moving Live itself would have done)</span>
        </span>
      </label>

      <div className="flex items-center gap-2 text-[11.5px]">
        <span className="text-muted-foreground">Transcribe the audio again with</span>
        <select className={cn(selectClass, "h-7")} value={transcribeWith} onChange={(e) => setTranscribeWith(e.target.value)} disabled={progress !== null}>
          {models
            .filter((m) => m.installed)
            .map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
        </select>
        {progress === null ? (
          <Button size="xs" variant="outline" disabled={!transcribeWith} onClick={transcribe}>
            Transcribe
          </Button>
        ) : (
          <>
            <Loader2 className="size-3.5 animate-spin" />
            <span className="tabular-nums">{Math.round(progress * 100)}%</span>
            <Button size="xs" variant="ghost" onClick={() => void api.recordingTranscribeCancel()}>
              Cancel
            </Button>
          </>
        )}
      </div>
      {tr && (
        <div className={cn("text-[11.5px]", tr.maxBehindMs > 3000 ? "text-warning" : "text-muted-foreground")}>
          {name(tr.model)} decoded at {tr.audioMs ? Math.round((tr.decodeMs / tr.audioMs) * 100) : 0}% of real time{tr.machine ? ` on ${tr.machine}` : ""}, at most {(tr.maxBehindMs / 1000).toFixed(1)} s
          behind{tr.maxBehindMs > 3000 ? ": too slow for this computer during a service." : "."}
        </div>
      )}
      {error && (
        <div className="flex items-center gap-1.5 text-warning">
          <AlertTriangle className="size-3.5" /> {error}
        </div>
      )}

      {result && <Report result={result} />}
    </div>
  );
}

function Report({ result }: { result: Score }) {
  const secs = (ms: number | null) => (ms === null ? "–" : `${(ms / 1000).toFixed(1)} s`);
  const clock = (ms: number) => {
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  };
  const issues = result.details.filter((d) => d.outcome !== "correct");
  const rows = [...AREAS.map((a) => [AREA_NAME[a], result.areas[a]] as const), ["Total", result.total] as const];
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <table className="w-full text-[12px] tabular-nums">
        <thead className="text-[10.5px] tracking-wide text-muted-foreground uppercase">
          <tr className="border-b border-hairline">
            <th className="py-1 text-left font-medium" />
            <th className="py-1 text-right font-medium" title="Moves on Live that Autopilot is meant to make, and how many it decided">
              Caught
            </th>
            <th className="py-1 text-right font-medium">Missed</th>
            <th className="py-1 text-right font-medium">Correct</th>
            <th className="py-1 text-right font-medium" title="After the operator had already moved">
              Late
            </th>
            <th className="py-1 text-right font-medium">Wrong</th>
            <th className="py-1 text-right font-medium" title="How long before the operator's move Autopilot decided (median)">
              Ahead by
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([name, s]) => (
            <tr key={name} className={cn("border-b border-hairline/60", name === "Total" && "font-medium")}>
              <td className="py-1">{name}</td>
              <td className="py-1 text-right">{s.moves ? `${s.caught} of ${s.moves}` : "–"}</td>
              <td className="py-1 text-right">{s.missed || "–"}</td>
              <td className="py-1 text-right text-success">{s.correct || "–"}</td>
              <td className="py-1 text-right">{s.late || "–"}</td>
              <td className={cn("py-1 text-right", s.wrong > 0 && "text-warning")}>{s.wrong || "–"}</td>
              <td className="py-1 text-right">{secs(s.medianLeadMs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="text-[11.5px] text-muted-foreground">
        {result.wrongPerHour.toFixed(1)} wrong decisions an hour · Autopilot moved Live itself {result.autopilotMoves} {result.autopilotMoves === 1 ? "time" : "times"}
        {result.corrected ? `, ${result.corrected} undone by the operator` : ""}
      </div>
      {issues.length > 0 && (
        <div className="min-h-0 flex-1 overflow-y-auto border-t border-hairline pt-1.5 text-[11.5px]">
          {issues.map((d, i) => (
            <div key={i} className="flex gap-2 py-0.5">
              <span className="w-11 shrink-0 text-muted-foreground tabular-nums">{clock(d.t)}</span>
              <span className={cn("w-14 shrink-0", d.outcome === "wrong" ? "text-warning" : "text-muted-foreground")}>{d.outcome}</span>
              <span className="min-w-0 flex-1">
                {d.text}
                {d.heard && <span className="block truncate text-muted-foreground italic">“{d.heard}”</span>}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
