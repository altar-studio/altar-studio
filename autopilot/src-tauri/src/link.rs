//! The Autopilot Link, Autopilot's side: connect to Altar Studio, say hello, keep the connection
//! alive with heartbeats, and reconnect after a dropout. Autopilot acts again only after a fresh
//! Live state has arrived.
//!
//! Launched by Altar Studio (mode A) it connects to the loopback address with the one-time key.
//! Started on its own on another computer (mode B) it connects to the paired Altar Studio the
//! operator chose, over an encrypted channel, and keeps trying while Altar Studio is away.

use std::sync::Arc;
use std::time::{Duration, Instant};

use autopilot_link::secure::{Channel, Initiator, PairKey};
use autopilot_link::{self as wire, ToAutopilot, ToStudio};
use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Manager};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;

use crate::net::Net;
use crate::{App, CommandResult, show, update};

fn config() -> WebSocketConfig {
    WebSocketConfig::default().max_message_size(Some(wire::MAX_MESSAGE_BYTES)).max_frame_size(Some(wire::MAX_MESSAGE_BYTES))
}

enum Ended {
    Refused(String),
    Bye(String),
    Dropped(String),
}

/// How this connection proves who it is.
enum Auth {
    /// Mode A: the one-time key from the launch.
    Key(String),
    /// Mode B: a paired computer, over an encrypted channel.
    Paired { device_id: String, key: PairKey },
}

