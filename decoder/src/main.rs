//! altar-decoder — Altar Studio's camera service.
//!
//! Runs as a separate process that Altar Studio starts, supervises and restarts, so a camera
//! problem can never take down Live output. It receives the Altar Companion phone app's video over
//! encrypted WebRTC, pulls RTSP network cameras, and relays both to Studio's windows over WebRTC
//! on this computer without re-encoding.
//!
//! Usage: altar-decoder --studio-id <id> --studio-name <name> [--lan-port 47910]
//! Control: JSON lines on stdin/stdout (see ipc.rs).

mod auth;
mod hub;
mod ipc;
mod lan;
mod peer;
mod rtsp;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use rand::RngCore;
use tokio::io::AsyncBufReadExt;
use tokio::sync::{Notify, oneshot, watch};

use hub::Hub;
use ipc::{Command, DeviceEntry, Event, SourceSpec};

pub const DEFAULT_LAN_PORT: u16 = 47910;

pub struct Invite {
    pub token: [u8; 32],
    pub expires: Instant,
}

struct PhoneState {
    kick: Arc<Notify>,
    tally: watch::Sender<String>,
    settings: watch::Sender<serde_json::Value>,
}

pub struct App {
    pub studio_id: String,
    pub studio_name: String,
    pub hub: Arc<Hub>,
    pub devices: Mutex<HashMap<String, DeviceEntry>>,
    pub invite: Mutex<Option<Invite>>,
    pub pending: Mutex<HashMap<String, oneshot::Sender<bool>>>,
    pub replay: Mutex<auth::ReplayGuard>,
    phones: Mutex<HashMap<String, PhoneState>>,
    sessions: Mutex<HashMap<String, Arc<Notify>>>,
}

impl App {
    fn phone_state<'a>(map: &'a mut HashMap<String, PhoneState>, id: &str) -> &'a mut PhoneState {
        map.entry(id.to_string()).or_insert_with(|| PhoneState {
            kick: Arc::new(Notify::new()),
            tally: watch::channel("off".to_string()).0,
            settings: watch::channel(serde_json::json!({})).0,
        })
    }

    /// Ends the phone's current connection (if any) and returns the link for a new one.
    pub fn new_phone_link(&self, id: &str) -> peer::PhoneLink {
        let mut map = self.phones.lock().unwrap();
        let st = Self::phone_state(&mut map, id);
        st.kick.notify_one();
        st.kick = Arc::new(Notify::new());
        peer::PhoneLink { kick: st.kick.clone(), tally: st.tally.subscribe(), settings: st.settings.subscribe() }
    }

    pub fn is_current_link(&self, id: &str, kick: &Arc<Notify>) -> bool {
        self.phones.lock().unwrap().get(id).is_some_and(|s| Arc::ptr_eq(&s.kick, kick))
    }

    fn kick_phone(&self, id: &str) {
        if let Some(st) = self.phones.lock().unwrap().get(id) {
            st.kick.notify_one();
        }
    }
}

pub fn random_id() -> String {
    let mut b = [0u8; 12];
    rand::thread_rng().fill_bytes(&mut b);
    hex::encode(b)
}

fn lan_addresses() -> Vec<IpAddr> {
    let mut out: Vec<IpAddr> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !i.is_loopback())
        .map(|i| i.ip())
        .filter(|ip| match ip {
            IpAddr::V4(v4) => !v4.is_link_local() && !v4.is_unspecified(),
            IpAddr::V6(_) => false,
        })
        .collect();
    // Private home/church network ranges first; they are what a phone on Wi-Fi can reach.
    out.sort_by_key(|ip| match ip {
        IpAddr::V4(v4) if v4.octets()[0] == 192 && v4.octets()[1] == 168 => 0,
        IpAddr::V4(v4) if v4.octets()[0] == 10 => 1,
        IpAddr::V4(v4) if v4.is_private() => 2,
        _ => 3,
    });
    out.dedup();
    out
}

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn pct(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_ansi(false)
        .with_env_filter(tracing_subscriber::EnvFilter::try_from_env("ALTAR_DECODER_LOG").unwrap_or_else(|_| "altar_decoder=info,str0m=warn".into()))
        .init();
    str0m::crypto::from_feature_flags().install_process_default();

    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a == "--version") {
        println!("altar-decoder {}", env!("CARGO_PKG_VERSION"));
        return;
    }
    let app = Arc::new(App {
        studio_id: arg(&args, "--studio-id").unwrap_or_else(random_id),
        studio_name: arg(&args, "--studio-name").unwrap_or_else(|| "Altar Studio".into()),
        hub: Arc::new(Hub::default()),
        devices: Mutex::new(HashMap::new()),
        invite: Mutex::new(None),
        pending: Mutex::new(HashMap::new()),
        replay: Mutex::new(auth::ReplayGuard::default()),
        phones: Mutex::new(HashMap::new()),
        sessions: Mutex::new(HashMap::new()),
    });

    // Phones reach the fixed port so they can reconnect after Studio restarts; if something else
    // holds it, take any port (new invitations carry it).
    let want = arg(&args, "--lan-port").and_then(|p| p.parse().ok()).unwrap_or(DEFAULT_LAN_PORT);
    let listener = match tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), want)).await {
        Ok(l) => l,
        Err(e) => {
            tracing::warn!("port {want} unavailable ({e}); using another");
            tokio::net::TcpListener::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0)).await.expect("bind LAN port")
        }
    };
    let lan_port = listener.local_addr().map(|a| a.port()).unwrap_or(want);
    let router = lan::router(app.clone());
    tokio::spawn(async move {
        let svc = router.into_make_service_with_connect_info::<lan::ConnInfo>();
        if let Err(e) = axum::serve(listener, svc).await {
            tracing::error!("LAN server: {e}");
        }
    });

    ipc::emit(&Event::Ready {
        version: env!("CARGO_PKG_VERSION"),
        lan_port,
        addresses: lan_addresses().iter().map(|a| a.to_string()).collect(),
    });

    let mut lines = tokio::io::BufReader::new(tokio::io::stdin()).lines();
    loop {
        let line = match lines.next_line().await {
            Ok(Some(l)) => l,
            // Studio is gone: stop rather than linger.
            Ok(None) | Err(_) => break,
        };
        if line.trim().is_empty() {
            continue;
        }
        match serde_json::from_str::<Command>(&line) {
            Ok(Command::Shutdown) => break,
            Ok(cmd) => handle(&app, cmd, lan_port).await,
            Err(e) => tracing::warn!("bad command: {e}"),
        }
    }
    std::process::exit(0);
}

