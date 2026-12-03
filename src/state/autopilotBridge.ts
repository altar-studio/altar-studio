/* The control window's part in Autopilot (Phase 1, The Word scriptures).
 *
 * Autopilot decides; Altar Studio carries out. Slides are laid out here in the control window, so
 * when Autopilot opens a passage or goes back to The Word, Rust hands the request to this window
 * (`autopilot:request`). It builds the target exactly as the operator's own Go Live would (scripture
 * split, effects, transitions, live history) and sends it Live marked as Autopilot's, so the
 * coordinator applies Autopilot's rules instead of counting it as the operator acting; or it puts it
 * in Preview (unplanned passages, Suggest mode, long-commentary suggestions).
 *
 * It also tells Autopilot which scriptures are planned in the live Word item, read from the document
 * with the Bible the Scripture panel uses, the same list the operator sees beside The Word. */
import { api, errorMessage, listen, type AutopilotRequest, type PlannedScripture } from "@/lib/api";
import { flattenItems } from "@/lib/items";
import { documentReferences, loadPassage, passageItem, passageRef, slideForVerse } from "@/lib/scriptureRefs";
import type { LiveTarget, PresentationData } from "@/lib/types";
import { currentBiblePack } from "@/control/resources/ScripturePanel";
import { autopilotActive, useAutopilot } from "./autopilot";
import { targetForItem, usePresent } from "./present";
import { useService } from "./service";
import { useWorkspace } from "./workspace";
import { DEFAULT_SUNG_COLOR } from "./sungLine";

async function open(req: Extract<AutopilotRequest, { kind: "open" }>) {
  const pack = currentBiblePack();
  if (!pack) return api.autopilotRequestDone(req.requestId, false, "notFound");
  let target: LiveTarget | null;
  try {
    const snap = await loadPassage(pack, passageRef(pack.id, req.passage));
    target = targetForItem(passageItem(snap));
  } catch {
    return api.autopilotRequestDone(req.requestId, false, "notFound");
  }
  if (!target) return api.autopilotRequestDone(req.requestId, false, "notFound");
  if (req.fromVerse) target = { ...target, index: slideForVerse(target, req.fromVerse) };
  await carryOut(req, target);
}

async function slide(req: Extract<AutopilotRequest, { kind: "slide" }>) {
  const present = usePresent.getState();
  // A slide of the live item: the live target itself (its arrangement and split), at that slide.
  const live = present.live?.live;
  if (live && live.itemId === req.itemId) {
    if (req.index >= live.slides.length) return api.autopilotRequestDone(req.requestId, false, "notFound");
    return carryOut(req, { ...live, index: req.index });
  }
  // Back to The Word the way Back does: its entry in the live history, at the slide asked for.
  const svc = useService.getState().current;
  const entry = svc ? flattenItems(svc.data.items).find((f) => f.item.id === req.itemId) : undefined;
  const historyIndex = present.history.findIndex((h) => h.target.itemId === req.itemId);
  const base = historyIndex >= 0 ? present.history[historyIndex].target : entry ? targetForItem(entry.item, entry.group?.id) : null;
  if (!base || req.index >= base.slides.length) return api.autopilotRequestDone(req.requestId, false, "notFound");
  await carryOut(req, { ...base, index: req.index }, historyIndex >= 0 ? historyIndex : undefined);
}

async function carryOut(req: AutopilotRequest, target: LiveTarget, historyIndex?: number) {
  const present = usePresent.getState();
  if (req.live) {
    // Refusals from the coordinator have already been answered; anything that failed earlier
    // (a slide not ready) is answered here.
    const ok = await present.goLive(target, { autopilot: req.requestId, historyIndex });
    if (!ok) await api.autopilotRequestDone(req.requestId, false, "unavailable");
    return;
  }
  const ok = await present.sendPreview(target);
  // Say what it is: the operator takes it with GO LIVE (or PageDown for the next slide).
  if (ok) present.flash(`Autopilot suggests: ${target.title} · ${target.slides[target.index]?.label ?? `slide ${target.index + 1}`}`, "preview");
  if (ok && import.meta.env.DEV && demoTakes) setTimeout(() => void usePresent.getState().goLive(target, { skipTransition: true }), 2500);
  await api.autopilotRequestDone(req.requestId, ok, ok ? undefined : "unavailable");
}

/* ---------------- Planned scriptures of the live Word item ---------------- */

let sentPlanned = "";

