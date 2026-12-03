//! Streaming speech recognition (Phase 4): words arrive while they are spoken, about a second
//! sooner than the utterance-by-utterance models, which an Auto move at the end of a sung line needs.
//!
//! The model is NVIDIA's streaming FastConformer transducer (80 ms look-ahead, int8, from the
//! sherpa-onnx releases). sherpa-onnx ends an utterance itself after a pause (endpointing), so no
//! voice detection is needed. One stream serves a whole listening session.
//!
//! **Biasing toward the expected words** (the live item's text, "hotwords") is built but off: it
//! needs a stream per item, and with this model (sherpa-onnx 2.0.3) a stream created after audio has
//! gone through the recognizer recognises worse, phrases or not ("kindness" became "this", lines were
//! split) — on test audio it made results worse at every boost tried. Expected words are used by the
//! follower instead, which only matches what it hears against the live item's own lines. Set
//! `ALTAR_SPEECH_BIAS=1` to try it again (a newer sherpa-onnx, another model); [`Pieces`] writes the
//! phrases in the model's own word pieces (checked against 65 of its words: all the same).

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

use sherpa_onnx::{OnlineRecognizer, OnlineRecognizerConfig, OnlineStream};

use crate::{Clock, SAMPLE_RATE};

pub(crate) const FILES: &[&str] = &["encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"];

/// The boost per word piece of an expected phrase, when biasing is on; higher makes it hear expected
/// words that were not said (at 10 it sang the hymn's other verses into the sermon).
const HOTWORD_SCORE: f32 = 1.5;

/// Biasing toward expected words: off (see the module notes), `ALTAR_SPEECH_BIAS=1` to measure it.
fn biasing() -> bool {
    std::env::var("ALTAR_SPEECH_BIAS").is_ok()
}
/// At most this many phrases are given (a long sermon's slides).
const MAX_PHRASES: usize = 400;
/// Partial text at most this often: the follower works line by line, and every partial also goes
/// to Altar Studio.
const PARTIAL_EVERY: Duration = Duration::from_millis(200);

pub(crate) fn create_recognizer(dir: &Path) -> Result<OnlineRecognizer, String> {
    let file = |f: &str| Some(dir.join(f).to_string_lossy().into_owned());
    let mut c = OnlineRecognizerConfig::default();
    c.model_config.transducer.encoder = file("encoder.int8.onnx");
    c.model_config.transducer.decoder = file("decoder.int8.onnx");
    c.model_config.transducer.joiner = file("joiner.int8.onnx");
    c.model_config.tokens = file("tokens.txt");
    c.model_config.provider = Some("cpu".into());
    c.model_config.num_threads = std::thread::available_parallelism().map(|n| (n.get() / 2).clamp(1, 4) as i32).unwrap_or(2);
    // Biasing needs beam search; without it, greedy search gave the same text for less work.
    if biasing() {
        c.decoding_method = Some("modified_beam_search".into());
        c.max_active_paths = 4;
        // ALTAR_SPEECH_HOTWORD_SCORE tries other strengths on recordings.
        c.hotwords_score = std::env::var("ALTAR_SPEECH_HOTWORD_SCORE").ok().and_then(|v| v.parse().ok()).unwrap_or(HOTWORD_SCORE);
    } else {
        c.decoding_method = Some("greedy_search".into());
    }
    // An utterance ends after 1.2 s with nothing said, 0.5 s after speech, or at 12 s (preachers
    // rarely pause; text keeps arriving).
    c.enable_endpoint = true;
    c.rule1_min_trailing_silence = 1.2;
    c.rule2_min_trailing_silence = 0.5;
    c.rule3_min_utterance_length = 12.0;
    OnlineRecognizer::create(&c).ok_or_else(|| "Could not load the streaming speech model. Try removing and downloading it again.".to_string())
}

/* ---------------- Expected phrases as the model's word pieces ---------------- */

/// The model's vocabulary, for writing phrases in its own pieces. Its tokenizer is a sentencepiece
/// unigram model, whose vocabulary is ordered from the likeliest piece down; the scores themselves
/// are not in the model's files. A word is split the cheapest way, each piece costing about its
/// rank's logarithm (Zipf) plus a constant. On the model's own transcripts of 72 different words,
/// this matched every split it made (longest-first matched 65, merging by rank 48).
pub(crate) struct Pieces {
    rank: HashMap<String, usize>,
    longest: usize,
}

