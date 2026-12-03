//! Altar Studio Autopilot (Phase 0: the app shell).
//!
//! Autopilot connects to Altar Studio over the Autopilot Link, listens to the service with the
//! same speech engine as Altar Studio's Listen, and sends small, specific commands back. Altar
//! Studio decides whether to carry them out. In this phase Autopilot only listens, shows what is
//! live and what it hears, forwards the text to Altar Studio's Heard list, and has a test button
//! that steps Live forward; following the speaker comes in Phase 1.
//!
//! Launched by Altar Studio (mode A), it starts hidden, reads the Link address and its one-time
//! key from standard input, and exits when standard input closes (Altar Studio has gone). Closing
//! its window only hides it.
//!
//! Started on its own (mode B, typically on the sound-desk computer), it lists the Altar Studios
//! announcing themselves on the network, pairs with one using the code it shows, and stays
//! connected to it over an encrypted channel, reconnecting whenever Altar Studio comes back.

mod link;
mod listen;
mod net;
mod record;

use std::io::BufRead;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use autopilot_link::{self as wire, Launch};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

/// Everything the window shows, sent whole on every change (it is small).
#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// "standalone" | "connecting" | "connected" | "disconnected" | "refused"
    pub link: &'static str,
    pub message: Option<String>,
    pub studio_version: Option<String>,
    pub types: wire::Types,
    pub paused: bool,
    /// The kinds Altar Studio lets Autopilot move Live itself now (Phase 4).
    pub auto: wire::AutoKinds,
    pub live: Option<wire::LiveInfo>,
    pub item: Option<wire::ItemText>,
    /// Altar Studio said the operator is acting; Autopilot holds back until then (ms since epoch).
    pub hold_until: Option<u64>,
    pub last_result: Option<CommandResult>,
    pub model: String,
    pub device: Option<String>,
    pub version: String,
    /// Network mode: paired and discovered Altar Studios. None when launched by Altar Studio.
    pub network: Option<NetworkView>,
    /// The Altar Studio connected to (or being connected to), in network mode.
    pub studio_name: Option<String>,
    /// The scriptures planned in the live Word item.
    pub planned: Option<PlannedView>,
    /// Also spot the live song's lines as they are sung (saved on this computer; off at first).
    pub lyric_spotting: bool,
    /// The speech model chosen: "auto" (for this computer) or a model's id. `model` is the one used.
    pub model_choice: String,
    /// The computer is too slow for the chosen (or the Accurate) model.
    pub model_warning: Option<String>,
    /// The computer could run the Accurate model, which is not downloaded.
    pub model_hint: Option<String>,
    /// This computer, as the model advice describes it ("Apple M2 Pro · 32 GB").
    pub machine: String,
    /// The service being recorded (Phase 3).
    pub recording: Option<record::RecordingView>,
}

/// Autopilot's settings on this computer (settings.json in its data folder).
#[derive(Serialize, serde::Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub lyric_spotting: bool,
    /// The speech model chosen; none: automatic, for this computer.
    pub model: Option<String>,
}

