//! Live coordinator (EXT04, FR17–FR22, BRK03–BRK05, LTH04–LTH06).
//!
//! The coordinator owns committed audience state. The control window sends typed commands carrying
//! command IDs and pinned target snapshots; the coordinator validates readiness, serialises commits,
//! bumps the scene revision and broadcasts a frame that audience and confidence windows render and
//! acknowledge. Timed transitions carry unique IDs so an expired callback can never replace a newer scene.

use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use autopilot_link::{ItemText, LiveInfo, Refusal, SlideText, TypeMode, Types, WordContext};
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
    /// When the operator last acted on Live; Autopilot holds back for a few seconds after it.
    #[serde(skip)]
    pub operator_at: Option<Instant>,
    /// When Autopilot last moved Live, for the minimum gap between its moves.
    #[serde(skip)]
    pub autopilot_at: Option<Instant>,
    /// The last move on Live was Autopilot's (not the operator's), for the decision log.
    #[serde(skip)]
    pub moved_by_autopilot: bool,
    /// The Word item and slide the scripture on Live was opened from (by anyone). Autopilot may
    /// step through such a passage and return to that slide; it is kept while the passage and any
    /// scripture after it are live, and while that Word item is live again.
    #[serde(skip)]
    pub word_context: Option<WordContext>,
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
            operator_at: None,
            autopilot_at: None,
            moved_by_autopilot: false,
            word_context: None,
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

    /// The checks every one of Autopilot's Live moves passes first: carried out once, decided on
    /// the current Live, nothing covering the screen, the operator not acting, not too soon.
    fn autopilot_ready(&mut self, command_id: &str, expected_revision: u64, gate: &AutopilotGate, now: Instant) -> Result<(), Refusal> {
        if !self.accept_command(command_id) {
            return Err(Refusal::Duplicate);
        }
        if self.revision != expected_revision {
            return Err(Refusal::Stale);
        }
        match self.mode {
            OutputMode::Black => return Err(Refusal::Black),
            OutputMode::Logo => return Err(Refusal::Logo),
            OutputMode::Content => {}
        }
        if self.clear_text {
            return Err(Refusal::ClearText);
        }
        if self.transition.is_some() {
            return Err(Refusal::Transition);
        }
        if self.live.is_none() {
            return Err(Refusal::NothingLive);
        }
        if self.operator_at.is_some_and(|t| now.duration_since(t) < gate.operator_hold) {
            return Err(Refusal::OperatorActive);
        }
        if self.autopilot_at.is_some_and(|t| now.duration_since(t) < gate.min_gap) {
            return Err(Refusal::TooSoon);
        }
        Ok(())
    }

    /// Scripture opened from The Word follows The Word's mode; everything else its own type's.
    fn autopilot_mode(&self, types: &Types) -> TypeMode {
        match self.live.as_ref() {
            Some(l) if l.kind == "scripture" => {
                if self.word_context.is_some() {
                    types.word
                } else {
                    TypeMode::Off
                }
            }
            Some(l) => types.for_kind(&l.kind),
            None => TypeMode::Off,
        }
    }

    fn require_auto(&self, types: &Types) -> Result<(), Refusal> {
        match self.autopilot_mode(types) {
            TypeMode::Off => Err(Refusal::NotEnabled),
            TypeMode::Suggest => Err(Refusal::SuggestOnly),
            TypeMode::Auto => Ok(()),
        }
    }

    /// Autopilot's move one slide forward, carried out only if every safety rule allows it. Checked
    /// and applied under the coordinator lock, so nothing can change Live in between.
    fn autopilot_step(&mut self, command_id: &str, expected_revision: u64, gate: &AutopilotGate, now: Instant) -> Result<(), Refusal> {
        self.autopilot_ready(command_id, expected_revision, gate, now)?;
        self.require_auto(&gate.types)?;
        let live = self.live.as_ref().unwrap();
        if matches!(live.kind.as_str(), "hymn" | "song" | "sermon") && !gate.auto.for_kind(&live.kind) {
            return Err(Refusal::NotEarned);
        }
        let next = live.index + 1;
        let Some(slide) = live.slides.get(next) else { return Err(Refusal::LastSlide) };
        if slide.get("ready").and_then(|v| v.as_bool()) == Some(false) {
            return Err(Refusal::NotReady);
        }
        self.live.as_mut().unwrap().index = next;
        self.autopilot_at = Some(now);
        self.moved_by_autopilot = true;
        self.revision += 1;
        Ok(())
    }

    /// Autopilot jumps to a verse of the passage on Live (its number was spoken): only within
    /// scripture opened from The Word.
    fn autopilot_goto(&mut self, command_id: &str, expected_revision: u64, index: usize, gate: &AutopilotGate, now: Instant) -> Result<(), Refusal> {
        self.autopilot_ready(command_id, expected_revision, gate, now)?;
        let live = self.live.as_ref().unwrap();
        if live.kind != "scripture" || self.word_context.is_none() {
            return Err(Refusal::NotInWord);
        }
        self.require_auto(&gate.types)?;
        let Some(slide) = live.slides.get(index) else { return Err(Refusal::NotFound) };
        if slide.get("ready").and_then(|v| v.as_bool()) == Some(false) {
            return Err(Refusal::NotReady);
        }
        if index == live.index {
            return Ok(());
        }
        self.live.as_mut().unwrap().index = index;
        self.cancel_transition();
        self.take += 1;
        self.autopilot_at = Some(now);
        self.moved_by_autopilot = true;
        self.revision += 1;
        Ok(())
    }

    /// Before Autopilot's Go Live (a passage opened from The Word, or the return to it), checked
    /// against the target Altar Studio's control window built for it.
    fn autopilot_go_check(&mut self, go: &AutopilotGo, target: &Target, gate: &AutopilotGate, now: Instant) -> Result<(), Refusal> {
        self.autopilot_ready(&go.command_id, go.expected_revision, gate, now)?;
        if gate.types.word != TypeMode::Auto {
            return Err(if gate.types.word == TypeMode::Off { Refusal::NotEnabled } else { Refusal::SuggestOnly });
        }
        let live = self.live.as_ref().unwrap();
        match &go.kind {
            AutopilotGoKind::Open => {
                let from_word = live.kind == "sermon" || (live.kind == "scripture" && self.word_context.is_some());
                if target.kind != "scripture" || !from_word {
                    return Err(Refusal::NotInWord);
                }
            }
            AutopilotGoKind::Return { item_id, index } => {
                let Some(ctx) = self.word_context.as_ref() else { return Err(Refusal::NotInWord) };
                if live.kind != "scripture" || ctx.item_id != *item_id || target.item_id != *item_id {
                    return Err(Refusal::NotInWord);
                }
                if target.index != *index || (*index != ctx.index && *index != ctx.index + 1) {
                    return Err(Refusal::TooFar);
                }
            }
        }
        Ok(())
    }

    /// Keep track of the Word slide scripture was opened from, as Live moves to `next`.
    fn update_word_context(&mut self, next: &Target) {
        let prev = self.live.as_ref();
        if next.kind == "scripture" {
            match prev {
                Some(p) if p.kind == "sermon" => self.word_context = Some(WordContext { item_id: p.item_id.clone(), index: p.index }),
                // Another passage read mid-reading returns to the same Word slide.
                Some(p) if p.kind == "scripture" => {}
                _ => self.word_context = None,
            }
        } else if self.word_context.as_ref().is_none_or(|c| c.item_id != next.item_id) {
            self.word_context = None;
        }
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

/// Autopilot's Go Live, carried out by Altar Studio's control window: what was asked, and the
/// Live it was decided on.
#[derive(Debug, Clone)]
pub struct AutopilotGo {
    pub command_id: String,
    pub expected_revision: u64,
    pub kind: AutopilotGoKind,
}

#[derive(Debug, Clone, PartialEq)]
pub enum AutopilotGoKind {
    /// A passage opened from The Word.
    Open,
    /// Back to the Word slide the scripture left, or the next one.
    Return { item_id: String, index: usize },
}

/// The rules Altar Studio holds Autopilot's commands to, besides the state of Live itself.
pub struct AutopilotGate {
    pub types: Types,
    /// The kinds that have earned moving Live (Phase 4): hymns, songs and The Word's slides need
    /// it; scripture opened from The Word does not.
    pub auto: autopilot_link::AutoKinds,
    /// How long Autopilot holds back after the operator acts on Live.
    pub operator_hold: Duration,
    /// The minimum gap between two of Autopilot's moves.
    pub min_gap: Duration,
}

pub fn broadcast(app: &AppHandle, st: &mut LiveState) {
    let _ = app.emit("live:frame", st.frame());
    let _ = app.emit("live:state", st.state_event());
    crate::autopilot::on_live(app, st);
}

/// The operator acted on Live: Autopilot holds back (it is told so, and its commands are refused
/// for a few seconds).
fn operator_acted(app: &AppHandle, st: &mut LiveState) {
    st.operator_at = Some(Instant::now());
    st.moved_by_autopilot = false;
    crate::autopilot::operator_acted(app);
}

/// Carry out Autopilot's step if Live is still at `expected_revision` and the rules allow it.
/// Returns Live's revision afterwards.
pub fn autopilot_step(app: &AppHandle, command_id: &str, expected_revision: u64, gate: &AutopilotGate) -> AppResult<(u64, Option<Refusal>)> {
    let coord = coordinator(app);
    let mut st = lock(&coord)?;
    match st.autopilot_step(command_id, expected_revision, gate, Instant::now()) {
        Ok(()) => {
            let rev = st.revision;
            let service = st.live.as_ref().and_then(|l| l.service_id.clone());
            broadcast(app, &mut st);
            drop(st);
            log(app, service.as_deref(), "autopilot:step", rev, "ok");
            Ok((rev, None))
        }
        Err(refusal) => Ok((st.revision, Some(refusal))),
    }
}

/// Carry out Autopilot's jump to a verse of the live passage.
pub fn autopilot_goto(app: &AppHandle, command_id: &str, expected_revision: u64, index: usize, gate: &AutopilotGate) -> AppResult<(u64, Option<Refusal>)> {
    let coord = coordinator(app);
    let mut st = lock(&coord)?;
    match st.autopilot_goto(command_id, expected_revision, index, gate, Instant::now()) {
        Ok(()) => {
            let rev = st.revision;
            let service = st.live.as_ref().and_then(|l| l.service_id.clone());
            broadcast(app, &mut st);
            drop(st);
            log(app, service.as_deref(), "autopilot:goto", rev, "ok");
            Ok((rev, None))
        }
        Err(refusal) => Ok((st.revision, Some(refusal))),
    }
}

/// Live's revision now.
pub fn live_revision(app: &AppHandle) -> u64 {
    lock(&coordinator(app)).map(|st| st.revision).unwrap_or(0)
}

/// What Autopilot needs to know about Live right now.
pub fn autopilot_live(st: &LiveState) -> LiveInfo {
    LiveInfo {
        revision: st.revision,
        item_id: st.live.as_ref().map(|l| l.item_id.clone()),
        kind: st.live.as_ref().map(|l| l.kind.clone()),
        title: st.live.as_ref().map(|l| l.title.clone()),
        index: st.live.as_ref().map(|l| l.index).unwrap_or(0),
        count: st.live.as_ref().map(|l| l.slides.len()).unwrap_or(0),
        output: match st.mode {
            OutputMode::Content => "content",
            OutputMode::Black => "black",
            OutputMode::Logo => "logo",
        }
        .into(),
        clear_text: st.clear_text,
        transition: st.transition.is_some(),
        word: st.live.as_ref().filter(|l| l.kind == "scripture").and(st.word_context.clone()),
    }
}

/// Which version of the live item's content is on screen: the text is sent again when it changes.
pub fn autopilot_item_key(st: &LiveState) -> Option<(String, i64, usize)> {
    st.live.as_ref().map(|l| (l.item_id.clone(), l.source_revision, l.slides.len()))
}

/// The live item's text, slide by slide.
pub fn autopilot_item_text(st: &LiveState) -> Option<ItemText> {
    st.live.as_ref().map(|l| ItemText {
        item_id: l.item_id.clone(),
        kind: l.kind.clone(),
        title: l.title.clone(),
        source_revision: l.source_revision,
        slides: l
            .slides
            .iter()
            .map(|s| {
                let field = |k: &str| s.get(k).and_then(|v| v.as_str()).map(str::to_string);
                let label = field("label").unwrap_or_default();
                // Scripture slides are labelled "3:16", or "3:16a" for part of a long verse.
                let verse = (l.kind == "scripture")
                    .then(|| label.split_once(':').and_then(|(_, v)| v.trim_end_matches(|c: char| c.is_ascii_alphabetic()).parse().ok()))
                    .flatten();
                SlideText { label, section: field("section"), text: field("plain").unwrap_or_default(), verse }
            })
            .collect(),
    })
}

/// Current Live, for a newly connected Autopilot.
pub fn autopilot_snapshot(app: &AppHandle) -> AppResult<(LiveInfo, Option<ItemText>)> {
    let coord = coordinator(app);
    let st = lock(&coord)?;
    Ok((autopilot_live(&st), autopilot_item_text(&st)))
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
    autopilot: Option<String>,
) -> AppResult<u64> {
    target.validate()?;
    // Autopilot's request, carried out by the control window: its own rules apply instead of
    // counting as the operator acting.
    let request = match autopilot {
        Some(id) => Some(crate::autopilot::take_request(&app, &id).ok_or_else(|| AppError::invalid("Autopilot's request has expired"))?),
        None => None,
    };
    let mut st = lock(&coord)?;
    if let Some((go, gate)) = &request {
        if let Err(refusal) = st.autopilot_go_check(go, &target, gate, Instant::now()) {
            let rev = st.revision;
            drop(st);
            crate::autopilot::request_done(&app, go, rev, Some(refusal), false);
            return Err(AppError::invalid(refusal.message()));
        }
        st.autopilot_at = Some(Instant::now());
        st.moved_by_autopilot = true;
    } else {
        if !st.accept_command(&command_id) {
            return Ok(st.revision);
        }
        operator_acted(&app, &mut st);
    }
    st.update_word_context(&target);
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
            log(&app, service.as_deref(), if request.is_some() { "autopilot:go-live:transition" } else { "go-live:transition" }, rev, "queued");
            if let Some((go, _)) = &request {
                crate::autopilot::request_done(&app, go, rev, None, false);
            }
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
            log(&app, service.as_deref(), if request.is_some() { "autopilot:go-live" } else { "go-live" }, rev, "ok");
            if let Some((go, _)) = &request {
                crate::autopilot::request_done(&app, go, rev, None, false);
            }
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
    operator_acted(&app, &mut st);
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
    operator_acted(&app, &mut st);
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
    operator_acted(&app, &mut st);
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
    operator_acted(&app, &mut st);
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
    operator_acted(&app, &mut st);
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
            st.word_context = None;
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
    operator_acted(&app, &mut st);
    st.cancel_transition();
    st.live = None;
    st.word_context = None;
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
    use serde_json::json;

    fn target(kind: &str, slides: usize, index: usize) -> Target {
        Target {
            item_id: "item".into(),
            service_id: None,
            section_id: None,
            title: "Item".into(),
            kind: kind.into(),
            source_revision: 1,
            slides: (0..slides).map(|i| json!({ "id": i, "label": format!("Slide {}", i + 1), "plain": format!("text {i}"), "ready": true })).collect(),
            index,
            slides_rev: 0,
        }
    }

    fn live(kind: &str, slides: usize, index: usize) -> LiveState {
        LiveState { live: Some(target(kind, slides, index)), revision: 5, ..LiveState::default() }
    }

    /// The Word in this mode, every kind earned (the earning itself is tested below).
    fn gate(word: TypeMode) -> AutopilotGate {
        let auto = autopilot_link::AutoKinds { hymns: true, songs: true, word: true };
        AutopilotGate { types: Types { word, songs: TypeMode::Off }, auto, operator_hold: Duration::from_secs(4), min_gap: Duration::from_secs(1) }
    }

    #[test]
    fn autopilot_moves_hymns_songs_and_word_slides_only_once_earned() {
        let now = Instant::now();
        let mut g = gate(TypeMode::Auto);
        g.types.songs = TypeMode::Auto;
        g.auto = autopilot_link::AutoKinds { hymns: true, songs: false, word: false };
        let mut hymn = live("hymn", 3, 0);
        assert_eq!(hymn.autopilot_step("a", 5, &g, now), Ok(()));
        let mut song = live("song", 3, 0);
        assert_eq!(song.autopilot_step("b", 5, &g, now), Err(Refusal::NotEarned));
        assert_eq!(song.live.as_ref().unwrap().index, 0);
        let mut word = live("sermon", 3, 0);
        assert_eq!(word.autopilot_step("c", 5, &g, now), Err(Refusal::NotEarned));
        // Scripture opened from The Word is not gated by a track record (Phase 1).
        let mut passage = live("scripture", 3, 0);
        passage.word_context = Some(WordContext { item_id: "w".into(), index: 1 });
        assert_eq!(passage.autopilot_step("d", 5, &g, now), Ok(()));
        // Earned but in Suggest mode: still not.
        g.types.songs = TypeMode::Suggest;
        let mut hymn = live("hymn", 3, 0);
        assert_eq!(hymn.autopilot_step("e", 5, &g, now), Err(Refusal::SuggestOnly));
    }

    #[test]
    fn autopilot_steps_only_from_the_revision_it_decided_on() {
        let now = Instant::now();
        let mut st = live("sermon", 3, 0);
        assert_eq!(st.autopilot_step("a", 5, &gate(TypeMode::Auto), now), Ok(()));
        assert_eq!((st.live.as_ref().unwrap().index, st.revision), (1, 6));
        // Decided before that move: Live has changed since.
        assert_eq!(st.autopilot_step("b", 5, &gate(TypeMode::Auto), now + Duration::from_secs(2)), Err(Refusal::Stale));
        // The same command delivered twice is carried out once.
        assert_eq!(st.autopilot_step("a", 6, &gate(TypeMode::Auto), now + Duration::from_secs(2)), Err(Refusal::Duplicate));
        assert_eq!(st.autopilot_step("c", 6, &gate(TypeMode::Auto), now + Duration::from_secs(2)), Ok(()));
        // Holds at the last slide: never moves on to the next schedule item.
        assert_eq!(st.autopilot_step("d", 7, &gate(TypeMode::Auto), now + Duration::from_secs(4)), Err(Refusal::LastSlide));
        assert_eq!((st.live.as_ref().unwrap().index, st.revision), (2, 7));
    }

    #[test]
    fn autopilot_respects_black_logo_clear_text_and_breakers() {
        let now = Instant::now();
        let g = gate(TypeMode::Auto);
        let mut st = live("sermon", 3, 0);
        st.mode = OutputMode::Black;
        assert_eq!(st.autopilot_step("a", 5, &g, now), Err(Refusal::Black));
        st.mode = OutputMode::Logo;
        assert_eq!(st.autopilot_step("b", 5, &g, now), Err(Refusal::Logo));
        st.mode = OutputMode::Content;
        st.clear_text = true;
        assert_eq!(st.autopilot_step("c", 5, &g, now), Err(Refusal::ClearText));
        st.clear_text = false;
        st.transition = Some(TransitionState {
            id: "t".into(),
            slide: json!({}),
            duration_ms: 1000,
            queued_title: "Next".into(),
            revision: 5,
            queued: None,
            started: None,
            held: false,
        });
        assert_eq!(st.autopilot_step("d", 5, &g, now), Err(Refusal::Transition));
        st.transition = None;
        st.live = None;
        assert_eq!(st.autopilot_step("e", 5, &g, now), Err(Refusal::NothingLive));
        assert_eq!(st.revision, 5, "nothing moved");
    }

    #[test]
    fn autopilot_acts_only_for_types_in_auto_mode() {
        let now = Instant::now();
        let mut st = live("sermon", 3, 0);
        assert_eq!(st.autopilot_step("a", 5, &gate(TypeMode::Off), now), Err(Refusal::NotEnabled));
        assert_eq!(st.autopilot_step("b", 5, &gate(TypeMode::Suggest), now), Err(Refusal::SuggestOnly));
        let mut song = live("song", 3, 0);
        assert_eq!(song.autopilot_step("c", 5, &gate(TypeMode::Auto), now), Err(Refusal::NotEnabled), "songs are off");
        let mut scripture = live("scripture", 3, 0);
        assert_eq!(scripture.autopilot_step("d", 5, &gate(TypeMode::Auto), now), Err(Refusal::NotEnabled));
    }

    #[test]
    fn the_operator_wins_and_moves_are_spaced() {
        let now = Instant::now();
        let g = gate(TypeMode::Auto);
        let mut st = live("sermon", 5, 0);
        st.operator_at = Some(now);
        assert_eq!(st.autopilot_step("a", 5, &g, now + Duration::from_secs(3)), Err(Refusal::OperatorActive));
        assert_eq!(st.autopilot_step("b", 5, &g, now + Duration::from_secs(4)), Ok(()));
        assert_eq!(st.autopilot_step("c", 6, &g, now + Duration::from_millis(4500)), Err(Refusal::TooSoon));
        assert_eq!(st.autopilot_step("d", 6, &g, now + Duration::from_secs(5)), Ok(()));
    }

    #[test]
    fn autopilot_does_not_step_onto_a_slide_that_is_not_ready() {
        let mut st = live("sermon", 3, 0);
        st.live.as_mut().unwrap().slides[1]["ready"] = json!(false);
        assert_eq!(st.autopilot_step("a", 5, &gate(TypeMode::Auto), Instant::now()), Err(Refusal::NotReady));
    }

    #[test]
    fn autopilot_reads_the_slide_text() {
        let st = live("song", 2, 1);
        let info = autopilot_live(&st);
        assert_eq!((info.kind.as_deref(), info.index, info.count, info.output.as_str()), (Some("song"), 1, 2, "content"));
        let text = autopilot_item_text(&st).unwrap();
        assert_eq!(text.slides[1], SlideText { label: "Slide 2".into(), section: None, text: "text 1".into(), verse: None });
    }

    fn passage(id: &str, verses: std::ops::RangeInclusive<u32>) -> Target {
        Target {
            item_id: id.into(),
            service_id: None,
            section_id: None,
            title: "John 3".into(),
            kind: "scripture".into(),
            source_revision: 1,
            slides: verses.map(|v| json!({ "label": format!("3:{v}"), "plain": format!("John 3:{v} — text"), "ready": true })).collect(),
            index: 0,
            slides_rev: 0,
        }
    }

    /// The operator (or Autopilot) moves Live to `t`, as live_go does.
    fn go(st: &mut LiveState, t: Target) {
        st.update_word_context(&t);
        st.live = Some(t);
        st.revision += 1;
    }

    #[test]
    fn scripture_opened_from_the_word_remembers_the_slide_it_left() {
        let mut st = live("sermon", 6, 3);
        go(&mut st, passage("john3", 16..=18));
        assert_eq!(st.word_context, Some(WordContext { item_id: "item".into(), index: 3 }));
        assert_eq!(autopilot_live(&st).word, st.word_context);
        // Another passage mid-reading keeps the same Word slide to return to.
        go(&mut st, passage("rom8", 1..=2));
        assert_eq!(st.word_context.as_ref().map(|c| c.index), Some(3));
        // Back on the Word item: kept (not shown, since no scripture is live).
        go(&mut st, target("sermon", 6, 3));
        assert!(st.word_context.is_some());
        assert_eq!(autopilot_live(&st).word, None);
        // Anything else ends it.
        go(&mut st, Target { item_id: "song".into(), ..target("song", 3, 0) });
        assert_eq!(st.word_context, None);
        // Scripture opened from anything but The Word has none.
        go(&mut st, passage("john3", 16..=18));
        assert_eq!(st.word_context, None);
    }

    #[test]
    fn scripture_slides_carry_their_verse() {
        let mut t = passage("john3", 16..=17);
        t.slides.push(json!({ "label": "3:18a", "plain": "x", "ready": true }));
        let st = LiveState { live: Some(t), ..LiveState::default() };
        let verses: Vec<_> = autopilot_item_text(&st).unwrap().slides.iter().map(|s| s.verse).collect();
        assert_eq!(verses, vec![Some(16), Some(17), Some(18)]);
    }

    #[test]
    fn autopilot_steps_verses_only_in_scripture_opened_from_the_word() {
        let now = Instant::now();
        let g = gate(TypeMode::Auto);
        let mut st = live("sermon", 6, 3);
        go(&mut st, passage("john3", 16..=18));
        let rev = st.revision;
        assert_eq!(st.autopilot_step("a", rev, &g, now), Ok(()));
        // The same passage opened outside The Word is not Autopilot's to move.
        let mut alone = LiveState::default();
        go(&mut alone, passage("john3", 16..=18));
        let rev = alone.revision;
        assert_eq!(alone.autopilot_step("b", rev, &g, now), Err(Refusal::NotEnabled));
    }

    #[test]
    fn autopilot_jumps_to_a_spoken_verse_within_the_passage() {
        let now = Instant::now();
        let g = gate(TypeMode::Auto);
        let mut st = live("sermon", 6, 3);
        go(&mut st, passage("john3", 16..=20));
        let rev = st.revision;
        assert_eq!(st.autopilot_goto("a", rev, 3, &g, now), Ok(()));
        assert_eq!(st.live.as_ref().unwrap().index, 3);
        let rev = st.revision;
        // Backwards is allowed for a spoken verse number.
        assert_eq!(st.autopilot_goto("b", rev, 1, &g, now + Duration::from_secs(2)), Ok(()));
        let rev = st.revision;
        assert_eq!(st.autopilot_goto("c", rev, 9, &g, now + Duration::from_secs(4)), Err(Refusal::NotFound));
        // Not on a Word slide itself.
        let mut word = live("sermon", 6, 3);
        let rev = word.revision;
        assert_eq!(word.autopilot_goto("d", rev, 4, &g, now), Err(Refusal::NotInWord));
    }

    fn open(id: &str, rev: u64) -> AutopilotGo {
        AutopilotGo { command_id: id.into(), expected_revision: rev, kind: AutopilotGoKind::Open }
    }

    fn back(id: &str, rev: u64, index: usize) -> AutopilotGo {
        AutopilotGo { command_id: id.into(), expected_revision: rev, kind: AutopilotGoKind::Return { item_id: "item".into(), index } }
    }

    #[test]
    fn autopilot_opens_scripture_only_from_the_word() {
        let now = Instant::now();
        let g = gate(TypeMode::Auto);
        let mut st = live("sermon", 6, 3);
        assert_eq!(st.autopilot_go_check(&open("a", 5), &passage("john3", 16..=18), &g, now), Ok(()));
        assert_eq!(st.autopilot_go_check(&open("b", 5), &target("song", 2, 0), &g, now), Err(Refusal::NotInWord), "only scripture");
        assert_eq!(st.autopilot_go_check(&open("c", 4), &passage("john3", 16..=18), &g, now), Err(Refusal::Stale));
        assert_eq!(st.autopilot_go_check(&open("d", 5), &passage("john3", 16..=18), &gate(TypeMode::Suggest), now), Err(Refusal::SuggestOnly));
        let mut song = live("song", 3, 0);
        assert_eq!(song.autopilot_go_check(&open("e", 5), &passage("john3", 16..=18), &g, now), Err(Refusal::NotInWord));
    }

    #[test]
    fn autopilot_returns_only_to_the_slide_it_left_or_the_next() {
        let now = Instant::now();
        let g = gate(TypeMode::Auto);
        let mut st = live("sermon", 6, 3);
        go(&mut st, passage("john3", 16..=18));
        let rev = st.revision;
        let word_at = |i: usize| Target { index: i, ..target("sermon", 6, 0) };
        assert_eq!(st.autopilot_go_check(&back("a", rev, 3), &word_at(3), &g, now), Ok(()));
        assert_eq!(st.autopilot_go_check(&back("b", rev, 4), &word_at(4), &g, now), Ok(()));
        assert_eq!(st.autopilot_go_check(&back("c", rev, 5), &word_at(5), &g, now), Err(Refusal::TooFar));
        assert_eq!(st.autopilot_go_check(&back("d", rev, 2), &word_at(2), &g, now), Err(Refusal::TooFar));
        // The target must be the slide that was asked for.
        assert_eq!(st.autopilot_go_check(&back("e", rev, 3), &word_at(5), &g, now), Err(Refusal::TooFar));
        // Black still wins.
        st.mode = OutputMode::Black;
        assert_eq!(st.autopilot_go_check(&back("f", rev, 3), &word_at(3), &g, now), Err(Refusal::Black));
    }

    /// A sermon target with `slides` slides, for the slides_rev tests.
    fn sermon(item: &str, slides: usize) -> Target {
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
        let t = st.pin(sermon("word", 3));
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
        st.preview = Some(st.pin(sermon("scripture", 2)));
        let third = st.state_event();
        assert!(has_slides(&third, "preview"));
        assert!(!has_slides(&third, "live"));
    }

    #[test]
    fn pin_replaces_the_slides_rev_a_client_sends() {
        let mut st = LiveState::default();
        let mut t = sermon("word", 1);
        t.slides_rev = 999;
        let a = st.pin(t.clone());
        let b = st.pin(t);
        assert_ne!(a.slides_rev, 999);
        assert_ne!(a.slides_rev, b.slides_rev);
    }

    #[test]
    fn full_state_always_carries_slides() {
        let mut st = LiveState::default();
        st.live = Some(st.pin(sermon("word", 2)));
        let _ = st.state_event();
        let full = serde_json::to_value(st.clone()).unwrap();
        assert_eq!(full["live"]["slides"].as_array().map(|a| a.len()), Some(2));
    }
}
