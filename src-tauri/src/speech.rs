//! Offline speech-to-text for spoken scripture references (sherpa-onnx).
//!
//! While listening is on, audio from one input device (a microphone, or the sound desk's feed) is
//! mixed to mono, resampled to 16 kHz, split into utterances by Silero VAD and transcribed by an
//! offline model on this computer. The control window receives `speech:transcript` events and
//! finds references in them (src/lib/spokenRefs.ts). No audio or text leaves the computer.
//!
//! Models come from the sherpa-onnx release page, downloaded once or installed from the same
//! archive file, into the app's local data folder (they are per computer, not per workspace). The
//! VAD model is small and ships inside the app.

use std::fs;
use std::io::{self, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use serde::Serialize;
use sherpa_onnx::{LinearResampler, OfflineRecognizer, OfflineRecognizerConfig, VadModelConfig, VoiceActivityDetector};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{AppError, AppResult};

const SAMPLE_RATE: i32 = 16_000;
/// Silero VAD reads 512-sample windows at 16 kHz.
const VAD_WINDOW: usize = 512;
const SILERO_VAD: &[u8] = include_bytes!("../resources/silero_vad.onnx");
const RELEASE_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models";

/* ---------------- Model catalog ---------------- */

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Engine {
    Moonshine,
    NemoTransducer,
}

impl Engine {
    fn files(self) -> &'static [&'static str] {
        match self {
            Engine::Moonshine => &["encoder_model.ort", "decoder_model_merged.ort", "tokens.txt"],
            Engine::NemoTransducer => &["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"],
        }
    }
}

struct CatalogModel {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    /// The folder inside the release archive (`<folder>.tar.bz2`), kept as the folder name here.
    folder: &'static str,
    download_mb: u32,
    engine: Engine,
}

const CATALOG: &[CatalogModel] = &[
    CatalogModel {
        id: "moonshine-base-en",
        name: "Standard · English",
        description: "Moonshine Base. Good accuracy and fast on most computers.",
        folder: "sherpa-onnx-moonshine-base-en-quantized-2026-02-27",
        download_mb: 106,
        engine: Engine::Moonshine,
    },
    CatalogModel {
        id: "parakeet-tdt-0.6b-v2-en",
        name: "Accurate · English",
        description: "NVIDIA Parakeet TDT 0.6B. Best with accents and fast speech; needs a recent computer.",
        folder: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
        download_mb: 460,
        engine: Engine::NemoTransducer,
    },
    CatalogModel {
        id: "moonshine-tiny-en",
        name: "Light · English",
        description: "Moonshine Tiny. For older computers; makes more mistakes.",
        folder: "sherpa-onnx-moonshine-tiny-en-quantized-2026-02-27",
        download_mb: 28,
        engine: Engine::Moonshine,
    },
];

fn catalog_model(id: &str) -> AppResult<&'static CatalogModel> {
    CATALOG.iter().find(|m| m.id == id).ok_or_else(|| AppError::NotFound(format!("speech model {id}")))
}

fn archive_url(m: &CatalogModel) -> String {
    format!("{RELEASE_URL}/{}.tar.bz2", m.folder)
}

fn models_dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_local_data_dir()?.join("speech-models");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

