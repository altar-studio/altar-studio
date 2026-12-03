//! Offline speech-to-text (sherpa-onnx), shared by Altar Studio's Listen and the Autopilot app.
//!
//! While listening is on, audio from one input device (a microphone, or the sound desk's feed) is
//! mixed to mono, resampled to 16 kHz, split into utterances by Silero VAD and transcribed by an
//! offline model on this computer. Text arrives through [`Events`]; no audio or text leaves the
//! computer.
//!
//! Models come from the sherpa-onnx release page, downloaded once or installed from the same
//! archive file, into a models folder (per computer, not per workspace; Altar Studio and Autopilot
//! on the same computer share one). The VAD model is small and ships inside the app.
//!
//! Given a song's lines ([`Listener::set_lyrics`], Autopilot only), a session also spots them as
//! they are sung, with a small keyword-spotting model of its own ([`lyrics`]).
//!
//! The streaming model ([`streaming`], Phase 4) gives words while they are spoken, and is biased
//! toward the expected text ([`Listener::set_expected`]); the others ignore that.

mod lyrics;
mod machine;
mod streaming;

pub use lyrics::{LyricHit, LyricSong};
pub use machine::{ACCURATE_MODEL, Machine, ModelAdvice, STANDARD_MODEL, automatic_model, machine, model_warning};
pub use streaming::{expected_phrases, expected_timeline};

/// The streaming model (Phase 4).
pub const STREAMING_MODEL: &str = "nemo-streaming-en";

use std::fmt;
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

const SAMPLE_RATE: i32 = 16_000;
/// Silero VAD reads 512-sample windows at 16 kHz.
const VAD_WINDOW: usize = 512;
const SILERO_VAD: &[u8] = include_bytes!("../resources/silero_vad.onnx");
const RELEASE_URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download";
pub const DEFAULT_MODEL: &str = "moonshine-base-en";
/// The lyric-spotting model (downloaded, installed and removed like the speech models).
pub const LYRICS_MODEL: &str = "lyrics-en";

/* ---------------- Errors ---------------- */

/// A message for the operator.
#[derive(Debug, Clone, PartialEq)]
pub struct SpeechError(pub String);

impl fmt::Display for SpeechError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SpeechError {}

impl From<io::Error> for SpeechError {
    fn from(e: io::Error) -> Self {
        SpeechError(format!("File error: {e}"))
    }
}

pub type Result<T> = std::result::Result<T, SpeechError>;

fn err(msg: impl Into<String>) -> SpeechError {
    SpeechError(msg.into())
}

/* ---------------- Model catalog ---------------- */

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Engine {
    Moonshine,
    NemoTransducer,
    /// Streaming (words as they are spoken), with biasing toward expected text.
    Streaming,
    /// The lyric-spotting model: not a speech model to choose, an addition to one.
    Keywords,
}

impl Engine {
    fn files(self) -> &'static [&'static str] {
        match self {
            Engine::Moonshine => &["encoder_model.ort", "decoder_model_merged.ort", "tokens.txt"],
            Engine::NemoTransducer => &["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"],
            Engine::Streaming => streaming::FILES,
            Engine::Keywords => lyrics::FILES,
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
    /// The sherpa-onnx release it is published in.
    release: &'static str,
}

const CATALOG: &[CatalogModel] = &[
    CatalogModel {
        id: "moonshine-base-en",
        name: "Standard · English",
        description: "Moonshine Base. Good accuracy and fast on most computers.",
        folder: "sherpa-onnx-moonshine-base-en-quantized-2026-02-27",
        download_mb: 106,
        engine: Engine::Moonshine,
        release: "asr-models",
    },
    CatalogModel {
        id: "parakeet-tdt-0.6b-v2-en",
        name: "Accurate · English",
        description: "NVIDIA Parakeet TDT 0.6B. Best with accents and fast speech; needs a recent computer.",
        folder: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
        download_mb: 460,
        engine: Engine::NemoTransducer,
        release: "asr-models",
    },
    CatalogModel {
        id: STREAMING_MODEL,
        name: "Streaming · English",
        description: "NVIDIA FastConformer, streaming. Words arrive while they are spoken, and it listens for the live item's own words.",
        folder: "sherpa-onnx-nemo-streaming-fast-conformer-transducer-en-80ms-int8",
        download_mb: 103,
        engine: Engine::Streaming,
        release: "asr-models",
    },
    CatalogModel {
        id: LYRICS_MODEL,
        name: "Lyric spotting · English",
        description: "Spots the live song's own lines as they are sung, beside the speech model.",
        folder: "sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01",
        download_mb: 18,
        engine: Engine::Keywords,
        release: "kws-models",
    },
    CatalogModel {
        id: "moonshine-tiny-en",
        name: "Light · English",
        description: "Moonshine Tiny. For older computers; makes more mistakes.",
        folder: "sherpa-onnx-moonshine-tiny-en-quantized-2026-02-27",
        download_mb: 28,
        engine: Engine::Moonshine,
        release: "asr-models",
    },
];

fn catalog_model(id: &str) -> Result<&'static CatalogModel> {
    CATALOG.iter().find(|m| m.id == id).ok_or_else(|| err(format!("Unknown speech model {id}")))
}

