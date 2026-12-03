//! Listening in Autopilot, with the same engine as Altar Studio's Listen. It runs while Autopilot is
//! connected and on for any resource type. The text goes to Autopilot's window and to Altar
//! Studio, whose Heard list keeps working while Autopilot does the listening.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use altar_speech::{DownloadProgress, Events, InputDevice, Level, Listener, SpeechModel, SpeechStatus, Transcript};
use autopilot_link::{ListenState as WireState, ListeningStatus, ToStudio};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{App, update};

#[derive(Default)]
pub struct ListenState {
    listener: OnceLock<Arc<Listener>>,
    cancel_download: AtomicBool,
    /// The input has been silent for a while (reported to Altar Studio when it changes).
    silent: AtomicBool,
    /// Why listening could not start (a missing model), until it starts.
    problem: Mutex<Option<String>>,
}

struct LinkEvents(AppHandle);

impl Events for LinkEvents {
    fn status(&self, status: &SpeechStatus) {
        let _ = self.0.emit("speech:status", status);
        report(&self.0);
    }
    fn transcript(&self, t: &Transcript) {
        let _ = self.0.emit("speech:transcript", t);
        // Numbered across listening sessions, so a restart (another model or input) never reuses one.
        let utterance = t.session * 10_000 + t.utterance;
        self.0.state::<Arc<App>>().send(ToStudio::Transcript { utterance, text: t.text.clone(), is_final: t.is_final });
    }
    fn level(&self, level: &Level) {
        let _ = self.0.emit("speech:level", level);
        let state = self.0.state::<ListenState>();
        if state.silent.swap(level.silent, Ordering::SeqCst) != level.silent {
            report(&self.0);
        }
    }
}

fn listener(app: &AppHandle) -> Arc<Listener> {
    app.state::<ListenState>().listener.get_or_init(|| Listener::new(Arc::new(LinkEvents(app.clone())))).clone()
}

/// Tell Altar Studio how listening is going (its status pill shows it).
pub fn report(app: &AppHandle) {
    let state = app.state::<ListenState>();
    let status = listener(app).status();
    let problem = state.problem.lock().ok().and_then(|p| p.clone());
    let wire_state = match status.state {
        "loading" => WireState::Loading,
        "listening" => WireState::Listening,
        "error" => WireState::Error,
        _ if problem.is_some() => WireState::Error,
        _ => WireState::Off,
    };
    let model = status.model.as_deref().and_then(altar_speech::model_name).map(str::to_string);
    app.state::<Arc<App>>().send(ToStudio::Listening(ListeningStatus {
        state: wire_state,
        model,
        input: status.input.clone(),
        message: status.message.clone().or(problem),
        silent: status.state == "listening" && state.silent.load(Ordering::SeqCst),
    }));
}

/// Listen exactly while Autopilot is connected and on for some resource type.
pub fn sync(app: &AppHandle) {
    let shared = app.state::<Arc<App>>();
    let connected = shared.out.lock().map(|o| o.is_some()).unwrap_or(false);
    let (wanted, model, device) = match shared.view.lock() {
        Ok(v) => (connected && v.types.any_on(), v.model.clone(), v.device.clone()),
        Err(_) => return,
    };
    let l = listener(app);
    let running = matches!(l.status().state, "loading" | "listening");
    if wanted && !running {
        let state = app.state::<ListenState>();
        let problem = l.start(&shared.models_dir, &model, device).err().map(|e| e.0);
        if let Ok(mut p) = state.problem.lock() {
            *p = problem.clone();
        }
        update(app, |v| match problem {
            Some(p) => v.message = Some(format!("Not listening: {p}")),
            None if v.link == "connected" => v.message = None,
            None => {}
        });
        report(app);
    } else if !wanted && running {
        l.stop();
    }
}

/* ---------------- Commands ---------------- */

#[tauri::command]
pub fn listen_status(app: AppHandle) -> SpeechStatus {
    listener(&app).status()
}

#[tauri::command]
pub fn speech_models(state: State<'_, Arc<App>>) -> Vec<SpeechModel> {
    altar_speech::list_models(&state.models_dir)
}

#[tauri::command]
pub fn speech_devices() -> Result<Vec<InputDevice>, String> {
    altar_speech::input_devices().map_err(|e| e.0)
}

#[tauri::command]
pub async fn speech_model_download(app: AppHandle, id: String) -> Result<Vec<SpeechModel>, String> {
    let dir = app.state::<Arc<App>>().models_dir.clone();
    let worker = app.clone();
    let folder = dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = worker.state::<ListenState>();
        altar_speech::download_model(&folder, &id, &state.cancel_download, |p: DownloadProgress| {
            let _ = worker.emit("speech:download", p);
        })
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.0)?;
    sync(&app);
    Ok(altar_speech::list_models(&dir))
}

/// Choose the speech model and audio input. Listening restarts with them if it was running.
#[tauri::command]
pub async fn set_listen_choice(app: AppHandle, model: String, device: Option<String>) -> Result<(), String> {
    if !altar_speech::list_models(&app.state::<Arc<App>>().models_dir).iter().any(|m| m.id == model) {
        return Err(format!("Unknown speech model {model}"));
    }
    update(&app, |v| {
        v.model = model;
        v.device = device;
    });
    let l = listener(&app);
    if l.status().state != "off" {
        let _ = tauri::async_runtime::spawn_blocking(move || l.stop_and_wait(Duration::from_secs(3))).await;
    }
    sync(&app);
    Ok(())
}
