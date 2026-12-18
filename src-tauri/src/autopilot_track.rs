//! Autopilot's track record per kind (Phase 4): whether it has earned moving Live itself for hymns,
//! songs and The Word's slides on this computer. Phase 4 of the feasibility study: "full automatic
//! control where the numbers allow; hymns first, then songs and The Word slides".
//!
//! Each kind earns Auto separately, from the decision log's outcomes:
//!
//! - a suggestion the operator took is right; one they passed over (went elsewhere, or let expire) is
//!   wrong;
//! - once Auto moves Live, a move the operator kept is right, and one they undid within 10 s wrong.
//!
//! A kind earns Auto after [`NEED`] decided outcomes with at least [`EARN`] of the last [`WINDOW`]
//! right, and loses it again when that falls below [`KEEP`] (back to suggesting). The operator can
//! let a kind move Live without a record (Settings → Autopilot). Kept in `<app data>/autopilot/
//! track.json`, on this computer only.

use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;

use autopilot_link::{AutoKinds, Types, TypeMode};
use serde::{Deserialize, Serialize};

/// Outcomes needed before a kind can earn Auto.
pub const NEED: usize = 30;
/// The share of the recent outcomes that must be right to earn Auto, and to keep it.
pub const EARN: f64 = 0.9;
pub const KEEP: f64 = 0.8;
/// How many recent outcomes count.
pub const WINDOW: usize = 50;

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Kind {
    Hymns,
    Songs,
    Word,
}

impl Kind {
    pub const ALL: [Kind; 3] = [Kind::Hymns, Kind::Songs, Kind::Word];

    /// For a schedule item kind (None: not one that earns Auto).
    pub fn of(item_kind: &str) -> Option<Kind> {
        match item_kind {
            "hymn" => Some(Kind::Hymns),
            "song" => Some(Kind::Songs),
            "sermon" => Some(Kind::Word),
            _ => None,
        }
    }

