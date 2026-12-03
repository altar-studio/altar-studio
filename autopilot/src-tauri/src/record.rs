//! Recording a service (Phase 3), only with the church's permission and only when the operator
//! starts it. A recording is a folder on this computer; nothing is uploaded:
//!
//! - `audio.wav`: what Autopilot heard, 16 kHz mono, kept in step with the recording's clock (a
//!   stretch when listening was off is silence), so the audio can be transcribed again with
//!   another model and land at the same times;
//! - `events.jsonl`: everything the follower was given, with its time in ms from the start (`t`):
//!   Live and the settings as the window saw them (`view`), the live item's text (`item`), every
//!   transcript and spotted lyric line, and every command Autopilot sent with Altar Studio's answer;
//! - `meta.json`: when, which versions, model, input and computer;
//! - `transcript-<model>.jsonl`: added by measuring, the audio transcribed again with a model.
//!
//! Replaying the events through the follower (autopilot/src/measure/) shows what Autopilot would
//! have done with other settings or another model, against what the operator really did.

use std::fs::{self, File, OpenOptions};
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use autopilot_link as wire;
use serde::Serialize;
use serde_json::{Value, json};
use tauri::{AppHandle, Emitter, Manager};

use crate::{App, View};

const RATE: u64 = 16_000;
/// A recording stops by itself after this long (one forgotten at the end of a service).
const LONGEST: Duration = Duration::from_secs(4 * 3600);
/// Gaps in the audio longer than this are filled with silence, to stay on the recording's clock.
const GAP_SAMPLES: u64 = RATE / 2;

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RecordingView {
    pub id: String,
    /// When it started (ms since the epoch).
    pub started: u64,
    pub bytes: u64,
}

struct Recording {
    id: String,
    folder: PathBuf,
    started: Instant,
    started_wall: u64,
    wav: BufWriter<File>,
    samples: u64,
    header_samples: u64,
    events: BufWriter<File>,
    /// The follower's part of the view and the live item, as last written.
    last_view: String,
    last_item: Option<(String, i64)>,
    last_listening: String,
    meta: Value,
    counts: Counts,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Counts {
    transcripts: u32,
    commands: u32,
    live_changes: u32,
}

#[derive(Default)]
pub struct Recorder {
    current: Mutex<Option<Recording>>,
}

impl Recording {
    fn t(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }

    fn write(&mut self, mut event: Value) {
        if let Value::Object(map) = &mut event {
            map.insert("t".into(), json!(self.t()));
        }
        let _ = writeln!(self.events, "{event}");
    }

    fn audio(&mut self, samples: &[f32]) {
        // Where the audio should be by now: pad with silence if listening was off for a while.
        let due = self.started.elapsed().as_millis() as u64 * RATE / 1000;
        if self.samples + samples.len() as u64 + GAP_SAMPLES < due {
            let gap = due - samples.len() as u64 - self.samples;
            let zeros = [0u8; 3200];
            let mut left = gap * 2;
            while left > 0 {
                let n = left.min(zeros.len() as u64) as usize;
                let _ = self.wav.write_all(&zeros[..n]);
                left -= n as u64;
            }
            self.samples += gap;
        }
        let mut bytes = Vec::with_capacity(samples.len() * 2);
        for s in samples {
            bytes.extend_from_slice(&((s.clamp(-1.0, 1.0) * 32767.0) as i16).to_le_bytes());
        }
        let _ = self.wav.write_all(&bytes);
        self.samples += samples.len() as u64;
        // Keep the header's sizes current, so a recording cut short (a crash) still plays.
        if self.samples - self.header_samples > RATE * 10 {
            self.fix_header();
        }
    }

    fn fix_header(&mut self) {
        let _ = self.wav.flush();
        let data = (self.samples * 2).min(u32::MAX as u64 - 36) as u32;
        let file = self.wav.get_mut();
        let _ = file.seek(SeekFrom::Start(4)).and_then(|_| file.write_all(&(36 + data).to_le_bytes()));
        let _ = file.seek(SeekFrom::Start(40)).and_then(|_| file.write_all(&data.to_le_bytes()));
        let _ = file.seek(SeekFrom::End(0));
        self.header_samples = self.samples;
        let _ = self.events.flush();
    }