/// Mode A: launched by Altar Studio on this computer.
pub async fn run(app: AppHandle) {
    let state = app.state::<Arc<App>>().inner().clone();
    let Some(launch) = state.launch.clone() else { return };
    loop {
        update(&app, |v| {
            if v.link != "disconnected" {
                v.link = "connecting";
            }
        });
        let ended = connect_and_serve(&app, &state, &launch.url, Auth::Key(launch.key.clone()), None).await;
        match ended {
            Ended::Refused(reason) => {
                refused(&app, reason);
                return;
            }
            Ended::Bye(reason) | Ended::Dropped(reason) => dropped(&app, reason),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

/// Mode B: stay connected to the paired Altar Studio the operator chose, retrying while it is
/// away (not started yet, restarting, or the network dropped).
pub async fn run_network(app: AppHandle) {
    let state = app.state::<Arc<App>>().inner().clone();
    let net = app.state::<Arc<Net>>().inner().clone();
    let mut target = net.target.subscribe();
    loop {
        let chosen = target.borrow_and_update().clone();
        let studio = chosen.as_deref().and_then(|id| net.studio(id));
        let Some(studio) = studio else {
            update(&app, |v| {
                v.link = "standalone";
                v.message = None;
                v.live = None;
            });
            crate::listen::sync(&app);
            let _ = target.changed().await;
            continue;
        };
        let Ok(key) = PairKey::from_hex(&studio.key) else {
            refused(&app, "The saved pairing is damaged. Pair this computer again.".into());
            let _ = target.changed().await;
            continue;
        };
        let (address, port) = net.address_of(&studio);
        update(&app, |v| {
            if v.link != "disconnected" {
                v.link = "connecting";
            }
            v.studio_name = Some(studio.name.clone());
        });
        let url = format!("ws://{address}:{port}");
        // Remember where it was reached once it welcomes us.
        let (n, id, at) = (net.clone(), studio.studio_id.clone(), address.clone());
        let welcomed: OnWelcome = Box::new(move || n.connected(&id, &at, port));
        let attempt = connect_and_serve(&app, &state, &url, Auth::Paired { device_id: net.device_id.clone(), key }, Some(welcomed));
        // Choosing another Altar Studio (or none) ends this connection at once.
        let ended = tokio::select! {
            ended = attempt => Some(ended),
            _ = target.changed() => None,
        };
        *state.out.lock().unwrap() = None;
        crate::listen::sync(&app);
        match ended {
            None => continue,
            Some(Ended::Refused(reason)) => {
                refused(&app, reason);
                let _ = target.changed().await;
                continue;
            }
            Some(Ended::Bye(reason)) | Some(Ended::Dropped(reason)) => dropped(&app, reason),
        }
        // Try again soon, unless the operator chooses something else meanwhile.
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
            _ = target.changed() => {}
        }
    }
}

fn refused(app: &AppHandle, reason: String) {
    update(app, |v| {
        v.link = "refused";
        v.message = Some(reason);
        v.live = None;
    });
    show(app);
}

type OnWelcome = Box<dyn FnOnce() + Send>;

fn dropped(app: &AppHandle, reason: String) {
    update(app, |v| {
        v.link = "disconnected";
        v.message = Some(reason);
        // Act again only on a fresh Live state after reconnecting.
        v.live = None;
    });
}

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
type Sink = futures_util::stream::SplitSink<Ws, Message>;
type Source = futures_util::stream::SplitStream<Ws>;

/// Plain text on this computer; encrypted binary messages over the network.
struct Codec(Option<Channel>);

impl Codec {
    fn wrap(&mut self, msg: &ToStudio) -> Option<Message> {
        let text = wire::encode(msg);
        match &mut self.0 {
            None => Some(Message::text(text)),
            Some(channel) => channel.seal(&text).ok().map(Message::binary),
        }
    }

    fn unwrap(&mut self, msg: Message) -> Result<Option<String>, ()> {
        match (&mut self.0, msg) {
            (None, Message::Text(t)) => Ok(Some(t.to_string())),
            // Before the channel is up (or when Altar Studio refuses), plain text still arrives.
            (Some(_), Message::Text(t)) => Ok(Some(t.to_string()).filter(|t| t.contains("\"refused\""))),
            (Some(channel), Message::Binary(b)) => channel.open(&b).map(Some).map_err(|_| ()),
            _ => Ok(None),
        }
    }
}

async fn connect_and_serve(app: &AppHandle, state: &Arc<App>, url: &str, auth: Auth, on_welcome: Option<OnWelcome>) -> Ended {
    let connect = tokio_tungstenite::connect_async_with_config(url, Some(config()), true);
    let (ws, _) = match tokio::time::timeout(Duration::from_secs(5), connect).await {
        Ok(Ok(ws)) => ws,
        Ok(Err(e)) => return Ended::Dropped(format!("Could not reach Altar Studio: {e}")),
        Err(_) => return Ended::Dropped("Altar Studio did not answer".into()),
    };
    let (mut sink, mut source) = ws.split();
    let mut codec = Codec(None);
    let auth = match auth {
        Auth::Key(key) => wire::Auth::Key { key },
        Auth::Paired { device_id, key } => match handshake(&mut sink, &mut source, &device_id, &key).await {
            Ok(channel) => {
                codec = Codec(Some(channel));
                wire::Auth::Paired { device_id }
            }
            Err(ended) => return ended,
        },
    };
    let hello = ToStudio::Hello(wire::Hello {
        app: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        protocol: wire::PROTOCOL,
        host: wire::computer_name(),
        auth,
    });
    let Some(frame) = codec.wrap(&hello) else { return Ended::Dropped("Could not encrypt".into()) };
    if sink.send(frame).await.is_err() {
        return Ended::Dropped("Altar Studio closed the connection".into());
    }
    session(app, state, sink, source, codec, on_welcome).await
}

/// Mode B: say which paired computer this is, then run the encrypted handshake with its key.
async fn handshake(sink: &mut Sink, source: &mut Source, device_id: &str, key: &PairKey) -> Result<Channel, Ended> {
    let fail = |m: &str| Ended::Dropped(m.to_string());
    sink.send(Message::text(wire::encode(&ToStudio::Secure { device_id: device_id.to_string() }))).await.map_err(|_| fail("Altar Studio closed the connection"))?;
    let (init, first) = Initiator::start(key, device_id).map_err(|e| fail(e.0))?;
    sink.send(Message::binary(first)).await.map_err(|_| fail("Altar Studio closed the connection"))?;
    match tokio::time::timeout(Duration::from_millis(wire::HELLO_TIMEOUT_MS), source.next()).await {
        Ok(Some(Ok(Message::Binary(answer)))) => init.finish(&answer).map_err(|e| Ended::Refused(e.0.to_string())),
        Ok(Some(Ok(Message::Text(t)))) => match wire::decode::<ToAutopilot>(t.as_str()) {
            Ok(ToAutopilot::Refused { reason }) => Err(Ended::Refused(reason)),
            _ => Err(fail("Altar Studio sent something unexpected")),
        },
        Ok(_) => Err(fail("Altar Studio closed the connection")),
        Err(_) => Err(fail("Altar Studio did not answer")),
    }
}

async fn session(app: &AppHandle, state: &Arc<App>, mut sink: Sink, mut source: Source, mut codec: Codec, mut on_welcome: Option<OnWelcome>) -> Ended {
    let (tx, mut rx) = mpsc::unbounded_channel::<ToStudio>();
    let mut heartbeat = tokio::time::interval(Duration::from_millis(wire::HEARTBEAT_MS));
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            incoming = source.next() => {
                let msg = match incoming {
                    Some(Ok(Message::Close(_))) | None => return Ended::Dropped("Altar Studio closed the connection".into()),
                    Some(Ok(m)) => m,
                    Some(Err(e)) => return Ended::Dropped(format!("The Autopilot Link failed: {e}")),
                };
                last_seen = Instant::now();
                let text = match codec.unwrap(msg) {
                    Ok(Some(t)) => t,
                    Ok(None) => continue,
                    Err(()) => return Ended::Dropped("A message from Altar Studio could not be decrypted".into()),
                };
                let Ok(msg) = wire::decode::<ToAutopilot>(&text) else { continue };
                match msg {
                    ToAutopilot::Welcome { studio_version, types, paused, auto, .. } => {
                        if let Some(f) = on_welcome.take() {
                            f();
                        }
                        #[cfg(debug_assertions)]
                        dev_script(app);
                        #[cfg(debug_assertions)]
                        dev_record(app);
                        *state.out.lock().unwrap() = Some(tx.clone());
                        update(app, |v| {
                            v.link = "connected";
                            v.message = None;
                            v.studio_version = Some(studio_version);
                            v.types = types;
                            v.paused = paused;
                            v.auto = auto;
                        });
                        crate::listen::sync(app);
                        crate::listen::report(app);
                    }
                    ToAutopilot::Refused { reason } => return Ended::Refused(reason),
                    ToAutopilot::Live(info) => update(app, |v| v.live = Some(info)),
                    ToAutopilot::ItemText(text) => update(app, |v| v.item = Some(text)),
                    ToAutopilot::OperatorActivity { hold_ms } => update(app, |v| v.hold_until = Some(wire::now_ms() + hold_ms)),
                    ToAutopilot::Settings { types, paused, auto } => {
                        update(app, |v| {
                            v.types = types;
                            v.paused = paused;
                            v.auto = auto;
                        });
                        crate::listen::sync(app);
                    }
                    ToAutopilot::Result { id, accepted, refusal, previewed, revision } => {
                        crate::record::recorder(app).result(&id, accepted, refusal, revision, previewed);
                        update(app, |v| {
                            v.last_result = Some(CommandResult {
                                id,
                                accepted,
                                message: refusal.map(|r| r.message().to_string()).unwrap_or_else(|| if previewed { "Put in Preview".into() } else { "Done".into() }),
                                at: wire::now_ms(),
                            });
                        })
                    }
                    ToAutopilot::Planned { item_id, scriptures } => update(app, |v| v.planned = Some(crate::PlannedView { item_id, scriptures })),
                    ToAutopilot::Show => show(app),
                    ToAutopilot::Bye { reason } => return Ended::Bye(reason),
                    ToAutopilot::Ping { at } => { let _ = tx.send(ToStudio::Pong { at }); }
                    ToAutopilot::Pong { .. } | ToAutopilot::PairReply { .. } | ToAutopilot::Paired => {}
                }
            }
            outgoing = rx.recv() => {
                let Some(msg) = outgoing else { continue };
                let Some(frame) = codec.wrap(&msg) else { return Ended::Dropped("Could not encrypt".into()) };
                if sink.send(frame).await.is_err() {
                    return Ended::Dropped("Altar Studio closed the connection".into());
                }
            }
            _ = heartbeat.tick() => {
                if last_seen.elapsed() > Duration::from_millis(wire::TIMEOUT_MS) {
                    return Ended::Dropped("Altar Studio stopped responding".into());
                }
                let _ = tx.send(ToStudio::Ping { at: wire::now_ms() });
            }
        }
    }
}

