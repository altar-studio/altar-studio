//! Autopilot, Altar Studio's side (Phase 0: the Autopilot Link and the app's lifecycle).
//!
//! Autopilot is a separate app that listens to the service and follows it. Altar Studio stays the
//! single source of truth for Live: it runs the Link server, tells Autopilot what is live and what
//! the live item says, and carries out Autopilot's commands only when its own safety rules allow
//! them (coordinator::autopilot_step).
//!
//! Mode A (the default): Altar Studio launches Autopilot on this computer in the background when the
//! operator turns it on for any resource type. The server listens on the loopback address only, and
//! the one-time key, address and speech-model folder go to Autopilot on its standard input.
//! Standard input stays open, so Autopilot exits when Altar Studio goes away.
//!
//! Mode B (autopilot_net.rs): Autopilot runs on another computer on the network, paired once with a
//! code and encrypted on every connection. The messages are the same; only how the apps find and
//! trust each other differs.
//!
//! Only one Autopilot is connected at a time, and only one app listens: Altar Studio stops its own
//! Listen (and releases the microphone) while Autopilot is on, in both modes.

use std::io::Write;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command as Process, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use autopilot_link::secure::Channel;
use std::collections::HashMap;

use autopilot_link::{self as link, Auth, Command, ListeningStatus, Passage, PlannedScripture, Refusal, ToAutopilot, ToStudio, TypeMode, Types};
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;

use crate::coordinator::{self, AutopilotGate, AutopilotGo, AutopilotGoKind, LiveState};
use crate::error::{AppError, AppResult};

/// How long Autopilot holds back after the operator acts on Live.
const OPERATOR_HOLD: Duration = Duration::from_secs(4);
/// The minimum gap between two of Autopilot's moves.
const MIN_GAP: Duration = Duration::from_millis(1500);
/// Where the operator gets Autopilot when it is not installed.
const DOWNLOAD_URL: &str = "https://github.com/altar-studio/altar-studio/releases";
/// The Autopilot executable, and its app bundle on macOS.
const BIN: &str = "altar-autopilot";
const APP_NAME: &str = "Altar Studio Autopilot";

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    /// Off for every resource type.
    #[default]
    Off,
    /// Launched, not connected yet.
    Starting,
    /// Network mode: on, waiting for Autopilot on another computer to connect.
    Waiting,
    Connected,
    /// On, but the connection dropped; Autopilot reconnects by itself.
    Disconnected,
    /// The Autopilot app ended unexpectedly. The operator is in manual control.
    Stopped,
    /// Not installed on this computer.
    NotInstalled,
    /// Could not be started.
    Error,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    /// The computer Autopilot runs on.
    pub host: String,
    pub version: String,
    /// On this computer (mode A).
    pub local: bool,
    /// The paired computer's id (mode B).
    pub device_id: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AutopilotStatus {
    pub phase: Phase,
    pub types: Types,
    pub paused: bool,
    pub message: Option<String>,
    pub peer: Option<Peer>,
    pub listening: Option<ListeningStatus>,
    pub download_url: &'static str,
    /// How Autopilot's suggestions went in this service (Suggest mode's score).
    pub stats: Option<crate::autopilot_log::Stats>,
    /// The track record per kind, and the kinds Autopilot may move Live itself now (Phase 4).
    pub track: crate::autopilot_track::TrackStatus,
    pub auto: link::AutoKinds,
    /// Autopilot runs on another computer (mode B).
    pub remote: bool,
    /// Network mode's server, pairing and paired computers, while `remote`.
    pub network: Option<crate::autopilot_net::NetworkStatus>,
}

struct ChildProc {
    id: u64,
    key: String,
    child: Arc<Mutex<Child>>,
    /// Kept open: Autopilot exits when it closes.
    stdin: Option<ChildStdin>,
    /// Set when Altar Studio ends it on purpose, so the exit is not reported as a crash.
    stopping: Arc<AtomicBool>,
}

struct Conn {
    id: u64,
    tx: mpsc::UnboundedSender<ToAutopilot>,
    peer: Peer,
    listening: Option<ListeningStatus>,
}

#[derive(Default)]
pub struct Inner {
    pub types: Types,
    paused: bool,
    pub phase: Phase,
    pub message: Option<String>,
    /// Autopilot runs on another computer (mode B).
    pub remote: bool,
    pub net: crate::autopilot_net::NetState,
    /// The speech model and input Altar Studio's Listen uses, offered to Autopilot at launch.
    model: Option<String>,
    device: Option<String>,
    local_port: Option<u16>,
    child: Option<ChildProc>,
    next_id: u64,
    conn: Option<Conn>,
    /// What Autopilot has been told, so only changes are sent.
    sent_live: Option<link::LiveInfo>,
    sent_item: Option<(String, i64, usize)>,
    /// Scriptures and returns Autopilot asked for, waiting for the control window to carry them
    /// out (it lays out the slides), by request id.
    pending: HashMap<String, Pending>,
    /// The scriptures planned in the live Word item, as the control window reported them.
    planned: Option<(String, Vec<PlannedScripture>)>,
    /// Passages opened while a Word item was live, by Word item: opening one again counts as
    /// planned (an unfinished reading resumed).
    opened: HashMap<String, Vec<Passage>>,
    /// Suggestions, commands and what the operator did, for the service on Live.
    pub log: Option<crate::autopilot_log::DecisionLog>,
    /// Whether each kind has earned moving Live itself (Phase 4).
    pub track: crate::autopilot_track::Track,
}

impl Inner {
    pub fn status(&self) -> AutopilotStatus {
        AutopilotStatus {
            phase: self.phase,
            types: self.types,
            paused: self.paused,
            message: self.message.clone(),
            peer: self.conn.as_ref().map(|c| c.peer.clone()),
            listening: self.conn.as_ref().and_then(|c| c.listening.clone()),
            download_url: DOWNLOAD_URL,
            stats: self.log.as_ref().map(|l| l.stats.clone()),
            track: self.track.status(),
            auto: self.auto_kinds(),
            remote: self.remote,
            network: self.net.status(self.remote, self.connected_device()),
        }
    }