fn is_installed(dir: &Path, m: &CatalogModel) -> bool {
    m.engine.files().iter().all(|f| dir.join(m.folder).join(f).is_file())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpeechModel {
    id: &'static str,
    name: &'static str,
    description: &'static str,
    download_mb: u32,
    installed: bool,
    /// The release archive, for installing on a computer without internet.
    url: String,
}

fn list_models(app: &AppHandle) -> AppResult<Vec<SpeechModel>> {
    let dir = models_dir(app)?;
    Ok(CATALOG
        .iter()
        .map(|m| SpeechModel {
            id: m.id,
            name: m.name,
            description: m.description,
            download_mb: m.download_mb,
            installed: is_installed(&dir, m),
            url: archive_url(m),
        })
        .collect())
}

#[tauri::command]
pub fn speech_models(app: AppHandle) -> AppResult<Vec<SpeechModel>> {
    list_models(&app)
}

/* ---------------- Install, download, remove ---------------- */

/// Copy the model's files out of a release archive. Only `<folder>/<known file>` entries are read,
/// so nothing else in the archive can land on disk.
fn extract_model(archive: &Path, dir: &Path, m: &CatalogModel) -> AppResult<()> {
    let staging = dir.join(format!(".{}.partial", m.folder));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;
    let result = (|| -> AppResult<()> {
        let mut tar = tar::Archive::new(bzip2::read::BzDecoder::new(BufReader::new(fs::File::open(archive)?)));
        let wanted = m.engine.files();
        let mut found = 0;
        for entry in tar.entries()? {
            let mut entry = entry?;
            let path = entry.path()?.into_owned();
            let parts: Vec<_> = path.components().collect();
            let [Component::Normal(top), Component::Normal(name)] = parts.as_slice() else { continue };
            if *top != m.folder {
                return Err(AppError::invalid(format!("This archive is not the {} speech model", m.name)));
            }
            let name = name.to_string_lossy();
            let needed = wanted.contains(&name.as_ref());
            if !needed && name != "LICENSE" {
                continue;
            }
            io::copy(&mut entry, &mut fs::File::create(staging.join(name.as_ref()))?)?;
            found += needed as usize;
        }
        if found < wanted.len() {
            return Err(AppError::invalid("The speech model archive is incomplete"));
        }
        let dest = dir.join(m.folder);
        let _ = fs::remove_dir_all(&dest);
        fs::rename(&staging, &dest)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&staging);
    }
    result
}

/// Which catalog model a release archive holds, from its top-level folder.
fn archive_model(archive: &Path) -> AppResult<&'static CatalogModel> {
    let mut tar = tar::Archive::new(bzip2::read::BzDecoder::new(BufReader::new(fs::File::open(archive)?)));
    let not_model = || AppError::invalid("This file is not a supported speech model archive (.tar.bz2)");
    let first = tar.entries().map_err(|_| not_model())?.next().ok_or_else(not_model)?.map_err(|_| not_model())?;
    let path = first.path().map_err(|_| not_model())?.into_owned();
    let top = path.components().next().ok_or_else(not_model)?;
    CATALOG.iter().find(|m| top.as_os_str() == m.folder).ok_or_else(not_model)
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    id: &'static str,
    received: u64,
    total: u64,
}

fn download(app: &AppHandle, m: &'static CatalogModel) -> AppResult<()> {
    let state = app.state::<SpeechState>();
    state.cancel_download.store(false, Ordering::SeqCst);
    let dir = models_dir(app)?;
    let part = dir.join(format!("{}.tar.bz2.part", m.folder));
    let url = archive_url(m);
    let result = (|| -> AppResult<()> {
        let resp = ureq::get(&url)
            .call()
            .map_err(|e| AppError::invalid(format!("Could not download the speech model: {e}")))?;
        let total = resp.header("Content-Length").and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut reader = resp.into_reader();
        let mut out = io::BufWriter::new(fs::File::create(&part)?);
        let mut buf = vec![0u8; 256 * 1024];
        let (mut received, mut last) = (0u64, Instant::now());
        loop {
            if state.cancel_download.load(Ordering::SeqCst) {
                return Err(AppError::invalid("Download cancelled"));
            }
            let n = reader.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            received += n as u64;
            if last.elapsed() >= Duration::from_millis(200) {
                last = Instant::now();
                let _ = app.emit("speech:download", DownloadProgress { id: m.id, received, total });
            }
        }
        out.flush()?;
        drop(out);
        if total > 0 && received != total {
            return Err(AppError::invalid("The download was interrupted"));
        }
        let _ = app.emit("speech:download", DownloadProgress { id: m.id, received, total: received });
        extract_model(&part, &dir, m)
    })();
    let _ = fs::remove_file(&part);
    result
}

#[tauri::command]
pub async fn speech_model_download(app: AppHandle, id: String) -> AppResult<Vec<SpeechModel>> {
    let m = catalog_model(&id)?;
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || download(&worker, m))
        .await
        .map_err(|e| AppError::invalid(e.to_string()))??;
    list_models(&app)
}

#[tauri::command]
pub fn speech_model_cancel(state: State<'_, SpeechState>) {
    state.cancel_download.store(true, Ordering::SeqCst);
}

/// Install a model from the release archive the operator downloaded elsewhere (offline machines).
#[tauri::command]
pub async fn speech_model_install(app: AppHandle, path: String) -> AppResult<Vec<SpeechModel>> {
    let worker = app.clone();
    tauri::async_runtime::spawn_blocking(move || -> AppResult<()> {
        let archive = PathBuf::from(path);
        let m = archive_model(&archive)?;
        extract_model(&archive, &models_dir(&worker)?, m)
    })
    .await
    .map_err(|e| AppError::invalid(e.to_string()))??;
    list_models(&app)
}

