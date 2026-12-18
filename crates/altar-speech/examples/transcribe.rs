//! Transcribe an Autopilot recording with a speech model, the way listening would have on this
//! computer, for measuring (Phase 3). Writes `transcript-<model>.jsonl` beside the recording's
//! audio and prints how hard the model worked.
//!
//!   cargo run --release --example transcribe -- <models folder> <model id> <recording folder>
//!
//! Model ids: moonshine-base-en (Standard), parakeet-tdt-0.6b-v2-en (Accurate), moonshine-tiny-en,
//! nemo-streaming-en (Streaming). With ALTAR_SPEECH_BIAS=1 the streaming model is biased toward the
//! live item's text as it was during the recording (off in the apps: see streaming.rs) and the
//! result goes to `transcript-<model>-biased.jsonl`, to compare.

use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let biased = std::env::var("ALTAR_SPEECH_BIAS").is_ok();
    let [models, model, recording] = args.as_slice() else {
        eprintln!("usage: transcribe <models folder> <model id> <recording folder>");
        std::process::exit(2);
    };
    let dir = PathBuf::from(recording);
    let wav = if dir.is_dir() { dir.join("audio.wav") } else { dir.clone() };
    let out_dir = if dir.is_dir() { dir.clone() } else { dir.parent().map(PathBuf::from).unwrap_or_default() };
    let expected = if !biased { vec![] } else { std::fs::read_to_string(out_dir.join("events.jsonl")).map(|e| altar_speech::expected_timeline(&e)).unwrap_or_default() };
    let m = altar_speech::machine();
    eprintln!("{} · {} model", m.summary, model);
    let result = altar_speech::transcribe_file(&PathBuf::from(models), model, &wav, &expected, &AtomicBool::new(false), |p| {
        eprint!("\r{:>3}%", (p * 100.0).round());
        let _ = std::io::stderr().flush();
    });
    eprintln!();
    let t = match result {
        Ok(t) => t,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    let path = out_dir.join(format!("transcript-{model}{}.jsonl", if biased { "-biased" } else { "" }));
    let mut f = std::io::BufWriter::new(std::fs::File::create(&path).expect("write the transcript"));
    writeln!(f, "{}", serde_json::json!({ "type": "meta", "model": t.model, "audioMs": t.audio_ms, "decodeMs": t.decode_ms, "maxBehindMs": t.max_behind_ms, "machine": m })).unwrap();
    for x in &t.transcripts {
        writeln!(f, "{}", serde_json::to_string(x).unwrap()).unwrap();
    }
    println!(
        "{}: {} results, {:.1} min of audio, decoding took {:.0}% of real time, at most {:.1} s behind",
        path.display(),
        t.transcripts.len(),
        t.audio_ms as f64 / 60_000.0,
        t.decode_ms as f64 * 100.0 / t.audio_ms.max(1) as f64,
        t.max_behind_ms as f64 / 1000.0
    );
}
