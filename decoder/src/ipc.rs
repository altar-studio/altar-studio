//! Control pipe between Altar Studio and the decoder service.
//!
//! Studio writes one JSON command per line on stdin; the service writes one JSON event per line on
//! stdout. Logs go to stderr. When stdin closes (Studio quit or crashed) the service exits, so it
//! can never outlive the app that supervises it.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::sync::Mutex;
use str0m::change::{SdpAnswer, SdpOffer};

#[derive(Debug, Clone, Deserialize)]
pub struct DeviceEntry {
    pub id: String,
    pub name: String,
    /// Hex-encoded 32-byte device key, derived at pairing time. Never leaves this machine.
    pub key: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SourceSpec {
    /// A paired phone running Altar Companion.
    Phone { device_id: String },
    /// A network camera, pulled over RTSP (H.264, interleaved TCP).
    Rtsp { url: String },
}

impl SourceSpec {
    pub fn key(&self) -> String {
        match self {
            SourceSpec::Phone { device_id } => format!("phone:{device_id}"),
            SourceSpec::Rtsp { url } => format!("rtsp:{url}"),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum Command {
    /// Replace the list of paired phones (sent at start-up and after any change).
    SetDevices { devices: Vec<DeviceEntry> },
    /// Open a pairing invitation. Answers with `pair_invite`.
    PairStart { ttl_secs: Option<u64> },
    /// Withdraw the open invitation.
    PairCancel,
    /// The operator approved or refused a phone that scanned the invitation.
    PairDecision { request_id: String, approve: bool },
    /// Disconnect a phone now (used when a device is removed).
    Disconnect { device_id: String },
    /// A Studio window wants to play a source. Answers with `play_answer`.
    Play { req_id: String, source: SourceSpec, offer: SdpOffer },
    /// A Studio window stopped playing.
    Close { session_id: String },
    /// Tally for a phone: "live", "preview" or "off". Shown on the phone.
    Tally { device_id: String, state: String },
    /// Settings the operator chose for a phone (resolution, frame rate, lens…), passed through.
    Configure { device_id: String, settings: serde_json::Value },
    Shutdown,
}

#[derive(Debug, Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Event {
    Ready {
        version: &'static str,
        lan_port: u16,
        addresses: Vec<String>,
    },
    PairInvite {
        uri: String,
        expires_at_ms: u64,
    },
    PairClosed {
        reason: &'static str,
    },
    PairRequest {
        request_id: String,
        device_id: String,
        name: String,
        platform: String,
        model: String,
    },
    DevicePaired {
        device_id: String,
        name: String,
        platform: String,
        model: String,
        key: String,
    },
    PlayAnswer {
        req_id: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        session_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        answer: Option<SdpAnswer>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    SourceStatus {
        key: String,
        state: &'static str,
        #[serde(skip_serializing_if = "Option::is_none")]
        detail: Option<String>,
    },
    PhoneStatus {
        device_id: String,
        connected: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        info: Option<serde_json::Value>,
    },
}

static OUT: Mutex<()> = Mutex::new(());

pub fn emit(ev: &Event) {
    let line = match serde_json::to_string(ev) {
        Ok(l) => l,
        Err(e) => {
            tracing::error!("event serialise: {e}");
            return;
        }
    };
    let _g = OUT.lock().unwrap_or_else(|p| p.into_inner());
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{line}");
    let _ = out.flush();
}
