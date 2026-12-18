//! Autopilot's decision log (Phase 2): every suggestion and command Autopilot makes, and what the
//! operator did next, one JSON line each, in a file per service and day on this computer. It never
//! leaves the computer. It is how Suggest mode shows whether Autopilot would have been right:
//!
//! - **taken**: the operator sent the suggested slide Live within a minute;
//! - **other**: the operator moved Live somewhere else first;
//! - **expired**: nobody acted on it within a minute;
//! - **missed**: the operator moved within a followed item and Autopilot had suggested nothing;
//! - **corrected** (Phase 4): the operator undid one of Autopilot's own moves within 10 s.
//!
//! Each suggestion's and move's outcome is also handed back, with the live item's kind, for the
//! track record that decides whether a kind may move Live itself (autopilot_track.rs).

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::Serialize;

/// A suggestion counts as taken if the operator acts on it within this time.
const TAKE_WITHIN: Duration = Duration::from_secs(60);
/// One of Autopilot's moves counts as kept unless the operator moves within this time.
const UNDO_WITHIN: Duration = Duration::from_secs(10);

/// How a suggestion or move turned out, for the item kind it was made in.
#[derive(Debug, Clone, PartialEq)]
pub struct Outcome {
    pub kind: String,
    pub right: bool,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub suggestions: u32,
    pub taken: u32,
    pub other: u32,
    pub expired: u32,
    pub missed: u32,
    /// Moves Autopilot made itself (verse steps, opened passages, returns).
    pub moves: u32,
    pub refused: u32,
    /// Average time from a suggestion to the operator taking it.
    pub take_ms: u64,
    /// Autopilot's own moves the operator undid at once.
    pub corrected: u32,
}

struct Pending {
    item_id: String,
    index: usize,
    kind: String,
    at: Instant,
}

/// Autopilot's latest move, until it is kept or undone.
struct Move {
    item_id: String,
    kind: String,
    at: Instant,
}

pub struct DecisionLog {
    pub service_id: Option<String>,
    file: Option<PathBuf>,
    pending: Option<Pending>,
    moved: Option<Move>,
    last: Option<(String, usize)>,
    pub stats: Stats,
    take_total_ms: u64,
}

impl DecisionLog {
    /// A log for a service; `dir` is where its file goes (none in tests).
    pub fn new(service_id: Option<String>, dir: Option<PathBuf>) -> Self {
        let file = dir.map(|d| {
            let _ = fs::create_dir_all(&d);
            let day = chrono::Local::now().format("%Y-%m-%d");
            let service: String = service_id.as_deref().unwrap_or("no-service").chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(36).collect();
            d.join(format!("{day}-{service}.jsonl"))
        });
        let log = DecisionLog { service_id, file, pending: None, moved: None, last: None, stats: Stats::default(), take_total_ms: 0 };
        log.write("start", serde_json::json!({}));
        log
    }

