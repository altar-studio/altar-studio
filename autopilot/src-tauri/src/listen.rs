//! Listening in Autopilot, with the same engine as Altar Studio's Listen. It runs while Autopilot is
//! connected and on for any resource type. The text goes to Autopilot's window and to Altar
//! Studio, whose Heard list keeps working while Autopilot does the listening.
//!
//! With lyric spotting on (a setting here, off at first), the listener is also given the live
//! song's lines and reports each one it hears sung; the window's follower takes those beside the
//! transcript.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use altar_speech::{DownloadProgress, Events, InputDevice, Level, Listener, LyricHit, LyricSong, SpeechModel, SpeechStatus, Transcript};
use autopilot_link::{ListenState as WireState, ListeningStatus, ToStudio};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::record::recorder;
use crate::{App, Settings, View, update};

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
        recorder(&self.0).listening(status.state, status.model.as_deref(), status.input.as_deref());
        report(&self.0);
    }
    fn transcript(&self, t: &Transcript) {
        let _ = self.0.emit("speech:transcript", t);
        // Numbered across listening sessions, so a restart (another model or input) never reuses one.
        let utterance = t.session * 10_000 + t.utterance;
        recorder(&self.0).transcript(utterance, &t.text, t.is_final);
        self.0.state::<Arc<App>>().send(ToStudio::Transcript { utterance, text: t.text.clone(), is_final: t.is_final });
    }
    fn audio(&self, samples: &[f32]) {
        recorder(&self.0).audio(samples);
    }
    fn level(&self, level: &Level) {
        let _ = self.0.emit("speech:level", level);
        let state = self.0.state::<ListenState>();
        if state.silent.swap(level.silent, Ordering::SeqCst) != level.silent {
            report(&self.0);
        }
    }
    fn lyric(&self, hit: &LyricHit) {
        let _ = self.0.emit("speech:lyric", hit);
        recorder(&self.0).lyric(&hit.song, &hit.text);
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
    let shared = app.state::<Arc<App>>();
    let warning = shared.view.lock().ok().and_then(|v| v.model_warning.clone());
    shared.send(ToStudio::Listening(ListeningStatus {
        state: wire_state,
        model,
        input: status.input.clone(),
        message: status.message.clone().or(problem),
        silent: status.state == "listening" && state.silent.load(Ordering::SeqCst),
        recording: recorder(app).is_on(),
        warning,
    }));
}

/// The model to listen with for a choice (none or "auto": automatic, for this computer), and what
/// to tell the operator about it.
pub fn effective_model(models_dir: &std::path::Path, choice: Option<&str>) -> altar_speech::ModelAdvice {
    match choice.filter(|c| *c != "auto") {
        Some(id) => altar_speech::ModelAdvice { model: id.to_string(), warning: altar_speech::model_warning(id), hint: None },
        None => altar_speech::automatic_model(models_dir),
    }
}

/// Work out the model again (after a choice or a download) and restart listening if it changed.
async fn apply_model(app: &AppHandle, device: Option<String>) {
    let shared = app.state::<Arc<App>>();
    let choice = shared.view.lock().map(|v| v.model_choice.clone()).unwrap_or_default();
    let advice = effective_model(&shared.models_dir, Some(&choice));
    let changed = shared.view.lock().map(|v| v.model != advice.model || v.device != device).unwrap_or(true);
    update(app, |v| {
        v.model = advice.model;
        v.model_warning = advice.warning;
        v.model_hint = advice.hint;
        v.device = device;
    });
    let l = listener(app);
    if changed && l.status().state != "off" {
        let _ = tauri::async_runtime::spawn_blocking(move || l.stop_and_wait(Duration::from_secs(3))).await;
    }
    sync(app);
    report(app);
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

/// Give the listener the live song's lines while lyric spotting is on (it does the rest only if the
/// lyric model is installed), and nothing otherwise. Called on every change of the view.
pub fn sync_lyrics(app: &AppHandle, v: &View) {
    if app.try_state::<ListenState>().is_none() {
        return;
    }
    let live = v.live.as_ref().filter(|_| v.lyric_spotting && v.link == "connected");
    let song = live.filter(|l| matches!(l.kind.as_deref(), Some("song" | "hymn"))).and_then(|l| {
        let item = v.item.as_ref().filter(|i| Some(&i.item_id) == l.item_id.as_ref())?;
        let lines = item.slides.iter().flat_map(|s| s.text.lines()).map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect();
        Some(LyricSong { id: item.item_id.clone(), lines })
    });
    listener(app).set_lyrics(song);
    // The live item's text, for biasing the streaming model toward it (only where biasing is on).
    let expected = v.live.as_ref().filter(|_| v.link == "connected").and_then(|l| v.item.as_ref().filter(|i| Some(&i.item_id) == l.item_id.as_ref())).map(|item| {
        let lines: Vec<String> = item.slides.iter().flat_map(|s| s.text.lines()).map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect();
        altar_speech::expected_phrases(&lines)
    });
    listener(app).set_expected(expected.unwrap_or_default());
}

/* ---------------- Commands ---------------- */

#[tauri::command]
pub fn listen_status(app: AppHandle) -> SpeechStatus {
    listener(&app).status()
}

pub fn status(app: &AppHandle) -> SpeechStatus {
    listener(app).status()
}

#[tauri::command]
pub fn speech_models(state: State<'_, Arc<App>>) -> Vec<SpeechModel> {
    altar_speech::list_models(&state.models_dir)
}

/// The lyric-spotting model, and whether it is downloaded (with `speech_model_download`).
#[tauri::command]
pub fn lyric_model(state: State<'_, Arc<App>>) -> SpeechModel {
    altar_speech::lyric_model(&state.models_dir)
}

/// Turn lyric spotting on or off, and remember it on this computer.
#[tauri::command]
pub fn set_lyric_spotting(app: AppHandle, on: bool) -> Result<(), String> {
    let path = app.state::<Arc<App>>().settings_path.clone();
    let mut settings = Settings::load(&path);
    settings.lyric_spotting = on;
    settings.save(&path)?;
    update(&app, |v| v.lyric_spotting = on);
    Ok(())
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
    // A new download can change the automatic choice (the Accurate model on a fast computer).
    let device = app.state::<Arc<App>>().view.lock().ok().and_then(|v| v.device.clone());
    apply_model(&app, device).await;
    Ok(altar_speech::list_models(&dir))
}

/// Choose the speech model ("auto": for this computer) and audio input, and remember the model on
/// this computer. Listening restarts with them if it was running.
#[tauri::command]
pub async fn set_listen_choice(app: AppHandle, model: String, device: Option<String>) -> Result<(), String> {
    let shared = app.state::<Arc<App>>();
    if model != "auto" && !altar_speech::list_models(&shared.models_dir).iter().any(|m| m.id == model) {
        return Err(format!("Unknown speech model {model}"));
    }
    let mut settings = Settings::load(&shared.settings_path);
    settings.model = (model != "auto").then(|| model.clone());
    settings.save(&shared.settings_path)?;
    update(&app, |v| v.model_choice = model);
    apply_model(&app, device).await;
    Ok(())
}