#[tauri::command]
pub fn speech_model_remove(app: AppHandle, state: State<'_, SpeechState>, id: String) -> AppResult<Vec<SpeechModel>> {
    let m = catalog_model(&id)?;
    if state.status.lock().map(|s| s.state != "off" && s.model.as_deref() == Some(m.id)).unwrap_or(false) {
        return Err(AppError::invalid("Stop listening before removing this model"));
    }
    let dir = models_dir(&app)?.join(m.folder);
    if dir.exists() {
        fs::remove_dir_all(dir)?;
    }
    list_models(&app)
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

/* ---------------- Input devices ---------------- */

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InputDevice {
    id: String,
    name: String,
    is_default: bool,
}

#[tauri::command]
pub fn speech_devices() -> AppResult<Vec<InputDevice>> {
    let host = cpal::default_host();
    let default_id = host.default_input_device().and_then(|d| d.id().ok()).map(|id| id.to_string());
    let devices = host.input_devices().map_err(|e| AppError::invalid(format!("Could not list audio inputs: {e}")))?;
    Ok(devices
        .filter_map(|d| {
            let id = d.id().ok()?.to_string();
            Some(InputDevice { is_default: default_id.as_deref() == Some(id.as_str()), name: d.to_string(), id })
        })
        .collect())
}

/* ---------------- Listening sessions ---------------- */

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SpeechStatus {
    /// Increments on every start, so late events from a stopped session can be ignored.
    session: u64,
    /// "off" | "loading" | "listening" | "error"
    state: &'static str,
    model: Option<String>,
    device: Option<String>,
    /// The name of the input actually in use while listening (the default one when `device` is None).
    input: Option<String>,
    message: Option<String>,
}

impl Default for SpeechStatus {
    fn default() -> Self {
        SpeechStatus { session: 0, state: "off", model: None, device: None, input: None, message: None }
    }
}

#[derive(Default)]
pub struct SpeechState {
    status: Mutex<SpeechStatus>,
    stop: Mutex<Option<Arc<AtomicBool>>>,
    next_session: AtomicU64,
    cancel_download: AtomicBool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Transcript {
    session: u64,
    /// One utterance (between pauses); partial results repeat its id until `final`.
    utterance: u64,
    text: String,
    #[serde(rename = "final")]
    is_final: bool,
}

#[derive(Serialize, Clone)]
struct Level {
    session: u64,
    /// 0..1, from -60 dBFS to 0 dBFS.
    level: f32,
    /// No sound at all for a few seconds: microphone access denied, or the input muted.
    silent: bool,
}

/// How long the input must be digitally silent before the operator is warned.
const SILENCE_WARNING: Duration = Duration::from_secs(3);
/// Far below any real noise floor (about -120 dBFS): only exact or near-exact zeros.
const DIGITAL_SILENCE: f32 = 1e-6;

/// The input level for the meter, and whether the input has been digitally silent for a while.
/// macOS delivers zeros when microphone access is denied, and a muted interface does the same; a
/// quiet room still has a noise floor, so it never looks like this.
struct InputMeter {
    sum: f32,
    count: usize,
    last_sound: Instant,
}

impl InputMeter {
    fn new(now: Instant) -> Self {
        InputMeter { sum: 0.0, count: 0, last_sound: now }
    }

    fn add(&mut self, samples: &[f32], now: Instant) {
        self.sum += samples.iter().map(|s| s * s).sum::<f32>();
        self.count += samples.len();
        if samples.iter().any(|s| s.abs() > DIGITAL_SILENCE) {
            self.last_sound = now;
        }
    }

    /// The level in dBFS since the last reading (-100 when nothing arrived), and whether the input
    /// has been silent for `SILENCE_WARNING`.
    fn read(&mut self, now: Instant) -> (f32, bool) {
        let db = if self.count > 0 { 10.0 * (self.sum / self.count as f32).max(1e-10).log10() } else { -100.0 };
        (self.sum, self.count) = (0.0, 0);
        (db, now.duration_since(self.last_sound) >= SILENCE_WARNING)
    }
}

/// Record and broadcast a status, unless a newer session has started since.
fn set_status(app: &AppHandle, status: SpeechStatus) {
    let state = app.state::<SpeechState>();
    let Ok(mut cur) = state.status.lock() else { return };
    if status.session < cur.session {
        return;
    }
    *cur = status.clone();
    drop(cur);
    // Development builds print the session's progress to the terminal running `tauri dev`.
    #[cfg(debug_assertions)]
    eprintln!("[speech] {} {}", status.state, status.message.as_deref().unwrap_or(""));
    let _ = app.emit("speech:status", status);
}

#[tauri::command]
pub fn speech_status(state: State<'_, SpeechState>) -> SpeechStatus {
    state.status.lock().map(|s| s.clone()).unwrap_or_default()
}

/// Start listening with an installed model and an input device (`None`: the system default).
/// Replaces any session already running.
#[tauri::command]
pub fn speech_start(app: AppHandle, state: State<'_, SpeechState>, model: String, device: Option<String>) -> AppResult<SpeechStatus> {
    let m = catalog_model(&model)?;
    let dir = models_dir(&app)?;
    if !is_installed(&dir, m) {
        return Err(AppError::invalid(format!("Download the {} speech model first", m.name)));
    }
    let vad = dir.join("silero_vad.onnx");
    if fs::metadata(&vad).map(|md| md.len() != SILERO_VAD.len() as u64).unwrap_or(true) {
        fs::write(&vad, SILERO_VAD)?;
    }

    let stop = Arc::new(AtomicBool::new(false));
    if let Some(old) = state.stop.lock().map_err(|_| AppError::invalid("lock poisoned"))?.replace(stop.clone()) {
        old.store(true, Ordering::SeqCst);
    }
    let session = state.next_session.fetch_add(1, Ordering::SeqCst) + 1;
    let status = SpeechStatus { session, state: "loading", model: Some(m.id.to_string()), device: device.clone(), input: None, message: None };
    set_status(&app, status.clone());

    let worker = app.clone();
    let model_dir = dir.join(m.folder);
    thread::Builder::new().name("speech".into()).spawn(move || {
        let base = SpeechStatus { session, state: "off", model: Some(m.id.to_string()), device: device.clone(), input: None, message: None };
        let end = match listen(&worker, session, m, &model_dir, &vad, device.as_deref(), &stop) {
            Ok(()) => base,
            Err(message) => SpeechStatus { state: "error", message: Some(message), ..base },
        };
        set_status(&worker, end);
    })?;
    Ok(status)
}

#[tauri::command]
pub fn speech_stop(app: AppHandle, state: State<'_, SpeechState>) -> AppResult<()> {
    if let Some(stop) = state.stop.lock().map_err(|_| AppError::invalid("lock poisoned"))?.take() {
        stop.store(true, Ordering::SeqCst);
    }
    // The worker reports "off" once its current decode finishes; say so now for the UI.
    let session = state.status.lock().map(|s| s.session).unwrap_or(0);
    set_status(&app, SpeechStatus { session, ..SpeechStatus::default() });
    Ok(())
}

fn create_recognizer(engine: Engine, dir: &Path) -> Result<OfflineRecognizer, String> {
    let file = |f: &str| Some(dir.join(f).to_string_lossy().into_owned());
    let mut c = OfflineRecognizerConfig::default();
    match engine {
        Engine::Moonshine => {
            c.model_config.moonshine.encoder = file("encoder_model.ort");
            c.model_config.moonshine.merged_decoder = file("decoder_model_merged.ort");
        }
        Engine::NemoTransducer => {
            c.model_config.transducer.encoder = file("encoder.int8.onnx");
            c.model_config.transducer.decoder = file("decoder.int8.onnx");
            c.model_config.transducer.joiner = file("joiner.int8.onnx");
            c.model_config.model_type = Some("nemo_transducer".into());
        }
    }
    c.model_config.tokens = file("tokens.txt");
    c.model_config.provider = Some("cpu".into());
    // Leave cores for rendering and video playback.
    c.model_config.num_threads = thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4) as i32).unwrap_or(2);
    OfflineRecognizer::create(&c).ok_or_else(|| "Could not load the speech model. Try removing and downloading it again.".to_string())
}