/// The display name of a model, for messages.
pub fn model_name(id: &str) -> Option<&'static str> {
    CATALOG.iter().find(|m| m.id == id).map(|m| m.name)
}

fn archive_url(m: &CatalogModel) -> String {
    format!("{RELEASE_URL}/{}/{}.tar.bz2", m.release, m.folder)
}

fn is_installed(dir: &Path, m: &CatalogModel) -> bool {
    m.engine.files().iter().all(|f| dir.join(m.folder).join(f).is_file())
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SpeechModel {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub download_mb: u32,
    pub installed: bool,
    /// The release archive, for installing on a computer without internet.
    pub url: String,
}

fn speech_model(dir: &Path, m: &CatalogModel) -> SpeechModel {
    SpeechModel { id: m.id, name: m.name, description: m.description, download_mb: m.download_mb, installed: is_installed(dir, m), url: archive_url(m) }
}

/// Every speech model in the catalog (the ones to choose from), and whether it is in `dir`.
pub fn list_models(dir: &Path) -> Vec<SpeechModel> {
    CATALOG.iter().filter(|m| m.engine != Engine::Keywords).map(|m| speech_model(dir, m)).collect()
}

/// The lyric-spotting model, and whether it is in `dir`.
pub fn lyric_model(dir: &Path) -> SpeechModel {
    speech_model(dir, catalog_model(LYRICS_MODEL).expect("in the catalog"))
}

/// Whether a model is ready to use from `dir`.
pub fn model_installed(dir: &Path, id: &str) -> bool {
    catalog_model(id).map(|m| is_installed(dir, m)).unwrap_or(false)
}

/* ---------------- Install, download, remove ---------------- */

/// Copy the model's files out of a release archive. Only `<folder>/<known file>` entries are read,
/// so nothing else in the archive can land on disk.
fn extract_model(archive: &Path, dir: &Path, m: &CatalogModel) -> Result<()> {
    let staging = dir.join(format!(".{}.partial", m.folder));
    let _ = fs::remove_dir_all(&staging);
    fs::create_dir_all(&staging)?;
    let result = (|| -> Result<()> {
        let mut tar = tar::Archive::new(bzip2::read::BzDecoder::new(BufReader::new(fs::File::open(archive)?)));
        let wanted = m.engine.files();
        let mut found = 0;
        for entry in tar.entries()? {
            let mut entry = entry?;
            let path = entry.path()?.into_owned();
            let parts: Vec<_> = path.components().collect();
            let [Component::Normal(top), Component::Normal(name)] = parts.as_slice() else { continue };
            if *top != m.folder {
                return Err(err(format!("This archive is not the {} speech model", m.name)));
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
            return Err(err("The speech model archive is incomplete"));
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
fn archive_model(archive: &Path) -> Result<&'static CatalogModel> {
    let mut tar = tar::Archive::new(bzip2::read::BzDecoder::new(BufReader::new(fs::File::open(archive)?)));
    let not_model = || err("This file is not a supported speech model archive (.tar.bz2)");
    let first = tar.entries().map_err(|_| not_model())?.next().ok_or_else(not_model)?.map_err(|_| not_model())?;
    let path = first.path().map_err(|_| not_model())?.into_owned();
    let top = path.components().next().ok_or_else(not_model)?;
    CATALOG.iter().find(|m| top.as_os_str() == m.folder).ok_or_else(not_model)
}


#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    pub id: &'static str,
    pub received: u64,
    pub total: u64,
}

/// Download a model from the release page into `dir`. `cancel` stops it; `progress` is called a
/// few times a second.
pub fn download_model(dir: &Path, id: &str, cancel: &AtomicBool, mut progress: impl FnMut(DownloadProgress)) -> Result<()> {
    let m = catalog_model(id)?;
    cancel.store(false, Ordering::SeqCst);
    fs::create_dir_all(dir)?;
    let part = dir.join(format!("{}.tar.bz2.part", m.folder));
    let url = archive_url(m);
    let result = (|| -> Result<()> {
        let resp = ureq::get(&url).call().map_err(|e| err(format!("Could not download the speech model: {e}")))?;
        let total = resp.header("Content-Length").and_then(|v| v.parse().ok()).unwrap_or(0);
        let mut reader = resp.into_reader();
        let mut out = io::BufWriter::new(fs::File::create(&part)?);
        let mut buf = vec![0u8; 256 * 1024];
        let (mut received, mut last) = (0u64, Instant::now());
        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(err("Download cancelled"));
            }
            let n = reader.read(&mut buf)?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])?;
            received += n as u64;
            if last.elapsed() >= Duration::from_millis(200) {
                last = Instant::now();
                progress(DownloadProgress { id: m.id, received, total });
            }
        }
        out.flush()?;
        drop(out);
        if total > 0 && received != total {
            return Err(err("The download was interrupted"));
        }
        progress(DownloadProgress { id: m.id, received, total: received });
        extract_model(&part, dir, m)
    })();
    let _ = fs::remove_file(&part);
    result
}

/// Install a model from the release archive the operator downloaded elsewhere (offline machines).
pub fn install_model(dir: &Path, archive: &Path) -> Result<()> {
    let m = archive_model(archive)?;
    fs::create_dir_all(dir)?;
    extract_model(archive, dir, m)
}

