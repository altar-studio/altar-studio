//! The Autopilot Link, Autopilot's side: connect to Altar Studio, say hello with the one-time key,
//! keep the connection alive with heartbeats, and reconnect after a dropout. Autopilot acts again
//! only after a fresh Live state has arrived.

use std::sync::Arc;
use std::time::{Duration, Instant};

use autopilot_link::{self as wire, ToAutopilot, ToStudio};
use futures_util::{SinkExt, StreamExt};
use tauri::{AppHandle, Manager};
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::WebSocketConfig;

use crate::{App, CommandResult, show, update};

pub async fn run(app: AppHandle) {
    let state = app.state::<Arc<App>>().inner().clone();
    let Some(launch) = state.launch.clone() else { return };
    let config = WebSocketConfig::default().max_message_size(Some(wire::MAX_MESSAGE_BYTES)).max_frame_size(Some(wire::MAX_MESSAGE_BYTES));
    loop {
        update(&app, |v| {
            if v.link != "disconnected" {
                v.link = "connecting";
            }
        });
        let ended = match tokio_tungstenite::connect_async_with_config(launch.url.as_str(), Some(config), true).await {
            Ok((ws, _)) => session(&app, &state, ws, &launch.key).await,
            Err(e) => Ended::Dropped(format!("Could not reach Altar Studio: {e}")),
        };
        *state.out.lock().unwrap() = None;
        crate::listen::sync(&app);
        match ended {
            Ended::Refused(reason) => {
                update(&app, |v| {
                    v.link = "refused";
                    v.message = Some(reason);
                    v.live = None;
                });
                show(&app);
                return;
            }
            Ended::Bye(reason) | Ended::Dropped(reason) => update(&app, |v| {
                v.link = "disconnected";
                v.message = Some(reason);
                // Act again only on a fresh Live state after reconnecting.
                v.live = None;
            }),
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

enum Ended {
    Refused(String),
    Bye(String),
    Dropped(String),
}

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

async fn session(app: &AppHandle, state: &Arc<App>, ws: Ws, key: &str) -> Ended {
    let (mut sink, mut source) = ws.split();
    let hello = ToStudio::Hello(wire::Hello {
        app: app.package_info().name.clone(),
        version: app.package_info().version.to_string(),
        protocol: wire::PROTOCOL,
        host: host_name(),
        auth: wire::Auth::Key { key: key.to_string() },
    });
    if sink.send(Message::text(wire::encode(&hello))).await.is_err() {
        return Ended::Dropped("Altar Studio closed the connection".into());
    }
    let (tx, mut rx) = mpsc::unbounded_channel::<ToStudio>();
    let mut heartbeat = tokio::time::interval(Duration::from_millis(wire::HEARTBEAT_MS));
    let mut last_seen = Instant::now();
    loop {
        tokio::select! {
            incoming = source.next() => {
                let text = match incoming {
                    Some(Ok(Message::Text(t))) => t,
                    Some(Ok(Message::Close(_))) | None => return Ended::Dropped("Altar Studio closed the connection".into()),
                    Some(Ok(_)) => { last_seen = Instant::now(); continue }
                    Some(Err(e)) => return Ended::Dropped(format!("The Autopilot Link failed: {e}")),
                };
                last_seen = Instant::now();
                let Ok(msg) = wire::decode::<ToAutopilot>(text.as_str()) else { continue };
                match msg {
                    ToAutopilot::Welcome { studio_version, types, paused, .. } => {
                        *state.out.lock().unwrap() = Some(tx.clone());
                        update(app, |v| {
                            v.link = "connected";
                            v.message = None;
                            v.studio_version = Some(studio_version);
                            v.types = types;
                            v.paused = paused;
                        });
                        crate::listen::sync(app);
                        crate::listen::report(app);
                    }
                    ToAutopilot::Refused { reason } => return Ended::Refused(reason),
                    ToAutopilot::Live(info) => update(app, |v| v.live = Some(info)),
                    ToAutopilot::ItemText(text) => update(app, |v| v.item = Some(text)),
                    ToAutopilot::OperatorActivity { hold_ms } => update(app, |v| v.hold_until = Some(wire::now_ms() + hold_ms)),
                    ToAutopilot::Settings { types, paused } => {
                        update(app, |v| {
                            v.types = types;
                            v.paused = paused;
                        });
                        crate::listen::sync(app);
                    }
                    ToAutopilot::Result { accepted, refusal, .. } => update(app, |v| {
                        v.last_result = Some(CommandResult {
                            accepted,
                            message: refusal.map(|r| r.message().to_string()).unwrap_or_else(|| "Moved to the next slide".into()),
                            at: wire::now_ms(),
                        });
                    }),
                    ToAutopilot::Show => show(app),
                    ToAutopilot::Bye { reason } => return Ended::Bye(reason),
                    ToAutopilot::Ping { at } => { let _ = tx.send(ToStudio::Pong { at }); }
                    ToAutopilot::Pong { .. } => {}
                }
            }
            outgoing = rx.recv() => {
                let Some(msg) = outgoing else { continue };
                if sink.send(Message::text(wire::encode(&msg))).await.is_err() {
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

/// This computer's name, shown in Altar Studio.
fn host_name() -> String {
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
    from("hostname", &[]).unwrap_or_else(|| "This computer".into())
}