    /// The kinds Autopilot may move Live itself now.
    pub fn auto_kinds(&self) -> link::AutoKinds {
        self.track.auto_kinds(&self.types)
    }

    fn settings_message(&self) -> ToAutopilot {
        ToAutopilot::Settings { types: self.types, paused: self.paused, auto: self.auto_kinds() }
    }

    /// Outcomes from the decision log: into the track record; Autopilot is told when a kind earns
    /// (or loses) moving Live.
    fn track_outcomes(&mut self, outcomes: Vec<crate::autopilot_log::Outcome>) -> bool {
        let mut changed = false;
        for o in outcomes {
            if let Some(kind) = crate::autopilot_track::Kind::of(&o.kind) {
                if self.track.add(kind, o.right) {
                    dev_log(&format!("{kind:?}: {} moving Live", if self.track.record(kind).may_move() { "earned" } else { "no longer" }));
                    changed = true;
                }
            }
        }
        if changed {
            let m = self.settings_message();
            self.send(m);
        }
        changed
    }

    /// The paired computer connected now, in network mode.
    pub fn connected_device(&self) -> Option<&str> {
        self.conn.as_ref().and_then(|c| c.peer.device_id.as_deref())
    }

    fn send(&self, msg: ToAutopilot) {
        if let Some(c) = &self.conn {
            let _ = c.tx.send(msg);
        }
    }

    /// End the connection. A `Bye` goes first, so Autopilot knows it was on purpose.
    pub fn disconnect(&mut self, reason: &str) {
        if let Some(c) = self.conn.take() {
            let _ = c.tx.send(ToAutopilot::Bye { reason: reason.into() });
        }
        self.sent_live = None;
        self.sent_item = None;
    }

    /// End the Autopilot app: closing its standard input tells it to quit; it is killed if it has
    /// not gone a few seconds later.
    pub fn end_child(&mut self) {
        let Some(mut p) = self.child.take() else { return };
        p.stopping.store(true, Ordering::SeqCst);
        drop(p.stdin.take());
        let child = p.child.clone();
        thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(3);
            while Instant::now() < deadline {
                if child.lock().map(|mut c| !matches!(c.try_wait(), Ok(None))).unwrap_or(true) {
                    return;
                }
                thread::sleep(Duration::from_millis(100));
            }
            if let Ok(mut c) = child.lock() {
                let _ = c.kill();
                let _ = c.wait();
            }
        });
    }
}

/// How long the control window has to carry out a request before Autopilot is told it could not.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(6);

/// A scripture or return waiting for the control window.
struct Pending {
    command_id: String,
    expected_revision: u64,
    /// The Word item it was asked from.
    word_item: Option<String>,
    request: Request,
}

/// What the control window is asked to do (event `autopilot:request`).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase", rename_all_fields = "camelCase", tag = "kind")]
pub enum Request {
    /// Lay out the passage and send it Live (or to Preview when `live` is false), starting at
    /// `from_verse` when set.
    Open { request_id: String, passage: Passage, from_verse: Option<u32>, live: bool },
    /// Send this slide of an item Live (a return to The Word) or to Preview when `live` is false
    /// (a suggestion).
    Slide { request_id: String, item_id: String, index: usize, live: bool },
}

impl Request {
    fn live(&self) -> bool {
        match self {
            Request::Open { live, .. } | Request::Slide { live, .. } => *live,
        }
    }
}

#[derive(Default)]
pub struct AutopilotState {
    pub inner: Mutex<Inner>,
}

pub fn inner(app: &AppHandle) -> Option<MutexGuard<'_, Inner>> {
    let state: &AutopilotState = app.try_state::<AutopilotState>()?.inner();
    state.inner.lock().ok()
}

pub fn emit_status(app: &AppHandle, inner: &Inner) {
    let _ = app.emit("autopilot:status", inner.status());
}

/* ---------------- Called by the coordinator ---------------- */

/// Live changed: tell a connected Autopilot what matters to it. Called with the coordinator lock
/// held, so updates reach Autopilot in the order they happened.
pub fn on_live(app: &AppHandle, st: &LiveState) {
    let Some(mut s) = inner(app) else { return };
    record(app, &mut s, st);
    if s.conn.is_none() {
        return;
    }
    let key = coordinator::autopilot_item_key(st);
    if key.is_some() && key != s.sent_item {
        if let Some(text) = coordinator::autopilot_item_text(st) {
            s.send(ToAutopilot::ItemText(text));
        }
    }
    s.sent_item = key;
    let info = coordinator::autopilot_live(st);
    if s.sent_live.as_ref() != Some(&info) {
        s.send(ToAutopilot::Live(info.clone()));
        s.sent_live = Some(info);
    }
}

/// The decision log for the service on Live: where Live is, and who moved it.
fn record(app: &AppHandle, s: &mut Inner, st: &LiveState) {
    if !s.types.any_on() {
        return;
    }
    let service = st.live.as_ref().and_then(|l| l.service_id.clone());
    // A log starts with the first item of a service on Live.
    if service.is_none() && s.log.is_none() {
        return;
    }
    if s.log.as_ref().is_none_or(|l| service.is_some() && l.service_id != service) {
        let dir = app.path().app_local_data_dir().ok().map(|d| d.join("autopilot").join("logs"));
        s.log = Some(crate::autopilot_log::DecisionLog::new(service, dir));
    }
    let followed = match st.live.as_ref().map(|l| l.kind.as_str()) {
        Some("scripture") => st.word_context.is_some() && s.types.word != TypeMode::Off,
        Some(kind) => s.types.for_kind(kind) != TypeMode::Off,
        None => false,
    };
    let before = s.log.as_ref().map(|l| l.stats.clone());
    let outcomes = match s.log.as_mut() {
        Some(log) => {
            let index = st.live.as_ref().map(|l| l.index).unwrap_or(0);
            let kind = st.live.as_ref().map(|l| l.kind.as_str()).unwrap_or("");
            log.live_at(st.live.as_ref().map(|l| l.item_id.as_str()), kind, index, st.moved_by_autopilot, followed, Instant::now())
        }
        None => Vec::new(),
    };
    let earned_changed = s.track_outcomes(outcomes);
    if earned_changed || s.log.as_ref().map(|l| l.stats.clone()) != before {
        emit_status(app, s);
    }
}

