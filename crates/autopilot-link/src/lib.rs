//! The Autopilot Link: the socket connection between Altar Studio and the Autopilot app.
//!
//! Altar Studio runs a WebSocket server and Autopilot connects to it, on the same computer (mode A:
//! loopback only, with a one-time key handed over at launch) or from another computer on the same
//! network (mode B: paired and encrypted). The messages are the same in both modes: JSON objects
//! tagged by `type`, one per WebSocket message.
//!
//! Commands describe intent ("step one slide forward"), never key presses, and every command names
//! the Live revision Autopilot based its decision on. Altar Studio carries a command out only when
//! Live is still at that revision and its own safety rules allow it; otherwise it answers with a
//! [`Refusal`].

use serde::{Deserialize, Serialize};

pub mod secure;

/// Bumped whenever a message changes incompatibly. Both sides refuse a different number.
pub const PROTOCOL: u32 = 1;
/// How often each side sends a heartbeat.
pub const HEARTBEAT_MS: u64 = 2_000;
/// Silence after which the other side counts as gone (Wi-Fi drop, crash, sleep).
pub const TIMEOUT_MS: u64 = 7_000;
/// The first message must arrive this soon after connecting.
pub const HELLO_TIMEOUT_MS: u64 = 5_000;
/// The largest message either side accepts (a long sermon's text fits many times over).
pub const MAX_MESSAGE_BYTES: usize = 4 << 20;
/// The argument Altar Studio starts Autopilot with; the launch details follow on standard input.
pub const LAUNCH_ARG: &str = "--altar-studio";
/// Network mode: the port Altar Studio listens on (another one if it is taken).
pub const DEFAULT_PORT: u16 = 47_820;
/// Network mode: how Altar Studio announces itself on the local network (Bonjour / mDNS).
pub const SERVICE_TYPE: &str = "_altar-autopilot._tcp.local.";
/// How long a pairing code shown in Altar Studio stays valid.
pub const PAIR_CODE_SECONDS: u64 = 180;

/* ---------------- Resource types ---------------- */

/// What Autopilot may do for one resource type.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum TypeMode {
    /// Autopilot stays idle while this type is live.
    #[default]
    Off,
    /// Autopilot puts its next slide in Preview; the operator confirms.
    Suggest,
    /// Autopilot moves Live itself, within the safety rules.
    Auto,
}

/// The resource types Autopilot can follow in version 1.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum ResourceType {
    /// The Word (sermon presentations), with the scriptures opened during them.
    Word,
    /// Songs and hymns.
    Songs,
}

impl ResourceType {
    /// The resource type of a schedule item kind, if Autopilot can follow it at all.
    pub fn of_kind(kind: &str) -> Option<Self> {
        match kind {
            "sermon" => Some(ResourceType::Word),
            "song" | "hymn" => Some(ResourceType::Songs),
            _ => None,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            ResourceType::Word => "The Word",
            ResourceType::Songs => "Songs & hymns",
        }
    }
}

/// Which kinds Autopilot may move Live itself right now (Phase 4): its type is in Auto mode and the
/// kind has earned it (a track record of right suggestions on this computer, or the operator's
/// say-so). Other kinds are suggested in Preview, even in Auto. Scriptures inside The Word are not
/// gated: they follow The Word's mode, as since Phase 1.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct AutoKinds {
    pub hymns: bool,
    pub songs: bool,
    /// The Word's own slides (its points).
    pub word: bool,
}

impl AutoKinds {
    /// For a schedule item kind; scripture and other kinds are not gated here (false).
    pub fn for_kind(&self, kind: &str) -> bool {
        match kind {
            "hymn" => self.hymns,
            "song" => self.songs,
            "sermon" => self.word,
            _ => false,
        }
    }
}

/// The mode for each resource type. Autopilot listens while any of them is on.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Types {
    pub word: TypeMode,
    pub songs: TypeMode,
}