    fn finish(mut self) -> String {
        self.write(json!({ "type": "end" }));
        self.fix_header();
        let _ = self.events.flush();
        let (duration, audio, counts) = (self.t(), self.samples * 1000 / RATE, json!(self.counts));
        if let Value::Object(m) = &mut self.meta {
            m.insert("ended".into(), json!(wire::now_ms()));
            m.insert("durationMs".into(), json!(duration));
            m.insert("audioMs".into(), json!(audio));
            m.insert("counts".into(), counts);
        }
        let _ = fs::write(self.folder.join("meta.json"), serde_json::to_string_pretty(&self.meta).unwrap_or_default());
        self.id
    }
}

fn wav_header() -> [u8; 44] {
    let mut h = [0u8; 44];
    h[0..4].copy_from_slice(b"RIFF");
    h[4..8].copy_from_slice(&36u32.to_le_bytes());
    h[8..16].copy_from_slice(b"WAVEfmt ");
    h[16..20].copy_from_slice(&16u32.to_le_bytes());
    h[20..22].copy_from_slice(&1u16.to_le_bytes()); // PCM
    h[22..24].copy_from_slice(&1u16.to_le_bytes()); // mono
    h[24..28].copy_from_slice(&(RATE as u32).to_le_bytes());
    h[28..32].copy_from_slice(&(RATE as u32 * 2).to_le_bytes());
    h[32..34].copy_from_slice(&2u16.to_le_bytes());
    h[34..36].copy_from_slice(&16u16.to_le_bytes());
    h[36..40].copy_from_slice(b"data");
    h
}

/// The part of the view the follower is given (driver.ts `apply`), with the operator's hold on the
/// recording's clock.
fn follow_view(v: &View, started_wall: u64) -> Value {
    json!({
        "type": "view",
        "link": v.link,
        "types": v.types,
        "paused": v.paused,
        "auto": v.auto,
        "live": v.live,
        "holdUntil": v.hold_until.map(|h| h.saturating_sub(started_wall)),
        "planned": v.planned,
    })
}

pub fn recordings_dir(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_local_data_dir().ok().map(|d| d.join("recordings"))
}

impl Recorder {
    pub fn is_on(&self) -> bool {
        self.current.lock().map(|c| c.is_some()).unwrap_or(false)
    }

    pub fn current_id(&self) -> Option<String> {
        self.current.lock().ok().and_then(|c| c.as_ref().map(|r| r.id.clone()))
    }

    pub fn view(&self) -> Option<RecordingView> {
        let c = self.current.lock().ok()?;
        let r = c.as_ref()?;
        Some(RecordingView { id: r.id.clone(), started: r.started_wall, bytes: 44 + r.samples * 2 })
    }

    fn with(&self, f: impl FnOnce(&mut Recording)) {
        if let Ok(mut c) = self.current.lock() {
            if let Some(r) = c.as_mut() {
                f(r);
            }
        }
    }

