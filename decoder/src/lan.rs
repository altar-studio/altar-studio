//! The network endpoint phones talk to: reachability check, pairing and publishing video.
//! Only signed requests from paired phones can publish; nothing here can play a source back.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::connect_info::Connected;
use axum::extract::{ConnectInfo, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::serve::IncomingStream;
use serde::Deserialize;
use str0m::change::SdpOffer;
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::App;
use crate::auth;
use crate::ipc::{self, Event};
use crate::peer::{self, PeerSocket};

#[derive(Clone, Copy, Debug)]
pub struct ConnInfo {
    pub local: SocketAddr,
    pub remote: SocketAddr,
}

impl Connected<IncomingStream<'_, TcpListener>> for ConnInfo {
    fn connect_info(s: IncomingStream<'_, TcpListener>) -> Self {
        let remote = *s.remote_addr();
        let local = s.io().local_addr().unwrap_or(remote);
        ConnInfo { local, remote }
    }
}

pub fn router(app: Arc<App>) -> Router {
    Router::new()
        .route("/v1/hello", get(hello))
        .route("/v1/pair", post(pair))
        .route("/v1/publish", post(publish))
        .with_state(app)
        .layer(axum::extract::DefaultBodyLimit::max(64 * 1024))
}

async fn hello(State(app): State<Arc<App>>) -> Response {
    axum::Json(serde_json::json!({
        "app": "altar-studio",
        "studioId": app.studio_id,
        "name": app.studio_name,
        "protocol": 1,
    }))
    .into_response()
}

struct Signed<'a> {
    time: &'a str,
    nonce: &'a str,
    sig: &'a str,
}

fn signed_headers(h: &HeaderMap) -> Option<Signed<'_>> {
    Some(Signed {
        time: h.get("x-altar-time")?.to_str().ok()?,
        nonce: h.get("x-altar-nonce")?.to_str().ok()?,
        sig: h.get("x-altar-sig")?.to_str().ok()?,
    })
}

fn err(status: StatusCode, msg: &str) -> Response {
    (status, axum::Json(serde_json::json!({ "error": msg }))).into_response()
}