    fn mode(self, types: &Types) -> TypeMode {
        match self {
            Kind::Hymns | Kind::Songs => types.songs,
            Kind::Word => types.word,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Record {
    /// Recent outcomes, oldest first: true = right.
    pub recent: VecDeque<bool>,
    /// Earned (kept until the record falls below KEEP).
    pub earned: bool,
    /// The operator lets this kind move Live without a record.
    pub allowed: bool,
}

impl Record {
    fn rate(&self) -> f64 {
        if self.recent.is_empty() { 0.0 } else { self.recent.iter().filter(|r| **r).count() as f64 / self.recent.len() as f64 }
    }

    fn add(&mut self, right: bool) {
        self.recent.push_back(right);
        while self.recent.len() > WINDOW {
            self.recent.pop_front();
        }
        let rate = self.rate();
        if !self.earned && self.recent.len() >= NEED && rate >= EARN {
            self.earned = true;
        } else if self.earned && self.recent.len() >= NEED.min(10) && rate < KEEP {
            self.earned = false;
        }
    }

    pub fn may_move(&self) -> bool {
        self.allowed || self.earned
    }
}

/// What the operator sees for a kind.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KindStatus {
    pub earned: bool,
    pub allowed: bool,
    /// Outcomes so far (of the last WINDOW), how many were right, and how many are needed.
    pub outcomes: usize,
    pub right: usize,
    pub need: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackStatus {
    pub hymns: KindStatus,
    pub songs: KindStatus,
    pub word: KindStatus,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
struct Saved {
    hymns: Record,
    songs: Record,
    word: Record,
}

#[derive(Default)]
pub struct Track {
    saved: Saved,
    path: Option<PathBuf>,
}

impl Track {
    pub fn load(path: Option<PathBuf>) -> Track {
        let saved = path.as_ref().and_then(|p| fs::read_to_string(p).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        Track { saved, path }
    }

    fn save(&self) {
        let Some(path) = &self.path else { return };
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::write(path, serde_json::to_string_pretty(&self.saved).unwrap_or_default());
    }

    pub fn record(&self, kind: Kind) -> &Record {
        match kind {
            Kind::Hymns => &self.saved.hymns,
            Kind::Songs => &self.saved.songs,
            Kind::Word => &self.saved.word,
        }
    }

    fn record_mut(&mut self, kind: Kind) -> &mut Record {
        match kind {
            Kind::Hymns => &mut self.saved.hymns,
            Kind::Songs => &mut self.saved.songs,
            Kind::Word => &mut self.saved.word,
        }
    }

    /// An outcome for a kind. Returns true if whether it may move Live changed.
    pub fn add(&mut self, kind: Kind, right: bool) -> bool {
        let before = self.record(kind).may_move();
        self.record_mut(kind).add(right);
        self.save();
        before != self.record(kind).may_move()
    }

    /// The operator lets a kind move Live without a record (or takes that back).
    pub fn allow(&mut self, kind: Kind, allowed: bool) {
        self.record_mut(kind).allowed = allowed;
        self.save();
    }

    /// Start a kind's record again (it suggests until it earns Auto anew).
    pub fn reset(&mut self, kind: Kind) {
        let allowed = self.record(kind).allowed;
        *self.record_mut(kind) = Record { allowed, ..Record::default() };
        self.save();
    }

    /// The kinds Autopilot may move Live itself now, with these modes.
    pub fn auto_kinds(&self, types: &Types) -> AutoKinds {
        let may = |k: Kind| k.mode(types) == TypeMode::Auto && self.record(k).may_move();
        AutoKinds { hymns: may(Kind::Hymns), songs: may(Kind::Songs), word: may(Kind::Word) }
    }

    pub fn status(&self) -> TrackStatus {
        let s = |k: Kind| {
            let r = self.record(k);
            KindStatus { earned: r.earned, allowed: r.allowed, outcomes: r.recent.len(), right: r.recent.iter().filter(|x| **x).count(), need: NEED }
        };
        TrackStatus { hymns: s(Kind::Hymns), songs: s(Kind::Songs), word: s(Kind::Word) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const AUTO: Types = Types { word: TypeMode::Auto, songs: TypeMode::Auto };

    #[test]
    fn a_kind_earns_auto_after_enough_right_suggestions_and_only_in_auto_mode() {
        let mut t = Track::load(None);
        for i in 0..NEED - 1 {
            assert!(!t.add(Kind::Hymns, i % 15 != 0), "not yet");
        }
        assert!(!t.auto_kinds(&AUTO).hymns);
        assert!(t.add(Kind::Hymns, true), "the 30th outcome earns it (28 of 30 right)");
        assert_eq!(t.auto_kinds(&AUTO), AutoKinds { hymns: true, songs: false, word: false });
        // Suggest mode never moves Live, earned or not.
        assert!(!t.auto_kinds(&Types { word: TypeMode::Auto, songs: TypeMode::Suggest }).hymns);
    }

    #[test]
    fn too_many_wrong_outcomes_do_not_earn_it() {
        let mut t = Track::load(None);
        for i in 0..40 {
            t.add(Kind::Songs, i % 5 != 0); // 80% right
        }
        assert!(!t.record(Kind::Songs).earned);
    }

    #[test]
    fn a_run_of_wrong_moves_takes_it_away_again() {
        let mut t = Track::load(None);
        for _ in 0..WINDOW {
            t.add(Kind::Word, true);
        }
        assert!(t.record(Kind::Word).earned);
        let mut lost = 0;
        for i in 0..20 {
            if t.add(Kind::Word, false) {
                lost = i + 1;
                break;
            }
        }
        // 50 outcomes, 80% must stay right: the 11th wrong one in a row takes it away.
        assert_eq!(lost, 11);
        assert!(!t.auto_kinds(&AUTO).word);
    }

    #[test]
    fn the_operator_can_allow_a_kind_and_records_are_kept() {
        let path = std::env::temp_dir().join(format!("altar-track-test-{}.json", std::process::id()));
        let mut t = Track::load(Some(path.clone()));
        t.allow(Kind::Songs, true);
        t.add(Kind::Hymns, true);
        assert!(t.auto_kinds(&AUTO).songs);
        let again = Track::load(Some(path.clone()));
        assert!(again.record(Kind::Songs).allowed);
        assert_eq!(again.status().hymns, KindStatus { earned: false, allowed: false, outcomes: 1, right: 1, need: NEED });
        let mut t = again;
        t.reset(Kind::Songs);
        assert!(t.record(Kind::Songs).allowed, "a reset keeps the operator's choice");
        let _ = fs::remove_file(path);
    }

    #[test]
    fn kinds_of_items() {
        assert_eq!(Kind::of("hymn"), Some(Kind::Hymns));
        assert_eq!(Kind::of("sermon"), Some(Kind::Word));
        assert_eq!(Kind::of("scripture"), None);
    }
}