    pub fn start(&self, dir: &Path, v: &View, meta: Value) -> Result<String, String> {
        let mut c = self.current.lock().map_err(|_| "lock poisoned")?;
        if let Some(r) = c.as_ref() {
            return Ok(r.id.clone());
        }
        let id = chrono_id();
        let folder = dir.join(&id);
        fs::create_dir_all(&folder).map_err(|e| format!("Could not create the recording folder: {e}"))?;
        let mut wav = BufWriter::new(File::create(folder.join("audio.wav")).map_err(|e| e.to_string())?);
        wav.write_all(&wav_header()).map_err(|e| e.to_string())?;
        let events = BufWriter::new(OpenOptions::new().create(true).append(true).open(folder.join("events.jsonl")).map_err(|e| e.to_string())?);
        let started_wall = wire::now_ms();
        let meta = {
            let mut m = meta;
            if let Value::Object(map) = &mut m {
                map.insert("version".into(), json!(1));
                map.insert("id".into(), json!(id));
                map.insert("started".into(), json!(started_wall));
                map.insert("sampleRate".into(), json!(RATE));
            }
            m
        };
        let _ = fs::write(folder.join("meta.json"), serde_json::to_string_pretty(&meta).unwrap_or_default());
        let mut r = Recording {
            id: id.clone(),
            folder,
            started: Instant::now(),
            started_wall,
            wav,
            samples: 0,
            header_samples: 0,
            events,
            last_view: String::new(),
            last_item: None,
            last_listening: String::new(),
            meta,
            counts: Counts::default(),
        };
        // Where things stand as it starts.
        if let Some(item) = &v.item {
            r.last_item = Some((item.item_id.clone(), item.source_revision));
            r.write(json!({ "type": "item", "item": item }));
        }
        let fv = follow_view(v, started_wall);
        r.last_view = fv.to_string();
        r.write(fv);
        *c = Some(r);
        Ok(id)
    }

    /// Stop recording; returns the recording's id.
    pub fn stop(&self) -> Option<String> {
        let r = self.current.lock().ok()?.take()?;
        Some(r.finish())
    }

    /// The view changed: write the follower's part of it, and the live item when it changes.
    pub fn view_changed(&self, v: &View) {
        self.with(|r| {
            if let Some(item) = &v.item {
                let key = (item.item_id.clone(), item.source_revision);
                if r.last_item.as_ref() != Some(&key) {
                    r.last_item = Some(key);
                    r.write(json!({ "type": "item", "item": item }));
                }
            }
            let fv = follow_view(v, r.started_wall);
            let key = fv.to_string();
            if key != r.last_view {
                let live_key = |s: &str| serde_json::from_str::<Value>(s).ok().and_then(|x| x.get("live").map(|l| (l.get("itemId").cloned(), l.get("index").cloned())));
                if live_key(&key) != live_key(&r.last_view) {
                    r.counts.live_changes += 1;
                }
                r.last_view = key;
                r.write(fv);
            }
        });
    }

    pub fn audio(&self, samples: &[f32]) {
        self.with(|r| r.audio(samples));
    }

    pub fn transcript(&self, utterance: u64, text: &str, is_final: bool) {
        self.with(|r| {
            r.counts.transcripts += 1;
            r.write(json!({ "type": "transcript", "utterance": utterance, "text": text, "final": is_final }));
        });
    }

    pub fn lyric(&self, song: &str, text: &str) {
        self.with(|r| r.write(json!({ "type": "lyric", "song": song, "text": text })));
    }

    pub fn command(&self, id: &str, command: &wire::Command) {
        self.with(|r| {
            r.counts.commands += 1;
            r.write(json!({ "type": "command", "id": id, "command": command }));
        });
    }

    pub fn result(&self, id: &str, accepted: bool, refusal: Option<wire::Refusal>, revision: u64, previewed: bool) {
        self.with(|r| r.write(json!({ "type": "result", "id": id, "accepted": accepted, "refusal": refusal, "revision": revision, "previewed": previewed })));
    }

    pub fn listening(&self, state: &str, model: Option<&str>, input: Option<&str>) {
        self.with(|r| {
            let e = json!({ "type": "listening", "state": state, "model": model, "input": input });
            let key = e.to_string();
            if key != r.last_listening {
                r.last_listening = key;
                r.write(e);
            }
        });
    }