    fn write(&self, event: &str, detail: serde_json::Value) {
        let Some(path) = &self.file else { return };
        let line = serde_json::json!({ "at": chrono::Local::now().to_rfc3339(), "event": event, "detail": detail });
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(f, "{line}");
        }
    }

    /// Autopilot put a slide of an item of `kind` in Preview.
    pub fn suggested(&mut self, item_id: &str, index: usize, kind: &str) -> Vec<Outcome> {
        self.suggested_at(item_id, index, kind, Instant::now())
    }

    pub fn suggested_at(&mut self, item_id: &str, index: usize, kind: &str, now: Instant) -> Vec<Outcome> {
        let mut out = self.expire(now);
        if let Some(p) = self.pending.take() {
            // Replaced before anyone acted on it.
            self.stats.expired += 1;
            self.write("suggestion-replaced", serde_json::json!({ "item": p.item_id, "index": p.index }));
            out.push(Outcome { kind: p.kind, right: false });
        }
        self.stats.suggestions += 1;
        self.pending = Some(Pending { item_id: item_id.into(), index, kind: kind.into(), at: now });
        self.write("suggest", serde_json::json!({ "item": item_id, "index": index }));
        out
    }

    /// Live is now at `item_id`/`index` of an item of `kind`. `by_autopilot`: Autopilot moved it;
    /// `followed`: the item is one Autopilot follows (so an operator move it did not suggest counts
    /// as missed). Returns the outcomes this settles.
    pub fn live_at(&mut self, item_id: Option<&str>, kind: &str, index: usize, by_autopilot: bool, followed: bool, now: Instant) -> Vec<Outcome> {
        let mut out = self.expire(now);
        let here = item_id.map(|i| (i.to_string(), index));
        if here == self.last {
            return out;
        }
        let same_item = matches!((&self.last, item_id), (Some((a, _)), Some(b)) if a == b);
        self.last = here;
        let Some(item_id) = item_id else { return out };
        // Autopilot's last move: undone if the operator moves within the same item at once, kept
        // otherwise.
        if let Some(m) = self.moved.take() {
            let undone = !by_autopilot && m.item_id == item_id && now.duration_since(m.at) <= UNDO_WITHIN;
            if undone {
                self.stats.corrected += 1;
                self.write("corrected", serde_json::json!({ "item": item_id, "index": index }));
            }
            out.push(Outcome { kind: m.kind, right: !undone });
        }
        if by_autopilot {
            self.stats.moves += 1;
            self.write("autopilot-move", serde_json::json!({ "item": item_id, "index": index }));
            self.moved = Some(Move { item_id: item_id.into(), kind: kind.into(), at: now });
            if self.pending.as_ref().is_some_and(|p| p.item_id == item_id && p.index == index) {
                self.pending = None;
            }
            return out;
        }
        match self.pending.take() {
            Some(p) if p.item_id == item_id && p.index == index => {
                let ms = now.duration_since(p.at).as_millis() as u64;
                self.stats.taken += 1;
                self.take_total_ms += ms;
                self.stats.take_ms = self.take_total_ms / self.stats.taken as u64;
                self.write("taken", serde_json::json!({ "item": item_id, "index": index, "afterMs": ms }));
                out.push(Outcome { kind: p.kind, right: true });
            }
            Some(p) => {
                self.stats.other += 1;
                self.write("other", serde_json::json!({ "suggested": { "item": p.item_id, "index": p.index }, "went": { "item": item_id, "index": index } }));
                out.push(Outcome { kind: p.kind, right: false });
            }
            None if same_item && followed => {
                self.stats.missed += 1;
                self.write("missed", serde_json::json!({ "item": item_id, "index": index }));
            }
            None => self.write("operator-move", serde_json::json!({ "item": item_id, "index": index })),
        }
        out
    }

    /// A command Autopilot sent, and Altar Studio's answer.
    pub fn command(&mut self, what: &str, refusal: Option<&str>) {
        if refusal.is_some() {
            self.stats.refused += 1;
        }
        self.write("command", serde_json::json!({ "command": what, "refused": refusal }));
    }

    /// Suggestions nobody acted on within a minute, and Autopilot's moves nobody undid.
    pub fn expire(&mut self, now: Instant) -> Vec<Outcome> {
        let mut out = Vec::new();
        if self.pending.as_ref().is_some_and(|p| now.duration_since(p.at) > TAKE_WITHIN) {
            let p = self.pending.take().unwrap();
            self.stats.expired += 1;
            self.write("expired", serde_json::json!({ "item": p.item_id, "index": p.index }));
            out.push(Outcome { kind: p.kind, right: false });
        }
        if self.moved.as_ref().is_some_and(|m| now.duration_since(m.at) > UNDO_WITHIN) {
            let m = self.moved.take().unwrap();
            out.push(Outcome { kind: m.kind, right: true });
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_suggestion_the_operator_takes_counts_as_taken() {
        let t = Instant::now();
        let mut log = DecisionLog::new(Some("svc".into()), None);
        log.live_at(Some("word"), "sermon", 1, false, true, t);
        log.suggested_at("word", 2, "sermon", t);
        log.live_at(Some("word"), "sermon", 2, false, true, t + Duration::from_secs(3));
        assert_eq!((log.stats.suggestions, log.stats.taken, log.stats.take_ms), (1, 1, 3000));
    }

    #[test]
    fn going_elsewhere_first_or_never_acting_is_counted() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("song"), "song", 0, false, true, t);
        log.suggested_at("song", 1, "song", t);
        log.live_at(Some("song"), "song", 3, false, true, t + Duration::from_secs(2));
        assert_eq!(log.stats.other, 1);
        log.suggested_at("song", 4, "song", t + Duration::from_secs(3));
        log.expire(t + Duration::from_secs(70));
        assert_eq!(log.stats.expired, 1);
    }

    #[test]
    fn an_operator_move_autopilot_did_not_suggest_is_missed() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("word"), "sermon", 1, false, true, t);
        log.live_at(Some("word"), "sermon", 2, false, true, t);
        assert_eq!(log.stats.missed, 1);
        // Moving to another item, or within one Autopilot does not follow, is not a miss.
        log.live_at(Some("announcements"), "announcement", 0, false, false, t);
        log.live_at(Some("announcements"), "announcement", 1, false, false, t);
        assert_eq!(log.stats.missed, 1);
    }

    #[test]
    fn autopilot_moves_are_counted_apart() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("john3"), "scripture", 0, false, true, t);
        log.live_at(Some("john3"), "scripture", 1, true, true, t);
        log.live_at(Some("john3"), "scripture", 1, false, true, t); // the same place again: nothing
        assert_eq!((log.stats.moves, log.stats.missed), (1, 0));
    }

    #[test]
    fn a_suggestion_replaced_before_anyone_acted_expires() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.suggested_at("word", 2, "sermon", t);
        log.suggested_at("word", 3, "sermon", t);
        assert_eq!((log.stats.suggestions, log.stats.expired), (2, 1));
    }

    #[test]
    fn outcomes_say_which_kind_was_right() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("hymn"), "hymn", 0, false, true, t);
        log.suggested_at("hymn", 1, "hymn", t);
        let out = log.live_at(Some("hymn"), "hymn", 1, false, true, t + Duration::from_secs(2));
        assert_eq!(out, [Outcome { kind: "hymn".into(), right: true }]);
        log.suggested_at("hymn", 2, "hymn", t);
        assert_eq!(log.expire(t + Duration::from_secs(61)), [Outcome { kind: "hymn".into(), right: false }]);
    }

    #[test]
    fn a_move_the_operator_undoes_at_once_is_wrong_and_one_kept_is_right() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("song"), "song", 0, false, true, t);
        assert!(log.live_at(Some("song"), "song", 1, true, true, t).is_empty());
        // The operator goes back 3 s later: undone.
        let out = log.live_at(Some("song"), "song", 0, false, true, t + Duration::from_secs(3));
        assert_eq!(out, [Outcome { kind: "song".into(), right: false }]);
        assert_eq!(log.stats.corrected, 1);
        // Another move, left alone for 10 s: kept.
        log.live_at(Some("song"), "song", 1, true, true, t + Duration::from_secs(20));
        assert_eq!(log.expire(t + Duration::from_secs(31)), [Outcome { kind: "song".into(), right: true }]);
        // A move followed by Autopilot's next move: the first was kept.
        log.live_at(Some("song"), "song", 2, true, true, t + Duration::from_secs(40));
        assert_eq!(log.live_at(Some("song"), "song", 3, true, true, t + Duration::from_secs(45)), [Outcome { kind: "song".into(), right: true }]);
    }
}
