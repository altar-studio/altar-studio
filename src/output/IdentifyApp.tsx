/* Identify Displays test pattern (FR23, EXT02). */
export function IdentifyApp() {
  const p = new URLSearchParams(location.search);
  const n = p.get("n") ?? "?";
  const name = p.get("name") ?? "";
  const w = p.get("w");
  const h = p.get("h");
  const bars = ["#ffffff", "#f4e04d", "#3fd0d4", "#3ecf5a", "#d04fd0", "#ef4f4f", "#3f5fef", "#111111"];
  return (
    <div className="fixed inset-0 flex flex-col bg-black text-white" style={{ cursor: "none" }}>
      <div className="flex h-[22%]">
        {bars.map((c) => (
          <div key={c} className="flex-1" style={{ background: c }} />
        ))}
      </div>
      <div className="relative flex flex-1 flex-col items-center justify-center gap-4">
        <div className="absolute inset-6 rounded-3xl border-4 border-dashed border-white/30" />
        <div className="font-display text-[22vh] leading-none font-bold">{n}</div>
        <div className="text-[4vh] font-semibold">{name || `Display ${n}`}</div>
        <div className="font-mono text-[3vh] text-white/60">
          {w} × {h}
        </div>
        <div className="mt-4 text-[2.4vh] text-white/50">Altar Studio · Identify Displays</div>
      </div>
      <div className="h-[8%] bg-gradient-to-r from-black via-gray-500 to-white" />
    </div>
  );
}