/// Delete a model's files. The caller makes sure it is not in use.
pub fn remove_model(dir: &Path, id: &str) -> Result<()> {
    let m = catalog_model(id)?;
    let path = dir.join(m.folder);
    if path.exists() {
        fs::remove_dir_all(path)?;
    }
    Ok(())
}

/* ---------------- Input devices ---------------- */

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct InputDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

pub fn input_devices() -> Result<Vec<InputDevice>> {
    let host = cpal::default_host();
    let default_id = host.default_input_device().and_then(|d| d.id().ok()).map(|id| id.to_string());
    let devices = host.input_devices().map_err(|e| err(format!("Could not list audio inputs: {e}")))?;
    Ok(devices
        .filter_map(|d| {
            let id = d.id().ok()?.to_string();
            Some(InputDevice { is_default: default_id.as_deref() == Some(id.as_str()), name: d.to_string(), id })
        })
        .collect())
}

/* ---------------- Listening sessions ---------------- */

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SpeechStatus {
    /// Increments on every start, so late events from a stopped session can be ignored.
    pub session: u64,
    /// "off" | "loading" | "listening" | "error"
    pub state: &'static str,
    pub model: Option<String>,
    pub device: Option<String>,
    /// The name of the input actually in use while listening (the default one when `device` is None).
    pub input: Option<String>,
    pub message: Option<String>,
}

impl Default for SpeechStatus {
    fn default() -> Self {
        SpeechStatus { session: 0, state: "off", model: None, device: None, input: None, message: None }
    }
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    pub session: u64,
    /// One utterance (between pauses); partial results repeat its id until `final`.
    pub utterance: u64,
    pub text: String,
    #[serde(rename = "final")]
    pub is_final: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Level {
    pub session: u64,
    /// 0..1, from -60 dBFS to 0 dBFS.
    pub level: f32,
    /// No sound at all for a few seconds: microphone access denied, or the input muted.
    pub silent: bool,
}

/// Where a listening session's results go (Altar Studio emits them to its windows; Autopilot
/// follows the speaker and forwards text to Altar Studio).
pub trait Events: Send + Sync + 'static {
    fn status(&self, status: &SpeechStatus);
    fn transcript(&self, transcript: &Transcript);
    fn level(&self, level: &Level);
    /// A line of the song given to [`Listener::set_lyrics`], spotted being sung.
    fn lyric(&self, _hit: &LyricHit) {}
    /// The audio as it is transcribed: 16 kHz mono, in the order it arrived (Autopilot records it).
    fn audio(&self, _samples: &[f32]) {}
}

/// Listening sessions on one computer: one at a time, each replacing the last.
pub struct Listener {
    events: Arc<dyn Events>,
    status: Mutex<SpeechStatus>,
    stop: Mutex<Option<Arc<AtomicBool>>>,
    next_session: AtomicU64,
    /// The running session's thread, so a stop can wait until the input is released.
    worker: Mutex<Option<thread::JoinHandle<()>>>,
    /// The song whose lines to spot, and a count of its changes for the session to notice.
    lyrics: Mutex<(Option<LyricSong>, u64)>,
    /// The text expected now (the live item's), for biasing the streaming model, and a count of its
    /// changes.
    expected: Mutex<(Vec<String>, u64)>,
}

impl Listener {
    pub fn new(events: Arc<dyn Events>) -> Arc<Self> {
        Arc::new(Listener {
            events,
            status: Mutex::new(SpeechStatus::default()),
            stop: Mutex::new(None),
            next_session: AtomicU64::new(0),
            worker: Mutex::new(None),
            lyrics: Mutex::new((None, 0)),
            expected: Mutex::new((Vec::new(), 0)),
        })
    }

    pub fn status(&self) -> SpeechStatus {
        self.status.lock().map(|s| s.clone()).unwrap_or_default()
    }

    /// Whether a session is using (or starting with) this model.
    pub fn is_using(&self, model: &str) -> bool {
        self.status.lock().map(|s| s.state != "off" && s.model.as_deref() == Some(model)).unwrap_or(false)
    }

    /// Record and report a status, unless a newer session has started since.
    fn set_status(&self, status: SpeechStatus) {
        let Ok(mut cur) = self.status.lock() else { return };
        if status.session < cur.session {
            return;
        }
        *cur = status.clone();
        drop(cur);
        // Development builds print the session's progress to the terminal.
        #[cfg(debug_assertions)]
        eprintln!("[speech] {} {}", status.state, status.message.as_deref().unwrap_or(""));
        self.events.status(&status);
    }

    /// Spot this song's lines while listening, as well as transcribing (None: no song). Needs the
    /// lyric-spotting model in the models folder; without it, nothing is spotted. Kept across
    /// sessions until changed.
    pub fn set_lyrics(&self, song: Option<LyricSong>) {
        let Ok(mut l) = self.lyrics.lock() else { return };
        if l.0 != song {
            l.0 = song;
            l.1 += 1;
        }
    }

    /// Bias recognition toward these phrases (the live item's text, from [`expected_phrases`]) from
    /// the next utterance on. Only the streaming model uses them. Kept across sessions until changed.
    pub fn set_expected(&self, phrases: Vec<String>) {
        let Ok(mut e) = self.expected.lock() else { return };
        if e.0 != phrases {
            e.0 = phrases;
            e.1 += 1;
        }
    }