/// Development only: `ALTAR_AUTOPILOT_DEV_RECORD=1` starts recording at the first welcome (as if
/// the operator had, with permission), for trying Phase 3 without clicking.
#[cfg(debug_assertions)]
fn dev_record(app: &AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static STARTED: AtomicBool = AtomicBool::new(false);
    if std::env::var("ALTAR_AUTOPILOT_DEV_RECORD").is_err() || STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    // After the welcome's view update, so the recording starts with Live as it is.
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        match crate::record::recording_start(app, true) {
            Ok(id) => eprintln!("[autopilot] recording {id}"),
            Err(e) => eprintln!("[autopilot] could not record: {e}"),
        }
    });
}

/// Development only: `ALTAR_AUTOPILOT_DEV_SAY=<file>` replays the file's lines ("<seconds>|<text>")
/// to the window as heard speech, once, after the first welcome: a scripted sermon for trying the
/// follower without a microphone.
#[cfg(debug_assertions)]
fn dev_script(app: &AppHandle) {
    use std::sync::atomic::{AtomicBool, Ordering};
    static STARTED: AtomicBool = AtomicBool::new(false);
    let Ok(path) = std::env::var("ALTAR_AUTOPILOT_DEV_SAY") else { return };
    if STARTED.swap(true, Ordering::SeqCst) {
        return;
    }
    let Ok(script) = std::fs::read_to_string(&path) else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let start = Instant::now();
        for (n, line) in script.lines().enumerate() {
            let Some((at, text)) = line.split_once('|') else { continue };
            let Ok(at) = at.trim().parse::<f64>() else { continue };
            tokio::time::sleep(Duration::from_secs_f64(at).saturating_sub(start.elapsed())).await;
            eprintln!("[autopilot] heard (script): {text}");
            let _ = tauri::Emitter::emit(&app, "speech:transcript", serde_json::json!({ "session": 99, "utterance": n + 1, "text": text, "final": true }));
        }
    });
}