/// The operator acted on Live. Autopilot is told to hold back; the coordinator also refuses its
/// commands for the same time.
pub fn operator_acted(app: &AppHandle) {
    if let Some(s) = inner(app) {
        s.send(ToAutopilot::OperatorActivity { hold_ms: OPERATOR_HOLD.as_millis() as u64 });
    }
}

/// Autopilot is on and running (or starting), so it does the listening and Altar Studio's Listen
/// stays off. When it stopped, is not installed or could not start, Listen is free again.
pub fn is_listening(app: &AppHandle) -> bool {
    inner(app).is_some_and(|s| s.types.any_on() && matches!(s.phase, Phase::Starting | Phase::Waiting | Phase::Connected | Phase::Disconnected))
}

/// Development only: `ALTAR_AUTOPILOT_DEV=word:auto,songs:suggest` switches Autopilot on a few
/// seconds after launch, so the Link can be tried from a terminal without the control window.
/// `network` first moves Autopilot to another computer, and `pair` then opens pairing (the code is
/// printed).
#[cfg(debug_assertions)]
pub fn dev_autostart(app: &AppHandle) {
    let Ok(spec) = std::env::var("ALTAR_AUTOPILOT_DEV") else { return };
    let mut types = Types::default();
    for part in spec.split(',') {
        let (name, mode) = part.split_once(':').unwrap_or((part, "auto"));
        let mode = match mode.trim() {
            "suggest" => link::TypeMode::Suggest,
            "off" => link::TypeMode::Off,
            _ => link::TypeMode::Auto,
        };
        match name.trim() {
            "word" => types.word = mode,
            "songs" => types.songs = mode,
            _ => {}
        }
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let has = |token: &str| spec.split(',').any(|p| p.trim() == token);
        // `earned`: every kind may move Live in Auto, as if earned (saved in this build's data folder).
        if has("earned") {
            if let Some(mut s) = inner(&app) {
                for kind in crate::autopilot_track::Kind::ALL {
                    s.track.allow(kind, true);
                }
            }
        }
        if has("network") {
            if let Err(e) = crate::autopilot_net::autopilot_network(app.clone(), true).await {
                dev_log(&format!("network mode failed: {e}"));
            }
        }
        dev_log(&format!("switching on from ALTAR_AUTOPILOT_DEV: {types:?}"));
        let _ = autopilot_set(app.clone(), types, None, None).await;
        if has("pair") {
            let _ = crate::autopilot_net::autopilot_pair_start(app.clone());
        }
        // `show` in the list also brings Autopilot's window up once it has connected.
        if spec.split(',').any(|p| p.trim() == "show") {
            for _ in 0..100 {
                tokio::time::sleep(Duration::from_millis(200)).await;
                if let Some(s) = inner(&app).filter(|s| s.conn.is_some()) {
                    s.send(ToAutopilot::Show);
                    break;
                }
            }
        }
    });
}

/// Development builds print the Link's progress to the terminal running `tauri dev`.
pub fn dev_log(_message: &str) {
    #[cfg(debug_assertions)]
    eprintln!("[autopilot] {_message}");
}

/// Altar Studio is closing: end Autopilot with it (on this computer), or let it wait for Altar
/// Studio to come back (on another computer).
pub fn shutdown(app: &AppHandle) {
    if let Some(mut s) = inner(app) {
        s.disconnect("Altar Studio closed");
        s.end_child();
        s.net.stop();
    }
}

/* ---------------- Commands ---------------- */

#[tauri::command]
pub fn autopilot_status(state: State<'_, AutopilotState>) -> AppResult<AutopilotStatus> {
    Ok(lock(&state)?.status())
}

fn lock(state: &AutopilotState) -> AppResult<MutexGuard<'_, Inner>> {
    state.inner.lock().map_err(|_| AppError::invalid("Autopilot lock poisoned"))
}

/// Switch Autopilot on or off per resource type. Turning the first type on launches Autopilot;
/// turning the last one off ends it. `model` and `device` are Listen's choices, offered to
/// Autopilot as its starting point.
#[tauri::command]
pub async fn autopilot_set(app: AppHandle, types: Types, model: Option<String>, device: Option<String>) -> AppResult<AutopilotStatus> {
    let (launch, release_mic) = {
        let state = app.state::<AutopilotState>();
        let mut s = lock(&state)?;
        let was_on = s.types.any_on();
        s.types = types;
        s.model = model.or(s.model.take());
        s.device = device.or(s.device.take());
        if s.remote {
            // Network mode: Autopilot connects from another computer; the connection stays while
            // every type is off, and Autopilot stops listening then.
            if types.any_on() {
                s.phase = if s.conn.is_some() { Phase::Connected } else { Phase::Waiting };
            } else {
                s.phase = Phase::Off;
                s.paused = false;
            }
            s.message = None;
            let m = s.settings_message();
            s.send(m);
            (false, types.any_on() && !was_on)
        } else if !types.any_on() {
            s.disconnect("Autopilot was turned off");
            s.end_child();
            s.phase = Phase::Off;
            s.message = None;
            s.paused = false;
            (false, false)
        } else if s.conn.is_some() || s.child.is_some() {
            let m = s.settings_message();
            s.send(m);
            (false, false)
        } else {
            (true, false)
        }
    };
    if launch {
        start(&app).await;
    }
    if release_mic {
        // One listener per service: Listen stops while Autopilot on the other computer listens.
        let worker = app.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || crate::speech::stop_and_wait(&worker, Duration::from_secs(3))).await;
    }
    let state = app.state::<AutopilotState>();
    let s = lock(&state)?;
    emit_status(&app, &s);
    Ok(s.status())
}