impl Types {
    pub fn get(&self, t: ResourceType) -> TypeMode {
        match t {
            ResourceType::Word => self.word,
            ResourceType::Songs => self.songs,
        }
    }

    /// The mode for a schedule item kind; `Off` for kinds Autopilot does not follow.
    pub fn for_kind(&self, kind: &str) -> TypeMode {
        ResourceType::of_kind(kind).map(|t| self.get(t)).unwrap_or(TypeMode::Off)
    }

    pub fn any_on(&self) -> bool {
        self.word != TypeMode::Off || self.songs != TypeMode::Off
    }
}

/* ---------------- Autopilot → Altar Studio ---------------- */

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ToStudio {
    /// The first message on every connection.
    Hello(Hello),
    /// Ask Altar Studio to act. Answered by [`ToAutopilot::Result`] with the same `id`.
    Command {
        /// Unique per command; a repeated id is carried out once.
        id: String,
        /// The Live revision the decision was based on. Altar Studio refuses the command if Live
        /// has changed since.
        expected_revision: u64,
        command: Command,
    },
    /// Speech heard, so Altar Studio's Heard list keeps working while Autopilot listens. Partial
    /// text repeats the utterance number until `final`.
    Transcript {
        utterance: u64,
        text: String,
        #[serde(rename = "final")]
        is_final: bool,
    },
    /// Autopilot's listening state, shown in Altar Studio's status pill.
    Listening(ListeningStatus),
    /// Where Autopilot hears the live item: the slide and the line being sung or read (lines of the
    /// slide's text, from 0), so Altar Studio can highlight it. `line` none: not following.
    Following { item_id: String, slide: usize, line: Option<usize> },
    Ping { at: u64 },
    Pong { at: u64 },
    /// Network mode, first message of a pairing connection: Autopilot's half of the key exchange
    /// made with the code the operator typed ([`secure::PairClient`]).
    Pair { device_id: String, device_name: String, spake: String },
    /// Network mode: Autopilot proves it used the same code.
    PairConfirm { confirm: String },
    /// Network mode, first message of every later connection: which paired computer this is. The
    /// encrypted handshake follows as binary messages, and then everything else, encrypted.
    Secure { device_id: String },
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Hello {
    /// The app's name, for messages ("Altar Studio Autopilot").
    pub app: String,
    /// The app's version (shown to the operator; compatibility is decided by `protocol`).
    pub version: String,
    pub protocol: u32,
    /// The computer's name, shown in Altar Studio ("Autopilot on SOUND-DESK").
    pub host: String,
    pub auth: Auth,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "method", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Auth {
    /// Mode A: the one-time key Altar Studio handed over when it launched Autopilot.
    Key { key: String },
    /// Mode B: a computer paired earlier. The encrypted channel has already proved who it is.
    Paired { device_id: String },
}

/// What Autopilot asks for. A deliberately narrow list: nothing here edits or deletes anything.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Command {
    /// Move the live item forward by one slide. Holds at the last slide.
    Step,
    /// Jump to a slide of the live passage, because its verse number was spoken. Only for a
    /// scripture opened from The Word.
    Goto { index: usize },
    /// Open a passage announced during The Word: Live when it is planned in The Word (or was
    /// opened earlier while that Word item was live), Preview otherwise or when `live` is false.
    /// `from_verse` resumes an unfinished reading at that verse.
    OpenScripture { passage: Passage, from_verse: Option<u32>, live: bool },
    /// Go back to The Word: the slide the scripture left, or the next one. Never further.
    ReturnToWord { item_id: String, index: usize },
    /// Put a slide in Preview for the operator to take: the next point of The Word, the next lyric
    /// slide, or the Word slide a long commentary on a verse belongs to. Of the live item, or of
    /// the Word item a live passage came from. Never Live.
    Suggest { item_id: String, index: usize },
}

/// A Bible passage: a chapter and verse ranges in it. The book is the Bible pack's id ("JHN").
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Hash)]
#[serde(rename_all = "camelCase")]
pub struct Passage {
    pub book: String,
    pub chapter: u32,
    /// Inclusive ranges, in order: [[16, 18]] for verses 16 to 18.
    pub verses: Vec<(u32, u32)>,
}