    /// Stop a recording left running too long. Returns true if it stopped one.
    pub fn stop_if_too_long(&self) -> bool {
        let long = self.current.lock().ok().is_some_and(|c| c.as_ref().is_some_and(|r| r.started.elapsed() > LONGEST));
        long && self.stop().is_some()
    }
}

/// "2026-12-03 10-15-42": sorts by time and reads well in a file browser.
fn chrono_id() -> String {
    chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string()
}

/* ---------------- The recordings on this computer ---------------- */

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSummary {
    pub id: String,
    pub started: Option<u64>,
    pub duration_ms: Option<u64>,
    pub bytes: u64,
    /// Models it has been transcribed with again.
    pub transcribed: Vec<String>,
    /// The live items' titles, for telling recordings apart.
    pub titles: Vec<String>,
    pub recording: bool,
}

pub fn list(dir: &Path, current: Option<&str>) -> Vec<RecordingSummary> {
    let Ok(entries) = fs::read_dir(dir) else { return vec![] };
    let mut out: Vec<RecordingSummary> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().join("events.jsonl").is_file())
        .map(|e| {
            let folder = e.path();
            let id = e.file_name().to_string_lossy().into_owned();
            let meta: Value = fs::read_to_string(folder.join("meta.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
            let bytes = fs::read_dir(&folder).map(|d| d.filter_map(|f| f.ok()?.metadata().ok()).map(|m| m.len()).sum()).unwrap_or(0);
            let mut transcribed: Vec<String> = fs::read_dir(&folder)
                .map(|d| {
                    d.filter_map(|f| {
                        let name = f.ok()?.file_name().to_string_lossy().into_owned();
                        Some(name.strip_prefix("transcript-")?.strip_suffix(".jsonl")?.to_string())
                    })
                    .collect()
                })
                .unwrap_or_default();
            transcribed.sort();
            RecordingSummary {
                recording: current == Some(id.as_str()),
                started: meta.get("started").and_then(Value::as_u64),
                duration_ms: meta.get("durationMs").and_then(Value::as_u64),
                titles: titles(&folder.join("events.jsonl")),
                id,
                bytes,
                transcribed,
            }
        })
        .collect();
    out.sort_by(|a, b| b.id.cmp(&a.id));
    out
}

/// The titles of the items that were live, in order, without repeats (at most 6).
fn titles(events: &Path) -> Vec<String> {
    let Ok(text) = fs::read_to_string(events) else { return vec![] };
    let mut out: Vec<String> = Vec::new();
    for line in text.lines().filter(|l| l.contains(r#""type":"view""#)) {
        let Some(title) = serde_json::from_str::<Value>(line).ok().and_then(|v| v.get("live")?.get("title")?.as_str().map(String::from)) else { continue };
        if !out.contains(&title) {
            out.push(title);
            if out.len() == 6 {
                break;
            }
        }
    }
    out
}

/// A recording folder by id, refusing anything that is not one (no paths from the window).
pub fn folder(dir: &Path, id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || id.contains(['/', '\\']) || id.starts_with('.') {
        return Err("Unknown recording".into());
    }
    let f = dir.join(id);
    if f.join("events.jsonl").is_file() { Ok(f) } else { Err("Unknown recording".into()) }
}

/// Recorder events tie-in: the speech thread and the link call these through the app state.
pub fn recorder(app: &AppHandle) -> Arc<Recorder> {
    app.state::<Arc<Recorder>>().inner().clone()
}

/// Tell the window and Altar Studio that recording started or stopped.
pub fn changed(app: &AppHandle) {
    let rec = recorder(app).view();
    crate::update(app, |v| v.recording = rec);
    crate::listen::report(app);
    let _ = app.emit("recordings:changed", ());
}

/// Every minute: keep the window's size current, and stop a recording left running for hours.
pub fn watch(app: AppHandle) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(Duration::from_secs(30));
            let r = recorder(&app);
            if r.stop_if_too_long() {
                crate::update(&app, |v| v.message = Some("Recording stopped after 4 hours".into()));
                changed(&app);
            } else if r.is_on() {
                let rec = r.view();
                crate::update(&app, |v| v.recording = rec);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_recording_keeps_audio_on_its_clock_and_writes_its_events() {
        let dir = std::env::temp_dir().join(format!("altar-rec-test-{}", std::process::id()));
        let rec = Recorder::default();
        let v = View { link: "connected", ..View::default() };
        let id = rec.start(&dir, &v, json!({ "app": "test" })).unwrap();
        assert!(rec.is_on());
        rec.audio(&[0.5; 1600]);
        rec.transcript(10_001, "for god so loved", false);
        rec.command("c1", &wire::Command::Step);
        // Listening was off for a while: the next audio lands at its time, after silence.
        if let Ok(mut c) = rec.current.lock() {
            c.as_mut().unwrap().started -= Duration::from_secs(3);
        }
        rec.audio(&[0.5; 1600]);
        assert_eq!(rec.stop(), Some(id.clone()));
        let folder = dir.join(&id);
        let wav = fs::read(folder.join("audio.wav")).unwrap();
        let samples = (wav.len() - 44) / 2;
        assert!(samples >= 3 * 16_000 && samples < 3 * 16_000 + 3200, "{samples} samples");
        assert_eq!(u32::from_le_bytes(wav[40..44].try_into().unwrap()) as usize, samples * 2);
        let events = fs::read_to_string(folder.join("events.jsonl")).unwrap();
        let kinds: Vec<String> = events.lines().map(|l| serde_json::from_str::<Value>(l).unwrap()["type"].as_str().unwrap().to_string()).collect();
        assert_eq!(kinds, ["view", "transcript", "command", "end"]);
        let meta: Value = serde_json::from_str(&fs::read_to_string(folder.join("meta.json")).unwrap()).unwrap();
        assert_eq!(meta["counts"]["commands"], 1);
        assert_eq!(list(&dir, None)[0].id, id);
        assert!(super::folder(&dir, "../x").is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}

/* ---------------- Commands ---------------- */

/// Start recording the service. `permission`: the operator confirmed the church allows it.
#[tauri::command]
pub fn recording_start(app: AppHandle, permission: bool) -> Result<String, String> {
    if !permission {
        return Err("Record only with the church's permission".into());
    }
    let dir = recordings_dir(&app).ok_or("No folder for recordings")?;
    let shared = app.state::<Arc<App>>();
    let v = shared.view.lock().map_err(|_| "lock poisoned")?.clone();
    let speech = crate::listen::status(&app);
    let meta = json!({
        "app": format!("Autopilot {}", v.version),
        "studioVersion": v.studio_version,
        "studio": v.studio_name,
        "mode": if shared.launch.is_some() { "same computer" } else { "network" },
        "model": v.model,
        "input": speech.input,
        "machine": altar_speech::machine(),
        "types": v.types,
        "lyricSpotting": v.lyric_spotting,
        "permission": true,
    });
    let id = recorder(&app).start(&dir, &v, meta)?;
    // The listener's current state, so the recording knows the model and input from the start.
    recorder(&app).listening(speech.state, speech.model.as_deref(), speech.input.as_deref());
    changed(&app);
    Ok(id)
}

#[tauri::command]
pub fn recording_stop(app: AppHandle) -> Option<String> {
    let id = recorder(&app).stop();
    changed(&app);
    id
}

#[tauri::command]
pub fn recordings_list(app: AppHandle) -> Vec<RecordingSummary> {
    let current = recorder(&app).current_id();
    recordings_dir(&app).map(|d| list(&d, current.as_deref())).unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingData {
    pub id: String,
    pub meta: Value,
    /// events.jsonl as it is.
    pub events: String,
    /// transcript-<model>.jsonl files, by model.
    pub transcripts: std::collections::BTreeMap<String, String>,
}

#[tauri::command]
pub fn recording_read(app: AppHandle, id: String) -> Result<RecordingData, String> {
    let dir = recordings_dir(&app).ok_or("No folder for recordings")?;
    let f = folder(&dir, &id)?;
    let meta = fs::read_to_string(f.join("meta.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or(Value::Null);
    let events = fs::read_to_string(f.join("events.jsonl")).map_err(|e| e.to_string())?;
    let mut transcripts = std::collections::BTreeMap::new();
    for entry in fs::read_dir(&f).map_err(|e| e.to_string())?.filter_map(|e| e.ok()) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if let Some(model) = name.strip_prefix("transcript-").and_then(|n| n.strip_suffix(".jsonl")) {
            transcripts.insert(model.to_string(), fs::read_to_string(entry.path()).unwrap_or_default());
        }
    }
    Ok(RecordingData { id, meta, events, transcripts })
}

/// Delete a recording from this computer (the window asks first).
#[tauri::command]
pub fn recording_delete(app: AppHandle, id: String) -> Result<(), String> {
    if recorder(&app).current_id().as_deref() == Some(id.as_str()) {
        return Err("Stop recording first".into());
    }
    let dir = recordings_dir(&app).ok_or("No folder for recordings")?;
    fs::remove_dir_all(folder(&dir, &id)?).map_err(|e| format!("Could not delete the recording: {e}"))?;
    let _ = app.emit("recordings:changed", ());
    Ok(())
}

/// Show a recording's folder in Finder or Explorer (to copy it for someone measuring).
#[tauri::command]
pub fn recording_reveal(app: AppHandle, id: String) -> Result<(), String> {
    let dir = recordings_dir(&app).ok_or("No folder for recordings")?;
    let f = folder(&dir, &id)?;
    #[cfg(target_os = "macos")]
    let r = std::process::Command::new("open").arg(&f).spawn();
    #[cfg(windows)]
    let r = std::process::Command::new("explorer").arg(&f).spawn();
    #[cfg(not(any(target_os = "macos", windows)))]
    let r = std::process::Command::new("xdg-open").arg(&f).spawn();
    r.map(|_| ()).map_err(|e| format!("Could not open the folder: {e}"))
}

static CANCEL_TRANSCRIBE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TranscribeProgress {
    id: String,
    model: String,
    progress: f32,
}

/// Transcribe a recording's audio again with a model, as listening would have on this computer
/// (for measuring). Not while Autopilot is listening: it would slow the live service down.
#[tauri::command]
pub async fn recording_transcribe(app: AppHandle, id: String, model: String) -> Result<String, String> {
    if matches!(crate::listen::status(&app).state, "loading" | "listening") {
        return Err("Autopilot is listening. Measure after the service, when it is off.".into());
    }
    if recorder(&app).current_id().as_deref() == Some(id.as_str()) {
        return Err("Stop recording first".into());
    }
    let dir = recordings_dir(&app).ok_or("No folder for recordings")?;
    let f = folder(&dir, &id)?;
    let models_dir = app.state::<Arc<App>>().models_dir.clone();
    CANCEL_TRANSCRIBE.store(false, std::sync::atomic::Ordering::SeqCst);
    let worker = app.clone();
    let (rid, rmodel) = (id.clone(), model.clone());
    let wav = f.join("audio.wav");
    // The text expected as the recording was made (used only where biasing is on: streaming.rs).
    let expected = fs::read_to_string(f.join("events.jsonl")).map(|e| altar_speech::expected_timeline(&e)).unwrap_or_default();
    let result = tauri::async_runtime::spawn_blocking(move || {
        altar_speech::transcribe_file(&models_dir, &rmodel, &wav, &expected, &CANCEL_TRANSCRIBE, |progress| {
            let _ = worker.emit("recordings:progress", TranscribeProgress { id: rid.clone(), model: rmodel.clone(), progress });
        })
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.0)?;
    let mut text = json!({ "type": "meta", "model": result.model, "audioMs": result.audio_ms, "decodeMs": result.decode_ms, "maxBehindMs": result.max_behind_ms, "machine": altar_speech::machine() }).to_string();
    text.push('\n');
    for t in &result.transcripts {
        text.push_str(&serde_json::to_string(t).unwrap_or_default());
        text.push('\n');
    }
    fs::write(f.join(format!("transcript-{model}.jsonl")), text).map_err(|e| format!("Could not save the transcript: {e}"))?;
    let _ = app.emit("recordings:changed", ());
    Ok(model)
}

#[tauri::command]
pub fn recording_transcribe_cancel() {
    CANCEL_TRANSCRIBE.store(true, std::sync::atomic::Ordering::SeqCst);
}
