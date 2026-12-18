//! Network mode, Autopilot's side: find Altar Studio on the network (Bonjour / mDNS), pair with
//! the code it shows, and remember it. The connection itself is in link.rs.

use std::fs;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use autopilot_link::secure::{PairClient, PairIds};
use autopilot_link::{self as wire, ToAutopilot, ToStudio};
use futures_util::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tokio_tungstenite::tungstenite::Message;

use crate::update;

/// An Altar Studio this computer has paired with.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SavedStudio {
    pub studio_id: String,
    pub name: String,
    /// The pair key (hex). Kept in this computer's app data, readable by this user only.
    pub key: String,
    /// Where it was last reached, for when discovery does not find it.
    pub address: String,
    pub port: u16,
    pub last_connected: Option<u64>,
}

/// A saved Altar Studio as the window sees it: everything but the key.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StudioView {
    pub studio_id: String,
    pub name: String,
    pub address: String,
    pub port: u16,
    pub last_connected: Option<u64>,
}

/// An Altar Studio announcing itself on the network.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Found {
    pub studio_id: String,
    pub name: String,
    pub address: String,
    pub port: u16,
    pub version: Option<String>,
    #[serde(skip)]
    fullname: String,
}

pub struct Net {
    pub device_id: String,
    pub device_name: String,
    dir: PathBuf,
    pub studios: Mutex<Vec<SavedStudio>>,
    pub found: Mutex<Vec<Found>>,
    /// The Altar Studio to stay connected to (its id), or none.
    pub target: tokio::sync::watch::Sender<Option<String>>,
}

impl Net {
    pub fn load(dir: PathBuf) -> Arc<Net> {
        let _ = fs::create_dir_all(&dir);
        let device_id = match fs::read_to_string(dir.join("device-id")) {
            Ok(id) if id.trim().len() == 32 => id.trim().to_string(),
            _ => {
                let id = wire::secure::new_id();
                let _ = write_private(&dir.join("device-id"), &id);
                id
            }
        };
        let studios: Vec<SavedStudio> = fs::read_to_string(dir.join("studios.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default();
        // Reconnect to the Altar Studio used last.
        let last = studios.iter().max_by_key(|s| s.last_connected.unwrap_or(0)).map(|s| s.studio_id.clone());
        let (target, _) = tokio::sync::watch::channel(last);
        Arc::new(Net { device_id, device_name: wire::computer_name(), dir, studios: Mutex::new(studios), found: Mutex::new(vec![]), target })
    }

    pub fn save(&self) {
        if let Ok(studios) = self.studios.lock() {
            let _ = serde_json::to_string_pretty(&*studios).map(|t| write_private(&self.dir.join("studios.json"), &t));
        }
    }

    pub fn studio(&self, id: &str) -> Option<SavedStudio> {
        self.studios.lock().ok()?.iter().find(|s| s.studio_id == id).cloned()
    }

    /// Where to reach a saved Altar Studio: where discovery sees it now, else where it was last.
    pub fn address_of(&self, studio: &SavedStudio) -> (String, u16) {
        let found = self.found.lock().ok().and_then(|f| f.iter().find(|x| x.studio_id == studio.studio_id).map(|x| (x.address.clone(), x.port)));
        found.unwrap_or((studio.address.clone(), studio.port))
    }

    pub fn connected(&self, studio_id: &str, address: &str, port: u16) {
        if let Ok(mut studios) = self.studios.lock() {
            if let Some(s) = studios.iter_mut().find(|s| s.studio_id == studio_id) {
                s.address = address.into();
                s.port = port;
                s.last_connected = Some(wire::now_ms());
            }
        }
        self.save();
    }
}

fn write_private(path: &PathBuf, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, text)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600))?;
    }
    fs::rename(&tmp, path)
}

/// The network part of the window's view.
pub fn refresh(app: &AppHandle) {
    let Some(net) = app.try_state::<Arc<Net>>().map(|n| n.inner().clone()) else { return };
    let studios = net
        .studios
        .lock()
        .map(|list| {
            list.iter()
                .map(|s| StudioView { studio_id: s.studio_id.clone(), name: s.name.clone(), address: s.address.clone(), port: s.port, last_connected: s.last_connected })
                .collect()
        })
        .unwrap_or_default();
    let found = net.found.lock().map(|f| f.clone()).unwrap_or_default();
    let target = net.target.borrow().clone();
    update(app, |v| {
        v.network = Some(crate::NetworkView { device_name: net.device_name.clone(), studios, found, target });
    });
}