impl Passage {
    pub fn contains(&self, verse: u32) -> bool {
        self.verses.iter().any(|&(a, b)| (a..=b).contains(&verse))
    }

    /// Whether two passages share a verse.
    pub fn overlaps(&self, other: &Passage) -> bool {
        self.book == other.book && self.chapter == other.chapter && self.verses.iter().any(|&(a, b)| other.verses.iter().any(|&(c, d)| a <= d && c <= b))
    }
}

/// A scripture planned in a Word item (written in the document or its reference list).
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PlannedScripture {
    pub passage: Passage,
    /// As Altar Studio shows it ("John 3:16-18").
    pub text: String,
}

/// The Word item and slide a scripture on Live was opened from.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WordContext {
    pub item_id: String,
    pub index: usize,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub enum ListenState {
    #[default]
    Off,
    Loading,
    Listening,
    Error,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListeningStatus {
    pub state: ListenState,
    /// The speech model in use.
    pub model: Option<String>,
    /// The name of the audio input in use.
    pub input: Option<String>,
    /// Why listening stopped, when `state` is `Error`.
    pub message: Option<String>,
    /// Nothing at all has arrived from the input for a few seconds.
    #[serde(default)]
    pub silent: bool,
    /// Autopilot is recording the service (Phase 3, with the church's permission).
    #[serde(default)]
    pub recording: bool,
    /// The computer is too slow for the Accurate model, so a smaller one is used (or it may lag).
    #[serde(default)]
    pub warning: Option<String>,
}

/* ---------------- Altar Studio → Autopilot ---------------- */

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ToAutopilot {
    /// The Hello was accepted. Live state and the live item's text follow at once.
    Welcome {
        studio_version: String,
        protocol: u32,
        types: Types,
        paused: bool,
        /// Kinds Autopilot may move Live itself now (Phase 4).
        #[serde(default)]
        auto: AutoKinds,
    },
    /// The Hello was refused; the connection closes after this.
    Refused { reason: String },
    /// Live changed (sent on every change that matters to Autopilot).
    Live(LiveInfo),
    /// The text of the live item, slide by slide, exactly as laid out on screen. Sent before the
    /// first [`ToAutopilot::Live`] that names a new item, and again when its content changes.
    ItemText(ItemText),
    /// The operator acted on Live. Autopilot holds back; Altar Studio also refuses its commands
    /// for `hold_ms`.
    OperatorActivity { hold_ms: u64 },
    /// The operator switched types or modes, or paused or resumed Autopilot.
    Settings {
        types: Types,
        paused: bool,
        #[serde(default)]
        auto: AutoKinds,
    },
    /// The answer to a [`ToStudio::Command`].
    Result {
        id: String,
        accepted: bool,
        refusal: Option<Refusal>,
        /// Live's revision after the command (the new one when accepted).
        revision: u64,
        /// The passage or Word slide went to Preview, not Live (unplanned, or Suggest mode).
        #[serde(default)]
        previewed: bool,
    },
    /// The scriptures planned in the live Word item. Sent when a Word item goes live and when
    /// its document changes.
    Planned { item_id: String, scriptures: Vec<PlannedScripture> },
    /// The operator asked to see Autopilot's window.
    Show,
    /// Altar Studio is ending the connection on purpose (Autopilot turned off, or quitting).
    Bye { reason: String },
    Ping { at: u64 },
    Pong { at: u64 },
    /// Network mode: Altar Studio's half of the key exchange, and its proof that it used the same
    /// code. Its id and name let Autopilot remember it.
    PairReply { studio_id: String, studio_name: String, spake: String, confirm: String },
    /// Network mode: pairing is complete. Autopilot connects again, encrypted.
    Paired,
}

/// What is on Live, as far as Autopilot needs to know.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LiveInfo {
    pub revision: u64,
    pub item_id: Option<String>,
    /// The schedule item kind ("sermon", "song", "hymn", "scripture", …).
    pub kind: Option<String>,
    pub title: Option<String>,
    pub index: usize,
    pub count: usize,
    /// "content", "black" or "logo".
    pub output: String,
    pub clear_text: bool,
    /// A timed breaker is running before the next item goes live.
    pub transition: bool,
    /// While scripture opened from The Word is live: the Word item and slide it left, where a
    /// return goes back to.
    #[serde(default)]
    pub word: Option<WordContext>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ItemText {
    pub item_id: String,
    pub kind: String,
    pub title: String,
    pub source_revision: i64,
    pub slides: Vec<SlideText>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SlideText {
    /// The slide's label in Altar Studio ("Verse 1", "Point 2", …).
    pub label: String,
    /// The song section or Word part it belongs to, when there is one.
    pub section: Option<String>,
    /// The words on the slide.
    pub text: String,
    /// Scripture slides: the verse it shows (a long verse spans several slides).
    #[serde(default)]
    pub verse: Option<u32>,
}

/// Why Altar Studio did not carry out a command.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Refusal {
    /// Live changed after Autopilot decided.
    Stale,
    /// The command id was seen before; it was carried out (or refused) the first time.
    Duplicate,
    /// The operator paused Autopilot.
    Paused,
    /// The live item's type is off, or not one Autopilot follows.
    NotEnabled,
    /// The live item's type is in Suggest mode, so Autopilot may not move Live.
    SuggestOnly,
    /// The operator acted on Live a moment ago.
    OperatorActive,
    /// Too soon after Autopilot's last move.
    TooSoon,
    Black,
    Logo,
    ClearText,
    /// A timed breaker is running.
    Transition,
    NothingLive,
    /// The live item is on its last slide. Autopilot never moves to the next schedule item.
    LastSlide,
    /// The next slide's content is not ready (a missing font or file).
    NotReady,
    /// Not a scripture opened from The Word, or not that Word item.
    NotInWord,
    /// A return or suggestion further than the next Word slide.
    TooFar,
    /// The passage is not in this Bible, the Word item is not in the service, or no Bible is
    /// installed.
    NotFound,
    /// Altar Studio's control window did not carry it out in time.
    Unavailable,
    /// This kind (hymns, songs, The Word's slides) has not earned Auto yet: the slide was suggested
    /// in Preview instead.
    NotEarned,
}

impl Refusal {
    /// A sentence for the operator and Autopilot's window.
    pub fn message(self) -> &'static str {
        match self {
            Refusal::Stale => "Live changed before the command arrived",
            Refusal::Duplicate => "Already handled",
            Refusal::Paused => "Autopilot is paused",
            Refusal::NotEnabled => "Autopilot is off for this item",
            Refusal::SuggestOnly => "Autopilot only suggests for this item",
            Refusal::OperatorActive => "The operator is controlling Live",
            Refusal::TooSoon => "Too soon after the last move",
            Refusal::Black => "The screen is black",
            Refusal::Logo => "The logo is showing",
            Refusal::ClearText => "Clear Text is on",
            Refusal::Transition => "A breaker is running",
            Refusal::NothingLive => "Nothing is live",
            Refusal::LastSlide => "This is the last slide",
            Refusal::NotReady => "The next slide is not ready",
            Refusal::NotInWord => "That only works for scripture opened from The Word",
            Refusal::TooFar => "Autopilot only returns to the Word slide it left, or the next one",
            Refusal::NotFound => "Altar Studio could not find that passage or slide",
            Refusal::Unavailable => "Altar Studio could not do that just now",
            Refusal::NotEarned => "Not earned Auto for this yet: put in Preview",
        }
    }
}

