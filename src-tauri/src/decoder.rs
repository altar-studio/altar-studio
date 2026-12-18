//! Supervisor for the camera decoder service (`altar-decoder`, built from ../decoder).
//!
//! The service runs as a separate process so a camera, network or codec fault can never take down
//! Live output. Studio starts it the first time a phone or network camera is needed, restarts it
//! with back-off if it exits, and talks to it over JSON lines on its stdin/stdout. It ends when
//! Studio ends: its stdin closes.
//!
//! Paired phones are kept in the app data folder (`companion.json`), never in the workspace,
//! backups or service packages: each entry holds the phone's device key.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{AppError, AppResult};

const STATE_EVENT: &str = "companion:state";
const SOURCE_EVENT: &str = "decoder:source";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairedDevice {
    id: String,
    name: String,
    #[serde(default)]
    platform: String,
    #[serde(default)]
    model: String,
    key: String,
    paired_at: i64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Store {
    studio_id: String,
    devices: Vec<PairedDevice>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Invite {
    uri: String,
    qr_svg: String,
    expires_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairRequest {
    request_id: String,
    device_id: String,
    name: String,
    platform: String,
    model: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceView {
    id: String,
    name: String,
    platform: String,
    model: String,
    paired_at: i64,
    connected: bool,
    /// Latest status the phone reported (battery, temperature, camera, resolution…).
    info: Option<Value>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompanionState {
    /// "stopped" | "starting" | "running" | "restarting" | "missing"
    service: String,
    error: Option<String>,
    lan_port: Option<u16>,
    addresses: Vec<String>,
    invite: Option<Invite>,
    requests: Vec<PairRequest>,
    devices: Vec<DeviceView>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayAnswer {
    session_id: String,
    answer: Value,
}

struct Inner {
    started: bool,
    stdin: Option<ChildStdin>,
    service: String,
    error: Option<String>,
    lan_port: Option<u16>,
    addresses: Vec<String>,
    invite: Option<Invite>,
    requests: Vec<PairRequest>,
    store: Store,
    live: HashMap<String, (bool, Option<Value>)>,
    tally: HashMap<String, String>,
    configs: HashMap<String, Value>,
    plays: HashMap<String, mpsc::SyncSender<Result<PlayAnswer, String>>>,
    sources: HashMap<String, Value>,
}

pub struct DecoderState {
    inner: Arc<Mutex<Inner>>,
}

impl Default for DecoderState {
    fn default() -> Self {
        DecoderState {
            inner: Arc::new(Mutex::new(Inner {
                started: false,
                stdin: None,
                service: "stopped".into(),
                error: None,
                lan_port: None,
                addresses: vec![],
                invite: None,
                requests: vec![],
                store: Store::default(),
                live: HashMap::new(),
                tally: HashMap::new(),
                configs: HashMap::new(),
                plays: HashMap::new(),
                sources: HashMap::new(),
            })),
        }
    }
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn store_path(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().app_local_data_dir()?.join("companion.json"))
}

fn load_store(app: &AppHandle) -> Store {
    let mut s: Store = store_path(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    if s.studio_id.is_empty() {
        s.studio_id = uuid::Uuid::new_v4().to_string();
    }
    s
}

fn save_store(app: &AppHandle, s: &Store) -> AppResult<()> {
    let p = store_path(app)?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = p.with_extension("json.tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(s)?)?;
    std::fs::rename(tmp, p)?;
    Ok(())
}

fn studio_name() -> String {
    let host = std::env::var("COMPUTERNAME").or_else(|_| std::env::var("HOSTNAME")).unwrap_or_default();
    if host.trim().is_empty() { "Altar Studio".into() } else { format!("Altar Studio on {}", host.trim()) }
}

/// The bundled sidecar sits next to the app's executable. In development, fall back to the
/// decoder crate's own build output.
fn binary_path() -> Option<PathBuf> {
    let name = format!("altar-decoder{}", std::env::consts::EXE_SUFFIX);
    let beside = std::env::current_exe().ok()?.parent()?.join(&name);
    if beside.exists() {
        return Some(beside);
    }
    if cfg!(debug_assertions) {
        let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("decoder").join("target");
        for profile in ["debug", "release"] {
            let p = root.join(profile).join(&name);
            if p.exists() {
                return Some(p);
            }
        }
    }
    None
}

fn qr_svg(uri: &str) -> String {
    match qrcode::QrCode::with_error_correction_level(uri.as_bytes(), qrcode::EcLevel::M) {
        Ok(code) => code
            .render::<qrcode::render::svg::Color>()
            .min_dimensions(256, 256)
            .quiet_zone(true)
            .dark_color(qrcode::render::svg::Color("#000000"))
            .light_color(qrcode::render::svg::Color("#ffffff"))
            .build(),
        Err(_) => String::new(),
    }
}

impl Inner {
    fn snapshot(&self) -> CompanionState {
        CompanionState {
            service: self.service.clone(),
            error: self.error.clone(),
            lan_port: self.lan_port,
            addresses: self.addresses.clone(),
            invite: self.invite.clone(),
            requests: self.requests.clone(),
            devices: self
                .store
                .devices
                .iter()
                .map(|d| {
                    let (connected, info) = self.live.get(&d.id).cloned().unwrap_or((false, None));
                    DeviceView {
                        id: d.id.clone(),
                        name: d.name.clone(),
                        platform: d.platform.clone(),
                        model: d.model.clone(),
                        paired_at: d.paired_at,
                        connected,
                        info,
                    }
                })
                .collect(),
        }
    }

    fn send(&mut self, cmd: Value) -> bool {
        let Some(stdin) = self.stdin.as_mut() else { return false };
        let ok = writeln!(stdin, "{cmd}").and_then(|_| stdin.flush()).is_ok();
        if !ok {
            self.stdin = None;
        }
        ok
    }

    fn device_list(&self) -> Value {
        json!({ "cmd": "set_devices", "devices": self.store.devices.iter().map(|d| json!({ "id": d.id, "name": d.name, "key": d.key })).collect::<Vec<_>>() })
    }
}

fn broadcast(app: &AppHandle, inner: &Inner) {
    let _ = app.emit(STATE_EVENT, inner.snapshot());
}

/// Start the service (once). Safe to call from any command.
fn ensure_started(app: &AppHandle, state: &DecoderState) {
    {
        let mut g = state.inner.lock().unwrap();
        if g.started {
            return;
        }
        g.started = true;
        g.store = load_store(app);
        g.service = "starting".into();
    }
    let app = app.clone();
    let inner = state.inner.clone();
    std::thread::Builder::new()
        .name("decoder-supervisor".into())
        .spawn(move || supervise(app, inner))
        .ok();
}

fn spawn_child(inner: &Arc<Mutex<Inner>>) -> Result<Child, String> {
    let Some(bin) = binary_path() else { return Err("The camera decoder is not installed with this build.".into()) };
    let (studio_id, name) = {
        let g = inner.lock().unwrap();
        (g.store.studio_id.clone(), studio_name())
    };
    let mut cmd = Command::new(bin);
    cmd.args(["--studio-id", &studio_id, "--studio-name", &name])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map_err(|e| format!("Could not start the camera decoder: {e}"))
}

fn supervise(app: AppHandle, inner: Arc<Mutex<Inner>>) {
    let mut backoff = Duration::from_secs(1);
    loop {
        let started = Instant::now();
        let mut child = match spawn_child(&inner) {
            Ok(c) => c,
            Err(e) => {
                let mut g = inner.lock().unwrap();
                let missing = binary_path().is_none();
                g.service = if missing { "missing".into() } else { "restarting".into() };
                g.error = Some(e);
                broadcast(&app, &g);
                if missing {
                    // Nothing to retry until the app is reinstalled; allow a later attempt.
                    g.started = false;
                    return;
                }
                drop(g);
                std::thread::sleep(backoff);
                backoff = (backoff * 2).min(Duration::from_secs(30));
                continue;
            }
        };
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        {
            let mut g = inner.lock().unwrap();
            g.stdin = child.stdin.take();
            g.error = None;
            let devices = g.device_list();
            g.send(devices);
            // Re-send tallies so phones show the right light after a restart.
            let tallies: Vec<_> = g.tally.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            for (device_id, state) in tallies {
                g.send(json!({ "cmd": "tally", "device_id": device_id, "state": state }));
            }
            let configs: Vec<_> = g.configs.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
            for (device_id, settings) in configs {
                g.send(json!({ "cmd": "configure", "device_id": device_id, "settings": settings }));
            }
        }
        if let Some(err) = stderr {
            std::thread::spawn(move || {
                for line in BufReader::new(err).lines().map_while(Result::ok) {
                    eprintln!("[decoder] {line}");
                }
            });
        }
        if let Some(out) = stdout {
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                if let Ok(ev) = serde_json::from_str::<Value>(&line) {
                    on_event(&app, &inner, ev);
                }
            }
        }
        let status = child.wait();
        eprintln!("[decoder] exited: {status:?}");
        {
            let mut g = inner.lock().unwrap();
            g.stdin = None;
            g.service = "restarting".into();
            g.invite = None;
            g.requests.clear();
            for (_, v) in g.live.iter_mut() {
                *v = (false, None);
            }
            for (_, tx) in g.plays.drain() {
                let _ = tx.try_send(Err("The camera decoder restarted".into()));
            }
            g.sources.clear();
            broadcast(&app, &g);
        }
        // Windows re-subscribe on their own when their connection drops.
        if started.elapsed() > Duration::from_secs(60) {
            backoff = Duration::from_secs(1);
        }
        std::thread::sleep(backoff);
        backoff = (backoff * 2).min(Duration::from_secs(30));
    }
}

fn s(v: &Value, k: &str) -> String {
    v.get(k).and_then(Value::as_str).unwrap_or_default().to_string()
}

fn on_event(app: &AppHandle, inner: &Arc<Mutex<Inner>>, ev: Value) {
    let mut g = inner.lock().unwrap();
    match ev.get("event").and_then(Value::as_str).unwrap_or_default() {
        "ready" => {
            g.service = "running".into();
            g.lan_port = ev.get("lan_port").and_then(Value::as_u64).map(|p| p as u16);
            g.addresses = ev.get("addresses").and_then(|a| serde_json::from_value(a.clone()).ok()).unwrap_or_default();
        }
        "pair_invite" => {
            let uri = s(&ev, "uri");
            g.invite = Some(Invite {
                qr_svg: qr_svg(&uri),
                uri,
                expires_at_ms: ev.get("expires_at_ms").and_then(Value::as_u64).unwrap_or(0),
            });
        }
        "pair_closed" => g.invite = None,
        "pair_request" => g.requests.push(PairRequest {
            request_id: s(&ev, "request_id"),
            device_id: s(&ev, "device_id"),
            name: s(&ev, "name"),
            platform: s(&ev, "platform"),
            model: s(&ev, "model"),
        }),
        "device_paired" => {
            let id = s(&ev, "device_id");
            g.requests.retain(|r| r.device_id != id);
            g.store.devices.retain(|d| d.id != id);
            g.store.devices.push(PairedDevice {
                id: id.clone(),
                name: s(&ev, "name"),
                platform: s(&ev, "platform"),
                model: s(&ev, "model"),
                key: s(&ev, "key"),
                paired_at: now_ms(),
            });
            if let Err(e) = save_store(app, &g.store) {
                eprintln!("[decoder] could not save paired phones: {e}");
            }
        }
        "phone_status" => {
            let id = s(&ev, "device_id");
            let connected = ev.get("connected").and_then(Value::as_bool).unwrap_or(false);
            let info = ev.get("info").cloned().filter(|v| !v.is_null());
            let entry = g.live.entry(id).or_insert((false, None));
            entry.0 = connected;
            if info.is_some() {
                entry.1 = info;
            } else if !connected {
                entry.1 = None;
            }
        }
        "source_status" => {
            let key = s(&ev, "key");
            g.sources.insert(key, ev.clone());
            let _ = app.emit(SOURCE_EVENT, ev);
            return;
        }
        "play_answer" => {
            let req = s(&ev, "req_id");
            if let Some(tx) = g.plays.remove(&req) {
                let res = match (ev.get("session_id").and_then(Value::as_str), ev.get("answer")) {
                    (Some(sid), Some(ans)) => Ok(PlayAnswer { session_id: sid.to_string(), answer: ans.clone() }),
                    _ => Err(ev.get("error").and_then(Value::as_str).unwrap_or("The decoder refused the stream").to_string()),
                };
                let _ = tx.try_send(res);
            }
            return;
        }
        _ => return,
    }
    broadcast(app, &g);
}

/* ---------------- commands ---------------- */

#[tauri::command(async)]
pub fn companion_state(app: AppHandle, state: State<'_, DecoderState>) -> CompanionState {
    ensure_started(&app, &state);
    state.inner.lock().unwrap().snapshot()
}

/// Source statuses the service has reported (so a window opened later knows them).
#[tauri::command(async)]
pub fn decoder_sources(state: State<'_, DecoderState>) -> Vec<Value> {
    state.inner.lock().unwrap().sources.values().cloned().collect()
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PlaySource {
    Phone { device_id: String },
    Rtsp { url: String },
}

#[tauri::command(async)]
pub async fn decoder_play(app: AppHandle, state: State<'_, DecoderState>, source: PlaySource, offer: Value) -> AppResult<PlayAnswer> {
    ensure_started(&app, &state);
    let source = match source {
        PlaySource::Phone { device_id } => json!({ "kind": "phone", "device_id": device_id }),
        PlaySource::Rtsp { url } => {
            if !url.to_ascii_lowercase().starts_with("rtsp://") {
                return Err(AppError::invalid("Enter an rtsp:// address"));
            }
            json!({ "kind": "rtsp", "url": url })
        }
    };
    let req_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = mpsc::sync_channel(1);
    let inner = state.inner.clone();
    // The service may still be starting: wait for it briefly instead of failing at once.
    let sent = tauri::async_runtime::spawn_blocking(move || {
        let deadline = Instant::now() + Duration::from_secs(8);
        loop {
            {
                let mut g = inner.lock().unwrap();
                if g.service == "missing" {
                    return Err(g.error.clone().unwrap_or_else(|| "The camera decoder is not installed".into()));
                }
                if g.service == "running" && g.stdin.is_some() {
                    g.plays.insert(req_id.clone(), tx.clone());
                    if g.send(json!({ "cmd": "play", "req_id": req_id, "source": source, "offer": offer })) {
                        return Ok(());
                    }
                    g.plays.remove(&req_id);
                }
            }
            if Instant::now() > deadline {
                return Err("The camera decoder is not running".to_string());
            }
            std::thread::sleep(Duration::from_millis(150));
        }
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))?;
    sent.map_err(AppError::invalid)?;
    tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(Duration::from_secs(10)))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))?
        .map_err(|_| AppError::invalid("The camera decoder did not answer"))?
        .map_err(AppError::invalid)
}

#[tauri::command(async)]
pub fn decoder_close(state: State<'_, DecoderState>, session_id: String) {
    state.inner.lock().unwrap().send(json!({ "cmd": "close", "session_id": session_id }));
}

#[tauri::command(async)]
pub fn companion_pair_start(app: AppHandle, state: State<'_, DecoderState>) -> CompanionState {
    ensure_started(&app, &state);
    let mut g = state.inner.lock().unwrap();
    g.send(json!({ "cmd": "pair_start", "ttl_secs": 300 }));
    g.snapshot()
}

#[tauri::command(async)]
pub fn companion_pair_cancel(state: State<'_, DecoderState>) {
    let mut g = state.inner.lock().unwrap();
    g.send(json!({ "cmd": "pair_cancel" }));
}

#[tauri::command(async)]
pub fn companion_pair_decide(app: AppHandle, state: State<'_, DecoderState>, request_id: String, approve: bool) {
    let mut g = state.inner.lock().unwrap();
    g.requests.retain(|r| r.request_id != request_id);
    g.send(json!({ "cmd": "pair_decision", "request_id": request_id, "approve": approve }));
    broadcast(&app, &g);
}

#[tauri::command(async)]
pub fn companion_rename(app: AppHandle, state: State<'_, DecoderState>, device_id: String, name: String) -> AppResult<()> {
    let name = name.trim().chars().take(80).collect::<String>();
    if name.is_empty() {
        return Err(AppError::invalid("Enter a name"));
    }
    let mut g = state.inner.lock().unwrap();
    let Some(d) = g.store.devices.iter_mut().find(|d| d.id == device_id) else { return Err(AppError::NotFound("phone".into())) };
    d.name = name;
    save_store(&app, &g.store)?;
    let list = g.device_list();
    g.send(list);
    broadcast(&app, &g);
    Ok(())
}

#[tauri::command(async)]
pub fn companion_remove(app: AppHandle, state: State<'_, DecoderState>, device_id: String) -> AppResult<()> {
    let mut g = state.inner.lock().unwrap();
    g.store.devices.retain(|d| d.id != device_id);
    g.live.remove(&device_id);
    save_store(&app, &g.store)?;
    let list = g.device_list();
    g.send(list);
    g.send(json!({ "cmd": "disconnect", "device_id": device_id }));
    broadcast(&app, &g);
    Ok(())
}

/// Tally light on the phone: "live", "preview" or "off".
#[tauri::command(async)]
pub fn companion_tally(state: State<'_, DecoderState>, device_id: String, tally: String) -> AppResult<()> {
    if !matches!(tally.as_str(), "live" | "preview" | "off") {
        return Err(AppError::invalid("tally"));
    }
    let mut g = state.inner.lock().unwrap();
    if g.tally.get(&device_id) == Some(&tally) {
        return Ok(());
    }
    g.tally.insert(device_id.clone(), tally.clone());
    g.send(json!({ "cmd": "tally", "device_id": device_id, "state": tally }));
    Ok(())
}

/// Camera settings chosen for a phone (resolution, frame rate, lens, torch…), passed to it.
#[tauri::command(async)]
pub fn companion_configure(state: State<'_, DecoderState>, device_id: String, settings: Value) {
    let mut g = state.inner.lock().unwrap();
    g.configs.insert(device_id.clone(), settings.clone());
    g.send(json!({ "cmd": "configure", "device_id": device_id, "settings": settings }));
}
