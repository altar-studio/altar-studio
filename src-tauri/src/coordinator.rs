//! Live coordinator (EXT04, FR17–FR22, BRK03–BRK05, LTH04–LTH06).
//!
//! The coordinator owns committed audience state. The control window sends typed commands carrying
//! command IDs and pinned target snapshots; the coordinator validates readiness, serialises commits,
//! bumps the scene revision and broadcasts a frame that audience and confidence windows render and
//! acknowledge. Timed transitions carry unique IDs so an expired callback can never replace a newer scene.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::AppState;
use crate::error::{AppError, AppResult};
use crate::library::history_add;

/// A pinned, fully resolved item snapshot prepared by the control window.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub item_id: String,
    #[serde(default)]
    pub service_id: Option<String>,
    #[serde(default)]
    pub section_id: Option<String>,
    pub title: String,
    pub kind: String,
    #[serde(default)]
    pub source_revision: i64,
    pub slides: Vec<Value>,
    pub index: usize,
    /// Identifies this set of slides. Assigned by the coordinator whenever a target is pinned
    /// (whatever the control window sends is replaced), so `live:state` can leave out slides a
    /// listener already has.
    #[serde(default)]
    pub slides_rev: u64,
}

impl Target {
    fn validate(&self) -> AppResult<()> {
        if self.slides.is_empty() {
            return Err(AppError::invalid(format!("\"{}\" has no slides to present", self.title)));
        }
        let Some(slide) = self.slides.get(self.index) else {
            return Err(AppError::invalid("Selected slide is out of range"));
        };
        if slide.get("ready").and_then(|v| v.as_bool()) == Some(false) {
            let reason = slide.get("notReadyReason").and_then(|v| v.as_str()).unwrap_or("content is not ready");
            return Err(AppError::invalid(format!("Not ready: {reason}")));
        }
        Ok(())
    }
    fn current(&self) -> Option<&Value> {
        self.slides.get(self.index)
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum OutputMode {
    Content,
    Black,
    Logo,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionState {
    pub id: String,
    pub slide: Value,
    pub duration_ms: u64,
    pub queued_title: String,
    pub revision: u64,
    #[serde(skip)]
    pub queued: Option<Target>,
    #[serde(skip)]
    pub started: Option<Instant>,
    pub held: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransitionRequest {
    pub slide: Value,
    pub duration_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MediaState {
    /// "playing" | "paused" | "stopped"
    pub state: String,
    /// Incremented on every explicit media command so outputs apply it exactly once.
    pub nonce: u64,
    pub restart_nonce: u64,
    pub volume: f64,
    pub muted: bool,
    pub loop_override: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputInfo {
    pub role: String,
    pub session: String,
    pub monitor: String,
    pub monitor_name: String,
    pub ack_revision: u64,
    pub ack_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiveState {
    pub revision: u64,
    /// Counts every Go Live and slide jump, so outputs can tell a re-take of the slide already on
    /// screen (a lower third in a loop's pause builds on again at once).
    pub take: u64,
    pub preview: Option<Target>,
    pub preview_revision: u64,
    pub live: Option<Target>,
    pub mode: OutputMode,
    pub clear_text: bool,
    pub hide_overlays: bool,
    pub overlays: Vec<Value>,
    pub logo: Option<Value>,
    pub transition: Option<TransitionState>,
    pub media: MediaState,
    pub audience: Option<OutputInfo>,
    pub confidence: Option<OutputInfo>,
    pub countdown_end: Option<i64>,
    pub message: Option<String>,
    #[serde(skip)]
    pub recent_commands: VecDeque<String>,
    /// Last `slides_rev` handed out.
    #[serde(skip)]
    slides_rev: u64,
    /// `slides_rev`s whose slides recent `live:state` events already carried.
    #[serde(skip)]
    sent_slides: VecDeque<u64>,
}

impl Default for LiveState {
    fn default() -> Self {
        LiveState {
            revision: 0,
            take: 0,
            preview: None,
            preview_revision: 0,
            live: None,
            // Output starts black until the operator explicitly sends content live.
            mode: OutputMode::Content,
            clear_text: false,
            hide_overlays: false,
            overlays: vec![],
            logo: None,
            transition: None,
            media: MediaState { state: "playing".into(), volume: 1.0, ..Default::default() },
            audience: None,
            confidence: None,
            countdown_end: None,
            message: None,
            recent_commands: VecDeque::new(),
            slides_rev: 0,
            sent_slides: VecDeque::new(),
        }
    }
}

#[derive(Default)]
pub struct Coordinator {
    pub state: Mutex<LiveState>,
}

/// Payload broadcast to every window after each change.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Frame {
    pub revision: u64,
    pub take: u64,
    pub mode: OutputMode,
    pub clear_text: bool,
    pub hide_overlays: bool,
    /// The slide the audience should show (transition breaker while a transition runs).
    pub slide: Option<Value>,
    pub next_slide: Option<Value>,
    pub item_id: Option<String>,
    pub item_title: Option<String>,
    pub index: usize,
    pub count: usize,
    pub overlays: Vec<Value>,
    pub logo: Option<Value>,
    pub transition: Option<TransitionState>,
    pub media: MediaState,
    pub countdown_end: Option<i64>,
    pub message: Option<String>,
}

impl LiveState {
    pub fn frame(&self) -> Frame {
        let (slide, next_slide) = match (&self.transition, &self.live) {
            (Some(t), _) => (Some(t.slide.clone()), t.queued.as_ref().and_then(|q| q.current().cloned())),
            (None, Some(l)) => (l.current().cloned(), l.slides.get(l.index + 1).cloned()),
            (None, None) => (None, None),
        };
        Frame {
            revision: self.revision,
            take: self.take,
            mode: self.mode,
            clear_text: self.clear_text,
            hide_overlays: self.hide_overlays,
            slide,
            next_slide,
            item_id: self.live.as_ref().map(|l| l.item_id.clone()),
            item_title: self.live.as_ref().map(|l| l.title.clone()),
            index: self.live.as_ref().map(|l| l.index).unwrap_or(0),
            count: self.live.as_ref().map(|l| l.slides.len()).unwrap_or(0),
            overlays: self.overlays.clone(),
            logo: self.logo.clone(),
            transition: self.transition.clone(),
            media: self.media.clone(),
            countdown_end: self.countdown_end,
            message: self.message.clone(),
        }
    }

    /// Returns false if this command ID was already processed (duplicate delivery).
    fn accept_command(&mut self, id: &str) -> bool {
        if id.is_empty() {
            return true;
        }
        if self.recent_commands.iter().any(|c| c == id) {
            return false;
        }
        self.recent_commands.push_back(id.to_string());
        while self.recent_commands.len() > 256 {
            self.recent_commands.pop_front();
        }
        true
    }

    fn cancel_transition(&mut self) -> bool {
        self.transition.take().is_some()
    }

    /// Stamp a newly pinned target with a fresh `slides_rev`.
    fn pin(&mut self, mut target: Target) -> Target {
        self.slides_rev += 1;
        target.slides_rev = self.slides_rev;
        target
    }

    /// `live:state` payload. A target's slides go out only the first time its `slides_rev` is
    /// broadcast; after that listeners reuse the slides they keep by `slidesRev` (and fetch the
    /// full state with `live_state` if they missed them). A sermon's slides would otherwise be sent
    /// again on every step, preview and output change, and pushing large events into WebView2 is
    /// slow enough on Windows to make the whole interface stutter.
    fn state_event(&mut self) -> Value {
        let Ok(mut v) = serde_json::to_value(&*self) else { return Value::Null };
        for key in ["preview", "live"] {
            let Some(t) = v.get_mut(key).and_then(|t| t.as_object_mut()) else { continue };
            let rev = t.get("slidesRev").and_then(|r| r.as_u64()).unwrap_or(0);
            if rev == 0 {
                continue;
            }
            if self.sent_slides.contains(&rev) {
                t.remove("slides");
            } else {
                self.sent_slides.push_back(rev);
                while self.sent_slides.len() > 8 {
                    self.sent_slides.pop_front();
                }
            }
        }
        v
    }
}

pub fn broadcast(app: &AppHandle, st: &mut LiveState) {
    let _ = app.emit("live:frame", st.frame());
    let _ = app.emit("live:state", st.state_event());
}

fn coordinator(app: &AppHandle) -> State<'_, Coordinator> {
    app.state::<Coordinator>()
}

fn lock<'a>(c: &'a Coordinator) -> AppResult<std::sync::MutexGuard<'a, LiveState>> {
    c.state.lock().map_err(|_| AppError::invalid("Coordinator lock poisoned"))
}

fn log(app: &AppHandle, service: Option<&str>, cmd: &str, rev: u64, result: &str) {
    let st = app.state::<AppState>();
    history_add(&st, service, cmd, rev, result);
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

#[tauri::command]
pub async fn live_state(coord: State<'_, Coordinator>) -> AppResult<LiveState> {
    Ok(lock(&coord)?.clone())
}

#[tauri::command]
pub async fn live_frame(coord: State<'_, Coordinator>) -> AppResult<Frame> {
    Ok(lock(&coord)?.frame())
}

/// Set the explicit Preview snapshot. Never touches Live.
#[tauri::command]
pub async fn live_preview(app: AppHandle, coord: State<'_, Coordinator>, target: Option<Target>) -> AppResult<u64> {
    if let Some(t) = &target {
        t.validate()?;
    }
    let mut st = lock(&coord)?;
    st.preview = target.map(|t| st.pin(t));
    st.preview_revision += 1;
    let rev = st.preview_revision;
    let _ = app.emit("live:state", st.state_event());
    Ok(rev)
}

/// Commit a pinned target live, optionally through a timed transition breaker.
#[tauri::command]
pub async fn live_go(
    app: AppHandle,
    coord: State<'_, Coordinator>,
    command_id: String,
    target: Target,
    transition: Option<TransitionRequest>,
) -> AppResult<u64> {
    target.validate()?;
    let mut st = lock(&coord)?;
    if !st.accept_command(&command_id) {
        return Ok(st.revision);
    }
    let target = st.pin(target);
    // Preview follows what goes Live. Setting it here sends the slides in one event, where the
    // control window used to send them back again with a separate live_preview.
    st.preview = Some(target.clone());
    st.preview_revision += 1;
    // Any newer live command cancels a pending transition.
    st.cancel_transition();
    st.take += 1;
    // Go Live replaces whatever is on air: Black/Logo, Clear Text and hidden overlays are reset.
    st.mode = OutputMode::Content;
    st.clear_text = false;
    st.hide_overlays = false;
    st.message = None;
    let service = target.service_id.clone();

    // Lower-third cues hide when leaving their item unless marked keepVisible.
    let leaving_item = st.live.as_ref().map(|l| l.item_id != target.item_id).unwrap_or(true);
    if leaving_item {
        // A stopped or paused video must not keep the next item's media from playing.
        if st.media.state != "playing" {
            st.media.state = "playing".into();
            st.media.nonce += 1;
        }
        let new_item = target.item_id.clone();
        st.overlays.retain(|o| {
            o.get("keepVisible").and_then(|v| v.as_bool()) == Some(true)
                || o.get("itemId").and_then(|v| v.as_str()) == Some(new_item.as_str())
        });
    }

    match transition {
        Some(tr) if tr.duration_ms > 0 => {
            st.revision += 1;
            let id = uuid::Uuid::new_v4().to_string();
            st.transition = Some(TransitionState {
                id: id.clone(),
                slide: tr.slide,
                duration_ms: tr.duration_ms.min(60_000),
                queued_title: target.title.clone(),
                revision: st.revision,
                queued: Some(target),
                started: None,
                held: false,
            });
            let rev = st.revision;
            broadcast(&app, &mut st);
            let has_audience = st.audience.is_some();
            drop(st);
            log(&app, service.as_deref(), "go-live:transition", rev, "queued");
            if !has_audience {
                start_transition_timer(&app, &id);
            } else {
                // Timer starts when the audience acknowledges the first displayed frame;
                // fall back after 400 ms so a slow output cannot stall the service.
                let app2 = app.clone();
                std::thread::spawn(move || {
                    std::thread::sleep(Duration::from_millis(400));
                    start_transition_timer(&app2, &id);
                });
            }
            Ok(rev)
        }
        _ => {
            st.live = Some(target);
            st.revision += 1;
            let rev = st.revision;
            broadcast(&app, &mut st);
            drop(st);
            log(&app, service.as_deref(), "go-live", rev, "ok");
            Ok(rev)
        }
    }
}

fn start_transition_timer(app: &AppHandle, id: &str) {
    let coord = coordinator(app);
    let Ok(mut st) = lock(&coord) else { return };
    let Some(t) = st.transition.as_mut() else { return };
    if t.id != id || t.started.is_some() || t.held {
        return;
    }
    t.started = Some(Instant::now());
    let duration = Duration::from_millis(t.duration_ms);
    drop(st);
    let app = app.clone();
    let id = id.to_string();
    std::thread::spawn(move || {
        std::thread::sleep(duration);
        complete_transition(&app, &id);
    });
}

fn complete_transition(app: &AppHandle, id: &str) {
    let coord = coordinator(app);
    let Ok(mut st) = lock(&coord) else { return };
    // Stale callbacks (cancelled, replaced or held transitions) do nothing.
    let matches = st.transition.as_ref().map(|t| t.id == id && !t.held).unwrap_or(false);
    if !matches {
        return;
    }
    let t = st.transition.take().unwrap();
    if let Some(q) = t.queued {
        st.live = Some(q);
    }
    st.revision += 1;
    let rev = st.revision;
    broadcast(app, &mut st);
    drop(st);
    log(app, None, "transition-complete", rev, "ok");
}

/// Step within the committed item; holds at its boundaries (FR17).
#[tauri::command]
pub async fn live_step(app: AppHandle, coord: State<'_, Coordinator>, command_id: String, delta: i32) -> AppResult<Value> {
    let mut st = lock(&coord)?;
    if !st.accept_command(&command_id) {
        return Ok(serde_json::json!({ "moved": false, "revision": st.revision }));
    }
    if st.transition.is_some() {
        return Ok(serde_json::json!({ "moved": false, "revision": st.revision, "reason": "transition" }));
    }
    let Some(live) = st.live.as_mut() else {
        return Ok(serde_json::json!({ "moved": false, "revision": st.revision }));
    };
    let next = live.index as i64 + delta as i64;
    if next < 0 || next >= live.slides.len() as i64 {
        let boundary = if next < 0 { "start" } else { "end" };
        return Ok(serde_json::json!({ "moved": false, "revision": st.revision, "boundary": boundary }));
    }
    let candidate = &live.slides[next as usize];
    if candidate.get("ready").and_then(|v| v.as_bool()) == Some(false) {
        return Err(AppError::invalid("Next slide is not ready"));
    }
    live.index = next as usize;
    // Next and Previous retain Black/Logo overrides (FR19).
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(serde_json::json!({ "moved": true, "revision": rev }))
}

/// Jump to a specific slide within the committed item.
#[tauri::command]
pub async fn live_goto(app: AppHandle, coord: State<'_, Coordinator>, command_id: String, item_id: String, index: usize) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    if !st.accept_command(&command_id) {
        return Ok(st.revision);
    }
    let Some(live) = st.live.as_mut() else { return Err(AppError::invalid("Nothing is live")) };
    if live.item_id != item_id {
        return Err(AppError::invalid("That slide belongs to a different item; use Go Live"));
    }
    if index >= live.slides.len() {
        return Err(AppError::invalid("Slide out of range"));
    }
    live.index = index;
    st.cancel_transition();
    st.take += 1;
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(rev)
}

#[tauri::command]
pub async fn live_mode(app: AppHandle, coord: State<'_, Coordinator>, mode: OutputMode) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    if mode != OutputMode::Content {
        // Black and Logo cancel pending transitions and their queued completion.
        st.cancel_transition();
    }
    if mode == OutputMode::Logo && st.logo.is_none() {
        return Err(AppError::invalid("No logo breaker is configured. Set one in Breakers."));
    }
    st.mode = mode;
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    drop(st);
    log(&app, None, &format!("mode:{mode:?}").to_lowercase(), rev, "ok");
    Ok(rev)
}

#[tauri::command]
pub async fn live_clear_text(app: AppHandle, coord: State<'_, Coordinator>, on: bool) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    st.clear_text = on;
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(rev)
}

#[tauri::command]
pub async fn live_set_logo(app: AppHandle, coord: State<'_, Coordinator>, slide: Option<Value>) -> AppResult<()> {
    let mut st = lock(&coord)?;
    st.logo = slide;
    if st.logo.is_none() && st.mode == OutputMode::Logo {
        st.mode = OutputMode::Black;
    }
    st.revision += 1;
    broadcast(&app, &mut st);
    Ok(())
}

/// Skip: commit the queued scene now. Stop: hold the breaker on screen.
#[tauri::command]
pub async fn live_transition(app: AppHandle, coord: State<'_, Coordinator>, action: String) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    let Some(t) = st.transition.as_mut() else { return Ok(st.revision) };
    match action.as_str() {
        "skip" => {
            let t = st.transition.take().unwrap();
            if let Some(q) = t.queued {
                st.live = Some(q);
            }
        }
        "stop" => {
            t.held = true;
            // The held breaker becomes the live scene.
            let slide = t.slide.clone();
            let title = slide.get("title").and_then(|v| v.as_str()).unwrap_or("Breaker").to_string();
            st.transition = None;
            let held = Target {
                item_id: format!("held-breaker-{}", uuid::Uuid::new_v4()),
                service_id: None,
                section_id: None,
                title,
                kind: "breaker".into(),
                source_revision: 0,
                slides: vec![slide],
                index: 0,
                slides_rev: 0,
            };
            st.live = Some(st.pin(held));
        }
        _ => return Err(AppError::invalid("Unknown transition action")),
    }
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(rev)
}

/// Lower-third cue control: show | hide | update | retrigger | hideAll.
#[tauri::command]
pub async fn live_overlay(app: AppHandle, coord: State<'_, Coordinator>, action: String, cue: Option<Value>) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    let cue_id = cue.as_ref().and_then(|c| c.get("id")).and_then(|v| v.as_str()).map(|s| s.to_string());
    match action.as_str() {
        "show" | "update" | "retrigger" => {
            let mut cue = cue.ok_or_else(|| AppError::invalid("Missing cue"))?;
            let id = cue_id.ok_or_else(|| AppError::invalid("Cue needs an id"))?;
            if let Some(obj) = cue.as_object_mut() {
                let nonce = obj.get("nonce").and_then(|v| v.as_u64()).unwrap_or(0);
                if action != "update" {
                    obj.insert("nonce".into(), Value::from(nonce + 1));
                }
                obj.insert("shownAt".into(), Value::from(chrono::Utc::now().timestamp_millis()));
            }
            if let Some(existing) = st.overlays.iter_mut().find(|o| o.get("id").and_then(|v| v.as_str()) == Some(id.as_str())) {
                *existing = cue;
            } else {
                if st.overlays.len() >= 3 {
                    return Err(AppError::invalid("Overlay capacity reached (3 layers). Hide one first."));
                }
                st.overlays.push(cue);
            }
            st.hide_overlays = false;
        }
        "hide" => {
            let id = cue_id.ok_or_else(|| AppError::invalid("Cue needs an id"))?;
            st.overlays.retain(|o| o.get("id").and_then(|v| v.as_str()) != Some(id.as_str()));
        }
        "hideAll" => {
            st.overlays.clear();
        }
        "reorder" => {
            let order: Vec<String> = cue
                .and_then(|c| c.get("order").cloned())
                .and_then(|o| serde_json::from_value(o).ok())
                .unwrap_or_default();
            st.overlays.sort_by_key(|o| {
                let id = o.get("id").and_then(|v| v.as_str()).unwrap_or("");
                order.iter().position(|x| x == id).unwrap_or(usize::MAX)
            });
        }
        _ => return Err(AppError::invalid("Unknown overlay action")),
    }
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(rev)
}

#[tauri::command]
pub async fn live_hide_overlays(app: AppHandle, coord: State<'_, Coordinator>, on: bool) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    st.hide_overlays = on;
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(rev)
}

/// Media playback: play | pause | stop | restart | volume | mute.
#[tauri::command]
pub async fn live_media(app: AppHandle, coord: State<'_, Coordinator>, action: String, value: Option<f64>) -> AppResult<()> {
    let mut st = lock(&coord)?;
    match action.as_str() {
        "play" => st.media.state = "playing".into(),
        "pause" => st.media.state = "paused".into(),
        "stop" => st.media.state = "stopped".into(),
        "restart" => {
            st.media.state = "playing".into();
            st.media.restart_nonce += 1;
        }
        "volume" => st.media.volume = value.unwrap_or(1.0).clamp(0.0, 1.0),
        "mute" => st.media.muted = value.map(|v| v > 0.5).unwrap_or(!st.media.muted),
        _ => return Err(AppError::invalid("Unknown media action")),
    }
    st.media.nonce += 1;
    broadcast(&app, &mut st);
    Ok(())
}

#[tauri::command]
pub async fn live_countdown(app: AppHandle, coord: State<'_, Coordinator>, seconds: Option<i64>) -> AppResult<()> {
    let mut st = lock(&coord)?;
    st.countdown_end = seconds.map(|s| chrono::Utc::now().timestamp_millis() + s * 1000);
    broadcast(&app, &mut st);
    Ok(())
}

#[tauri::command]
pub async fn live_stage_message(app: AppHandle, coord: State<'_, Coordinator>, message: Option<String>) -> AppResult<()> {
    let mut st = lock(&coord)?;
    st.message = message.filter(|m| !m.trim().is_empty());
    broadcast(&app, &mut st);
    Ok(())
}

/// Return to black and clear the committed scene (used by recovery and Clear All).
#[tauri::command]
pub async fn live_clear(app: AppHandle, coord: State<'_, Coordinator>) -> AppResult<u64> {
    let mut st = lock(&coord)?;
    st.cancel_transition();
    st.live = None;
    st.overlays.clear();
    st.mode = OutputMode::Content;
    st.revision += 1;
    let rev = st.revision;
    broadcast(&app, &mut st);
    Ok(rev)
}

/// Output windows acknowledge the scene revision they rendered.
#[tauri::command]
pub async fn output_ack(app: AppHandle, coord: State<'_, Coordinator>, role: String, session: String, revision: u64) -> AppResult<()> {
    let mut st = lock(&coord)?;
    let now = chrono::Utc::now().timestamp_millis();
    let slot = match role.as_str() {
        "audience" => st.audience.as_mut(),
        "confidence" => st.confidence.as_mut(),
        _ => None,
    };
    let Some(info) = slot else { return Ok(()) };
    // Ignore acknowledgements from a replaced window session.
    if info.session != session {
        return Ok(());
    }
    let first_ack = info.ack_at == 0;
    info.ack_revision = info.ack_revision.max(revision);
    info.ack_at = now;
    let transition_to_start = if role == "audience" {
        st.transition
            .as_ref()
            .filter(|t| t.started.is_none() && revision >= t.revision)
            .map(|t| t.id.clone())
    } else {
        None
    };
    let _ = app.emit("live:ack", serde_json::json!({ "role": role, "revision": revision, "at": now }));
    drop(st);
    if first_ack {
        crate::outputs::reveal(&app, &role);
    }
    if let Some(id) = transition_to_start {
        start_transition_timer(&app, &id);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target(item: &str, slides: usize) -> Target {
        Target {
            item_id: item.into(),
            service_id: None,
            section_id: None,
            title: item.into(),
            kind: "sermon".into(),
            source_revision: 1,
            slides: (0..slides).map(|i| serde_json::json!({ "id": format!("{item}:{i}") })).collect(),
            index: 0,
            slides_rev: 0,
        }
    }

    fn has_slides(v: &Value, key: &str) -> bool {
        v[key].get("slides").is_some()
    }

    #[test]
    fn state_event_sends_each_set_of_slides_once() {
        let mut st = LiveState::default();
        let t = st.pin(target("word", 3));
        st.preview = Some(t.clone());
        st.live = Some(t);

        // Preview and Live share one set of slides: it goes out once, under preview.
        let first = st.state_event();
        assert!(has_slides(&first, "preview"));
        assert!(!has_slides(&first, "live"));
        assert_eq!(first["live"]["slidesRev"], first["preview"]["slidesRev"]);

        // Later events (a step, an output ack) carry no slides at all.
        st.live.as_mut().unwrap().index = 1;
        let second = st.state_event();
        assert!(!has_slides(&second, "preview"));
        assert!(!has_slides(&second, "live"));
        assert_eq!(second["live"]["index"], 1);

        // A newly pinned target is sent in full.
        st.preview = Some(st.pin(target("scripture", 2)));
        let third = st.state_event();
        assert!(has_slides(&third, "preview"));
        assert!(!has_slides(&third, "live"));
    }

    #[test]
    fn pin_replaces_the_slides_rev_a_client_sends() {
        let mut st = LiveState::default();
        let mut t = target("word", 1);
        t.slides_rev = 999;
        let a = st.pin(t.clone());
        let b = st.pin(t);
        assert_ne!(a.slides_rev, 999);
        assert_ne!(a.slides_rev, b.slides_rev);
    }

    #[test]
    fn full_state_always_carries_slides() {
        let mut st = LiveState::default();
        st.live = Some(st.pin(target("word", 2)));
        let _ = st.state_event();
        let full = serde_json::to_value(st.clone()).unwrap();
        assert_eq!(full["live"]["slides"].as_array().map(|a| a.len()), Some(2));
    }
}