    /// Start listening with a model installed in `models_dir` and an input device (`None`: the
    /// system default). Replaces any session already running.
    pub fn start(self: &Arc<Self>, models_dir: &Path, model: &str, device: Option<String>) -> Result<SpeechStatus> {
        let m = catalog_model(model)?;
        if m.engine == Engine::Keywords {
            return Err(err(format!("{} is not a speech model", m.name)));
        }
        if !is_installed(models_dir, m) {
            return Err(err(format!("Download the {} speech model first", m.name)));
        }
        let vad = models_dir.join("silero_vad.onnx");
        if fs::metadata(&vad).map(|md| md.len() != SILERO_VAD.len() as u64).unwrap_or(true) {
            fs::write(&vad, SILERO_VAD)?;
        }

        let stop = Arc::new(AtomicBool::new(false));
        if let Some(old) = self.stop.lock().map_err(|_| err("lock poisoned"))?.replace(stop.clone()) {
            old.store(true, Ordering::SeqCst);
        }
        let session = self.next_session.fetch_add(1, Ordering::SeqCst) + 1;
        let status = SpeechStatus { session, state: "loading", model: Some(m.id.to_string()), device: device.clone(), input: None, message: None };
        self.set_status(status.clone());

        let this = self.clone();
        let model_dir = models_dir.join(m.folder);
        let models = models_dir.to_path_buf();
        let handle = thread::Builder::new().name("speech".into()).spawn(move || {
            let base = SpeechStatus { session, state: "off", model: Some(m.id.to_string()), device: device.clone(), input: None, message: None };
            let end = match this.listen(session, m, &model_dir, &models, &vad, device.as_deref(), &stop) {
                Ok(()) => base,
                Err(message) => SpeechStatus { state: "error", message: Some(message), ..base },
            };
            this.set_status(end);
        })?;
        if let Ok(mut w) = self.worker.lock() {
            *w = Some(handle);
        }
        Ok(status)
    }

    /// Stop listening. The session reports "off" once its current decode finishes; the status says
    /// so at once.
    pub fn stop(&self) {
        if let Some(stop) = self.stop.lock().ok().and_then(|mut s| s.take()) {
            stop.store(true, Ordering::SeqCst);
        }
        let session = self.status.lock().map(|s| s.session).unwrap_or(0);
        self.set_status(SpeechStatus { session, ..SpeechStatus::default() });
    }

    /// Stop listening and wait (up to `timeout`) until the audio input is released, so another app
    /// can open it. Returns false if the session was still finishing when the time ran out.
    pub fn stop_and_wait(&self, timeout: Duration) -> bool {
        self.stop();
        let Some(handle) = self.worker.lock().ok().and_then(|mut w| w.take()) else { return true };
        let deadline = Instant::now() + timeout;
        while !handle.is_finished() {
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(Duration::from_millis(20));
        }
        let _ = handle.join();
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn listen(&self, session: u64, model: &CatalogModel, model_dir: &Path, models_dir: &Path, vad_path: &Path, device: Option<&str>, stop: &AtomicBool) -> std::result::Result<(), String> {
        let mut transcriber = Decoder::new(model.engine, model_dir, vad_path, Clock::Real(Instant::now()))?;
        let mut expected_seen = u64::MAX;
        if stop.load(Ordering::SeqCst) {
            return Ok(());
        }
        let (tx, rx) = mpsc::channel::<Vec<f32>>();
        let (err_tx, err_rx) = mpsc::channel::<String>();
        // The stream lives (and is dropped) on this thread: it is not Send on every platform.
        #[cfg(debug_assertions)]
        let test_audio = std::env::var("ALTAR_SPEECH_DEV_WAV").ok();
        #[cfg(not(debug_assertions))]
        let test_audio: Option<String> = None;
        let (stream, rate, input) = match test_audio {
            #[cfg(debug_assertions)]
            Some(path) => {
                let (rate, name) = dev_feed(&path, tx)?;
                drop(err_tx);
                (None, rate, name)
            }
            _ => {
                let (stream, rate, input) = open_input(device, tx, err_tx)?;
                stream.play().map_err(|e| format!("Could not start the audio input: {e}"))?;
                (Some(stream), rate, input)
            }
        };
        let resampler = if rate as i32 != SAMPLE_RATE {
            Some(LinearResampler::create(rate as i32, SAMPLE_RATE).ok_or("Could not resample the audio input")?)
        } else {
            None
        };
        self.set_status(SpeechStatus { session, state: "listening", model: Some(model.id.into()), device: device.map(str::to_string), input: Some(input), message: None });

        let events = self.events.clone();
        let mut emit = |_at: Duration, utterance: u64, text: String, is_final: bool| {
            #[cfg(debug_assertions)]
            if is_final {
                eprintln!("[speech] #{utterance}: {text}");
            }
            events.transcript(&Transcript { session, utterance, text, is_final });
        };
        let mut lyrics = SessionLyrics {
            spotter: None,
            seen: u64::MAX,
            dir: models_dir.join(catalog_model(LYRICS_MODEL).map(|m| m.folder).unwrap_or_default()),
            next_try: Instant::now(),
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
                self.events.level(&Level { session, level: ((db + 60.0) / 60.0).clamp(0.0, 1.0), silent });
            }
            self.update_lyrics(&mut lyrics);
            if let Ok(e) = self.expected.lock() {
                if e.1 != expected_seen {
                    expected_seen = e.1;
                    transcriber.set_expected(&e.0);
                }
            }
            let Some(samples) = samples else { continue };
            let samples = match &resampler {
                Some(r) => r.resample(&samples, false),
                None => samples,
            };
            self.events.audio(&samples);
            transcriber.push(&samples, true, &mut emit);
            if let Some(spotter) = &mut lyrics.spotter {
                spotter.push(&samples, &mut |song, text| {
                    #[cfg(debug_assertions)]
                    eprintln!("[speech] lyric: {text}");
                    events.lyric(&LyricHit { session, song: song.to_string(), text: text.to_string() });
                });
            }
        }
        drop(stream);
        transcriber.finish(&mut emit);
        Ok(())
    }
}