fn create_vad(path: &Path) -> Result<VoiceActivityDetector, String> {
    let mut c = VadModelConfig::default();
    c.silero_vad.model = Some(path.to_string_lossy().into_owned());
    c.silero_vad.threshold = 0.5;
    c.silero_vad.min_silence_duration = 0.4;
    c.silero_vad.min_speech_duration = 0.25;
    // Preachers rarely pause; cut long stretches so text keeps arriving.
    c.silero_vad.max_speech_duration = 8.0;
    c.silero_vad.window_size = VAD_WINDOW as i32;
    c.sample_rate = SAMPLE_RATE;
    c.num_threads = 1;
    VoiceActivityDetector::create(&c, 30.0).ok_or_else(|| "Could not start voice detection".to_string())
}

fn mono<T: Copy>(data: &[T], channels: usize, to_f32: impl Fn(T) -> f32) -> Vec<f32> {
    data.chunks(channels.max(1)).map(|frame| frame.iter().map(|&s| to_f32(s)).sum::<f32>() / frame.len() as f32).collect()
}

/// Open the input device. Samples arrive on `tx` as mono f32 at the returned rate; the device's
/// name comes back too, so a silent input can be named.
fn open_input(device: Option<&str>, tx: mpsc::Sender<Vec<f32>>, errors: mpsc::Sender<String>) -> Result<(cpal::Stream, u32, String), String> {
    let host = cpal::default_host();
    let device = match device {
        Some(id) => {
            let id: cpal::DeviceId = id.parse().map_err(|_| "Unknown audio input".to_string())?;
            host.device_by_id(&id).ok_or("That audio input is not connected")?
        }
        None => host.default_input_device().ok_or("No microphone or audio input was found")?,
    };
    let supported = device.default_input_config().map_err(|e| format!("Could not open the audio input: {e}"))?;
    #[cfg(debug_assertions)]
    eprintln!("[speech] input: {device} · {:?}", supported);
    let config = supported.config();
    let channels = config.channels as usize;
    let rate = config.sample_rate;
    let on_error = move |e: cpal::Error| {
        if !ends_stream(e.kind()) {
            #[cfg(debug_assertions)]
            eprintln!("[speech] input warning: {e}");
            return;
        }
        let _ = errors.send(format!("The audio input stopped: {e}"));
    };
    use cpal::SampleFormat as F;
    let stream = match supported.sample_format() {
        F::F32 => build_input::<f32>(&device, config, channels, tx, on_error),
        F::I16 => build_input::<i16>(&device, config, channels, tx, on_error),
        F::I32 => build_input::<i32>(&device, config, channels, tx, on_error),
        F::I24 => build_input::<cpal::I24>(&device, config, channels, tx, on_error),
        F::I8 => build_input::<i8>(&device, config, channels, tx, on_error),
        F::U8 => build_input::<u8>(&device, config, channels, tx, on_error),
        F::U16 => build_input::<u16>(&device, config, channels, tx, on_error),
        F::U32 => build_input::<u32>(&device, config, channels, tx, on_error),
        F::F64 => build_input::<f64>(&device, config, channels, tx, on_error),
        other => return Err(format!("Unsupported audio format {other:?}")),
    }
    .map_err(|e| format!("Could not open the audio input: {e}"))?;
    Ok((stream, rate, device.to_string()))
}