/// Pause or resume Autopilot. While paused it keeps listening but Altar Studio refuses its commands.
#[tauri::command]
pub fn autopilot_pause(app: AppHandle, state: State<'_, AutopilotState>, paused: bool) -> AppResult<AutopilotStatus> {
    let mut s = lock(&state)?;
    s.paused = paused && s.types.any_on();
    let m = s.settings_message();
    s.send(m);
    emit_status(&app, &s);
    Ok(s.status())
}

/// Load the track record (at startup).
pub fn load_track(app: &AppHandle) {
    let path = app.path().app_local_data_dir().ok().map(|d| d.join("autopilot").join("track.json"));
    if let Some(mut s) = inner(app) {
        s.track = crate::autopilot_track::Track::load(path);
    }
}

/// Let a kind (hymns, songs, word) move Live in Auto without a track record, or take that back.
#[tauri::command]
pub fn autopilot_allow(app: AppHandle, state: State<'_, AutopilotState>, kind: crate::autopilot_track::Kind, allowed: bool) -> AppResult<AutopilotStatus> {
    let mut s = lock(&state)?;
    s.track.allow(kind, allowed);
    let m = s.settings_message();
    s.send(m);
    emit_status(&app, &s);
    Ok(s.status())
}

/// Start a kind's track record again: it suggests until it earns Auto anew.
#[tauri::command]
pub fn autopilot_track_reset(app: AppHandle, state: State<'_, AutopilotState>, kind: crate::autopilot_track::Kind) -> AppResult<AutopilotStatus> {
    let mut s = lock(&state)?;
    s.track.reset(kind);
    let m = s.settings_message();
    s.send(m);
    emit_status(&app, &s);
    Ok(s.status())
}

/// Bring Autopilot's window to the front.
#[tauri::command]
pub fn autopilot_show(state: State<'_, AutopilotState>) -> AppResult<()> {
    let s = lock(&state)?;
    if s.conn.is_none() {
        return Err(AppError::invalid("Autopilot is not connected yet"));
    }
    s.send(ToAutopilot::Show);
    Ok(())
}

/// Start Autopilot again after it stopped (or could not start).
#[tauri::command]
pub async fn autopilot_restart(app: AppHandle) -> AppResult<AutopilotStatus> {
    let on = {
        let state = app.state::<AutopilotState>();
        let mut s = lock(&state)?;
        if s.remote {
            // On another computer: it reconnects by itself.
            false
        } else {
            s.disconnect("Restarting Autopilot");
            s.end_child();
            s.types.any_on()
        }
    };
    if on {
        start(&app).await;
    }
    let state = app.state::<AutopilotState>();
    let s = lock(&state)?;
    emit_status(&app, &s);
    Ok(s.status())
}

/* ---------------- Launch (mode A) ---------------- */

fn set_phase(app: &AppHandle, phase: Phase, message: Option<String>) {
    dev_log(&format!("{phase:?} {}", message.as_deref().unwrap_or("")));
    if let Some(mut s) = inner(app) {
        s.phase = phase;
        s.message = message;
        emit_status(app, &s);
    }
}

/// Launch Autopilot on this computer: stop Listen, start the loopback server, then the app.
pub async fn start(app: &AppHandle) {
    let Some(exe) = find_autopilot() else {
        set_phase(app, Phase::NotInstalled, Some(format!("{APP_NAME} is not installed on this computer")));
        return;
    };
    set_phase(app, Phase::Starting, None);
    // One listener per service: release the microphone before Autopilot opens it.
    let worker = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || crate::speech::stop_and_wait(&worker, Duration::from_secs(3))).await;
    if let Err(e) = launch(app, &exe).await {
        set_phase(app, Phase::Error, Some(e.to_string()));
    }
}

async fn launch(app: &AppHandle, exe: &std::path::Path) -> AppResult<()> {
    let port = local_server(app).await?;
    let models_dir = crate::speech::models_dir(app).ok().map(|d| d.to_string_lossy().into_owned());

    let state = app.state::<AutopilotState>();
    let mut s = lock(&state)?;
    if !s.types.any_on() {
        // Turned off while the microphone was being released.
        s.phase = Phase::Off;
        return Ok(());
    }
    if s.child.is_some() || s.remote {
        return Ok(()); // started meanwhile, or moved to another computer
    }
    let key = link::new_key();
    let mut child = Process::new(exe)
        .arg(link::LAUNCH_ARG)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(if cfg!(debug_assertions) { Stdio::inherit() } else { Stdio::null() })
        .spawn()
        .map_err(|e| AppError::invalid(format!("Could not start {APP_NAME}: {e}")))?;
    let launch = link::Launch {
        url: format!("ws://127.0.0.1:{port}"),
        key: key.clone(),
        models_dir,
        model: s.model.clone(),
        device: s.device.clone(),
        background: true,
    };
    let mut stdin = child.stdin.take();
    if let Some(input) = stdin.as_mut() {
        writeln!(input, "{}", link::encode(&launch)).and_then(|_| input.flush()).map_err(|e| AppError::invalid(format!("Could not start {APP_NAME}: {e}")))?;
    }
    s.next_id += 1;
    let id = s.next_id;
    let child = Arc::new(Mutex::new(child));
    let stopping = Arc::new(AtomicBool::new(false));
    s.child = Some(ChildProc { id, key, child: child.clone(), stdin, stopping: stopping.clone() });
    drop(s);
    dev_log(&format!("launched {} on port {port}", exe.display()));
    watch_child(app.clone(), id, child, stopping);
    Ok(())
}

/// Report it when the Autopilot app ends without being asked to.
fn watch_child(app: AppHandle, id: u64, child: Arc<Mutex<Child>>, stopping: Arc<AtomicBool>) {
    thread::spawn(move || {
        let exit = loop {
            thread::sleep(Duration::from_millis(250));
            match child.lock().map(|mut c| c.try_wait()) {
                Ok(Ok(Some(status))) => break Some(status),
                Ok(Ok(None)) => continue,
                _ => break None,
            }
        };
        if stopping.load(Ordering::SeqCst) {
            return;
        }
        let Some(mut s) = inner(&app) else { return };
        if s.child.as_ref().map(|c| c.id) != Some(id) {
            return;
        }
        dev_log(&format!("the app ended by itself: {exit:?}"));
        s.child = None;
        s.disconnect("Autopilot stopped");
        s.phase = Phase::Stopped;
        s.message = Some(match exit {
            Some(status) if status.success() => "Autopilot closed".into(),
            Some(status) => format!("Autopilot stopped unexpectedly ({status})"),
            None => "Autopilot stopped unexpectedly".into(),
        });
        emit_status(&app, &s);
    });
}