/// A session's lyric spotting: the spotter (loaded when a song first arrives), the change of song
/// it last took, and when to look for the model again if it was not there.
struct SessionLyrics {
    spotter: Option<lyrics::LyricSpotter>,
    seen: u64,
    dir: PathBuf,
    next_try: Instant,
}

impl Listener {
    /// Take a new song from `set_lyrics`, loading the spotter the first time it is needed (and
    /// every few seconds while a song waits for the model to be downloaded).
    fn update_lyrics(&self, l: &mut SessionLyrics) {
        let song = {
            let Ok(x) = self.lyrics.lock() else { return };
            let retry = l.spotter.is_none() && x.0.is_some() && Instant::now() >= l.next_try;
            if x.1 == l.seen && !retry {
                return;
            }
            l.seen = x.1;
            x.0.clone()
        };
        if song.is_some() && l.spotter.is_none() {
            l.next_try = Instant::now() + Duration::from_secs(5);
            if lyrics::FILES.iter().all(|f| l.dir.join(f).is_file()) {
                match lyrics::LyricSpotter::new(&l.dir) {
                    Ok(s) => l.spotter = Some(s),
                    Err(_e) => {
                        #[cfg(debug_assertions)]
                        eprintln!("[speech] lyric spotting: {_e}");
                    }
                }
            }
        }
        if let Some(s) = &mut l.spotter {
            s.set_song(song.as_ref());
            #[cfg(debug_assertions)]
            eprintln!("[speech] lyric spotting: {}", song.as_ref().map(|s| format!("{} lines of {}", s.lines.len(), s.id)).unwrap_or_else(|| "off".into()));
        }
    }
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

fn create_recognizer(engine: Engine, dir: &Path) -> std::result::Result<OfflineRecognizer, String> {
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
        Engine::Streaming | Engine::Keywords => return Err("Not an utterance-by-utterance speech model".into()),
    }
    c.model_config.tokens = file("tokens.txt");
    c.model_config.provider = Some("cpu".into());
    // Leave cores for rendering and video playback.
    c.model_config.num_threads = thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4) as i32).unwrap_or(2);
    OfflineRecognizer::create(&c).ok_or_else(|| "Could not load the speech model. Try removing and downloading it again.".to_string())
}