impl Pieces {
    pub(crate) fn load(tokens: &Path) -> Result<Self, String> {
        let text = fs::read_to_string(tokens).map_err(|e| format!("Could not read the model's tokens: {e}"))?;
        let rank: HashMap<String, usize> = text
            .lines()
            .filter_map(|l| l.rsplit_once(' '))
            .filter(|(p, _)| !p.starts_with('<'))
            .filter_map(|(p, id)| Some((p.to_string(), id.parse().ok()?)))
            .collect();
        let longest = rank.keys().map(|p| p.chars().count()).max().unwrap_or(1);
        Ok(Pieces { rank, longest })
    }

    /// A word as pieces ("▁" marks the start of a word). None if some letter has no piece.
    fn word(&self, word: &str) -> Option<Vec<String>> {
        let chars: Vec<char> = format!("▁{word}").chars().collect();
        let n = chars.len();
        // best[i]: the cheapest split of the first i characters (cost, where the last piece starts).
        let mut best: Vec<Option<(f64, usize)>> = vec![None; n + 1];
        best[0] = Some((0.0, 0));
        for i in 0..n {
            let Some((cost, _)) = best[i] else { continue };
            for j in i + 1..=(i + self.longest).min(n) {
                let piece: String = chars[i..j].iter().collect();
                let Some(rank) = self.rank.get(&piece) else { continue };
                let c = cost + ((*rank + 2) as f64).ln() + 2.0;
                if best[j].is_none_or(|(b, _)| c < b) {
                    best[j] = Some((c, i));
                }
            }
        }
        best[n]?;
        let mut pieces = Vec::new();
        let mut j = n;
        while j > 0 {
            let (_, i) = best[j]?;
            pieces.push(chars[i..j].iter().collect());
            j = i;
        }
        pieces.reverse();
        Some(pieces)
    }

    /// Phrases as hotwords, one a line, in pieces separated by spaces.
    pub(crate) fn hotwords(&self, phrases: &[String]) -> String {
        let mut seen = HashSet::new();
        let mut lines = Vec::new();
        for phrase in phrases {
            let words = phrase_words(phrase);
            if words.len() < 2 {
                continue;
            }
            let Some(pieces) = words.iter().map(|w| self.word(w)).collect::<Option<Vec<_>>>() else { continue };
            let line = pieces.concat().join(" ");
            if seen.insert(line.clone()) {
                lines.push(line);
                if lines.len() == MAX_PHRASES {
                    break;
                }
            }
        }
        lines.join("\n")
    }
}

/// A phrase's words as the model writes them: lowercase, apostrophes kept inside words.
fn phrase_words(text: &str) -> Vec<String> {
    text.replace(['’', '‘', '`'], "'")
        .to_lowercase()
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '\''))
        .map(|w| w.trim_matches('\'').to_string())
        .filter(|w| !w.is_empty())
        .collect()
}

/// Expected text as phrases for biasing: each line, cut into runs of at most six words (a boost
/// builds word by word, so shorter phrases recover sooner from a word that differs).
pub fn expected_phrases(lines: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    for line in lines {
        let words = phrase_words(line);
        let mut runs: Vec<String> = Vec::new();
        for chunk in words.chunks(6) {
            match (chunk.len(), runs.last_mut()) {
                // A last word alone joins the run before it on the same line; a one-word line is left out.
                (1, Some(prev)) => {
                    prev.push(' ');
                    prev.push_str(&chunk[0]);
                }
                (1, None) => {}
                _ => runs.push(chunk.join(" ")),
            }
        }
        out.extend(runs);
    }
    out
}