/// Where the Autopilot app is installed, if it is.
fn find_autopilot() -> Option<PathBuf> {
    let exe = |dir: PathBuf| dir.join(if cfg!(windows) { format!("{BIN}.exe") } else { BIN.to_string() });
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(p) = std::env::var_os("ALTAR_AUTOPILOT_PATH") {
        candidates.push(PathBuf::from(p));
    }
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(|d| d.to_path_buf())) {
        candidates.push(exe(dir.clone()));
        if cfg!(target_os = "macos") {
            // Altar Studio.app/Contents/MacOS → the folder Altar Studio.app is in.
            if let Some(apps) = dir.ancestors().nth(3) {
                candidates.push(exe(apps.join(format!("{APP_NAME}.app/Contents/MacOS"))));
            }
        }
    }
    if cfg!(target_os = "macos") {
        candidates.push(exe(PathBuf::from(format!("/Applications/{APP_NAME}.app/Contents/MacOS"))));
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(exe(PathBuf::from(home).join(format!("Applications/{APP_NAME}.app/Contents/MacOS"))));
        }
    }
    if cfg!(windows) {
        for var in ["LOCALAPPDATA", "ProgramFiles"] {
            if let Some(base) = std::env::var_os(var) {
                candidates.push(exe(PathBuf::from(base).join(APP_NAME)));
            }
        }
    }
    if cfg!(target_os = "linux") {
        candidates.push(exe(PathBuf::from("/usr/bin")));
        candidates.push(exe(PathBuf::from("/usr/local/bin")));
    }
    // Development: the Autopilot app built next to this one in the repository.
    if cfg!(debug_assertions) {
        let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../autopilot/src-tauri/target/debug");
        candidates.push(exe(repo));
    }
    candidates.into_iter().find(|p| p.is_file())
}

/* ---------------- The Link server ---------------- */

/// The loopback server for mode A, started the first time Autopilot is turned on.
async fn local_server(app: &AppHandle) -> AppResult<u16> {
    if let Some(port) = inner(app).and_then(|s| s.local_port) {
        return Ok(port);
    }
    let listener = TcpListener::bind("127.0.0.1:0").await.map_err(|e| AppError::invalid(format!("Could not open the Autopilot Link: {e}")))?;
    let port = listener.local_addr().map_err(|e| AppError::invalid(e.to_string()))?.port();
    if let Some(mut s) = inner(app) {
        s.local_port = Some(port);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let Ok((stream, addr)) = listener.accept().await else { continue };
            tauri::async_runtime::spawn(serve(app.clone(), stream, addr, false));
        }
    });
    Ok(port)
}

fn ws_config() -> WebSocketConfig {
    WebSocketConfig::default().max_message_size(Some(link::MAX_MESSAGE_BYTES)).max_frame_size(Some(link::MAX_MESSAGE_BYTES))
}

pub type Sink = futures_util::stream::SplitSink<WebSocketStream<TcpStream>, Message>;
pub type Source = futures_util::stream::SplitStream<WebSocketStream<TcpStream>>;

/// Plain text on this computer; encrypted binary messages over the network.
struct Codec(Option<Channel>);

impl Codec {
    fn wrap(&mut self, msg: &ToAutopilot) -> Option<Message> {
        let text = link::encode(msg);
        match &mut self.0 {
            None => Some(Message::text(text)),
            Some(channel) => channel.seal(&text).ok().map(Message::binary),
        }
    }

    /// The text of an incoming message: `Ok(None)` for messages to ignore, `Err` when an encrypted
    /// connection receives something it cannot decrypt (it cannot continue after that).
    fn unwrap(&mut self, msg: Message) -> Result<Option<String>, ()> {
        match (&mut self.0, msg) {
            (None, Message::Text(t)) => Ok(Some(t.to_string())),
            (Some(channel), Message::Binary(b)) => channel.open(&b).map(Some).map_err(|_| ()),
            _ => Ok(None),
        }
    }
}