async fn handle(app: &Arc<App>, cmd: Command, lan_port: u16) {
    match cmd {
        Command::SetDevices { devices } => {
            let removed: Vec<String> = {
                let mut map = app.devices.lock().unwrap();
                let keep: std::collections::HashSet<_> = devices.iter().map(|d| d.id.clone()).collect();
                let removed = map.keys().filter(|k| !keep.contains(*k)).cloned().collect();
                *map = devices.into_iter().map(|d| (d.id.clone(), d)).collect();
                removed
            };
            for id in removed {
                app.kick_phone(&id);
            }
        }
        Command::PairStart { ttl_secs } => {
            let mut token = [0u8; 32];
            rand::thread_rng().fill_bytes(&mut token);
            let ttl = Duration::from_secs(ttl_secs.unwrap_or(300).clamp(30, 1800));
            *app.invite.lock().unwrap() = Some(Invite { token, expires: Instant::now() + ttl });
            let hosts: Vec<String> = lan_addresses().iter().map(|a| a.to_string()).collect();
            let t = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(token);
            let uri = format!(
                "altarcompanion://pair?v=1&s={}&n={}&h={}&p={}&t={}",
                pct(&app.studio_id),
                pct(&app.studio_name),
                pct(&hosts.join(",")),
                lan_port,
                t
            );
            ipc::emit(&Event::PairInvite { uri, expires_at_ms: now_ms() + ttl.as_millis() as u64 });
        }
        Command::PairCancel => {
            *app.invite.lock().unwrap() = None;
            ipc::emit(&Event::PairClosed { reason: "cancelled" });
        }
        Command::PairDecision { request_id, approve } => {
            if let Some(tx) = app.pending.lock().unwrap().remove(&request_id) {
                let _ = tx.send(approve);
            }
        }
        Command::Disconnect { device_id } => app.kick_phone(&device_id),
        Command::Tally { device_id, state } => {
            let mut map = app.phones.lock().unwrap();
            App::phone_state(&mut map, &device_id).tally.send_replace(state);
        }
        Command::Configure { device_id, settings } => {
            let mut map = app.phones.lock().unwrap();
            App::phone_state(&mut map, &device_id).settings.send_replace(settings);
        }
        Command::Play { req_id, source, offer } => {
            let reply = play(app, source, offer).await;
            match reply {
                Ok((session_id, answer)) => ipc::emit(&Event::PlayAnswer { req_id, session_id: Some(session_id), answer: Some(answer), error: None }),
                Err(e) => ipc::emit(&Event::PlayAnswer { req_id, session_id: None, answer: None, error: Some(e) }),
            }
        }
        Command::Close { session_id } => {
            if let Some(n) = app.sessions.lock().unwrap().remove(&session_id) {
                n.notify_one();
            }
        }
        Command::Shutdown => {}
    }
}

async fn play(app: &Arc<App>, source: SourceSpec, offer: str0m::change::SdpOffer) -> Result<(String, str0m::change::SdpAnswer), String> {
    let key = source.key();
    let (src, created) = match &source {
        SourceSpec::Phone { device_id } => {
            if !app.devices.lock().unwrap().contains_key(device_id) {
                return Err("This phone is not paired".into());
            }
            app.hub.get_or_create(&key, false)
        }
        SourceSpec::Rtsp { url } => {
            if !url.to_ascii_lowercase().starts_with("rtsp://") {
                return Err("Not an rtsp:// address".into());
            }
            app.hub.get_or_create(&key, true)
        }
    };
    if created {
        if let SourceSpec::Rtsp { url } = &source {
            rtsp::spawn(app.hub.clone(), src.clone(), url.clone());
        }
    }

    let (sock, cands) = peer::PeerSocket::bind_any(&lan_addresses()).await.map_err(|e| e.to_string())?;
    let mut rtc = peer::rtc_config().build(Instant::now());
    peer::add_candidates(&mut rtc, &cands);
    let answer = rtc.sdp_api().accept_offer(offer).map_err(|e| e.to_string())?;
    let session_id = random_id();
    let close = Arc::new(Notify::new());
    app.sessions.lock().unwrap().insert(session_id.clone(), close.clone());
    let sub = src.subscribe();
    let app2 = app.clone();
    let sid = session_id.clone();
    tokio::spawn(async move {
        peer::run_subscriber(rtc, sock, sub, close).await;
        app2.sessions.lock().unwrap().remove(&sid);
    });
    Ok((session_id, answer))
}