fn signed_json(key: &[u8], path: &str, nonce: &str, value: serde_json::Value) -> Response {
    let body = value.to_string();
    let sig = auth::sign_response(key, path, nonce, body.as_bytes());
    let mut res = (StatusCode::OK, body).into_response();
    let h = res.headers_mut();
    h.insert("content-type", HeaderValue::from_static("application/json"));
    if let Ok(v) = HeaderValue::from_str(&sig) {
        h.insert("x-altar-sig", v);
    }
    res
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PairBody {
    device_id: String,
    name: String,
    #[serde(default)]
    platform: String,
    #[serde(default)]
    model: String,
}

async fn pair(State(app): State<Arc<App>>, headers: HeaderMap, body: Bytes) -> Response {
    const PATH: &str = "/v1/pair";
    let Some(s) = signed_headers(&headers) else { return err(StatusCode::UNAUTHORIZED, "unsigned") };
    let Ok(req) = serde_json::from_slice::<PairBody>(&body) else { return err(StatusCode::BAD_REQUEST, "body") };
    if req.device_id.is_empty() || req.device_id.len() > 64 || req.name.len() > 80 {
        return err(StatusCode::BAD_REQUEST, "device");
    }

    // The invitation must be open, and the request signed with a key derived from its token.
    let key = {
        let mut inv = app.invite.lock().unwrap();
        let Some(i) = inv.as_ref() else { return err(StatusCode::GONE, "no invitation") };
        if i.expires < std::time::Instant::now() {
            *inv = None;
            ipc::emit(&Event::PairClosed { reason: "expired" });
            return err(StatusCode::GONE, "invitation expired");
        }
        let key = auth::derive_device_key(&i.token, &req.device_id);
        if !auth::verify_request(&key, "POST", PATH, s.time, s.nonce, &body, s.sig) {
            return err(StatusCode::UNAUTHORIZED, "signature");
        }
        if let Err(e) = app.replay.lock().unwrap().check(s.time, s.nonce) {
            return err(StatusCode::UNAUTHORIZED, e);
        }
        // Single use: nobody else can pair with this code.
        *inv = None;
        key
    };
    ipc::emit(&Event::PairClosed { reason: "used" });

    let request_id = crate::random_id();
    let (tx, rx) = oneshot::channel();
    app.pending.lock().unwrap().insert(request_id.clone(), tx);
    ipc::emit(&Event::PairRequest {
        request_id: request_id.clone(),
        device_id: req.device_id.clone(),
        name: req.name.clone(),
        platform: req.platform.clone(),
        model: req.model.clone(),
    });
    let approved = matches!(tokio::time::timeout(Duration::from_secs(120), rx).await, Ok(Ok(true)));
    app.pending.lock().unwrap().remove(&request_id);
    if !approved {
        return err(StatusCode::FORBIDDEN, "The operator did not approve this phone");
    }

    let key_hex = hex::encode(key);
    app.devices.lock().unwrap().insert(
        req.device_id.clone(),
        ipc::DeviceEntry { id: req.device_id.clone(), name: req.name.clone(), key: key_hex.clone() },
    );
    ipc::emit(&Event::DevicePaired {
        device_id: req.device_id,
        name: req.name,
        platform: req.platform,
        model: req.model,
        key: key_hex,
    });
    signed_json(&key, PATH, s.nonce, serde_json::json!({ "studioId": app.studio_id, "name": app.studio_name }))
}

async fn publish(State(app): State<Arc<App>>, ConnectInfo(conn): ConnectInfo<ConnInfo>, headers: HeaderMap, body: Bytes) -> Response {
    const PATH: &str = "/v1/publish";
    let Some(s) = signed_headers(&headers) else { return err(StatusCode::UNAUTHORIZED, "unsigned") };
    let Some(device_id) = headers.get("x-altar-device").and_then(|v| v.to_str().ok()).map(str::to_string) else {
        return err(StatusCode::UNAUTHORIZED, "device");
    };
    let Some(key) = app.devices.lock().unwrap().get(&device_id).and_then(|d| hex::decode(&d.key).ok()) else {
        return err(StatusCode::UNAUTHORIZED, "not paired");
    };
    if !auth::verify_request(&key, "POST", PATH, s.time, s.nonce, &body, s.sig) {
        return err(StatusCode::UNAUTHORIZED, "signature");
    }
    if let Err(e) = app.replay.lock().unwrap().check(s.time, s.nonce) {
        return err(StatusCode::UNAUTHORIZED, e);
    }
    let Ok(offer) = serde_json::from_slice::<SdpOffer>(&body) else { return err(StatusCode::BAD_REQUEST, "offer") };

    let sock = match PeerSocket::bind_to(conn.local.ip()).await {
        Ok(s) => s,
        Err(e) => return err(StatusCode::INTERNAL_SERVER_ERROR, &e.to_string()),
    };
    let mut rtc = peer::rtc_config().build(std::time::Instant::now());
    peer::add_candidates(&mut rtc, &[sock.addr()]);
    let answer = match rtc.sdp_api().accept_offer(offer) {
        Ok(a) => a,
        Err(e) => return err(StatusCode::BAD_REQUEST, &e.to_string()),
    };

    // A phone that reconnects replaces its previous connection.
    let link = app.new_phone_link(&device_id);
    let (source, _) = app.hub.get_or_create(&format!("phone:{device_id}"), false);
    let app2 = app.clone();
    let dev = device_id.clone();
    tokio::spawn(async move {
        tracing::info!("phone {dev} publishing from {}", conn.remote);
        ipc::emit(&Event::PhoneStatus { device_id: dev.clone(), connected: true, info: None });
        let kick = link.kick.clone();
        let d2 = dev.clone();
        peer::run_publisher(rtc, sock, source, link, move |info| {
            ipc::emit(&Event::PhoneStatus { device_id: d2.clone(), connected: true, info: Some(info) });
        })
        .await;
        // Only report the phone gone if no newer connection replaced this one.
        if app2.is_current_link(&dev, &kick) {
            ipc::emit(&Event::PhoneStatus { device_id: dev, connected: false, info: None });
        }
    });

    let answer = serde_json::to_value(&answer).unwrap_or_default();
    signed_json(&key, PATH, s.nonce, answer)
}