/// Whether a stream error means the input has stopped. Windows reports a buffer overrun whenever
/// it marks captured audio as discontinuous (a glitch), and audio keeps arriving after it; a
/// refused real-time priority or a followed default-device change don't stop the stream either.
fn ends_stream(kind: cpal::ErrorKind) -> bool {
    use cpal::ErrorKind as K;
    !matches!(kind, K::Xrun | K::RealtimeDenied | K::DeviceChanged)
}

fn build_input<T>(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    channels: usize,
    tx: mpsc::Sender<Vec<f32>>,
    on_error: impl FnMut(cpal::Error) + Send + 'static,
) -> Result<cpal::Stream, cpal::Error>
where
    T: cpal::SizedSample,
    f32: cpal::FromSample<T>,
{
    // A closed channel only means the session is ending.
    let on_data = move |d: &[T], _: &cpal::InputCallbackInfo| {
        let _ = tx.send(mono(d, channels, |s| s.to_sample::<f32>()));
    };
    device.build_input_stream(config, on_data, on_error, None)
}

/// Utterance segmentation and decoding, separate from audio capture so it can be tested on files.
struct Transcriber {
    recognizer: OfflineRecognizer,
    vad: VoiceActivityDetector,
    /// 16 kHz audio since shortly before the current utterance started.
    buffer: Vec<f32>,
    offset: usize,
    speaking: bool,
    utterance: u64,
    next_partial: Instant,
}

impl Transcriber {
    fn new(recognizer: OfflineRecognizer, vad: VoiceActivityDetector) -> Self {
        Transcriber { recognizer, vad, buffer: Vec::new(), offset: 0, speaking: false, utterance: 1, next_partial: Instant::now() }
    }

    fn decode(&self, samples: &[f32]) -> String {
        let stream = self.recognizer.create_stream();
        stream.accept_waveform(SAMPLE_RATE, samples);
        self.recognizer.decode(&stream);
        stream.get_result().map(|r| r.text.trim().to_string()).unwrap_or_default()
    }