impl Settings {
    pub fn load(path: &std::path::Path) -> Settings {
        std::fs::read_to_string(path).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn save(&self, path: &std::path::Path) -> Result<(), String> {
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        std::fs::write(path, serde_json::to_string_pretty(self).unwrap_or_default()).map_err(|e| format!("Could not save the setting: {e}"))
    }
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct PlannedView {
    pub item_id: String,
    pub scriptures: Vec<wire::PlannedScripture>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct NetworkView {
    pub device_name: String,
    pub studios: Vec<net::StudioView>,
    pub found: Vec<net::Found>,
    /// The paired Altar Studio Autopilot stays connected to.
    pub target: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct CommandResult {
    pub id: String,
    pub accepted: bool,
    pub message: String,
    pub at: u64,
}

pub struct App {
    pub launch: Option<Launch>,
    pub models_dir: PathBuf,
    /// Autopilot's own settings on this computer (settings.json in its data folder).
    pub settings_path: PathBuf,
    pub view: Mutex<View>,
    /// Messages for Altar Studio while connected.
    pub out: Mutex<Option<tokio::sync::mpsc::UnboundedSender<wire::ToStudio>>>,
}

impl App {
    pub fn send(&self, msg: wire::ToStudio) {
        if let Some(tx) = self.out.lock().ok().and_then(|o| o.clone()) {
            let _ = tx.send(msg);
        }
    }
}

/// Change the view and tell the window (and the listener, which spots the live song's lines).
pub fn update(app: &AppHandle, f: impl FnOnce(&mut View)) {
    let state = app.state::<Arc<App>>();
    let Ok(mut v) = state.view.lock() else { return };
    f(&mut v);
    let view = v.clone();
    drop(v);
    let _ = app.emit("autopilot:view", &view);
    listen::sync_lyrics(app, &view);
    if let Some(r) = app.try_state::<Arc<record::Recorder>>() {
        r.view_changed(&view);
    }
}

pub fn show(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// Launched by Altar Studio: the first line on standard input says where to connect.
fn read_launch() -> Option<Launch> {
    if !std::env::args().any(|a| a == wire::LAUNCH_ARG) {
        return None;
    }
    let mut line = String::new();
    std::io::stdin().lock().read_line(&mut line).ok()?;
    wire::decode::<Launch>(line.trim()).ok()
}

/// Mode A: when Altar Studio goes away its end of standard input closes, and Autopilot goes too.
fn exit_with_studio(app: AppHandle) {
    std::thread::spawn(move || {
        let stdin = std::io::stdin();
        let mut lines = stdin.lock().lines();
        while let Some(Ok(_)) = lines.next() {}
        app.exit(0);
    });
}

/* ---------------- Commands from the window ---------------- */

#[tauri::command]
fn view(state: State<'_, Arc<App>>) -> View {
    state.view.lock().map(|v| v.clone()).unwrap_or_default()
}

/// Test control for Phase 0: ask Altar Studio to move Live forward one slide.
#[tauri::command]
fn step(state: State<'_, Arc<App>>) -> Result<(), String> {
    let revision = state.view.lock().ok().and_then(|v| v.live.as_ref().map(|l| l.revision)).ok_or("Nothing is live")?;
    if state.out.lock().map(|o| o.is_none()).unwrap_or(true) {
        return Err("Not connected to Altar Studio".into());
    }
    state.send(wire::ToStudio::Command { id: wire::new_key()[..16].to_string(), expected_revision: revision, command: wire::Command::Step });
    Ok(())
}

/// The follower's decision, sent to Altar Studio against the Live it was made on. Returns the
/// command's id; the answer arrives as `last_result` in the view.
#[tauri::command]
fn send_command(state: State<'_, Arc<App>>, recorder: State<'_, Arc<record::Recorder>>, command: wire::Command) -> Result<String, String> {
    let revision = state.view.lock().ok().and_then(|v| v.live.as_ref().map(|l| l.revision)).ok_or("Nothing is live")?;
    if state.out.lock().map(|o| o.is_none()).unwrap_or(true) {
        return Err("Not connected to Altar Studio".into());
    }
    let id = wire::new_key()[..16].to_string();
    recorder.command(&id, &command);
    state.send(wire::ToStudio::Command { id: id.clone(), expected_revision: revision, command });
    Ok(id)
}

/// Tell Altar Studio which line of the live item is being sung or read, for its highlight.
#[tauri::command]
fn send_following(state: State<'_, Arc<App>>, item_id: String, slide: usize, line: Option<usize>) {
    state.send(wire::ToStudio::Following { item_id, slide, line });
}

#[tauri::command]
fn hide(app: AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.hide();
    }
    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let launch = read_launch();
    let background = launch.as_ref().is_some_and(|l| l.background);
    let launched = launch.is_some();
    tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            let models_dir = match launch.as_ref().and_then(|l| l.models_dir.clone()) {
                Some(dir) => PathBuf::from(dir),
                None => app.path().app_local_data_dir()?.join("speech-models"),
            };
            let device = launch.as_ref().and_then(|l| l.device.clone());
            let settings_path = app.path().app_local_data_dir()?.join("settings.json");
            let settings = Settings::load(&settings_path);
            // The model: Autopilot's own choice, automatic (for this computer) unless one was chosen.
            // Development only: ALTAR_AUTOPILOT_DEV_MODEL picks the model for this run (not saved).
            #[cfg(debug_assertions)]
            let settings = Settings { model: std::env::var("ALTAR_AUTOPILOT_DEV_MODEL").ok().or(settings.model), ..settings };
            let choice = listen::effective_model(&models_dir, settings.model.as_deref());
            let view = View {
                link: if launched { "connecting" } else { "standalone" },
                model: choice.model,
                model_choice: settings.model.clone().unwrap_or_else(|| "auto".into()),
                model_warning: choice.warning,
                model_hint: choice.hint,
                machine: altar_speech::machine().summary.clone(),
                device,
                version: app.package_info().version.to_string(),
                lyric_spotting: settings.lyric_spotting,
                ..View::default()
            };
            app.manage(Arc::new(App { launch: launch.clone(), models_dir, settings_path, view: Mutex::new(view), out: Mutex::new(None) }));
            app.manage(listen::ListenState::default());
            app.manage(Arc::new(record::Recorder::default()));
            record::watch(handle.clone());

            if background {
                #[cfg(target_os = "macos")]
                let _ = handle.set_activation_policy(tauri::ActivationPolicy::Accessory);
            } else {
                show(&handle);
            }
            if launched {
                exit_with_studio(handle.clone());
                tauri::async_runtime::spawn(link::run(handle.clone()));
            } else {
                // Network mode: find Altar Studio, pair, and stay connected to the chosen one.
                app.manage(net::Net::load(app.path().app_local_data_dir()?.join("network")));
                net::refresh(&handle);
                net::discover(handle.clone());
                tauri::async_runtime::spawn(link::run_network(handle.clone()));
                #[cfg(debug_assertions)]
                net::dev_pair(&handle);
            }
            Ok(())
        })
        .on_window_event(move |window, event| {
            // Launched by Altar Studio, closing the window only hides it: Autopilot keeps running.
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if launched {
                    api.prevent_close();
                    hide(window.app_handle().clone());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            view,
            step,
            send_command,
            send_following,
            hide,
            listen::speech_models,
            listen::speech_devices,
            listen::speech_model_download,
            listen::set_listen_choice,
            listen::listen_status,
            listen::lyric_model,
            listen::set_lyric_spotting,
            record::recording_start,
            record::recording_stop,
            record::recordings_list,
            record::recording_read,
            record::recording_delete,
            record::recording_reveal,
            record::recording_transcribe,
            record::recording_transcribe_cancel,
            net::pair,
            net::connect_to,
            net::forget,
        ])
        .build(tauri::generate_context!())
        .expect("error while running Altar Studio Autopilot")
        .run(|app, event| {
            // A recording in progress is closed properly however Autopilot ends.
            if let tauri::RunEvent::Exit = event {
                if let Some(r) = app.try_state::<Arc<record::Recorder>>() {
                    r.stop();
                }
            }
        });
}