/* ---------------- Launch (mode A) ---------------- */

/// What Altar Studio writes to Autopilot's standard input, as one JSON line, when it launches it
/// with [`LAUNCH_ARG`]. Standard input then stays open: when it closes, Altar Studio has gone, and
/// Autopilot exits.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Launch {
    /// The loopback address to connect to (`ws://127.0.0.1:<port>`).
    pub url: String,
    /// The one-time key for [`Auth::Key`].
    pub key: String,
    /// Altar Studio's speech-model folder, so models are not downloaded twice.
    pub models_dir: Option<String>,
    /// The speech model and input Altar Studio's Listen used, as a starting choice.
    pub model: Option<String>,
    pub device: Option<String>,
    /// Start without showing the window.
    pub background: bool,
}

/* ---------------- Helpers ---------------- */

pub fn encode<T: Serialize>(msg: &T) -> String {
    serde_json::to_string(msg).expect("link messages always serialise")
}

pub fn decode<'a, T: Deserialize<'a>>(text: &'a str) -> Result<T, serde_json::Error> {
    serde_json::from_str(text)
}

/// A fresh random key (256 bits, hex).
pub fn new_key() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system random source is available");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Compares keys in time that does not depend on where they differ.
pub fn same_key(a: &str, b: &str) -> bool {
    let (a, b) = (a.as_bytes(), b.as_bytes());
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// This computer's name as people know it ("Sound desk", "MacBook Pro"), for the other app's
/// screens and for network discovery.
pub fn computer_name() -> String {
    let from = |cmd: &str, args: &[&str]| {
        std::process::Command::new(cmd)
            .args(args)
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|s| !s.is_empty())
    };
    if cfg!(windows) {
        if let Ok(name) = std::env::var("COMPUTERNAME") {
            return name;
        }
    }
    if cfg!(target_os = "macos") {
        if let Some(name) = from("scutil", &["--get", "ComputerName"]) {
            return name;
        }
    }
    from("hostname", &[]).map(|h| h.trim_end_matches(".local").to_string()).unwrap_or_else(|| "This computer".into())
}