/* ---------------- Discovery ---------------- */

/// List the Altar Studios announcing themselves, for as long as the app runs.
pub fn discover(app: AppHandle) {
    let Ok(daemon) = mdns_sd::ServiceDaemon::new() else { return };
    let Ok(events) = daemon.browse(wire::SERVICE_TYPE) else { return };
    std::thread::spawn(move || {
        let _keep = daemon;
        while let Ok(event) = events.recv() {
            let Some(net) = app.try_state::<Arc<Net>>().map(|n| n.inner().clone()) else { continue };
            match event {
                mdns_sd::ServiceEvent::ServiceResolved(found) => {
                    let Some(id) = found.get_property_val_str("id").map(str::to_string) else { continue };
                    // A real network address first: the loopback one only works on the same computer.
                    let mut addrs: Vec<_> = found.addresses.iter().map(|a| a.to_ip_addr()).filter(|ip| ip.is_ipv4()).collect();
                    addrs.sort_by_key(|ip| (ip.is_loopback(), *ip));
                    let Some(address) = addrs.first().map(|ip| ip.to_string()) else { continue };
                    let name = found.fullname.strip_suffix(&format!(".{}", wire::SERVICE_TYPE)).unwrap_or(&found.fullname).replace("\\032", " ");
                    let entry = Found {
                        studio_id: id,
                        name,
                        address,
                        port: found.port,
                        version: found.get_property_val_str("version").map(str::to_string),
                        fullname: found.fullname.clone(),
                    };
                    if let Ok(mut list) = net.found.lock() {
                        list.retain(|f| f.fullname != entry.fullname && f.studio_id != entry.studio_id);
                        list.push(entry);
                    }
                    refresh(&app);
                }
                mdns_sd::ServiceEvent::ServiceRemoved(_, fullname) => {
                    if let Ok(mut list) = net.found.lock() {
                        list.retain(|f| f.fullname != fullname);
                    }
                    refresh(&app);
                }
                _ => {}
            }
        }
    });
}

/* ---------------- Pairing ---------------- */

async fn pair_with(net: &Net, address: &str, port: u16, code: &str) -> Result<SavedStudio, String> {
    let url = format!("ws://{address}:{port}");
    let connect = tokio_tungstenite::connect_async(url.as_str());
    let (ws, _) = tokio::time::timeout(Duration::from_secs(5), connect)
        .await
        .map_err(|_| format!("Altar Studio did not answer at {address}:{port}"))?
        .map_err(|e| format!("Could not reach Altar Studio at {address}:{port}: {e}"))?;
    let (mut sink, mut source) = ws.split();
    let (client, spake) = PairClient::start(code);
    let first = ToStudio::Pair { device_id: net.device_id.clone(), device_name: net.device_name.clone(), spake };
    sink.send(Message::text(wire::encode(&first))).await.map_err(|e| e.to_string())?;

    let mut next = async || -> Result<ToAutopilot, String> {
        match tokio::time::timeout(Duration::from_secs(10), source.next()).await {
            Ok(Some(Ok(Message::Text(t)))) => wire::decode::<ToAutopilot>(t.as_str()).map_err(|_| "Altar Studio sent something unexpected".to_string()),
            Ok(_) => Err("Altar Studio closed the connection".into()),
            Err(_) => Err("Altar Studio did not answer".into()),
        }
    };
    let (studio_id, studio_name, reply, confirm) = match next().await? {
        ToAutopilot::PairReply { studio_id, studio_name, spake, confirm } => (studio_id, studio_name, spake, confirm),
        ToAutopilot::Refused { reason } => return Err(reason),
        _ => return Err("Altar Studio sent something unexpected".into()),
    };
    let ids = PairIds { device: &net.device_id, studio: &studio_id };
    let (key, ours) = client.finish(&reply, &confirm, &ids).map_err(|e| e.0.to_string())?;
    sink.send(Message::text(wire::encode(&ToStudio::PairConfirm { confirm: ours }))).await.map_err(|e| e.to_string())?;
    match next().await? {
        ToAutopilot::Paired => {}
        ToAutopilot::Refused { reason } => return Err(reason),
        _ => return Err("Altar Studio sent something unexpected".into()),
    }
    let _ = sink.close().await;
    Ok(SavedStudio { studio_id, name: studio_name, key: key.to_hex(), address: address.into(), port, last_connected: None })
}