fn create_vad(path: &Path) -> std::result::Result<VoiceActivityDetector, String> {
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
fn open_input(device: Option<&str>, tx: mpsc::Sender<Vec<f32>>, errors: mpsc::Sender<String>) -> std::result::Result<(cpal::Stream, u32, String), String> {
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
) -> std::result::Result<cpal::Stream, cpal::Error>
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

/// The transcriber's time. Listening uses the real clock. Transcribing a file uses the audio's own
/// time plus the time decoding takes, as if the file were arriving live on this computer: results
/// carry the time they would have arrived, and partial results are paced as they would be.
enum Clock {
    Real(Instant),
    Simulated(Duration),
}

fn decode(recognizer: &OfflineRecognizer, clock: &mut Clock, samples: &[f32]) -> String {
    let started = Instant::now();
    let stream = recognizer.create_stream();
    stream.accept_waveform(SAMPLE_RATE, samples);
    recognizer.decode(&stream);
    let text = stream.get_result().map(|r| r.text.trim().to_string()).unwrap_or_default();
    if let Clock::Simulated(t) = clock {
        *t += started.elapsed();
    }
    text
}

/// The model at work: utterance by utterance (voice detection, then an offline model), or streaming.
enum Decoder {
    Utterances(Transcriber),
    Streaming(streaming::Streaming),
}

impl Decoder {
    fn new(engine: Engine, model_dir: &Path, vad_path: &Path, clock: Clock) -> std::result::Result<Self, String> {
        Ok(match engine {
            Engine::Streaming => Decoder::Streaming(streaming::Streaming::new(model_dir, clock)?),
            _ => Decoder::Utterances(Transcriber::new(create_recognizer(engine, model_dir)?, create_vad(vad_path)?, clock)),
        })
    }

    fn clock_mut(&mut self) -> &mut Clock {
        match self {
            Decoder::Utterances(t) => &mut t.clock,
            Decoder::Streaming(s) => &mut s.clock,
        }
    }

    fn now(&self) -> Duration {
        match self {
            Decoder::Utterances(t) => t.now(),
            Decoder::Streaming(s) => s.now(),
        }
    }

    fn push(&mut self, samples: &[f32], partials: bool, emit: &mut impl FnMut(Duration, u64, String, bool)) {
        match self {
            Decoder::Utterances(t) => t.push(samples, partials, emit),
            Decoder::Streaming(s) => s.push(samples, partials, emit),
        }
    }

    fn finish(&mut self, emit: &mut impl FnMut(Duration, u64, String, bool)) {
        match self {
            Decoder::Utterances(t) => t.finish(emit),
            Decoder::Streaming(s) => s.finish(emit),
        }
    }

    fn set_expected(&mut self, phrases: &[String]) {
        if let Decoder::Streaming(s) = self {
            s.set_hotwords(phrases);
        }
    }
}

/// Utterance segmentation and decoding, separate from audio capture so it can run on files.
struct Transcriber {
    recognizer: OfflineRecognizer,
    vad: VoiceActivityDetector,
    /// 16 kHz audio since shortly before the current utterance started.
    buffer: Vec<f32>,
    offset: usize,
    speaking: bool,
    utterance: u64,
    clock: Clock,
    next_partial: Duration,
}

impl Transcriber {
    fn new(recognizer: OfflineRecognizer, vad: VoiceActivityDetector, clock: Clock) -> Self {
        Transcriber { recognizer, vad, buffer: Vec::new(), offset: 0, speaking: false, utterance: 1, clock, next_partial: Duration::ZERO }
    }

    fn now(&self) -> Duration {
        match &self.clock {
            Clock::Real(origin) => origin.elapsed(),
            Clock::Simulated(t) => *t,
        }
    }

    /// Feed 16 kHz samples; `emit(at, utterance, text, final)` gets partial and final text, with
    /// the transcriber's time.
    fn push(&mut self, samples: &[f32], partials: bool, emit: &mut impl FnMut(Duration, u64, String, bool)) {
        self.buffer.extend_from_slice(samples);
        while self.offset + VAD_WINDOW <= self.buffer.len() {
            self.vad.accept_waveform(&self.buffer[self.offset..self.offset + VAD_WINDOW]);
            if !self.speaking && self.vad.detected() {
                self.speaking = true;
                self.next_partial = self.now() + Duration::from_millis(500);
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
        if partials && self.speaking && self.now() >= self.next_partial {
            let started = Instant::now();
            let text = decode(&self.recognizer, &mut self.clock, &self.buffer);
            self.next_partial = self.now() + Duration::from_millis(600).max(started.elapsed() * 2);
            if !text.is_empty() {
                emit(self.now(), self.utterance, text, false);
            }
        }
        while let Some(segment) = self.vad.front() {
            self.vad.pop();
            let text = decode(&self.recognizer, &mut self.clock, segment.samples());
            if !text.is_empty() {
                emit(self.now(), self.utterance, text, true);
                self.utterance += 1;
            }
            self.buffer.clear();
            self.offset = 0;
            self.speaking = false;
        }
    }

    /// Decode what is left when listening stops.
    fn finish(&mut self, emit: &mut impl FnMut(Duration, u64, String, bool)) {
        self.vad.flush();
        self.push(&[], false, emit);
    }
}

/* ---------------- Transcribing a recording ---------------- */

/// Text from a recording, at the time (ms from the start of the file) it would have arrived live.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TimedTranscript {
    pub t: u64,
    pub utterance: u64,
    pub text: String,
    #[serde(rename = "final")]
    pub is_final: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileTranscription {
    pub model: String,
    pub audio_ms: u64,
    /// Time spent decoding: compared with `audio_ms`, how hard the model works on this computer.
    pub decode_ms: u64,
    /// The most the model fell behind the audio (it keeps up when this stays near zero).
    pub max_behind_ms: u64,
    pub transcripts: Vec<TimedTranscript>,
}

/// Transcribe a WAV file (a recording) with an installed model, the way listening would have on
/// this computer: the same voice detection, partial results at the same pace, each result stamped
/// with the time it would have arrived. `expected`: the text expected from each time on (ms, sorted),
/// as listening would have been given it (streaming model only). `progress` gets 0..1.
pub fn transcribe_file(models_dir: &Path, model: &str, wav: &Path, expected: &[(u64, Vec<String>)], cancel: &AtomicBool, mut progress: impl FnMut(f32)) -> Result<FileTranscription> {
    let m = catalog_model(model)?;
    if m.engine == Engine::Keywords {
        return Err(err(format!("{} is not a speech model", m.name)));
    }
    if !is_installed(models_dir, m) {
        return Err(err(format!("Download the {} speech model first", m.name)));
    }
    let vad_path = models_dir.join("silero_vad.onnx");
    if fs::metadata(&vad_path).map(|md| md.len() != SILERO_VAD.len() as u64).unwrap_or(true) {
        fs::write(&vad_path, SILERO_VAD)?;
    }
    let mut reader = WavReader::open(wav)?;
    let resampler = if reader.rate as i32 != SAMPLE_RATE { LinearResampler::create(reader.rate as i32, SAMPLE_RATE) } else { None };
    let mut t = Decoder::new(m.engine, &models_dir.join(m.folder), &vad_path, Clock::Simulated(Duration::ZERO)).map_err(err)?;
    let mut next_expected = 0;
    let mut out = FileTranscription { model: m.id.into(), ..Default::default() };
    let mut decode = Duration::ZERO;
    let mut fed = 0u64; // 16 kHz samples
    let chunk = reader.rate as usize / 10; // 100 ms, as an input delivers it
    let mut last_progress = Instant::now();
    loop {
        if cancel.load(Ordering::SeqCst) {
            return Err(err("Cancelled"));
        }
        let samples = reader.read(chunk)?;
        if samples.is_empty() {
            break;
        }
        let samples = match &resampler {
            Some(r) => r.resample(&samples, false),
            None => samples,
        };
        fed += samples.len() as u64;
        // The chunk arrives when its audio has been spoken; the transcriber starts on it then, or
        // later if it is still busy with earlier audio.
        let arrives = Duration::from_millis(fed * 1000 / SAMPLE_RATE as u64);
        while next_expected < expected.len() && expected[next_expected].0 <= arrives.as_millis() as u64 {
            t.set_expected(&expected[next_expected].1);
            next_expected += 1;
        }
        if let Clock::Simulated(now) = t.clock_mut() {
            out.max_behind_ms = out.max_behind_ms.max(now.saturating_sub(arrives).as_millis() as u64);
            *now = (*now).max(arrives);
        }
        let before = t.now();
        t.push(&samples, true, &mut |at, utterance, text, is_final| out.transcripts.push(TimedTranscript { t: at.as_millis() as u64, utterance, text, is_final }));
        decode += t.now().saturating_sub(before);
        if last_progress.elapsed() > Duration::from_millis(250) {
            last_progress = Instant::now();
            progress(reader.progress());
        }
    }
    let before = t.now();
    t.finish(&mut |at, utterance, text, is_final| out.transcripts.push(TimedTranscript { t: at.as_millis() as u64, utterance, text, is_final }));
    decode += t.now().saturating_sub(before);
    out.audio_ms = fed * 1000 / SAMPLE_RATE as u64;
    out.decode_ms = decode.as_millis() as u64;
    progress(1.0);
    Ok(out)
}

/// Reads a PCM WAV file a little at a time (recordings run to hours), mixed to mono.
struct WavReader {
    file: BufReader<fs::File>,
    rate: u32,
    channels: usize,
    bits: u16,
    float: bool,
    left: u64,
    total: u64,
}

impl WavReader {
    fn open(path: &Path) -> Result<Self> {
        let mut file = BufReader::new(fs::File::open(path).map_err(|e| err(format!("Could not open {}: {e}", path.display())))?);
        let mut head = [0u8; 12];
        file.read_exact(&mut head)?;
        if &head[0..4] != b"RIFF" || &head[8..12] != b"WAVE" {
            return Err(err("Not a WAV file"));
        }
        let (mut rate, mut channels, mut bits, mut float) = (0u32, 0usize, 0u16, false);
        loop {
            let mut ch = [0u8; 8];
            file.read_exact(&mut ch).map_err(|_| err("The WAV file has no audio"))?;
            let size = u32::from_le_bytes([ch[4], ch[5], ch[6], ch[7]]) as u64;
            match &ch[0..4] {
                b"fmt " => {
                    let mut f = vec![0u8; size as usize];
                    file.read_exact(&mut f)?;
                    let format = u16::from_le_bytes([f[0], f[1]]);
                    channels = u16::from_le_bytes([f[2], f[3]]) as usize;
                    rate = u32::from_le_bytes([f[4], f[5], f[6], f[7]]);
                    bits = u16::from_le_bytes([f[14], f[15]]);
                    // 0xFFFE (extensible): the real format is in the sub-format; PCM and float share it.
                    float = format == 3 || (format == 0xFFFE && bits == 32 && f.get(24) == Some(&3));
                }
                b"data" => {
                    if rate == 0 || channels == 0 || !(bits == 16 || (bits == 32 && float)) {
                        return Err(err("Only 16-bit or 32-bit float WAV files can be read"));
                    }
                    // A recording cut short (Autopilot quit) may still have its first placeholder size.
                    let total = if size == 0 || size == u32::MAX as u64 { u64::MAX } else { size };
                    return Ok(WavReader { file, rate, channels, bits, float, left: total, total });
                }
                _ => {
                    io::copy(&mut (&mut file).take(size + (size & 1)), &mut io::sink())?;
                }
            }
        }
    }

    /// Up to `frames` mono samples; empty at the end.
    fn read(&mut self, frames: usize) -> Result<Vec<f32>> {
        let width = (self.bits / 8) as usize * self.channels;
        let want = (frames * width) as u64;
        let mut bytes = Vec::with_capacity(want.min(self.left) as usize);
        (&mut self.file).take(want.min(self.left)).read_to_end(&mut bytes)?;
        let whole = bytes.len() - bytes.len() % width;
        self.left = self.left.saturating_sub(bytes.len() as u64);
        let sample = |b: &[u8]| -> f32 {
            if self.float { f32::from_le_bytes([b[0], b[1], b[2], b[3]]) } else { i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0 }
        };
        let size = (self.bits / 8) as usize;
        Ok(bytes[..whole].chunks(width).map(|frame| frame.chunks(size).map(sample).sum::<f32>() / self.channels as f32).collect())
    }

    fn progress(&self) -> f32 {
        if self.total == u64::MAX { 0.0 } else { 1.0 - self.left as f32 / self.total.max(1) as f32 }
    }
}

/// Development only: `ALTAR_SPEECH_DEV_WAV=<file>` makes listening hear a WAV file, in real time,
/// instead of the audio input (then silence), so the whole path can be tried without a microphone.
#[cfg(debug_assertions)]
fn dev_feed(path: &str, tx: mpsc::Sender<Vec<f32>>) -> std::result::Result<(u32, String), String> {
    let mut reader = WavReader::open(Path::new(path)).map_err(|e| e.0)?;
    let rate = reader.rate;
    let name = format!("Test audio ({})", Path::new(path).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    eprintln!("[speech] hearing {path} instead of the audio input");
    thread::Builder::new()
        .name("speech-test-audio".into())
        .spawn(move || {
            let start = Instant::now();
            let chunk = rate as usize / 10;
            let mut sent = 0u64;
            loop {
                let mut samples = reader.read(chunk).unwrap_or_default();
                if samples.is_empty() {
                    samples = vec![0.0; chunk];
                }
                sent += samples.len() as u64;
                if tx.send(samples).is_err() {
                    return;
                }
                let due = Duration::from_millis(sent * 1000 / rate as u64);
                thread::sleep(due.saturating_sub(start.elapsed()));
            }
        })
        .map_err(|e| e.to_string())?;
    Ok((rate, name))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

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

        let mut t = Transcriber::new(create_recognizer(engine, &dir).unwrap(), create_vad(&vad).unwrap(), Clock::Real(Instant::now()));
        let mut finals = Vec::new();
        let mut emit = |_at: Duration, u: u64, text: String, is_final: bool| {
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

    /// Runs only when SPEECH_TEST_MODELS (a models folder) and SPEECH_TEST_WAV are set:
    ///   SPEECH_TEST_MODELS=~/Library/Application\ Support/com.milton-black.altar-studio/speech-models SPEECH_TEST_WAV=x.wav cargo test transcribes_a_file -- --nocapture
    #[test]
    fn transcribes_a_file_with_live_timing() {
        let (Ok(models), Ok(wav)) = (std::env::var("SPEECH_TEST_MODELS"), std::env::var("SPEECH_TEST_WAV")) else { return };
        let model = std::env::var("SPEECH_TEST_MODEL").unwrap_or_else(|_| DEFAULT_MODEL.into());
        let expected: Vec<(u64, Vec<String>)> = std::env::var("SPEECH_TEST_EXPECTED").ok().map(|t| vec![(0, expected_phrases(&t.split('|').map(String::from).collect::<Vec<_>>()))]).unwrap_or_default();
        let out = transcribe_file(Path::new(&models), &model, Path::new(&wav), &expected, &AtomicBool::new(false), |_| {}).unwrap();
        for t in &out.transcripts {
            println!("{:>7} ms {} #{}: {}", t.t, if t.is_final { "final  " } else { "partial" }, t.utterance, t.text);
        }
        println!("{} ms of audio, {} ms decoding, at most {} ms behind", out.audio_ms, out.decode_ms, out.max_behind_ms);
        assert!(out.transcripts.iter().any(|t| t.is_final));
        // Times only go forward, and nothing arrives before its audio could have been heard.
        assert!(out.transcripts.windows(2).all(|w| w[0].t <= w[1].t));
        assert!(out.transcripts.last().unwrap().t <= out.audio_ms + out.decode_ms + 1000);
    }

    #[test]
    fn reads_wav_files_a_little_at_a_time() {
        let path = std::env::temp_dir().join(format!("altar-wav-test-{}.wav", std::process::id()));
        // 16-bit stereo at 8 kHz: 0.25 s of a ramp, left and right opposite.
        let frames: Vec<(i16, i16)> = (0..2000).map(|i| (i as i16 * 10, -(i as i16) * 10)).collect();
        let mut bytes = Vec::new();
        let data = (frames.len() * 4) as u32;
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&8000u32.to_le_bytes());
        bytes.extend_from_slice(&32000u32.to_le_bytes());
        bytes.extend_from_slice(&4u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"LIST");
        bytes.extend_from_slice(&3u32.to_le_bytes());
        bytes.extend_from_slice(b"abc\0");
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data.to_le_bytes());
        for (l, r) in &frames {
            bytes.extend_from_slice(&l.to_le_bytes());
            bytes.extend_from_slice(&r.to_le_bytes());
        }
        fs::write(&path, &bytes).unwrap();
        let mut r = WavReader::open(&path).unwrap();
        assert_eq!((r.rate, r.channels), (8000, 2));
        let first = r.read(800).unwrap();
        assert_eq!(first.len(), 800);
        assert!(first.iter().all(|x| x.abs() < 1e-6), "stereo opposites mix to silence");
        assert!((r.progress() - 0.4).abs() < 0.01);
        let mut n = first.len();
        loop {
            let more = r.read(800).unwrap();
            if more.is_empty() {
                break;
            }
            n += more.len();
        }
        assert_eq!(n, 2000);
        fs::remove_file(&path).unwrap();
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
        let mut t = Transcriber::new(create_recognizer(Engine::Moonshine, &dir).unwrap(), create_vad(&vad).unwrap(), Clock::Real(Instant::now()));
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
        let mut emit = |_at: Duration, u: u64, text: String, is_final: bool| {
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