/// Milliseconds since the Unix epoch, for heartbeats.
pub fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_have_a_stable_shape() {
        let cmd = ToStudio::Command { id: "c1".into(), expected_revision: 12, command: Command::Step };
        assert_eq!(encode(&cmd), r#"{"type":"command","id":"c1","expectedRevision":12,"command":{"kind":"step"}}"#);

        let hello = ToStudio::Hello(Hello {
            app: "Altar Studio Autopilot".into(),
            version: "0.1.0".into(),
            protocol: PROTOCOL,
            host: "desk".into(),
            auth: Auth::Key { key: "k".into() },
        });
        let text = encode(&hello);
        assert!(text.starts_with(r#"{"type":"hello","app":"#), "{text}");
        assert!(text.contains(r#""auth":{"method":"key","key":"k"}"#), "{text}");
        assert_eq!(decode::<ToStudio>(&text).unwrap(), hello);

        let t = ToStudio::Transcript { utterance: 3, text: "John 3:16".into(), is_final: true };
        assert_eq!(encode(&t), r#"{"type":"transcript","utterance":3,"text":"John 3:16","final":true}"#);

        let r = ToAutopilot::Result { id: "c1".into(), accepted: false, refusal: Some(Refusal::LastSlide), revision: 4, previewed: false };
        assert_eq!(encode(&r), r#"{"type":"result","id":"c1","accepted":false,"refusal":"lastSlide","revision":4,"previewed":false}"#);

        let open = Command::OpenScripture { passage: Passage { book: "JHN".into(), chapter: 3, verses: vec![(16, 18)] }, from_verse: Some(17), live: true };
        assert_eq!(encode(&open), r#"{"kind":"openScripture","passage":{"book":"JHN","chapter":3,"verses":[[16,18]]},"fromVerse":17,"live":true}"#);
        assert_eq!(decode::<Command>(&encode(&open)).unwrap(), open);
        let back = Command::ReturnToWord { item_id: "w".into(), index: 4 };
        assert_eq!(encode(&back), r#"{"kind":"returnToWord","itemId":"w","index":4}"#);

        let w = ToAutopilot::Welcome { studio_version: "0.3.0".into(), protocol: 1, types: Types { word: TypeMode::Auto, songs: TypeMode::Off }, paused: false, auto: AutoKinds::default() };
        assert_eq!(
            encode(&w),
            r#"{"type":"welcome","studioVersion":"0.3.0","protocol":1,"types":{"word":"auto","songs":"off"},"paused":false,"auto":{"hymns":false,"songs":false,"word":false}}"#
        );
        // An older Altar Studio's welcome, without `auto`, still reads (nothing earned).
        let old = r#"{"type":"welcome","studioVersion":"0.3.0","protocol":1,"types":{"word":"auto","songs":"off"},"paused":false}"#;
        assert_eq!(decode::<ToAutopilot>(old).unwrap(), w);
        assert_eq!(decode::<ToAutopilot>(&encode(&ToAutopilot::Show)).unwrap(), ToAutopilot::Show);

        let pair = ToStudio::Pair { device_id: "d".into(), device_name: "Sound desk".into(), spake: "ab".into() };
        assert_eq!(encode(&pair), r#"{"type":"pair","deviceId":"d","deviceName":"Sound desk","spake":"ab"}"#);
        assert_eq!(encode(&ToStudio::Secure { device_id: "d".into() }), r#"{"type":"secure","deviceId":"d"}"#);
        assert_eq!(encode(&ToAutopilot::Paired), r#"{"type":"paired"}"#);
    }

    #[test]
    fn unknown_messages_are_errors_not_panics() {
        assert!(decode::<ToStudio>(r#"{"type":"deleteEverything"}"#).is_err());
        assert!(decode::<ToStudio>(r#"{"type":"command","id":"x","expectedRevision":1,"command":{"kind":"goLive"}}"#).is_err());
        assert!(decode::<ToStudio>("not json").is_err());
    }

    #[test]
    fn passages_overlap_by_verse() {
        let p = |c: u32, v: Vec<(u32, u32)>| Passage { book: "JHN".into(), chapter: c, verses: v };
        assert!(p(3, vec![(16, 18)]).overlaps(&p(3, vec![(18, 20)])));
        assert!(!p(3, vec![(16, 18)]).overlaps(&p(3, vec![(19, 20)])));
        assert!(!p(3, vec![(16, 18)]).overlaps(&p(4, vec![(16, 18)])));
        assert!(p(3, vec![(1, 2), (5, 6)]).contains(5));
        assert!(!p(3, vec![(1, 2), (5, 6)]).contains(4));
    }

    #[test]
    fn kinds_map_to_resource_types() {
        let t = Types { word: TypeMode::Auto, songs: TypeMode::Suggest };
        assert_eq!(t.for_kind("sermon"), TypeMode::Auto);
        assert_eq!(t.for_kind("song"), TypeMode::Suggest);
        assert_eq!(t.for_kind("hymn"), TypeMode::Suggest);
        assert_eq!(t.for_kind("scripture"), TypeMode::Off);
        assert_eq!(t.for_kind("breaker"), TypeMode::Off);
        assert!(t.any_on());
        assert!(!Types::default().any_on());
        // Missing fields read as off, so an older peer's settings still parse.
        assert_eq!(decode::<Types>(r#"{"word":"auto"}"#).unwrap(), Types { word: TypeMode::Auto, songs: TypeMode::Off });
    }

    #[test]
    fn keys_are_random_and_compared_exactly() {
        let (a, b) = (new_key(), new_key());
        assert_eq!(a.len(), 64);
        assert_ne!(a, b);
        assert!(same_key(&a, &a.clone()));
        assert!(!same_key(&a, &b));
        assert!(!same_key(&a, &a[..63]));
    }
}
