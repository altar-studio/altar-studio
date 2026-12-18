/* Network mode: choose the Altar Studio to follow. Altar Studios on this network list themselves;
 * one not listed can be reached by typing its address. A new one is paired once with the code it
 * shows in Settings → Autopilot, and Autopilot reconnects to it by itself from then on. */
import * as React from "react";
import { Link2, Loader2, Monitor, Plug, Trash2, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, errorMessage, type FoundStudio, type NetworkView, type SavedStudio, type View } from "./api";

interface Row {
  studioId: string | null;
  name: string;
  address: string;
  port: number;
  saved: SavedStudio | null;
  found: FoundStudio | null;
}

export function ConnectPanel({ view, network }: { view: View; network: NetworkView }) {
  const [pairing, setPairing] = React.useState<string | null>(null);
  const [typed, setTyped] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  // Discovered and saved Altar Studios, each once: paired first, then the rest.
  const rows: Row[] = [];
  for (const s of network.studios) {
    const found = network.found.find((f) => f.studioId === s.studioId) ?? null;
    rows.push({ studioId: s.studioId, name: s.name, address: found?.address ?? s.address, port: found?.port ?? s.port, saved: s, found });
  }
  for (const f of network.found) {
    if (!network.studios.some((s) => s.studioId === f.studioId)) rows.push({ studioId: f.studioId, name: f.name, address: f.address, port: f.port, saved: null, found: f });
  }

  const act = (p: Promise<unknown>) => {
    setError(null);
    p.catch((e) => setError(errorMessage(e)));
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3.5 pb-3.5 text-[12.5px]">
      <p className="leading-snug text-muted-foreground">
        Choose the Altar Studio to follow. In Altar Studio, open Settings → Autopilot, choose <span className="text-foreground">Another computer on this network</span> and{" "}
        <span className="text-foreground">Pair a computer</span> to get a code. This computer is <span className="text-foreground">{network.deviceName}</span>.
      </p>

      <div className="flex flex-col gap-1.5">
        {rows.length === 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-dashed border-hairline-strong px-3 py-4 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> Looking for Altar Studio on this network…
          </div>
        )}
        {rows.map((r) => {
          const current = !!r.saved && network.target === r.studioId;
          const key = r.studioId ?? `${r.address}:${r.port}`;
          return (
            <div key={key} className={cn("rounded-lg border px-3 py-2.5", current ? "border-primary/50 bg-primary/5" : "border-hairline")}>
              <div className="flex items-center gap-2.5">
                <Monitor className="size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{r.name}</div>
                  <div className="truncate text-[11px] text-muted-foreground">
                    {r.address}:{r.port}
                    {r.found ? (r.found.version ? ` · Altar Studio ${r.found.version}` : "") : " · not seen on the network now"}
                    {r.saved ? " · paired" : ""}
                  </div>
                </div>
                {r.saved ? (
                  current ? (
                    <Button size="xs" variant="secondary" onClick={() => act(api.connectTo(null))}>
                      <Unplug /> Disconnect
                    </Button>
                  ) : (
                    <Button size="xs" onClick={() => act(api.connectTo(r.saved!.studioId))}>
                      <Plug /> Connect
                    </Button>
                  )
                ) : (
                  <Button size="xs" variant={pairing === key ? "secondary" : "default"} onClick={() => setPairing(pairing === key ? null : key)}>
                    <Link2 /> Pair
                  </Button>
                )}
                {r.saved && !current && (
                  <Button size="icon-xs" variant="ghost" aria-label={`Forget ${r.name}`} title="Forget this Altar Studio" onClick={() => act(api.forget(r.saved!.studioId))}>
                    <Trash2 />
                  </Button>
                )}
              </div>
              {pairing === key && <CodeEntry onPair={(code) => api.pair(r.address, r.port, code).then(() => setPairing(null))} />}
            </div>
          );
        })}
      </div>

      <div className="flex flex-col gap-1.5 rounded-lg border border-hairline px-3 py-2.5">
        <div className="text-[11px] font-medium text-muted-foreground">Not listed? Type the address Altar Studio shows in Settings → Autopilot.</div>
        <input
          className="h-8 rounded-md border border-input bg-panel-sunken px-2 font-mono text-[12.5px] text-foreground"
          placeholder="192.168.1.20:47820"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          spellCheck={false}
        />
        {typed.trim() && <CodeEntry onPair={(code) => api.pair(typed, null, code).then(() => setTyped(""))} />}
      </div>

      {error && <div className="text-warning">{error}</div>}
      {view.link === "refused" && view.message && <div className="text-warning">{view.message}</div>}
    </div>
  );
}

/** The six-digit code from Altar Studio. */
function CodeEntry({ onPair }: { onPair: (code: string) => Promise<unknown> }) {
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const digits = code.replace(/\D/g, "");
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await onPair(digits);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <input
          autoFocus
          inputMode="numeric"
          aria-label="Pairing code"
          className="h-8 w-36 rounded-md border border-input bg-panel-sunken px-2 text-center font-mono text-[15px] tracking-[0.25em] text-foreground"
          placeholder="000 000"
          value={code}
          maxLength={7}
          onChange={(e) => setCode(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && digits.length === 6 && void submit()}
        />
        <Button size="sm" disabled={digits.length !== 6 || busy} onClick={() => void submit()}>
          {busy && <Loader2 className="animate-spin" />} Pair
        </Button>
        <span className="text-[11px] text-muted-foreground">The code shown in Altar Studio</span>
      </div>
      {error && <div className="text-[11.5px] text-warning">{error}</div>}
    </div>
  );
}
