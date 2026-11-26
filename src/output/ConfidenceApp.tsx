/* Confidence (stage) output: current text, next text, item title, clock and countdown. Text and clock
 * only — no moving background or audio (FR25). Shows the audience status, including Black/Logo and
 * a queued transition (never shown as already live, BRK06). */
import * as React from "react";
import { useLiveFrame } from "./AudienceApp";
import { useWorkspace } from "@/state/workspace";

function useNow(ms = 1000) {
  const [now, setNow] = React.useState(Date.now());
  React.useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export function ConfidenceApp() {
  const frame = useLiveFrame("confidence");
  const now = useNow(500);
  const init = useWorkspace((s) => s.initOutput);
  const conf = useWorkspace((s) => s.settings.confidence);
  React.useEffect(() => {
    void init();
  }, [init]);

  const status =
    frame.mode === "black" ? { label: "AUDIENCE: BLACK", cls: "bg-white text-black" } :
    frame.mode === "logo" ? { label: "AUDIENCE: LOGO", cls: "bg-[#4778ff] text-white" } :
    frame.transition ? { label: `TRANSITION → ${frame.transition.queuedTitle}`, cls: "bg-[#f4b740] text-black" } :
    frame.clearText ? { label: "TEXT CLEARED", cls: "bg-[#f4b740] text-black" } :
    frame.slide ? { label: "LIVE", cls: "bg-[#ef6464] text-white" } : { label: "NOTHING LIVE", cls: "bg-white/10 text-white/70" };

  const current = frame.transition ? "" : (frame.slide?.plain ?? "");
  const next = frame.nextSlide?.plain ?? "";
  const remaining = frame.countdownEnd ? Math.max(0, Math.round((frame.countdownEnd - now) / 1000)) : null;
  const scale = conf.fontScale || 1;
  const camera = frame.slide?.layout === "split" || frame.slide?.layout === "camera";

  return (
    <div className="fixed inset-0 flex flex-col bg-black p-[2.5vw] font-sans text-white" style={{ cursor: "none" }}>
      <div className="flex items-center justify-between gap-6">
        <div className={`rounded-lg px-4 py-1.5 text-[1.6vw] font-bold tracking-wide ${status.cls}`}>{status.label}</div>
        <div className="min-w-0 flex-1 truncate text-center text-[1.8vw] font-semibold text-white/70">
          {frame.transition ? `Next: ${frame.transition.queuedTitle}` : frame.itemTitle ?? ""}
          {frame.count > 1 && !frame.transition && <span className="ml-3 text-white/40">{frame.index + 1}/{frame.count}</span>}
        </div>
        {conf.showClock && (
          <div className="font-mono text-[3vw] font-semibold tabular-nums">
            {new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </div>
        )}
      </div>
      {frame.message && (
        <div className="mt-[1.5vw] rounded-xl bg-[#4778ff] px-6 py-3 text-center text-[2.6vw] font-bold">{frame.message}</div>
      )}
      <div className="flex min-h-0 flex-1 flex-col justify-center py-[2vw]">
        <div
          className="font-display font-semibold whitespace-pre-wrap text-balance"
          style={{ fontSize: `${4.4 * scale}vw`, lineHeight: 1.18 }}
        >
          {current || (frame.mode !== "content" ? "" : "—")}
        </div>
        {camera && <div className="mt-4 text-[1.6vw] text-white/50">Camera in scene{frame.slide?.split ? " (split layout)" : ""}</div>}
      </div>
      <div className="flex items-end justify-between gap-8 border-t border-white/15 pt-[1.2vw]">
        {conf.showNext ? (
          <div className="min-w-0 flex-1">
            <div className="text-[1.2vw] font-semibold tracking-widest text-white/40 uppercase">Next</div>
            <div className="line-clamp-2 text-[2.4vw] whitespace-pre-wrap text-white/75" style={{ fontSize: `${2.4 * scale}vw` }}>
              {next || "End of item"}
            </div>
          </div>
        ) : (
          <div />
        )}
        {remaining !== null && (
          <div className={`font-mono text-[5vw] font-bold tabular-nums ${remaining <= 60 ? "text-[#ef6464]" : "text-white"}`}>
            {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
          </div>
        )}
      </div>
    </div>
  );
}