/// One connection, from the first message to the end. `network`: accepted on the network (mode
/// B), where only paired computers on an encrypted channel get in; otherwise on the loopback
/// address (mode A), where only the app Altar Studio launched, with its key, does.
pub async fn serve(app: AppHandle, stream: TcpStream, addr: SocketAddr, network: bool) {
    let _ = stream.set_nodelay(true);
    let Ok(ws) = tokio_tungstenite::accept_async_with_config(stream, Some(ws_config())).await else { return };
    let (mut sink, mut source) = ws.split();
    let refuse = |reason: String| ToAutopilot::Refused { reason };

    // The first message: a Hello (mode A), or pairing or an encrypted connection (mode B), soon.
    let first = match tokio::time::timeout(Duration::from_millis(link::HELLO_TIMEOUT_MS), source.next()).await {
        Ok(Some(Ok(Message::Text(t)))) => match link::decode::<ToStudio>(t.as_str()) {
            Ok(m) => m,
            Err(_) => return,
        },
        _ => return,
    };
    let mut codec = Codec(None);
    let mut secure_device = None;
    let hello = match first {
        ToStudio::Hello(h) if !network => h,
        ToStudio::Pair { device_id, device_name, spake } if network => {
            crate::autopilot_net::pair(&app, &mut sink, &mut source, device_id, device_name, spake).await;
            return;
        }
        ToStudio::Secure { device_id } if network => match crate::autopilot_net::secure(&app, &device_id, &mut sink, &mut source).await {
            Some((channel, hello)) => {
                codec = Codec(Some(channel));
                secure_device = Some(device_id);
                hello
            }
            None => {
                dev_log(&format!("refused {addr}: not paired or the handshake failed"));
                return;
            }
        },
        _ => {
            let _ = sink.send(Message::text(link::encode(&refuse("This Autopilot is not allowed to connect".into())))).await;
            return;
        }
    };
    if hello.protocol != link::PROTOCOL {
        let ours = app.package_info().version.to_string();
        let msg = refuse(format!("Autopilot {} does not work with Altar Studio {ours}. Install the Autopilot version made for this Altar Studio.", hello.version));
        if let Some(m) = codec.wrap(&msg) {
            let _ = sink.send(m).await;
        }
        return;
    }

    let (tx, mut rx) = mpsc::unbounded_channel::<ToAutopilot>();
    let admitted = admit(&app, &hello, addr, &tx, network, secure_device.as_deref());
    let id = match admitted {
        Ok(id) => id,
        Err(reason) => {
            dev_log(&format!("refused {addr}: {reason}"));
            if let Some(m) = codec.wrap(&refuse(reason)) {
                let _ = sink.send(m).await;
            }
            return;
        }
    };
    dev_log(&format!("connected: {} {} on {}", hello.app, hello.version, hello.host));
    drop(tx);
    // Then what is live now, in order with later changes (both go through the coordinator lock).
    push_snapshot(&app);

    let mut heartbeat = tokio::time::interval(Duration::from_millis(link::HEARTBEAT_MS));
    let mut last_seen = Instant::now();
    let ended = loop {
        tokio::select! {
            incoming = source.next() => {
                let msg = match incoming {
                    Some(Ok(Message::Close(_))) | None => break "Autopilot disconnected",
                    Some(Ok(m)) => m,
                    Some(Err(_)) => break "The Autopilot Link failed",
                };
                last_seen = Instant::now();
                let text = match codec.unwrap(msg) {
                    Ok(Some(t)) => t,
                    Ok(None) => continue,
                    Err(()) => break "A message from Autopilot could not be decrypted",
                };
                match link::decode::<ToStudio>(&text) {
                    Ok(msg) => handle(&app, id, msg),
                    Err(_) => continue,
                }
            }
            outgoing = rx.recv() => {
                let Some(msg) = outgoing else { let _ = sink.close().await; break "Autopilot disconnected" };
                let last = matches!(msg, ToAutopilot::Bye { .. });
                let Some(frame) = codec.wrap(&msg) else { break "A message to Autopilot could not be encrypted" };
                if sink.send(frame).await.is_err() {
                    break "The Autopilot Link failed";
                }
                if last {
                    let _ = sink.close().await;
                    break "Autopilot disconnected";
                }
            }
            _ = heartbeat.tick() => {
                if last_seen.elapsed() > Duration::from_millis(link::TIMEOUT_MS) {
                    break "Autopilot stopped responding";
                }
                reply(&app, id, ToAutopilot::Ping { at: link::now_ms() });
            }
        }
    };

    dev_log(&format!("connection ended: {ended}"));
    disconnected(&app, id, ended);
}

/// The connection ended. If it was the current one, the operator sees Autopilot as disconnected.
fn disconnected(app: &AppHandle, id: u64, why: &str) {
    let Some(mut s) = inner(app) else { return };
    if !s.conn.as_ref().is_some_and(|c| c.id == id) {
        return;
    }
    s.conn = None;
    s.sent_live = None;
    s.sent_item = None;
    if s.types.any_on() && s.phase == Phase::Connected {
        s.phase = Phase::Disconnected;
        s.message = Some(why.into());
    }
    emit_status(app, &s);
}

/// Accept or refuse a Hello. On success the connection is registered and welcomed.
fn admit(
    app: &AppHandle,
    hello: &link::Hello,
    addr: SocketAddr,
    tx: &mpsc::UnboundedSender<ToAutopilot>,
    network: bool,
    secure_device: Option<&str>,
) -> Result<u64, String> {
    let mut s = inner(app).ok_or_else(|| "Altar Studio is closing".to_string())?;
    let allowed = match &hello.auth {
        Auth::Key { key } => !network && !s.remote && addr.ip().is_loopback() && s.child.as_ref().is_some_and(|c| link::same_key(&c.key, key)),
        Auth::Paired { device_id } => network && s.remote && secure_device == Some(device_id.as_str()),
    };
    if !allowed {
        return Err("This Autopilot is not allowed to connect".into());
    }
    if s.conn.is_some() {
        // The same paired computer coming back (its old connection has not timed out yet after a
        // Wi-Fi dropout) replaces itself; anyone else waits.
        if network && s.connected_device().is_some() && s.connected_device() == secure_device {
            s.disconnect("Replaced by a new connection from the same computer");
        } else {
            return Err("Another Autopilot is already connected".into());
        }
    }
    s.next_id += 1;
    let id = s.next_id;
    let peer = Peer { host: hello.host.clone(), version: hello.version.clone(), local: !network, device_id: secure_device.map(str::to_string) };
    s.conn = Some(Conn { id, tx: tx.clone(), peer, listening: None });
    s.sent_live = None;
    s.sent_item = None;
    s.phase = if s.types.any_on() { Phase::Connected } else { Phase::Off };
    s.message = None;
    let (types, paused, auto) = (s.types, s.paused, s.auto_kinds());
    let _ = tx.send(ToAutopilot::Welcome { studio_version: app.package_info().version.to_string(), protocol: link::PROTOCOL, types, paused, auto });
    emit_status(app, &s);
    // Development only: `demo` in ALTAR_AUTOPILOT_DEV has the control window put the sample sermon
    // Live (see src/state/autopilotBridge.ts), for trying Autopilot without clicking.
    #[cfg(debug_assertions)]
    if let Some(demo) = std::env::var("ALTAR_AUTOPILOT_DEV").ok().and_then(|v| v.split(',').map(|p| p.trim().to_string()).find(|p| p == "demo" || p == "demo2" || p == "demo3")) {
        // A few seconds later, so the control window has loaded and is listening.
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(4)).await;
            let _ = app.emit("autopilot:dev-demo", demo);
        });
    }
    Ok(id)
}

/* ---------------- Scriptures and returns (carried out by the control window) ---------------- */