/// The text expected while an Autopilot recording was made (events.jsonl): from each change of the
/// live item, that item's lines as phrases, as listening was given them (Autopilot's listen.rs).
pub fn expected_timeline(events: &str) -> Vec<(u64, Vec<String>)> {
    use serde_json::Value;
    let mut items: std::collections::HashMap<String, Vec<String>> = std::collections::HashMap::new();
    let mut live: Option<String> = None;
    let mut out = Vec::new();
    for line in events.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        let t = v.get("t").and_then(Value::as_u64).unwrap_or(0);
        match v.get("type").and_then(Value::as_str) {
            Some("item") => {
                let item = &v["item"];
                let Some(id) = item.get("itemId").and_then(Value::as_str) else { continue };
                let lines = item_lines(item);
                if live.as_deref() == Some(id) {
                    out.push((t, expected_phrases(&lines)));
                }
                items.insert(id.to_string(), lines);
            }
            Some("view") => {
                let id = (v.get("link").and_then(Value::as_str) == Some("connected")).then(|| v["live"].get("itemId").and_then(Value::as_str).map(String::from)).flatten();
                if id != live {
                    let phrases = id.as_ref().and_then(|i| items.get(i)).map(|l| expected_phrases(l)).unwrap_or_default();
                    out.push((t, phrases));
                    live = id;
                }
            }
            _ => {}
        }
    }
    out
}

/// An item's lines (Autopilot's ItemText as JSON).
fn item_lines(item: &serde_json::Value) -> Vec<String> {
    item.get("slides")
        .and_then(|s| s.as_array())
        .map(|slides| slides.iter().filter_map(|s| s.get("text").and_then(|t| t.as_str())).flat_map(|t| t.lines().map(str::trim).filter(|l| !l.is_empty()).map(String::from).collect::<Vec<_>>()).collect())
        .unwrap_or_default()
}

/* ---------------- The streaming transcriber ---------------- */

pub(crate) struct Streaming {
    recognizer: OnlineRecognizer,
    stream: OnlineStream,
    pieces: Pieces,
    /// The phrases in use, and ones waiting for the next utterance (a new stream starts then).
    hotwords: String,
    waiting: Option<String>,
    utterance: u64,
    last: String,
    pub(crate) clock: Clock,
    next_partial: Duration,
}

impl Streaming {
    pub(crate) fn new(dir: &Path, clock: Clock) -> Result<Self, String> {
        let recognizer = create_recognizer(dir)?;
        let stream = recognizer.create_stream();
        let pieces = Pieces::load(&dir.join("tokens.txt"))?;
        Ok(Streaming { recognizer, stream, pieces, hotwords: String::new(), waiting: None, utterance: 1, last: String::new(), clock, next_partial: Duration::ZERO })
    }

    pub(crate) fn now(&self) -> Duration {
        match &self.clock {
            Clock::Real(origin) => origin.elapsed(),
            Clock::Simulated(t) => *t,
        }
    }

    /// Bias toward these phrases from the next utterance on (at once if nothing is being heard).
    /// Only when biasing is on: it needs a new stream, which this model handles badly.
    pub(crate) fn set_hotwords(&mut self, phrases: &[String]) {
        if !biasing() {
            return;
        }
        let encoded = self.pieces.hotwords(phrases);
        if encoded == self.hotwords && self.waiting.is_none() {
            return;
        }
        self.waiting = Some(encoded);
        if self.last.is_empty() {
            self.restart();
        }
    }

    fn restart(&mut self) {
        if let Some(h) = self.waiting.take() {
            self.stream = if h.is_empty() { self.recognizer.create_stream() } else { self.recognizer.create_stream_with_hotwords(&h) };
            self.hotwords = h;
        } else {
            self.recognizer.reset(&self.stream);
        }
        self.last.clear();
    }

    fn text(&self) -> String {
        self.recognizer.get_result(&self.stream).map(|r| r.text.trim().to_string()).unwrap_or_default()
    }

    pub(crate) fn push(&mut self, samples: &[f32], partials: bool, emit: &mut impl FnMut(Duration, u64, String, bool)) {
        self.stream.accept_waveform(SAMPLE_RATE, samples);
        let started = Instant::now();
        while self.recognizer.is_ready(&self.stream) {
            self.recognizer.decode(&self.stream);
        }
        if let Clock::Simulated(t) = &mut self.clock {
            *t += started.elapsed();
        }
        let text = self.text();
        if self.recognizer.is_endpoint(&self.stream) {
            if !text.is_empty() {
                emit(self.now(), self.utterance, text, true);
                self.utterance += 1;
            }
            self.restart();
            return;
        }
        if partials && !text.is_empty() && text != self.last && self.now() >= self.next_partial {
            self.next_partial = self.now() + PARTIAL_EVERY;
            self.last = text.clone();
            emit(self.now(), self.utterance, text, false);
        } else if !text.is_empty() && self.last.is_empty() {
            // Something is being heard: keep the phrases until the utterance ends.
            self.last = text;
        }
    }

