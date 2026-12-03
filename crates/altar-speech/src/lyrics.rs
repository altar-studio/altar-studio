//! Lyric spotting: the live song's own lines, spotted as they are sung, beside the transcript.
//!
//! sherpa-onnx's streaming keyword spotter runs a small speech model (zipformer, 3.3M parameters,
//! trained on GigaSpeech) with its search constrained to a list of keywords. The keywords are the
//! song's lines: the first few words of each, enough to tell it from the others. A hit names the
//! line being sung, so there is nothing to align. It hears singing less well than the transcript
//! does, but it misses different lines and does not make things up; with both, Autopilot follows
//! more of a song (autopilot/docs/kws-findings.md on branch research/kws-lyrics).
//!
//! The model wants each keyword as its own sentencepiece pieces (tokens.txt), not text. Icefall's
//! `bpe.model` is a unigram model despite its name, so a word is split by the piece scores, which
//! only bpe.model has; [`Pieces`] reads them and splits words the way the model's tokenizer does.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use sherpa_onnx::{KeywordSpotter, KeywordSpotterConfig, OnlineStream};

/// The words of a line's keyword: the first four, more when another line starts the same way.
const HEAD_WORDS: usize = 4;

/// A song to spot: its id (Altar Studio's item id) and its lyric lines, in any order, repeats
/// allowed.
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LyricSong {
    pub id: String,
    pub lines: Vec<String>,
}

/// A line of the song heard being sung, as the song has it.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LyricHit {
    pub session: u64,
    pub song: String,
    pub text: String,
}

/* ---------------- Words and pieces ---------------- */

/// A line's words as the model was trained on them (GigaSpeech): uppercase, apostrophes kept inside
/// words, no punctuation, small numbers as words.
pub(crate) fn lyric_words(text: &str) -> Vec<String> {
    const SMALL: [&str; 21] = [
        "ZERO", "ONE", "TWO", "THREE", "FOUR", "FIVE", "SIX", "SEVEN", "EIGHT", "NINE", "TEN", "ELEVEN", "TWELVE", "THIRTEEN", "FOURTEEN", "FIFTEEN", "SIXTEEN",
        "SEVENTEEN", "EIGHTEEN", "NINETEEN", "TWENTY",
    ];
    text.replace(['’', '‘', '`'], "'")
        .to_uppercase()
        .split(|c: char| !(c.is_ascii_alphanumeric() || c == '\''))
        .map(|w| w.trim_matches('\''))
        .filter(|w| !w.is_empty())
        .map(|w| w.parse::<usize>().ok().and_then(|n| SMALL.get(n)).map(|s| s.to_string()).unwrap_or_else(|| w.to_string()))
        .collect()
}

/// The model's sentencepiece (unigram) tokenizer: a word becomes the pieces whose scores sum
/// highest.
pub(crate) struct Pieces {
    scores: HashMap<String, f32>,
    longest: usize,
}

fn varint(b: &[u8], i: &mut usize) -> Option<u64> {
    let (mut v, mut shift) = (0u64, 0);
    loop {
        let byte = *b.get(*i)?;
        *i += 1;
        v |= ((byte & 0x7f) as u64) << shift;
        if byte < 0x80 {
            return Some(v);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

/// One protobuf field: its number, and its bytes (length-delimited and fixed-size fields) or its
/// value (varints).
struct Field<'a> {
    number: u64,
    bytes: &'a [u8],
    value: u64,
}

fn fields(b: &[u8]) -> Option<Vec<Field<'_>>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let tag = varint(b, &mut i)?;
        let (number, wire) = (tag >> 3, tag & 7);
        let len = match wire {
            0 => {
                let value = varint(b, &mut i)?;
                out.push(Field { number, bytes: &[], value });
                continue;
            }
            1 => 8,
            2 => varint(b, &mut i)? as usize,
            5 => 4,
            _ => return None,
        };
        out.push(Field { number, bytes: b.get(i..i.checked_add(len)?)?, value: 0 });
        i += len;
    }
    Some(out)
}