/// Hand a scripture, return or suggestion to the control window. Decides Live or Preview first:
/// Live only in Auto mode, and for a passage only when it is planned in the Word item or was
/// opened earlier while that Word item was live; everything else goes to Preview.
fn request(app: &AppHandle, command_id: String, expected_revision: u64, command: Command, types: Types) -> Result<(), Refusal> {
    let (live, _) = coordinator::autopilot_snapshot(app).map_err(|_| Refusal::Unavailable)?;
    // Suggestions for a song follow the songs' switch; everything else is The Word's.
    let song = matches!(command, Command::Suggest { ref item_id, .. } if live.item_id.as_deref() == Some(item_id.as_str()) && matches!(live.kind.as_deref(), Some("song" | "hymn")));
    let mode = if song { types.songs } else { types.word };
    if mode == TypeMode::Off {
        return Err(Refusal::NotEnabled);
    }
    let auto = mode == TypeMode::Auto;
    // The Word item this is asked from: the live Word item, or the one a live passage came from.
    let word_item = match (live.kind.as_deref(), &live.word) {
        (Some("sermon"), _) => live.item_id.clone(),
        (Some("scripture"), Some(ctx)) => Some(ctx.item_id.clone()),
        _ => None,
    };
    let request_id = uuid::Uuid::new_v4().to_string();
    let mut s = inner(app).ok_or(Refusal::Unavailable)?;
    let request = match command {
        Command::OpenScripture { passage, from_verse, live: want_live } => {
            let Some(word) = word_item.as_deref() else { return Err(Refusal::NotInWord) };
            let planned = s.planned.as_ref().filter(|(item, _)| item == word).is_some_and(|(_, list)| list.iter().any(|p| p.passage.overlaps(&passage)));
            let opened_before = s.opened.get(word).is_some_and(|list| list.iter().any(|p| p.overlaps(&passage)));
            let live = want_live && auto && (planned || opened_before);
            Request::Open { request_id: request_id.clone(), passage, from_verse, live }
        }
        Command::ReturnToWord { item_id, index } => {
            let Some(ctx) = live.word.as_ref() else { return Err(Refusal::NotInWord) };
            if ctx.item_id != item_id {
                return Err(Refusal::NotInWord);
            }
            if index != ctx.index && index != ctx.index + 1 {
                return Err(Refusal::TooFar);
            }
            // In Suggest mode the return is a suggestion in Preview.
            Request::Slide { request_id: request_id.clone(), item_id, index, live: auto }
        }
        Command::Suggest { item_id, index } => {
            let of_live = live.item_id.as_deref() == Some(item_id.as_str()) && live.kind.as_deref() != Some("scripture");
            if !of_live && word_item.as_deref() != Some(item_id.as_str()) {
                return Err(Refusal::NotEnabled);
            }
            if of_live && (index == live.index || index >= live.count) {
                return Err(Refusal::NotFound);
            }
            // The kind it is suggested in: the live item's (a Word slide suggested during a passage
            // is part of the passage's following, not The Word's own slides).
            let kind = if of_live { live.kind.clone().unwrap_or_default() } else { "scripture".to_string() };
            let outcomes = s.log.as_mut().map(|log| log.suggested(&item_id, index, &kind)).unwrap_or_default();
            if s.track_outcomes(outcomes) {
                emit_status(app, &s);
            }
            Request::Slide { request_id: request_id.clone(), item_id, index, live: false }
        }
        Command::Step | Command::Goto { .. } => return Err(Refusal::Unavailable),
    };
    let _ = app.emit("autopilot:request", &request);
    s.pending.insert(request_id.clone(), Pending { command_id, expected_revision, word_item, request });
    drop(s);
    // Answer Autopilot even if the control window never does.
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(REQUEST_TIMEOUT).await;
        let expired = inner(&app).and_then(|mut s| s.pending.remove(&request_id));
        if let Some(p) = expired {
            dev_log(&format!("request {request_id} timed out"));
            answer(&app, &p.command_id, coordinator::live_revision(&app), Some(Refusal::Unavailable), false);
        }
    });
    Ok(())
}

fn answer(app: &AppHandle, command_id: &str, revision: u64, refusal: Option<Refusal>, previewed: bool) {
    if let Some(mut s) = inner(app) {
        if let Some(log) = s.log.as_mut() {
            log.command(if previewed { "request (in Preview)" } else { "request" }, refusal.map(|r| r.message()));
        }
        s.send(ToAutopilot::Result { id: command_id.to_string(), accepted: refusal.is_none(), refusal, revision, previewed });
    }
}

/// The control window is about to send Autopilot's passage or Word slide Live: the request, and
/// the rules the coordinator checks it against. None if it expired or was not a Live request.
pub fn take_request(app: &AppHandle, request_id: &str) -> Option<(AutopilotGo, AutopilotGate)> {
    let mut s = inner(app)?;
    if !s.pending.get(request_id).is_some_and(|p| p.request.live()) {
        return None;
    }
    let p = s.pending.remove(request_id)?;
    let kind = match &p.request {
        Request::Open { passage, .. } => {
            // Remember it, so reopening it later (an unfinished reading) counts as planned.
            if let Some(word) = &p.word_item {
                s.opened.entry(word.clone()).or_default().push(passage.clone());
            }
            AutopilotGoKind::Open
        }
        Request::Slide { item_id, index, .. } => AutopilotGoKind::Return { item_id: item_id.clone(), index: *index },
    };
    let gate = AutopilotGate { types: s.types, auto: s.auto_kinds(), operator_hold: OPERATOR_HOLD, min_gap: MIN_GAP };
    Some((AutopilotGo { command_id: p.command_id, expected_revision: p.expected_revision, kind }, gate))
}

/// Tell Autopilot how its Live request went (called by the coordinator).
pub fn request_done(app: &AppHandle, go: &AutopilotGo, revision: u64, refusal: Option<Refusal>, previewed: bool) {
    dev_log(&format!("request {}: {}", go.command_id, refusal.map(|r| r.message()).unwrap_or("carried out")));
    answer(app, &go.command_id, revision, refusal, previewed);
}