/// Split "192.168.1.20", "192.168.1.20:47820" or "studio.local" into an address and a port.
fn parse_address(text: &str, port: Option<u16>) -> Result<(String, u16), String> {
    let text = text.trim().trim_start_matches("ws://").trim_end_matches('/');
    if text.is_empty() {
        return Err("Type Altar Studio's address".into());
    }
    match text.rsplit_once(':') {
        Some((host, p)) if !host.contains(':') => Ok((host.to_string(), p.parse().map_err(|_| "That port is not a number".to_string())?)),
        _ => Ok((text.to_string(), port.unwrap_or(wire::DEFAULT_PORT))),
    }
}

/* ---------------- Commands ---------------- */

/// Pair with the Altar Studio at `address` using the code it shows, then connect to it.
#[tauri::command]
pub async fn pair(app: AppHandle, net: State<'_, Arc<Net>>, address: String, port: Option<u16>, code: String) -> Result<String, String> {
    pair_and_connect(&app, &net, &address, port, &code).await
}

/// Development only: `ALTAR_AUTOPILOT_DEV_PAIR=<address>:<port>:<code>` pairs at launch, so network
/// mode can be tried from a terminal without typing into the window.
#[cfg(debug_assertions)]
pub fn dev_pair(app: &AppHandle) {
    let Ok(spec) = std::env::var("ALTAR_AUTOPILOT_DEV_PAIR") else { return };
    let mut parts = spec.rsplitn(2, ':');
    let (Some(code), Some(address)) = (parts.next(), parts.next()) else { return };
    let (app, address, code) = (app.clone(), address.to_string(), code.to_string());
    tauri::async_runtime::spawn(async move {
        let net = app.state::<Arc<Net>>().inner().clone();
        match pair_and_connect(&app, &net, &address, None, &code).await {
            Ok(name) => eprintln!("[autopilot] paired with {name}"),
            Err(e) => eprintln!("[autopilot] pairing failed: {e}"),
        }
    });
}

async fn pair_and_connect(app: &AppHandle, net: &Arc<Net>, address: &str, port: Option<u16>, code: &str) -> Result<String, String> {
    let code = wire::secure::normalise_code(code);
    if code.len() != wire::secure::CODE_DIGITS {
        return Err("The code has six digits".into());
    }
    let (address, port) = parse_address(address, port)?;
    let studio = pair_with(net, &address, port, &code).await?;
    let name = studio.name.clone();
    let id = studio.studio_id.clone();
    if let Ok(mut studios) = net.studios.lock() {
        studios.retain(|s| s.studio_id != studio.studio_id);
        studios.push(studio);
    }
    net.save();
    net.target.send_replace(Some(id));
    refresh(app);
    Ok(name)
}

/// Connect to a paired Altar Studio (or disconnect, with none).
#[tauri::command]
pub fn connect_to(app: AppHandle, net: State<'_, Arc<Net>>, studio_id: Option<String>) -> Result<(), String> {
    if let Some(id) = &studio_id {
        if net.studio(id).is_none() {
            return Err("Pair with this Altar Studio first".into());
        }
    }
    net.target.send_replace(studio_id);
    refresh(&app);
    Ok(())
}

/// Forget a paired Altar Studio. Pairing again needs a new code.
#[tauri::command]
pub fn forget(app: AppHandle, net: State<'_, Arc<Net>>, studio_id: String) {
    if let Ok(mut studios) = net.studios.lock() {
        studios.retain(|s| s.studio_id != studio_id);
    }
    net.save();
    if net.target.borrow().as_deref() == Some(studio_id.as_str()) {
        net.target.send_replace(None);
    }
    refresh(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_are_read_as_people_type_them() {
        assert_eq!(parse_address("192.168.1.20", None).unwrap(), ("192.168.1.20".into(), wire::DEFAULT_PORT));
        assert_eq!(parse_address(" 192.168.1.20:5000 ", None).unwrap(), ("192.168.1.20".into(), 5000));
        assert_eq!(parse_address("ws://studio.local:47821/", None).unwrap(), ("studio.local".into(), 47821));
        assert_eq!(parse_address("studio.local", Some(1234)).unwrap(), ("studio.local".into(), 1234));
        assert!(parse_address("", None).is_err());
        assert!(parse_address("host:abc", None).is_err());
    }
}
