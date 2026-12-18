//! Autopilot network mode (mode B): Autopilot on another computer on the same network, typically
//! the sound-desk computer with the desk feed plugged in.
//!
//! Off by default. When the operator chooses "Autopilot runs on another computer", Altar Studio
//! listens on the network (port 47820, or another if it is taken) and announces itself with Bonjour
//! / mDNS so Autopilot can list it; typing the address is the fallback. A computer is paired once
//! with a six-digit code shown here, and every connection after that is encrypted with the key
//! agreed at pairing (autopilot_link::secure). Paired computers are remembered on this computer and
//! can be removed.
//!
//! Altar Studio does not launch Autopilot in this mode: it waits for it to connect, and Autopilot
//! reconnects by itself after a dropout or when Altar Studio starts again.

use std::fs;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use autopilot_link::secure::{self, Channel, PairIds, PairKey, PairServer};
use autopilot_link::{self as link, Hello, ToAutopilot, ToStudio};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message;

use crate::autopilot::{self, AutopilotState, AutopilotStatus, Inner, Sink, Source, dev_log, emit_status, inner};
use crate::error::{AppError, AppResult};

/// Wrong codes allowed before pairing closes.
const MAX_PAIR_FAILURES: u32 = 5;

/// The running network server.
pub struct NetServer {
    pub port: u16,
    accept: tauri::async_runtime::JoinHandle<()>,
    mdns: Option<(mdns_sd::ServiceDaemon, String)>,
}

/// An open pairing window: the code on screen, until it expires or is used.
pub struct Pairing {
    code: String,
    until: Instant,
    expires_at: u64,
    failures: u32,
}

impl Pairing {
    fn open(&self) -> bool {
        Instant::now() < self.until && self.failures < MAX_PAIR_FAILURES
    }
}