/// The control window finished a request without sending it Live: it put it in Preview, or could
/// not do it (no Bible, verses not in it, the Word item no longer in the service).
#[tauri::command]
pub fn autopilot_request_done(app: AppHandle, request_id: String, previewed: bool, refusal: Option<Refusal>) {
    let Some(p) = inner(&app).and_then(|mut s| s.pending.remove(&request_id)) else { return };
    let refusal = if previewed { None } else { refusal.or(Some(Refusal::Unavailable)) };
    dev_log(&format!("request {request_id}: {}", if previewed { "in Preview" } else { "not done" }));
    answer(&app, &p.command_id, coordinator::live_revision(&app), refusal, previewed);
}

/// The scriptures planned in the live Word item, from the control window (it reads the document
/// with the Bible in use).
#[tauri::command]
pub fn autopilot_planned(app: AppHandle, item_id: String, scriptures: Vec<PlannedScripture>) {
    let Some(mut s) = inner(&app) else { return };
    s.send(ToAutopilot::Planned { item_id: item_id.clone(), scriptures: scriptures.clone() });
    s.planned = Some((item_id, scriptures));
}

/// Send the live item's text and Live state to a newly connected Autopilot.
fn push_snapshot(app: &AppHandle) {
    {
        let coord = app.state::<coordinator::Coordinator>();
        let Ok(st) = coord.state.lock() else { return };
        on_live(app, &st);
    }
    if let Some(s) = inner(app) {
        if let Some((item_id, scriptures)) = s.planned.clone() {
            s.send(ToAutopilot::Planned { item_id, scriptures });
        }
    }
}

fn handle(app: &AppHandle, id: u64, msg: ToStudio) {
    match msg {
        ToStudio::Command { id: command_id, expected_revision, command } => {
            let (types, paused, auto) = match inner(app) {
                Some(s) => (s.types, s.paused, s.auto_kinds()),
                None => return,
            };
            let gate = AutopilotGate { types, auto, operator_hold: OPERATOR_HOLD, min_gap: MIN_GAP };
            let (revision, refusal) = if paused {
                (coordinator::live_revision(app), Some(Refusal::Paused))
            } else {
                match command {
                    Command::Step => match coordinator::autopilot_step(app, &command_id, expected_revision, &gate).unwrap_or((0, Some(Refusal::Stale))) {
                        // Not earned for this kind yet: the next slide goes to Preview instead.
                        (_, Some(Refusal::NotEarned)) => {
                            let (live, _) = match coordinator::autopilot_snapshot(app) {
                                Ok(x) => x,
                                Err(_) => return,
                            };
                            let Some(item_id) = live.item_id.clone() else { return };
                            let suggest = Command::Suggest { item_id, index: live.index + 1 };
                            dev_log(&format!("command {command_id}: step not earned, suggesting"));
                            if let Err(refusal) = request(app, command_id.clone(), expected_revision, suggest, types) {
                                reply(app, id, ToAutopilot::Result { id: command_id, accepted: false, refusal: Some(refusal), revision: coordinator::live_revision(app), previewed: false });
                            }
                            return;
                        }
                        other => other,
                    },
                    Command::Goto { index } => coordinator::autopilot_goto(app, &command_id, expected_revision, index, &gate).unwrap_or((0, Some(Refusal::Stale))),
                    // Laid out and carried out by the control window; answered when it has.
                    other => {
                        dev_log(&format!("command {command_id}: {other:?}"));
                        if let Err(refusal) = request(app, command_id.clone(), expected_revision, other, types) {
                            reply(app, id, ToAutopilot::Result { id: command_id, accepted: false, refusal: Some(refusal), revision: coordinator::live_revision(app), previewed: false });
                        }
                        return;
                    }
                }
            };
            dev_log(&format!("command {command_id} at revision {expected_revision}: {}", refusal.map(|r| r.message()).unwrap_or("carried out")));
            if let Some(mut s) = inner(app) {
                if let Some(log) = s.log.as_mut() {
                    log.command(&format!("{command:?}"), refusal.map(|r| r.message()));
                }
            }
            reply(app, id, ToAutopilot::Result { id: command_id, accepted: refusal.is_none(), refusal, revision, previewed: false });
        }
        ToStudio::Transcript { utterance, text, is_final } => {
            let _ = app.emit("autopilot:transcript", serde_json::json!({ "utterance": utterance, "text": text, "final": is_final }));
        }
        ToStudio::Listening(listening) => {
            if let Some(mut s) = inner(app) {
                if let Some(c) = s.conn.as_mut().filter(|c| c.id == id) {
                    c.listening = Some(listening);
                    emit_status(app, &s);
                }
            }
        }
        ToStudio::Following { item_id, slide, line } => {
            let _ = app.emit("autopilot:following", serde_json::json!({ "itemId": item_id, "slide": slide, "line": line }));
        }
        ToStudio::Ping { at } => reply(app, id, ToAutopilot::Pong { at }),
        ToStudio::Pong { .. } | ToStudio::Hello(_) | ToStudio::Pair { .. } | ToStudio::PairConfirm { .. } | ToStudio::Secure { .. } => {}
    }
}

fn reply(app: &AppHandle, id: u64, msg: ToAutopilot) {
    if let Some(s) = inner(app) {
        if let Some(c) = s.conn.as_ref().filter(|c| c.id == id) {
            let _ = c.tx.send(msg);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn requests_reach_the_control_window_in_its_field_names() {
        let open = Request::Open { request_id: "r".into(), passage: Passage { book: "1CO".into(), chapter: 13, verses: vec![(4, 7)] }, from_verse: Some(6), live: true };
        assert_eq!(serde_json::to_string(&open).unwrap(), r#"{"kind":"open","requestId":"r","passage":{"book":"1CO","chapter":13,"verses":[[4,7]]},"fromVerse":6,"live":true}"#);
        let slide = Request::Slide { request_id: "r".into(), item_id: "w".into(), index: 1, live: false };
        assert_eq!(serde_json::to_string(&slide).unwrap(), r#"{"kind":"slide","requestId":"r","itemId":"w","index":1,"live":false}"#);
    }
}