impl Pieces {
    /// From sentencepiece's model file: ModelProto field 1 is the repeated SentencePiece
    /// { 1: piece, 2: score (float), 3: type }; only normal pieces (type 1) are kept.
    pub(crate) fn from_model(bytes: &[u8]) -> Option<Pieces> {
        let mut scores = HashMap::new();
        for f in fields(bytes)? {
            if f.number != 1 {
                continue;
            }
            let (mut piece, mut score, mut kind) = (None, 0f32, 1u64);
            for p in fields(f.bytes)? {
                match p.number {
                    1 => piece = Some(String::from_utf8_lossy(p.bytes).into_owned()),
                    2 => score = f32::from_le_bytes(p.bytes.try_into().ok()?),
                    3 => kind = p.value,
                    _ => {}
                }
            }
            if let (Some(piece), 1) = (piece, kind) {
                scores.insert(piece, score);
            }
        }
        let longest = scores.keys().map(|p| p.chars().count()).max()?;
        Some(Pieces { scores, longest })
    }

    /// One word as pieces; None when it has a character the model does not know.
    pub(crate) fn word(&self, word: &str) -> Option<Vec<String>> {
        let s: Vec<char> = std::iter::once('▁').chain(word.chars()).collect();
        let n = s.len();
        let mut best = vec![f32::NEG_INFINITY; n + 1];
        let mut back = vec![0usize; n + 1];
        best[0] = 0.0;
        for end in 1..=n {
            for start in end.saturating_sub(self.longest)..end {
                if best[start] == f32::NEG_INFINITY {
                    continue;
                }
                let piece: String = s[start..end].iter().collect();
                if let Some(&score) = self.scores.get(&piece) {
                    if best[start] + score > best[end] {
                        best[end] = best[start] + score;
                        back[end] = start;
                    }
                }
            }
        }
        if best[n] == f32::NEG_INFINITY {
            return None;
        }
        let mut out = Vec::new();
        let mut end = n;
        while end > 0 {
            out.push(s[back[end]..end].iter().collect());
            end = back[end];
        }
        out.reverse();
        Some(out)
    }

    pub(crate) fn words(&self, words: &[String]) -> Option<Vec<String>> {
        let mut out = Vec::new();
        for w in words {
            out.extend(self.word(w)?);
        }
        Some(out)
    }
}

/// A song's keywords: for each distinct line (by its words), the words to spot and the line's text.
/// A line's first words, more when another line starts the same way; identical lines (a chorus
/// sung again) share one keyword, and the follower decides which slide is meant. A one-word line
/// ("Hallelujah") is left to the transcript: alone, the word would be spotted wherever it is sung.
pub(crate) fn keywords(lines: &[String]) -> Vec<(Vec<String>, String)> {
    let mut distinct: Vec<(Vec<String>, String)> = Vec::new();
    for line in lines {
        let w = lyric_words(line);
        if w.len() >= 2 && !distinct.iter().any(|(d, _)| *d == w) {
            distinct.push((w, line.trim().to_string()));
        }
    }
    distinct
        .iter()
        .map(|(w, text)| {
            let mut k = HEAD_WORDS.min(w.len());
            while k < w.len() && distinct.iter().any(|(o, _)| o != w && o.len() >= k && o[..k] == w[..k]) {
                k += 1;
            }
            (w[..k].to_vec(), text.clone())
        })
        .collect()
}

/* ---------------- The spotter ---------------- */

/// The model's files, in the model's folder.
pub(crate) const FILES: &[&str] = &[
    "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx",
    "tokens.txt",
    "bpe.model",
];

/// Spots the lines of one song at a time in 16 kHz audio.
pub(crate) struct LyricSpotter {
    kws: KeywordSpotter,
    pieces: Pieces,
    /// Pieces the model can emit (tokens.txt): a keyword with any other piece would not load.
    tokens: HashSet<String>,
    stream: Option<OnlineStream>,
    song: String,
    /// For each keyword (its `@` tag), the line's text.
    lines: Vec<String>,
    /// The last hit (keyword, first-piece time), so a repeat of it is not reported again.
    last: Option<(usize, f32)>,
}

