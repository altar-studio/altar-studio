//! Listen: offline speech-to-text for spoken scripture references.
//!
//! The engine (audio capture, voice detection, transcription, model downloads) is the
//! `altar-speech` crate, shared with the Autopilot app. This module puts it behind Altar Studio's
//! commands and sends its results to the control window as `speech:status`, `speech:transcript`
//! and `speech:level` events; the control window finds references in the text
//! (src/lib/spokenRefs.ts). No audio or text leaves the computer.
//!
//! Models live in the app's local data folder (per computer, not per workspace). Autopilot on the
//! same computer uses the same folder, so a model is downloaded once.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::Duration;

use altar_speech::{DownloadProgress, Events, InputDevice, Level, Listener, SpeechModel, SpeechStatus, Transcript};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{AppError, AppResult};

impl From<altar_speech::SpeechError> for AppError {
    fn from(e: altar_speech::SpeechError) -> Self {
        AppError::Invalid(e.0)
    }
}

#[derive(Default)]
pub struct SpeechState {
    listener: OnceLock<Arc<Listener>>,
    cancel_download: AtomicBool,
}

/// Sends a session's results to the windows.
struct WindowEvents(AppHandle);

impl Events for WindowEvents {
    fn status(&self, status: &SpeechStatus) {
        let _ = self.0.emit("speech:status", status);
    }
    fn transcript(&self, transcript: &Transcript) {
        let _ = self.0.emit("speech:transcript", transcript);
    }
    fn level(&self, level: &Level) {
        let _ = self.0.emit("speech:level", level);
    }
}

fn listener(app: &AppHandle) -> Arc<Listener> {
    app.state::<SpeechState>().listener.get_or_init(|| Listener::new(Arc::new(WindowEvents(app.clone())))).clone()
}

pub fn models_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_local_data_dir()?.join("speech-models");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

#[tauri::command]
pub fn speech_models(app: AppHandle) -> AppResult<Vec<SpeechModel>> {
    Ok(altar_speech::list_models(&models_dir(&app)?))
}

#[tauri::command]
pub async fn speech_model_download(app: AppHandle, id: String) -> AppResult<Vec<SpeechModel>> {
    let dir = models_dir(&app)?;
    let worker = app.clone();
    let folder = dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = worker.state::<SpeechState>();
        altar_speech::download_model(&folder, &id, &state.cancel_download, |p: DownloadProgress| {
            let _ = worker.emit("speech:download", p);
        })
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))??;
    Ok(altar_speech::list_models(&dir))
}

#[tauri::command]
pub fn speech_model_cancel(state: State<'_, SpeechState>) {
    state.cancel_download.store(true, Ordering::SeqCst);
}

/// Install a model from the release archive the operator downloaded elsewhere (offline machines).
#[tauri::command]
pub async fn speech_model_install(app: AppHandle, path: String) -> AppResult<Vec<SpeechModel>> {
    let dir = models_dir(&app)?;
    let folder = dir.clone();
    tauri::async_runtime::spawn_blocking(move || altar_speech::install_model(&folder, Path::new(&path)))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))??;
    Ok(altar_speech::list_models(&dir))
}

#[tauri::command]
pub fn speech_model_remove(app: AppHandle, id: String) -> AppResult<Vec<SpeechModel>> {
    if listener(&app).is_using(&id) {
        return Err(AppError::invalid("Stop listening before removing this model"));
    }
    let dir = models_dir(&app)?;
    altar_speech::remove_model(&dir, &id)?;
    Ok(altar_speech::list_models(&dir))
}

/// Open the system's microphone privacy settings, from the silent-input warning.
#[tauri::command]
pub fn speech_open_privacy(app: AppHandle) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let url = if cfg!(target_os = "macos") {
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone"
    } else if cfg!(windows) {
        "ms-settings:privacy-microphone"
    } else {
        return Err(AppError::invalid("Check the microphone in your system's sound settings"));
    };
    app.opener().open_url(url, None::<&str>).map_err(|e| AppError::invalid(format!("Could not open the privacy settings: {e}")))
}

#[tauri::command]
pub fn speech_devices() -> AppResult<Vec<InputDevice>> {
    Ok(altar_speech::input_devices()?)
}

#[tauri::command]
pub fn speech_status(app: AppHandle) -> SpeechStatus {
    listener(&app).status()
}

/// Start listening with an installed model and an input device (`None`: the system default).
/// Replaces any session already running. Refused while Autopilot is on: it does the listening.
#[tauri::command]
pub fn speech_start(app: AppHandle, model: String, device: Option<String>) -> AppResult<SpeechStatus> {
    if crate::autopilot::is_listening(&app) {
        return Err(AppError::invalid("Autopilot is listening. Turn Autopilot off to use Listen."));
    }
    Ok(listener(&app).start(&models_dir(&app)?, &model, device)?)
}

#[tauri::command]
pub fn speech_stop(app: AppHandle) -> AppResult<()> {
    listener(&app).stop();
    Ok(())
}

/// Stop listening and wait (up to `timeout`) until the audio input is released, so the Autopilot
/// app can open it. Returns false if the session was still finishing when the time ran out.
pub fn stop_and_wait(app: &AppHandle, timeout: Duration) -> bool {
    listener(app).stop_and_wait(timeout)
}