    /// Feed 16 kHz samples; `emit(utterance, text, final)` gets partial and final text.
    fn push(&mut self, samples: &[f32], partials: bool, emit: &mut impl FnMut(u64, String, bool)) {
        self.buffer.extend_from_slice(samples);
        while self.offset + VAD_WINDOW <= self.buffer.len() {
            self.vad.accept_waveform(&self.buffer[self.offset..self.offset + VAD_WINDOW]);
            if !self.speaking && self.vad.detected() {
                self.speaking = true;
                self.next_partial = Instant::now() + Duration::from_millis(500);
            }
            self.offset += VAD_WINDOW;
        }
        // Before speech, keep ~0.3 s so the first word is not clipped.
        if !self.speaking && self.buffer.len() > 10 * VAD_WINDOW {
            let cut = self.buffer.len() - 10 * VAD_WINDOW;
            self.buffer.drain(..cut);
            self.offset = self.offset.saturating_sub(cut);
        }
        // Partial text while the speaker continues, at a pace the computer can sustain.
        if partials && self.speaking && Instant::now() >= self.next_partial {
            let started = Instant::now();
            let text = self.decode(&self.buffer);
            self.next_partial = Instant::now() + Duration::from_millis(600).max(started.elapsed() * 2);
            if !text.is_empty() {
                emit(self.utterance, text, false);
            }
        }
        while let Some(segment) = self.vad.front() {
            self.vad.pop();
            let text = self.decode(segment.samples());
            if !text.is_empty() {
                emit(self.utterance, text, true);
                self.utterance += 1;
            }
            self.buffer.clear();
            self.offset = 0;
            self.speaking = false;
        }
    }

    /// Decode what is left when listening stops.
    fn finish(&mut self, emit: &mut impl FnMut(u64, String, bool)) {
        self.vad.flush();
        self.push(&[], false, emit);
    }
}