impl LyricSpotter {
    pub(crate) fn new(dir: &Path) -> Result<LyricSpotter, String> {
        let file = |name: &str| Some(dir.join(name).to_string_lossy().into_owned());
        let pieces = fs::read(dir.join("bpe.model")).ok().and_then(|b| Pieces::from_model(&b)).ok_or("Could not read the lyric model's vocabulary")?;
        let tokens = fs::read_to_string(dir.join("tokens.txt"))
            .map_err(|e| format!("Could not read the lyric model: {e}"))?
            .lines()
            .filter_map(|l| l.rsplit_once(' ').map(|(p, _)| p.to_string()))
            .collect();
        let mut c = KeywordSpotterConfig::default();
        c.model_config.transducer.encoder = file(FILES[0]);
        c.model_config.transducer.decoder = file(FILES[1]);
        c.model_config.transducer.joiner = file(FILES[2]);
        c.model_config.tokens = file("tokens.txt");
        c.model_config.provider = Some("cpu".into());
        c.model_config.num_threads = 1;
        // Tuned on sung test audio: a wider search and a boost along the keywords find more sung
        // lines; the threshold hardly matters once the words are heard.
        c.max_active_paths = 16;
        c.keywords_score = 2.0;
        c.keywords_threshold = 0.1;
        // Without a keyword list of its own, the spotter reads `keywords_file` and ends the process
        // if it cannot. Every song's stream brings its lines, so this one is empty.
        let empty = std::env::temp_dir().join("altar-lyrics-no-keywords.txt");
        fs::write(&empty, "").map_err(|e| format!("Could not start lyric spotting: {e}"))?;
        c.keywords_file = Some(empty.to_string_lossy().into_owned());
        let kws = KeywordSpotter::create(&c).ok_or("Could not load the lyric model. Try removing and downloading it again.")?;
        Ok(LyricSpotter { kws, pieces, tokens, stream: None, song: String::new(), lines: Vec::new(), last: None })
    }

    /// Spot this song's lines from now on (None: nothing).
    pub(crate) fn set_song(&mut self, song: Option<&LyricSong>) {
        self.stream = None;
        self.lines.clear();
        self.last = None;
        let Some(song) = song else { return };
        let mut list = Vec::new();
        for (words, text) in keywords(&song.lines) {
            // A line with a character the model has no piece for is left out.
            let Some(pieces) = self.pieces.words(&words) else { continue };
            if pieces.iter().any(|p| !self.tokens.contains(p)) {
                continue;
            }
            list.push(format!("{} @{}", pieces.join(" "), self.lines.len()));
            self.lines.push(text);
        }
        self.song = song.id.clone();
        if !list.is_empty() {
            // Keywords are separated by "/"; pieces never contain one.
            self.stream = Some(self.kws.create_stream_with_keywords(&list.join("/")));
        }
    }