    pub(crate) fn finish(&mut self, emit: &mut impl FnMut(Duration, u64, String, bool)) {
        self.stream.input_finished();
        while self.recognizer.is_ready(&self.stream) {
            self.recognizer.decode(&self.stream);
        }
        let text = self.text();
        if !text.is_empty() {
            emit(self.now(), self.utterance, text, true);
            self.utterance += 1;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A vocabulary, likeliest first.
    fn pieces(list: &[&str]) -> Pieces {
        Pieces { rank: list.iter().enumerate().map(|(i, s)| (s.to_string(), i)).collect(), longest: list.iter().map(|s| s.chars().count()).max().unwrap() }
    }

    #[test]
    fn writes_phrases_in_the_models_pieces() {
        // The likeliest pieces first.
        let p = pieces(&["▁s", "ound", "▁grace", "▁a", "ma", "z", "ing", "▁so", "un", "d", "a", "m", "i", "n", "g", "r", "c", "e", "s", "o", "u"]);
        assert_eq!(p.word("amazing"), Some(vec!["▁a".into(), "ma".into(), "z".into(), "ing".into()]));
        assert_eq!(p.word("grace"), Some(vec!["▁grace".into()]));
        // Two likely pieces beat three less likely ones.
        assert_eq!(p.word("sound"), Some(vec!["▁s".into(), "ound".into()]));
        // No piece for "x": the phrase is left out rather than written wrongly.
        assert_eq!(p.word("x"), None);
        assert_eq!(p.hotwords(&["Amazing grace".into(), "grace".into(), "amazing grace!".into(), "x grace".into()]), "▁a ma z ing ▁grace");
    }

    #[test]
    fn expected_text_is_cut_into_short_phrases() {
        let lines = vec!["Amazing grace, how sweet the sound".to_string(), "For God so loved the world that he gave his only begotten Son".into(), "Amen".into(), "one two three four five six seven".into()];
        assert_eq!(expected_phrases(&lines), ["amazing grace how sweet the sound", "for god so loved the world", "that he gave his only begotten son", "one two three four five six seven"]);
    }
}

#[cfg(test)]
mod model_tests {
    use super::*;

    /// Runs only with SPEECH_TEST_STREAMING_DIR (the installed streaming model) and SPEECH_TEST_WAV:
    /// every word the model hears, written by [`Pieces`], against the pieces the model used.
    #[test]
    fn pieces_match_the_models_own() {
        let (Ok(dir), Ok(wav)) = (std::env::var("SPEECH_TEST_STREAMING_DIR"), std::env::var("SPEECH_TEST_WAV")) else { return };
        let p = Pieces::load(&Path::new(&dir).join("tokens.txt")).unwrap();
        let r = create_recognizer(Path::new(&dir)).unwrap();
        let s = r.create_stream();
        let mut reader = crate::WavReader::open(Path::new(&wav)).unwrap();
        let (mut same, mut all) = (0, 0);
        loop {
            let samples = reader.read(16000).unwrap();
            if samples.is_empty() {
                break;
            }
            s.accept_waveform(SAMPLE_RATE, &samples);
            while r.is_ready(&s) {
                r.decode(&s);
            }
            if r.is_endpoint(&s) {
                let tokens = r.get_result(&s).map(|x| x.tokens).unwrap_or_default();
                // The model's words, as its pieces ("▁" shows as a leading space).
                let mut words: Vec<Vec<String>> = Vec::new();
                for t in tokens {
                    let t = t.replacen(' ', "▁", 1);
                    if t.starts_with('▁') || words.is_empty() {
                        words.push(vec![t]);
                    } else {
                        words.last_mut().unwrap().push(t);
                    }
                }
                for w in words {
                    let text: String = w.concat().trim_start_matches('▁').to_string();
                    all += 1;
                    let mine = p.word(&text);
                    if mine.as_ref() == Some(&w) {
                        same += 1;
                    } else {
                        println!("{text}: model {w:?}, ours {mine:?}");
                    }
                }
                r.reset(&s);
            }
        }
        println!("{same} of {all} words written as the model writes them");
        assert!(same * 10 >= all * 9);
    }
}
