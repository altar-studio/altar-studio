//! Sources and fan-out. Each source (a phone, an RTSP camera) publishes H.264 access units in
//! Annex B format; any number of Studio windows subscribe. Video is never re-encoded: the webview
//! decodes it in hardware.

use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use str0m::format::Codec;
use str0m::media::MediaTime;
use str0m::rtp::VideoOrientation;
use tokio::sync::{Notify, broadcast};

use crate::ipc::{self, Event};

pub struct Frame {
    pub data: Arc<[u8]>,
    /// RTP time in the 90 kHz video clock.
    pub time: MediaTime,
    pub keyframe: bool,
    /// H.264, or VP8 from a phone without a hardware H.264 encoder.
    pub codec: Codec,
    /// H.264 profile-level-id the source negotiated, when known.
    pub profile: Option<u32>,
    /// Phones send frames unrotated with this flag (RTP video orientation); passed on unchanged.
    pub orientation: Option<VideoOrientation>,
}

/// Group of pictures since the last keyframe, kept for sources that cannot be asked for a
/// keyframe (RTSP), so a new window starts at once instead of waiting for the next one.
const GOP_LIMIT: usize = 900;

pub struct Source {
    pub key: String,
    tx: broadcast::Sender<Arc<Frame>>,
    gop: Mutex<Option<Vec<Arc<Frame>>>>,
    cache_gop: bool,
    subscribers: AtomicUsize,
    /// Signalled when a subscriber needs a keyframe; the publisher asks its sender for one.
    pub keyframe_wanted: Notify,
    /// Signalled when the first subscriber arrives (starts an RTSP pull).
    pub demand: Notify,
    status: Mutex<&'static str>,
}

impl Source {
    fn new(key: String, cache_gop: bool) -> Self {
        let (tx, _) = broadcast::channel(256);
        Source {
            key,
            tx,
            gop: Mutex::new(None),
            cache_gop,
            subscribers: AtomicUsize::new(0),
            keyframe_wanted: Notify::new(),
            demand: Notify::new(),
            status: Mutex::new("offline"),
        }
    }

    pub fn publish(&self, frame: Frame) {
        let frame = Arc::new(frame);
        let mut gop = self.gop.lock().unwrap();
        if self.cache_gop {
            if frame.keyframe {
                *gop = Some(vec![frame.clone()]);
            } else if let Some(g) = gop.as_mut() {
                if g.len() >= GOP_LIMIT {
                    *gop = None;
                } else {
                    g.push(frame.clone());
                }
            }
        }
        let _ = self.tx.send(frame);
    }

    /// The cached GOP and a receiver for everything after it, taken atomically.
    pub fn subscribe(self: &Arc<Self>) -> Subscription {
        let gop = self.gop.lock().unwrap();
        let backlog = gop.clone().unwrap_or_default();
        let rx = self.tx.subscribe();
        drop(gop);
        if self.subscribers.fetch_add(1, Ordering::SeqCst) == 0 {
            self.demand.notify_one();
        }
        self.keyframe_wanted.notify_one();
        Subscription { source: self.clone(), backlog, rx }
    }

    pub fn subscriber_count(&self) -> usize {
        self.subscribers.load(Ordering::SeqCst)
    }

    pub fn clear_cache(&self) {
        *self.gop.lock().unwrap() = None;
    }

    pub fn set_status(&self, state: &'static str, detail: Option<String>) {
        let mut st = self.status.lock().unwrap();
        if *st == state && detail.is_none() {
            return;
        }
        *st = state;
        ipc::emit(&Event::SourceStatus { key: self.key.clone(), state, detail });
    }
}

pub struct Subscription {
    pub source: Arc<Source>,
    pub backlog: Vec<Arc<Frame>>,
    pub rx: broadcast::Receiver<Arc<Frame>>,
}

impl Drop for Subscription {
    fn drop(&mut self) {
        self.source.subscribers.fetch_sub(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
pub struct Hub {
    sources: Mutex<HashMap<String, Arc<Source>>>,
}

impl Hub {
    /// Returns the source and whether it was just created.
    pub fn get_or_create(&self, key: &str, cache_gop: bool) -> (Arc<Source>, bool) {
        let mut map = self.sources.lock().unwrap();
        if let Some(s) = map.get(key) {
            return (s.clone(), false);
        }
        let s = Arc::new(Source::new(key.to_string(), cache_gop));
        map.insert(key.to_string(), s.clone());
        (s, true)
    }

    pub fn remove(&self, key: &str) {
        self.sources.lock().unwrap().remove(key);
    }
}