    /// Feed 16 kHz audio; `hit(song, line)` for each line heard.
    pub(crate) fn push(&mut self, samples: &[f32], hit: &mut impl FnMut(&str, &str)) {
        let Some(stream) = &self.stream else { return };
        stream.accept_waveform(crate::SAMPLE_RATE, samples);
        while self.kws.is_ready(stream) {
            self.kws.decode(stream);
            let Some(r) = self.kws.get_result(stream) else { continue };
            let Ok(k) = r.keyword.parse::<usize>() else { continue };
            // The spotter goes on reporting a keyword until it is reset, but a reset also clears
            // what it has heard of the next line (a hit comes a second or two into a line, often
            // after the next one has begun). So no reset: a repeat of the same hit is dropped.
            let first = r.timestamps.first().copied().unwrap_or(r.start_time);
            if self.last.is_some_and(|(lk, lt)| lk == k && (lt - first).abs() < 0.5) {
                continue;
            }
            self.last = Some((k, first));
            if let Some(text) = self.lines.get(k) {
                hit(&self.song, text);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn writes_lines_as_the_model_was_trained() {
        assert_eq!(lyric_words("’Twas grace that taught my heart to fear,"), ["TWAS", "GRACE", "THAT", "TAUGHT", "MY", "HEART", "TO", "FEAR"]);
        assert_eq!(lyric_words("We’ve no less days to sing God’s praise"), ["WE'VE", "NO", "LESS", "DAYS", "TO", "SING", "GOD'S", "PRAISE"]);
        assert_eq!(lyric_words("Holy, holy, holy! 3 in 1"), ["HOLY", "HOLY", "HOLY", "THREE", "IN", "ONE"]);
    }

    #[test]
    fn keywords_tell_lines_apart_and_share_repeats() {
        let lines: Vec<String> = [
            "Holy, holy, holy! Lord God Almighty!",
            "Early in the morning our song shall rise to Thee;",
            "Holy, holy, holy! All the saints adore Thee,",
            "All glory, all honour,",
            "All glory, all honour,",
            "Bright",
        ]
        .map(String::from)
        .to_vec();
        let k = keywords(&lines);
        let words: Vec<String> = k.iter().map(|(w, _)| w.join(" ")).collect();
        assert_eq!(words, ["HOLY HOLY HOLY LORD", "EARLY IN THE MORNING", "HOLY HOLY HOLY ALL", "ALL GLORY ALL HONOUR"]);
        assert_eq!(k[3].1, "All glory, all honour,");
    }

    #[test]
    fn reads_protobuf_fields_and_splits_words_by_score() {
        // ModelProto { pieces: [ {"▁HE", -1}, {"LL", -2}, {"O", -3}, {"▁H", -4}, {"E", -5}, {"L", -6}, {"▁", -7}, {"<unk>", 0, type 2} ] }
        let piece = |p: &str, score: f32, kind: u8| {
            let mut body = vec![0x0a, p.len() as u8];
            body.extend(p.as_bytes());
            body.push(0x15);
            body.extend(score.to_le_bytes());
            body.extend([0x18, kind]);
            let mut f = vec![0x0a, body.len() as u8];
            f.extend(body);
            f
        };
        let mut model = Vec::new();
        for (p, s) in [("▁HE", -1.0), ("LL", -2.0), ("O", -3.0), ("▁H", -4.0), ("E", -5.0), ("L", -6.0), ("▁", -7.0)] {
            model.extend(piece(p, s, 1));
        }
        model.extend(piece("<unk>", 0.0, 2));
        let p = Pieces::from_model(&model).unwrap();
        assert_eq!(p.word("HELLO").unwrap(), ["▁HE", "LL", "O"]);
        assert_eq!(p.word("HELO").unwrap(), ["▁HE", "L", "O"]);
        assert!(p.word("HEX").is_none(), "no piece for X");
        assert!(p.word("<unk>").is_none());
        assert!(Pieces::from_model(&[0x0a, 0x05, 0x01]).is_none(), "truncated");
    }

    /// With the model at LYRICS_TEST_MODEL_DIR (sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01):
    /// the pieces match the model's own keywords.txt, and (with LYRICS_TEST_WAV and
    /// LYRICS_TEST_LINES, a file with one lyric line per row) the lines spotted in a recording.
    ///   LYRICS_TEST_MODEL_DIR=... cargo test --lib lyrics -- --nocapture
    #[test]
    fn spots_lines_with_the_model() {
        let Ok(dir) = std::env::var("LYRICS_TEST_MODEL_DIR") else { return };
        let dir = PathBuf::from(dir);
        let pieces = Pieces::from_model(&fs::read(dir.join("bpe.model")).unwrap()).unwrap();
        let raw = fs::read_to_string(dir.join("keywords_raw.txt")).unwrap();
        let want = fs::read_to_string(dir.join("keywords.txt")).unwrap();
        for (r, w) in raw.lines().zip(want.lines()) {
            assert_eq!(pieces.words(&lyric_words(r)).unwrap().join(" "), w.trim());
        }
        let (Ok(wav), Ok(lines)) = (std::env::var("LYRICS_TEST_WAV"), std::env::var("LYRICS_TEST_LINES")) else { return };
        let lines: Vec<String> = fs::read_to_string(lines).unwrap().lines().filter(|l| !l.trim().is_empty()).map(String::from).collect();
        let wave = sherpa_onnx::Wave::read(&wav).expect("read wav");
        assert_eq!(wave.sample_rate(), crate::SAMPLE_RATE);
        let mut spotter = LyricSpotter::new(&dir).unwrap();
        spotter.set_song(Some(&LyricSong { id: "song".into(), lines }));
        let mut hits = Vec::new();
        let mut fed = 0;
        for chunk in wave.samples().chunks(1600) {
            fed += chunk.len();
            spotter.push(chunk, &mut |song, text| {
                println!("{:6.2} s  {song}: {text}", fed as f32 / 16000.0);
                hits.push(text.to_string());
            });
        }
        assert!(!hits.is_empty(), "no line spotted");
        // Another song: nothing from the first is reported.
        spotter.set_song(None);
        spotter.push(&wave.samples()[..16000], &mut |_, _| panic!("no song, no hits"));
    }
}