fn listen(app: &AppHandle, session: u64, model: &CatalogModel, model_dir: &Path, vad_path: &Path, device: Option<&str>, stop: &AtomicBool) -> Result<(), String> {
    let mut transcriber = Transcriber::new(create_recognizer(model.engine, model_dir)?, create_vad(vad_path)?);
    if stop.load(Ordering::SeqCst) {
        return Ok(());
    }
    let (tx, rx) = mpsc::channel::<Vec<f32>>();
    let (err_tx, err_rx) = mpsc::channel::<String>();
    // The stream lives (and is dropped) on this thread: it is not Send on every platform.
    let (stream, rate, input) = open_input(device, tx, err_tx)?;
    stream.play().map_err(|e| format!("Could not start the audio input: {e}"))?;
    let resampler = if rate as i32 != SAMPLE_RATE {
        Some(LinearResampler::create(rate as i32, SAMPLE_RATE).ok_or("Could not resample the audio input")?)
    } else {
        None
    };
    set_status(app, SpeechStatus { session, state: "listening", model: Some(model.id.into()), device: device.map(str::to_string), input: Some(input), message: None });

    let mut emit = |utterance: u64, text: String, is_final: bool| {
        #[cfg(debug_assertions)]
        if is_final {
            eprintln!("[speech] #{utterance}: {text}");
        }
        let _ = app.emit("speech:transcript", Transcript { session, utterance, text, is_final });
    };
    let mut meter = InputMeter::new(Instant::now());
    let mut last_level = Instant::now();
    #[cfg(debug_assertions)]
    let (mut loudest, mut ticks, mut was_silent) = (-100f32, 0u32, false);
    while !stop.load(Ordering::SeqCst) {
        if let Ok(e) = err_rx.try_recv() {
            return Err(e);
        }
        // A timeout still updates the meter, so an input that delivers nothing also reads as silent.
        let samples = match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(s) => Some(s),
            Err(mpsc::RecvTimeoutError::Timeout) => None,
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err("The audio input stopped".into()),
        };
        let now = Instant::now();
        if let Some(s) = &samples {
            meter.add(s, now);
        }
        if now.duration_since(last_level) >= Duration::from_millis(100) {
            last_level = now;
            let (db, silent) = meter.read(now);
            #[cfg(debug_assertions)]
            {
                loudest = loudest.max(db);
                ticks += 1;
                if ticks % 20 == 0 {
                    eprintln!("[speech] loudest {loudest:.0} dBFS in the last 2 s");
                    loudest = -100.0;
                }
                if silent != was_silent {
                    eprintln!("[speech] {}", if silent { "input is silent" } else { "input has sound again" });
                    was_silent = silent;
                }
            }
            let _ = app.emit("speech:level", Level { session, level: ((db + 60.0) / 60.0).clamp(0.0, 1.0), silent });
        }
        let Some(samples) = samples else { continue };
        match &resampler {
            Some(r) => transcriber.push(&r.resample(&samples, false), true, &mut emit),
            None => transcriber.push(&samples, true, &mut emit),
        }
    }
    drop(stream);
    transcriber.finish(&mut emit);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Runs only when SPEECH_TEST_MODEL_DIR points at an extracted Moonshine or Parakeet archive:
    ///   SPEECH_TEST_MODEL_DIR=/path/to/sherpa-onnx-moonshine-base-en-quantized-2026-02-27 cargo test speech -- --nocapture
    #[test]
    fn transcribes_a_wav_in_utterances() {
        let Ok(dir) = std::env::var("SPEECH_TEST_MODEL_DIR") else { return };
        let dir = PathBuf::from(dir);
        let engine = if dir.join("joiner.int8.onnx").exists() { Engine::NemoTransducer } else { Engine::Moonshine };
        let vad = std::env::temp_dir().join("altar-test-silero_vad.onnx");
        fs::write(&vad, SILERO_VAD).unwrap();
        let wav = std::env::var("SPEECH_TEST_WAV").map(PathBuf::from).unwrap_or_else(|_| dir.join("test_wavs/0.wav"));
        let wave = sherpa_onnx::Wave::read(&wav.to_string_lossy()).expect("read wav");
        let samples = match wave.sample_rate() {
            SAMPLE_RATE => wave.samples().to_vec(),
            rate => LinearResampler::create(rate, SAMPLE_RATE).unwrap().resample(wave.samples(), true),
        };

        let mut t = Transcriber::new(create_recognizer(engine, &dir).unwrap(), create_vad(&vad).unwrap());
        let mut finals = Vec::new();
        let mut emit = |u: u64, text: String, is_final: bool| {
            println!("{} #{u}: {text}", if is_final { "final  " } else { "partial" });
            if is_final {
                finals.push(text);
            }
        };
        // Feed it as a microphone would: 100 ms at a time.
        for chunk in samples.chunks(1600) {
            t.push(chunk, true, &mut emit);
        }
        t.finish(&mut emit);
        assert!(!finals.is_empty(), "no text recognised");
    }

    /// Runs only when SPEECH_TEST_ARCHIVE points at a downloaded release archive.
    #[test]
    fn installs_a_release_archive() {
        let Ok(archive) = std::env::var("SPEECH_TEST_ARCHIVE") else { return };
        let archive = PathBuf::from(archive);
        let m = archive_model(&archive).expect("recognise archive");
        let dir = std::env::temp_dir().join(format!("altar-speech-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        extract_model(&archive, &dir, m).expect("extract");
        assert!(is_installed(&dir, m));
        let mut names: Vec<_> = fs::read_dir(dir.join(m.folder)).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        let mut expected: Vec<_> = m.engine.files().iter().map(|s| s.to_string()).chain(["LICENSE".to_string()]).collect();
        expected.sort();
        assert_eq!(names, expected, "only the model's own files are extracted");
        assert!(!dir.join(format!(".{}.partial", m.folder)).exists());
        fs::remove_dir_all(&dir).unwrap();

        let wav = dir.with_extension("wav");
        fs::write(&wav, b"not an archive").unwrap();
        assert!(archive_model(&wav).is_err());
        fs::remove_file(&wav).unwrap();
    }

    #[test]
    fn warns_only_after_seconds_of_digital_silence() {
        let t0 = Instant::now();
        let at = |ms: u64| t0 + Duration::from_millis(ms);
        let mut m = InputMeter::new(t0);
        // Exact zeros, as macOS sends when microphone access is denied.
        m.add(&[0.0; 1600], at(1000));
        assert!(!m.read(at(1000)).1, "not yet");
        m.add(&[0.0; 1600], at(3100));
        let (db, silent) = m.read(at(3100));
        assert!(silent);
        assert_eq!(db, -100.0);
        // Nothing arriving at all also counts.
        assert!(m.read(at(5000)).1);
        // A quiet room's noise floor (about -80 dBFS) is sound.
        m.add(&[1e-4, -1e-4, 2e-4], at(5100));
        assert!(!m.read(at(5100)).1);
        assert!(!m.read(at(7000)).1);
        assert!(m.read(at(8200)).1, "silent again 3 s after the last sound");
    }

    /// Records 3 s from every audio input through `open_input` and prints its level. Needs real
    /// hardware, so it only runs on request: cargo test --lib records_every_input -- --ignored --nocapture
    #[test]
    #[ignore]
    fn records_every_input() {
        let host = cpal::default_host();
        let default_id = host.default_input_device().and_then(|d| d.id().ok()).map(|id| id.to_string());
        let mut ids: Vec<Option<String>> = vec![None];
        ids.extend(host.input_devices().unwrap().filter_map(|d| d.id().ok()).map(|id| Some(id.to_string())));
        for id in ids {
            let (tx, rx) = mpsc::channel();
            let (etx, erx) = mpsc::channel();
            let name = match &id {
                None => "(system default)".to_string(),
                Some(id) => host.device_by_id(&id.parse().unwrap()).map(|d| d.to_string()).unwrap_or_default(),
            };
            let default = if id.is_some() && id == default_id { " [default]" } else { "" };
            let (stream, rate, _) = match open_input(id.as_deref(), tx, etx) {
                Ok(s) => s,
                Err(e) => {
                    println!("{name}{default}: {e}");
                    continue;
                }
            };
            stream.play().unwrap();
            let t0 = Instant::now();
            let mut meter = InputMeter::new(t0);
            let (mut n, mut peak) = (0usize, 0f32);
            while t0.elapsed() < Duration::from_secs(3) {
                if let Ok(s) = rx.recv_timeout(Duration::from_millis(100)) {
                    n += s.len();
                    peak = s.iter().fold(peak, |p, x| p.max(x.abs()));
                    meter.add(&s, Instant::now());
                }
            }
            drop(stream);
            let (db, silent) = meter.read(Instant::now());
            let err = erx.try_recv().unwrap_or_default();
            println!("{name}{default}: {rate} Hz, {n} samples in 3 s, {db:.0} dBFS, peak {peak:.6}, silent={silent} {err}");
        }
    }

    /// Transcribes an input (the default, or the first whose name contains SPEECH_TEST_INPUT) for
    /// SPEECH_TEST_SECONDS (default 20) the way `listen` does, so speech played near the microphone
    /// can be checked end to end. Needs real hardware:
    ///   SPEECH_TEST_MODEL_DIR=... cargo test --lib transcribes_the_microphone -- --ignored --nocapture
    #[test]
    #[ignore]
    fn transcribes_the_microphone() {
        let dir = PathBuf::from(std::env::var("SPEECH_TEST_MODEL_DIR").expect("SPEECH_TEST_MODEL_DIR"));
        let secs: u64 = std::env::var("SPEECH_TEST_SECONDS").ok().and_then(|s| s.parse().ok()).unwrap_or(20);
        let vad = std::env::temp_dir().join("altar-test-silero_vad.onnx");
        fs::write(&vad, SILERO_VAD).unwrap();
        let mut t = Transcriber::new(create_recognizer(Engine::Moonshine, &dir).unwrap(), create_vad(&vad).unwrap());
        let (tx, rx) = mpsc::channel();
        let (etx, erx) = mpsc::channel();
        let host = cpal::default_host();
        let id = std::env::var("SPEECH_TEST_INPUT").ok().map(|part| {
            let d = host.input_devices().unwrap().find(|d| d.to_string().contains(&part)).expect("no input matches SPEECH_TEST_INPUT");
            d.id().unwrap().to_string()
        });
        let (stream, rate, input) = open_input(id.as_deref(), tx, etx).unwrap();
        stream.play().unwrap();
        let resampler = (rate as i32 != SAMPLE_RATE).then(|| LinearResampler::create(rate as i32, SAMPLE_RATE).unwrap());
        println!("listening to {input} for {secs} s at {rate} Hz");
        let mut finals = Vec::new();
        let mut emit = |u: u64, text: String, is_final: bool| {
            if is_final {
                println!("final #{u}: {text}");
                finals.push(text);
            }
        };
        let t0 = Instant::now();
        let mut meter = InputMeter::new(t0);
        let mut last = t0;
        while t0.elapsed() < Duration::from_secs(secs) {
            if let Ok(e) = erx.try_recv() {
                panic!("{e}");
            }
            let Ok(s) = rx.recv_timeout(Duration::from_millis(100)) else { continue };
            meter.add(&s, Instant::now());
            if last.elapsed() >= Duration::from_secs(2) {
                last = Instant::now();
                let (db, silent) = meter.read(last);
                println!("{:>4.1} s: {db:.0} dBFS, silent={silent}", t0.elapsed().as_secs_f32());
            }
            match &resampler {
                Some(r) => t.push(&r.resample(&s, false), true, &mut emit),
                None => t.push(&s, true, &mut emit),
            }
        }
        drop(stream);
        t.finish(&mut emit);
        assert!(!finals.is_empty(), "nothing was transcribed");
    }

    #[test]
    fn glitches_do_not_stop_listening() {
        use cpal::ErrorKind as K;
        // Windows reports an overrun whenever captured audio is discontinuous; audio keeps coming.
        assert!(!ends_stream(K::Xrun));
        assert!(!ends_stream(K::RealtimeDenied));
        assert!(!ends_stream(K::DeviceChanged));
        assert!(ends_stream(K::DeviceNotAvailable));
        assert!(ends_stream(K::PermissionDenied));
        assert!(ends_stream(K::StreamInvalidated));
        assert!(ends_stream(K::BackendError));
    }

    #[test]
    fn catalog_files_are_distinct() {
        for m in CATALOG {
            assert!(!m.engine.files().is_empty());
            assert_eq!(CATALOG.iter().filter(|o| o.folder == m.folder || o.id == m.id).count(), 1);
        }
    }
}
