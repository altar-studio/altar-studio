//! Autopilot's decision log (Phase 2): every suggestion and command Autopilot makes, and what the
//! operator did next, one JSON line each, in a file per service and day on this computer. It never
//! leaves the computer. It is how Suggest mode shows whether Autopilot would have been right:
//!
//! - **taken**: the operator sent the suggested slide Live within a minute;
//! - **other**: the operator moved Live somewhere else first;
//! - **expired**: nobody acted on it within a minute;
//! - **missed**: the operator moved within a followed item and Autopilot had suggested nothing.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use serde::Serialize;

/// A suggestion counts as taken if the operator acts on it within this time.
const TAKE_WITHIN: Duration = Duration::from_secs(60);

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
}

struct Pending {
    item_id: String,
    index: usize,
    at: Instant,
}

pub struct DecisionLog {
    pub service_id: Option<String>,
    file: Option<PathBuf>,
    pending: Option<Pending>,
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
        let log = DecisionLog { service_id, file, pending: None, last: None, stats: Stats::default(), take_total_ms: 0 };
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

    /// Autopilot put a slide in Preview.
    pub fn suggested(&mut self, item_id: &str, index: usize) {
        self.suggested_at(item_id, index, Instant::now());
    }

    pub fn suggested_at(&mut self, item_id: &str, index: usize, now: Instant) {
        self.expire(now);
        if let Some(p) = self.pending.take() {
            // Replaced before anyone acted on it.
            self.stats.expired += 1;
            self.write("suggestion-replaced", serde_json::json!({ "item": p.item_id, "index": p.index }));
        }
        self.stats.suggestions += 1;
        self.pending = Some(Pending { item_id: item_id.into(), index, at: now });
        self.write("suggest", serde_json::json!({ "item": item_id, "index": index }));
    }

    /// Live is now at `item_id`/`index`. `by_autopilot`: Autopilot moved it; `followed`: the item is
    /// one Autopilot follows (so an operator move it did not suggest counts as missed).
    pub fn live_at(&mut self, item_id: Option<&str>, index: usize, by_autopilot: bool, followed: bool, now: Instant) {
        self.expire(now);
        let here = item_id.map(|i| (i.to_string(), index));
        if here == self.last {
            return;
        }
        let same_item = matches!((&self.last, item_id), (Some((a, _)), Some(b)) if a == b);
        self.last = here;
        let Some(item_id) = item_id else { return };
        if by_autopilot {
            self.stats.moves += 1;
            self.write("autopilot-move", serde_json::json!({ "item": item_id, "index": index }));
            if self.pending.as_ref().is_some_and(|p| p.item_id == item_id && p.index == index) {
                self.pending = None;
            }
            return;
        }
        match self.pending.take() {
            Some(p) if p.item_id == item_id && p.index == index => {
                let ms = now.duration_since(p.at).as_millis() as u64;
                self.stats.taken += 1;
                self.take_total_ms += ms;
                self.stats.take_ms = self.take_total_ms / self.stats.taken as u64;
                self.write("taken", serde_json::json!({ "item": item_id, "index": index, "afterMs": ms }));
            }
            Some(p) => {
                self.stats.other += 1;
                self.write("other", serde_json::json!({ "suggested": { "item": p.item_id, "index": p.index }, "went": { "item": item_id, "index": index } }));
            }
            None if same_item && followed => {
                self.stats.missed += 1;
                self.write("missed", serde_json::json!({ "item": item_id, "index": index }));
            }
            None => self.write("operator-move", serde_json::json!({ "item": item_id, "index": index })),
        }
    }

    /// A command Autopilot sent, and Altar Studio's answer.
    pub fn command(&mut self, what: &str, refusal: Option<&str>) {
        if refusal.is_some() {
            self.stats.refused += 1;
        }
        self.write("command", serde_json::json!({ "command": what, "refused": refusal }));
    }

    /// Suggestions nobody acted on within a minute.
    pub fn expire(&mut self, now: Instant) {
        if self.pending.as_ref().is_some_and(|p| now.duration_since(p.at) > TAKE_WITHIN) {
            let p = self.pending.take().unwrap();
            self.stats.expired += 1;
            self.write("expired", serde_json::json!({ "item": p.item_id, "index": p.index }));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_suggestion_the_operator_takes_counts_as_taken() {
        let t = Instant::now();
        let mut log = DecisionLog::new(Some("svc".into()), None);
        log.live_at(Some("word"), 1, false, true, t);
        log.suggested_at("word", 2, t);
        log.live_at(Some("word"), 2, false, true, t + Duration::from_secs(3));
        assert_eq!((log.stats.suggestions, log.stats.taken, log.stats.take_ms), (1, 1, 3000));
    }

    #[test]
    fn going_elsewhere_first_or_never_acting_is_counted() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("song"), 0, false, true, t);
        log.suggested_at("song", 1, t);
        log.live_at(Some("song"), 3, false, true, t + Duration::from_secs(2));
        assert_eq!(log.stats.other, 1);
        log.suggested_at("song", 4, t + Duration::from_secs(3));
        log.expire(t + Duration::from_secs(70));
        assert_eq!(log.stats.expired, 1);
    }

    #[test]
    fn an_operator_move_autopilot_did_not_suggest_is_missed() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("word"), 1, false, true, t);
        log.live_at(Some("word"), 2, false, true, t);
        assert_eq!(log.stats.missed, 1);
        // Moving to another item, or within one Autopilot does not follow, is not a miss.
        log.live_at(Some("announcements"), 0, false, false, t);
        log.live_at(Some("announcements"), 1, false, false, t);
        assert_eq!(log.stats.missed, 1);
    }

    #[test]
    fn autopilot_moves_are_counted_apart() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.live_at(Some("john3"), 0, false, true, t);
        log.live_at(Some("john3"), 1, true, true, t);
        log.live_at(Some("john3"), 1, false, true, t); // the same place again: nothing
        assert_eq!((log.stats.moves, log.stats.missed), (1, 0));
    }

    #[test]
    fn a_suggestion_replaced_before_anyone_acted_expires() {
        let t = Instant::now();
        let mut log = DecisionLog::new(None, None);
        log.suggested_at("word", 2, t);
        log.suggested_at("word", 3, t);
        assert_eq!((log.stats.suggestions, log.stats.expired), (2, 1));
    }
}