/// A computer paired with this Altar Studio.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PairedDevice {
    pub device_id: String,
    pub name: String,
    /// The pair key (hex). Kept in this computer's app data, readable by this user only.
    key: String,
    pub paired_at: u64,
    pub last_seen: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct NetworkStatus {
    /// Running: Autopilot on another computer can connect.
    pub listening: bool,
    pub port: Option<u16>,
    /// This computer's name, as Autopilot lists it.
    pub name: String,
    /// This computer's network addresses, for typing into Autopilot.
    pub addresses: Vec<String>,
    /// Not announced on the network (discovery failed): Autopilot needs the address typed.
    pub discoverable: bool,
    pub pairing: Option<PairingStatus>,
    pub paired: Vec<PairedInfo>,
    pub message: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PairingStatus {
    pub code: String,
    /// Milliseconds since the epoch.
    pub expires_at: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PairedInfo {
    pub device_id: String,
    pub name: String,
    pub paired_at: u64,
    pub last_seen: Option<u64>,
    pub connected: bool,
}

/// What `Inner` keeps for network mode.
#[derive(Default)]
pub struct NetState {
    pub server: Option<NetServer>,
    pub pairing: Option<Pairing>,
    pub paired: Vec<PairedDevice>,
    pub studio_id: Option<String>,
    pub name: String,
    pub message: Option<String>,
}

impl NetState {
    pub fn status(&self, enabled: bool, connected_device: Option<&str>) -> Option<NetworkStatus> {
        if !enabled {
            return None;
        }
        Some(NetworkStatus {
            listening: self.server.is_some(),
            port: self.server.as_ref().map(|s| s.port),
            name: self.name.clone(),
            addresses: if self.server.is_some() { addresses() } else { vec![] },
            discoverable: self.server.as_ref().is_some_and(|s| s.mdns.is_some()),
            pairing: self.pairing.as_ref().filter(|p| p.open()).map(|p| PairingStatus { code: p.code.clone(), expires_at: p.expires_at }),
            paired: self
                .paired
                .iter()
                .map(|d| PairedInfo {
                    device_id: d.device_id.clone(),
                    name: d.name.clone(),
                    paired_at: d.paired_at,
                    last_seen: d.last_seen,
                    connected: connected_device == Some(d.device_id.as_str()),
                })
                .collect(),
            message: self.message.clone(),
        })
    }

    /// Stop listening on the network and stop announcing Altar Studio.
    pub fn stop(&mut self) {
        if let Some(server) = self.server.take() {
            server.accept.abort();
            if let Some((daemon, fullname)) = server.mdns {
                let _ = daemon.unregister(&fullname);
                let _ = daemon.shutdown();
            }
        }
        self.pairing = None;
    }
}

/// This computer's IPv4 addresses on its networks (not loopback).
fn addresses() -> Vec<String> {
    let mut out: Vec<String> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .map(|i| i.ip())
        .filter(|ip| ip.is_ipv4())
        .map(|ip| ip.to_string())
        .collect();
    out.sort();
    out.dedup();
    out
}

/* ---------------- Storage (this computer's app data) ---------------- */

fn dir(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_local_data_dir()?.join("autopilot");
    fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Written so only this user can read it (the pair keys are in it).
fn write_private(path: &PathBuf, text: &str) -> AppResult<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
    }
    fs::rename(&tmp, path)?;
    Ok(())
}

/// This Altar Studio's id, made once and kept.
fn studio_id(app: &AppHandle) -> AppResult<String> {
    let path = dir(app)?.join("studio-id");
    if let Ok(id) = fs::read_to_string(&path) {
        if id.trim().len() == 32 {
            return Ok(id.trim().to_string());
        }
    }
    let id = secure::new_id();
    write_private(&path, &id)?;
    Ok(id)
}

fn load_paired(app: &AppHandle) -> Vec<PairedDevice> {
    dir(app).ok().and_then(|d| fs::read_to_string(d.join("paired.json")).ok()).and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save_paired(app: &AppHandle, paired: &[PairedDevice]) {
    let result = dir(app).and_then(|d| write_private(&d.join("paired.json"), &serde_json::to_string_pretty(paired)?));
    if let Err(e) = result {
        dev_log(&format!("could not save paired computers: {e}"));
    }
}

/* ---------------- The network server ---------------- */

/// Listen on the network and announce Altar Studio there.
pub async fn start(app: &AppHandle) -> AppResult<()> {
    if inner(app).is_some_and(|s| s.net.server.is_some()) {
        return Ok(());
    }
    let id = studio_id(app)?;
    let name = link::computer_name();
    let paired = load_paired(app);
    let listener = match TcpListener::bind(("0.0.0.0", link::DEFAULT_PORT)).await {
        Ok(l) => l,
        Err(_) => TcpListener::bind(("0.0.0.0", 0)).await.map_err(|e| AppError::invalid(format!("Could not listen on the network: {e}")))?,
    };
    let port = listener.local_addr().map_err(|e| AppError::invalid(e.to_string()))?.port();
    let worker = app.clone();
    let accept = tauri::async_runtime::spawn(async move {
        loop {
            let Ok((stream, addr)) = listener.accept().await else { continue };
            tauri::async_runtime::spawn(autopilot::serve(worker.clone(), stream, addr, true));
        }
    });
    let mdns = announce(&name, &id, port, app.package_info().version.to_string());
    dev_log(&format!("listening on the network, port {port}, {}", if mdns.is_some() { "announced" } else { "not announced" }));
    let Some(mut s) = inner(app) else {
        accept.abort();
        return Ok(());
    };
    s.net.message = mdns.is_none().then(|| "Altar Studio could not announce itself on the network. Type its address into Autopilot.".to_string());
    s.net.server = Some(NetServer { port, accept, mdns });
    s.net.studio_id = Some(id);
    s.net.name = name;
    s.net.paired = paired;
    Ok(())
}

/// Bonjour / mDNS: Autopilot finds "Altar Studio on <computer>" without typing an address.
fn announce(name: &str, id: &str, port: u16, version: String) -> Option<(mdns_sd::ServiceDaemon, String)> {
    let daemon = mdns_sd::ServiceDaemon::new().ok()?;
    let protocol = link::PROTOCOL.to_string();
    let props = [("id", id), ("v", protocol.as_str()), ("version", version.as_str())];
    let info = mdns_sd::ServiceInfo::new(link::SERVICE_TYPE, name, &announced_host(id), "", port, &props[..]).ok()?.enable_addr_auto();
    let fullname = info.get_fullname().to_string();
    daemon.register(info).ok()?;
    Some((daemon, fullname))
}

/// The host name the announcement points at. It must never be the computer's own name: the system
/// already answers for that one, and a second answer makes macOS (and other computers on the
/// network) see a name conflict and rename the computer ("MacBook-Pro-2.local"). So it is Altar
/// Studio's own name, made unique by its id.
fn announced_host(studio_id: &str) -> String {
    format!("altar-studio-{}.local.", &studio_id[..studio_id.len().min(12)])
}

/* ---------------- Pairing ---------------- */

async fn send_plain(sink: &mut Sink, msg: &ToAutopilot) {
    let _ = sink.send(Message::text(link::encode(msg))).await;
}

/// A pairing connection: Autopilot's half of the key exchange arrived with the code the operator
/// typed. Answered only while the operator has pairing open.
pub async fn pair(app: &AppHandle, sink: &mut Sink, source: &mut Source, device_id: String, device_name: String, spake: String) {
    let refuse = |reason: &str| ToAutopilot::Refused { reason: reason.into() };
    let ready = inner(app).and_then(|s| Some((s.net.pairing.as_ref().filter(|p| p.open())?.code.clone(), s.net.studio_id.clone()?, s.net.name.clone())));
    let Some((code, studio_id, studio_name)) = ready else {
        send_plain(sink, &refuse("Pairing is not open in Altar Studio. Choose \u{201c}Pair a computer\u{201d} there, then enter the code it shows.")).await;
        return;
    };
    let ids = PairIds { device: &device_id, studio: &studio_id };
    let Ok((server, spake_reply)) = PairServer::answer(&code, &spake) else {
        send_plain(sink, &refuse("Pairing failed")).await;
        return;
    };
    let confirm = server.confirmation(&ids);
    send_plain(sink, &ToAutopilot::PairReply { studio_id: studio_id.clone(), studio_name, spake: spake_reply, confirm }).await;

    // Autopilot answers only if the codes matched on its side too.
    let answer = tokio::time::timeout(Duration::from_secs(30), source.next()).await;
    let checked = match answer {
        Ok(Some(Ok(Message::Text(t)))) => match link::decode::<ToStudio>(t.as_str()) {
            Ok(ToStudio::PairConfirm { confirm }) => server.check(&confirm, &ids).ok(),
            _ => None,
        },
        _ => None,
    };
    let Some(key) = checked else {
        failed_attempt(app);
        send_plain(sink, &refuse("Wrong pairing code")).await;
        return;
    };
    remember(app, &device_id, &device_name, &key);
    send_plain(sink, &ToAutopilot::Paired).await;
    let _ = sink.close().await;
    dev_log(&format!("paired {device_name}"));
}

fn failed_attempt(app: &AppHandle) {
    if let Some(mut s) = inner(app) {
        if let Some(p) = s.net.pairing.as_mut() {
            p.failures += 1;
            if p.failures >= MAX_PAIR_FAILURES {
                s.net.pairing = None;
                s.net.message = Some("Pairing closed after several wrong codes. Start it again to pair.".into());
            }
        }
        emit_status(app, &s);
    }
}

fn remember(app: &AppHandle, device_id: &str, name: &str, key: &PairKey) {
    let Some(mut s) = inner(app) else { return };
    s.net.paired.retain(|d| d.device_id != device_id);
    s.net.paired.push(PairedDevice { device_id: device_id.into(), name: name.into(), key: key.to_hex(), paired_at: link::now_ms(), last_seen: None });
    s.net.pairing = None;
    s.net.message = None;
    save_paired(app, &s.net.paired);
    emit_status(app, &s);
    let _ = tauri::Emitter::emit(app, "autopilot:paired", name);
}

/* ---------------- Encrypted connections ---------------- */

/// A paired computer connecting: run the handshake with its pair key, then read its Hello over the
/// encrypted channel. `None` if it is not paired or the handshake fails.
pub async fn secure(app: &AppHandle, device_id: &str, sink: &mut Sink, source: &mut Source) -> Option<(Channel, Hello)> {
    let key = inner(app).and_then(|s| s.net.paired.iter().find(|d| d.device_id == device_id).and_then(|d| PairKey::from_hex(&d.key).ok()));
    let Some(key) = key else {
        send_plain(sink, &ToAutopilot::Refused { reason: "This computer is not paired with Altar Studio. Pair it again.".into() }).await;
        return None;
    };
    let wait = Duration::from_millis(link::HELLO_TIMEOUT_MS);
    let first = match tokio::time::timeout(wait, source.next()).await {
        Ok(Some(Ok(Message::Binary(b)))) => b,
        _ => return None,
    };
    let Ok((mut channel, answer)) = secure::respond(&key, device_id, &first) else {
        send_plain(sink, &ToAutopilot::Refused { reason: "This computer is not paired with Altar Studio. Pair it again.".into() }).await;
        return None;
    };
    sink.send(Message::binary(answer)).await.ok()?;
    let hello = match tokio::time::timeout(wait, source.next()).await {
        Ok(Some(Ok(Message::Binary(b)))) => channel.open(&b).ok().and_then(|t| match link::decode::<ToStudio>(&t) {
            Ok(ToStudio::Hello(h)) => Some(h),
            _ => None,
        })?,
        _ => return None,
    };
    if let Some(mut s) = inner(app) {
        if let Some(d) = s.net.paired.iter_mut().find(|d| d.device_id == device_id) {
            d.last_seen = Some(link::now_ms());
        }
        let paired = s.net.paired.clone();
        drop(s);
        save_paired(app, &paired);
    }
    Some((channel, hello))
}

/* ---------------- Commands ---------------- */

fn status_now(app: &AppHandle) -> AppResult<AutopilotStatus> {
    let state = app.state::<AutopilotState>();
    let s = state.inner.lock().map_err(|_| AppError::invalid("Autopilot lock poisoned"))?;
    emit_status(app, &s);
    Ok(s.status())
}

fn with<R>(app: &AppHandle, f: impl FnOnce(&mut Inner) -> R) -> AppResult<R> {
    let mut s = inner(app).ok_or_else(|| AppError::invalid("Autopilot is not available"))?;
    Ok(f(&mut s))
}

/// Choose where Autopilot runs: on this computer (launched by Altar Studio) or on another computer
/// on the network (it connects here). A per-computer choice, off by default.
#[tauri::command]
pub async fn autopilot_network(app: AppHandle, enabled: bool) -> AppResult<AutopilotStatus> {
    let (was, on) = with(&app, |s| (s.remote, s.types.any_on()))?;
    if enabled == was {
        if enabled {
            start(&app).await?;
        }
        return status_now(&app);
    }
    if enabled {
        // The app this computer launched gives way to the one on the network.
        with(&app, |s| {
            s.disconnect("Autopilot moved to another computer");
            s.end_child();
            s.remote = true;
        })?;
        if let Err(e) = start(&app).await {
            with(&app, |s| s.remote = false)?;
            return Err(e);
        }
        with(&app, |s| {
            if on {
                s.phase = autopilot::Phase::Waiting;
                s.message = None;
            }
        })?;
    } else {
        with(&app, |s| {
            s.disconnect("Autopilot moved to the Altar Studio computer");
            s.net.stop();
            s.remote = false;
        })?;
        if on {
            autopilot::start(&app).await;
        }
    }
    status_now(&app)
}

/// Show a pairing code for a few minutes.
#[tauri::command]
pub fn autopilot_pair_start(app: AppHandle) -> AppResult<AutopilotStatus> {
    with(&app, |s| {
        if s.net.server.is_none() {
            return Err(AppError::invalid("Choose \u{201c}Another computer\u{201d} first, so Altar Studio listens on the network"));
        }
        let seconds = link::PAIR_CODE_SECONDS;
        let code = secure::new_code();
        dev_log(&format!("pairing code {code}"));
        s.net.pairing = Some(Pairing {
            code,
            until: Instant::now() + Duration::from_secs(seconds),
            expires_at: link::now_ms() + seconds * 1000,
            failures: 0,
        });
        s.net.message = None;
        Ok(())
    })??;
    status_now(&app)
}

#[tauri::command]
pub fn autopilot_pair_cancel(app: AppHandle) -> AppResult<AutopilotStatus> {
    with(&app, |s| s.net.pairing = None)?;
    status_now(&app)
}

/// Forget a paired computer. It is disconnected if it is connected now.
#[tauri::command]
pub fn autopilot_unpair(app: AppHandle, device_id: String) -> AppResult<AutopilotStatus> {
    let paired = with(&app, |s| {
        s.net.paired.retain(|d| d.device_id != device_id);
        if s.connected_device() == Some(device_id.as_str()) {
            s.disconnect("This computer was removed in Altar Studio");
            if s.types.any_on() {
                s.phase = autopilot::Phase::Waiting;
            }
        }
        s.net.paired.clone()
    })?;
    save_paired(&app, &paired);
    status_now(&app)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_announced_host_is_never_the_computers_own_name() {
        let id = secure::new_id();
        let host = announced_host(&id);
        assert!(host.starts_with("altar-studio-") && host.ends_with(".local."), "{host}");
        assert!(!host.to_lowercase().contains(&link::computer_name().to_lowercase().replace(' ', "-")));
        assert_ne!(announced_host(&secure::new_id()), host, "each Altar Studio has its own");
    }
}