/** Tell Autopilot what is planned in the Word item on Live (once per item, Bible and content). */
function syncPlanned() {
  if (!autopilotActive(useAutopilot.getState().status)) {
    sentPlanned = "";
    return;
  }
  const live = usePresent.getState().live?.live;
  if (!live || live.kind !== "sermon") return;
  const svc = useService.getState().current;
  const item = svc ? flattenItems(svc.data.items).find((f) => f.item.id === live.itemId)?.item : undefined;
  const doc = item?.snapshot as PresentationData | undefined;
  const pack = currentBiblePack();
  const key = `${live.itemId}|${live.sourceRevision}|${pack?.id ?? ""}`;
  if (!doc || key === sentPlanned) return;
  sentPlanned = key;
  const scriptures: PlannedScripture[] = documentReferences([doc], pack).flatMap((r) =>
    r.ref
      ? [
          {
            passage: { book: r.ref.book, chapter: r.ref.chapter, verses: (r.ref.ranges ?? [[r.ref.start, r.ref.end]]).map(([a, b]) => [a, b] as [number, number]) },
            text: r.canonical ?? r.text,
          },
        ]
      : [],
  );
  void api.autopilotPlanned(live.itemId, scriptures).catch(() => {});
}

/** Development only (`demo2`): the operator takes each of Autopilot's suggestions 2.5 s after it
 *  appears in Preview. `demo3` is the same service with nobody taking anything: for Auto. */
let demoTakes = false;

/** Development only: the sample sermon Live at its second slide, then (as the operator would) a
 *  passage opened from it (`demo`) or the sample hymn (`demo2`), so Autopilot can be tried with a
 *  scripted sermon. */
async function devDemo(mode: string) {
  demoTakes = mode === "demo2";
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const svc = useService.getState().current;
  const entry = svc ? flattenItems(svc.data.items).find((f) => f.item.kind === "sermon") : undefined;
  const target = entry ? targetForItem(entry.item, entry.group?.id) : null;
  if (!target) return console.warn("[autopilot demo] no sermon in the open service");
  console.info("[autopilot demo] The Word Live at slide 2");
  await usePresent.getState().goLive({ ...target, index: 1 }, { skipTransition: true });
  await sleep(27_000);
  if (mode === "demo2" || mode === "demo3") {
    // The demo shows the line being sung colored on screen too (for this run only: not saved).
    if (!useWorkspace.getState().settings.sungLine?.on) useWorkspace.setState((w) => ({ settings: { ...w.settings, sungLine: { on: true, color: DEFAULT_SUNG_COLOR } } }));
    const hymn = svc ? flattenItems(svc.data.items).find((f) => f.item.title.startsWith("Amazing Grace")) : undefined;
    const t = hymn ? targetForItem(hymn.item, hymn.group?.id) : null;
    console.info("[autopilot demo] the operator puts Amazing Grace Live");
    if (t) await usePresent.getState().goLive(t, { skipTransition: true });
    return;
  }
  const pack = currentBiblePack();
  if (!pack) return;
  console.info("[autopilot demo] the operator opens 1 Corinthians 13:4-7");
  const snap = await loadPassage(pack, { translation: pack.id, book: "1CO", chapter: 13, start: 4, end: 7 });
  const passage = targetForItem(passageItem(snap));
  if (passage) await usePresent.getState().goLive(passage, { skipTransition: true });
}

let installed = false;

export async function installAutopilotBridge() {
  if (installed) return;
  installed = true;
  await listen<AutopilotRequest>("autopilot:request", (req) => {
    const run = req.kind === "open" ? open(req) : slide(req);
    void run.catch((e) => {
      console.error("Autopilot request failed:", errorMessage(e));
      void api.autopilotRequestDone(req.requestId, false, "unavailable").catch(() => {});
    });
  });
  usePresent.subscribe((s, prev) => {
    if (s.live?.live?.itemId !== prev.live?.live?.itemId || s.live?.live?.sourceRevision !== prev.live?.live?.sourceRevision) syncPlanned();
  });
  useAutopilot.subscribe((s, prev) => {
    // Autopilot (re)connected: it needs the list again.
    if (s.status.phase !== prev.status.phase || s.status.peer?.host !== prev.status.peer?.host) {
      sentPlanned = "";
      syncPlanned();
    }
  });
  useWorkspace.subscribe((s, prev) => {
    if (s.bibles !== prev.bibles || s.settings.defaultTranslation !== prev.settings.defaultTranslation) syncPlanned();
  });
  syncPlanned();
  if (import.meta.env.DEV) await listen<string>("autopilot:dev-demo", (mode) => void devDemo(mode ?? "demo"));
}
