//! WebRTC peers. A publisher receives H.264 from a phone; a subscriber sends a source to one
//! Studio window. Each peer owns its UDP socket and runs as one task.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::{Duration, Instant};

use str0m::channel::ChannelId;
use str0m::format::Codec;
use str0m::media::{Direction, KeyframeRequestKind, MediaKind, Mid};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event as RtcEvent, IceConnectionState, Input, Output, Rtc, RtcConfig};
use tokio::net::UdpSocket;
use tokio::sync::{Notify, broadcast, watch};

use crate::hub::{Frame, Source, Subscription};

pub fn rtc_config() -> RtcConfig {
    // H.264 first; VP8 only for phones that cannot encode H.264 in hardware.
    RtcConfig::new().clear_codecs().enable_h264(true).enable_vp8(true)
}

/// A UDP socket plus the addresses it is reachable on.
pub struct PeerSocket {
    sock: UdpSocket,
    port: u16,
    /// Set when bound to one address; `None` when bound to every interface.
    bound: Option<IpAddr>,
    fallback: IpAddr,
}

impl PeerSocket {
    /// Bind to one address (a phone reaches us on the address it used for HTTP).
    pub async fn bind_to(ip: IpAddr) -> std::io::Result<Self> {
        let sock = UdpSocket::bind(SocketAddr::new(ip, 0)).await?;
        let port = sock.local_addr()?.port();
        Ok(PeerSocket { sock, port, bound: Some(ip), fallback: ip })
    }

    /// Bind to every interface (a Studio window on this computer may use loopback or a LAN address).
    pub async fn bind_any(local: &[IpAddr]) -> std::io::Result<(Self, Vec<SocketAddr>)> {
        let sock = UdpSocket::bind(SocketAddr::new(IpAddr::V4(Ipv4Addr::UNSPECIFIED), 0)).await?;
        let port = sock.local_addr()?.port();
        let mut cands = vec![SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)];
        cands.extend(local.iter().map(|ip| SocketAddr::new(*ip, port)));
        let fallback = local.first().copied().unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
        Ok((PeerSocket { sock, port, bound: None, fallback }, cands))
    }

    pub fn addr(&self) -> SocketAddr {
        SocketAddr::new(self.bound.unwrap_or(self.fallback), self.port)
    }

    /// The local address a packet arrived on. With a wildcard bind the OS does not say, but
    /// peers of a wildcard socket are on this computer, so their source address is ours too.
    fn destination(&self, source: SocketAddr) -> SocketAddr {
        match self.bound {
            Some(ip) => SocketAddr::new(ip, self.port),
            None if source.ip().is_loopback() => SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), self.port),
            None => SocketAddr::new(source.ip(), self.port),
        }
    }
}

/// Drain str0m's output: send packets, collect events, return the next timeout.
fn drive(rtc: &mut Rtc, sock: &PeerSocket, events: &mut Vec<RtcEvent>) -> Result<Instant, str0m::RtcError> {
    loop {
        match rtc.poll_output()? {
            Output::Timeout(t) => return Ok(t),
            Output::Transmit(t) => {
                let _ = sock.sock.try_send_to(&t.contents, t.destination);
            }
            Output::Event(e) => events.push(e),
        }
    }
}

fn input_from<'a>(sock: &PeerSocket, buf: &'a [u8], source: SocketAddr) -> Option<Input<'a>> {
    Some(Input::Receive(
        Instant::now(),
        Receive { proto: Protocol::Udp, source, destination: sock.destination(source), contents: buf.try_into().ok()? },
    ))
}

/* ---------------- Publisher: a phone ---------------- */

pub struct PhoneLink {
    pub kick: Arc<Notify>,
    pub tally: watch::Receiver<String>,
    pub settings: watch::Receiver<serde_json::Value>,
}

/// Receive the phone's video into `source` until it disconnects or is replaced.
pub async fn run_publisher(mut rtc: Rtc, sock: PeerSocket, source: Arc<Source>, mut link: PhoneLink, on_info: impl Fn(serde_json::Value)) {
    let mut buf = vec![0u8; 2000];
    let mut events = Vec::new();
    let mut mid: Option<Mid> = None;
    let mut control: Option<ChannelId> = None;
    let mut last_kf_req = Instant::now() - Duration::from_secs(10);
    let mut want_kf = false;
    let started = Instant::now();
    let mut connected = false;
    source.set_status("connecting", None);

    loop {
        let deadline = match drive(&mut rtc, &sock, &mut events) {
            Ok(t) => t,
            Err(e) => {
                tracing::warn!("phone peer: {e}");
                break;
            }
        };
        for ev in events.drain(..) {
            match ev {
                RtcEvent::Connected => {
                    connected = true;
                }
                RtcEvent::IceConnectionStateChange(IceConnectionState::Disconnected) => rtc.disconnect(),
                RtcEvent::MediaAdded(m) if m.kind == MediaKind::Video => {
                    mid = Some(m.mid);
                    want_kf = true;
                }
                RtcEvent::MediaData(d) => {
                    if !d.contiguous {
                        want_kf = true;
                    }
                    let spec = d.params.spec();
                    let keyframe = d.is_keyframe();
                    if keyframe {
                        source.set_status("live", None);
                    }
                    source.publish(Frame {
                        data: d.data.clone(),
                        time: d.time,
                        keyframe,
                        codec: spec.codec,
                        profile: spec.format.profile_level_id,
                        orientation: d.ext_vals.video_orientation,
                    });
                }
                RtcEvent::ChannelOpen(id, label) if label == "control" => {
                    control = Some(id);
                    let tally = link.tally.borrow().clone();
                    let settings = link.settings.borrow().clone();
                    send_control(&mut rtc, control, serde_json::json!({ "type": "hello", "tally": tally, "settings": settings }));
                }
                RtcEvent::ChannelData(d) if Some(d.id) == control => {
                    if let Ok(v) = serde_json::from_slice::<serde_json::Value>(&d.data) {
                        on_info(v);
                    }
                }
                _ => {}
            }
        }
        if !rtc.is_alive() {
            break;
        }
        if !connected && started.elapsed() > Duration::from_secs(20) {
            tracing::warn!("phone peer never connected");
            break;
        }
        if want_kf && last_kf_req.elapsed() > Duration::from_millis(500) {
            if let Some(mut w) = mid.and_then(|m| rtc.writer(m)) {
                let _ = w.request_keyframe(None, KeyframeRequestKind::Pli);
                last_kf_req = Instant::now();
                want_kf = false;
            }
        }

        let wait = deadline.saturating_duration_since(Instant::now());
        tokio::select! {
            r = sock.sock.recv_from(&mut buf) => match r {
                Ok((n, from)) => {
                    if let Some(input) = input_from(&sock, &buf[..n], from) {
                        if let Err(e) = rtc.handle_input(input) { tracing::debug!("input: {e}"); }
                    }
                }
                Err(e) => tracing::debug!("udp recv: {e}"),
            },
            _ = tokio::time::sleep(wait) => {
                let _ = rtc.handle_input(Input::Timeout(Instant::now()));
            }
            _ = source.keyframe_wanted.notified() => { want_kf = true; }
            _ = link.kick.notified() => { break; }
            r = link.tally.changed() => {
                if r.is_ok() {
                    let tally = link.tally.borrow().clone();
                    send_control(&mut rtc, control, serde_json::json!({ "type": "tally", "state": tally }));
                }
            }
            r = link.settings.changed() => {
                if r.is_ok() {
                    let settings = link.settings.borrow().clone();
                    send_control(&mut rtc, control, serde_json::json!({ "type": "settings", "settings": settings }));
                }
            }
        }
    }
    rtc.disconnect();
    source.clear_cache();
    source.set_status("offline", None);
}

fn send_control(rtc: &mut Rtc, id: Option<ChannelId>, msg: serde_json::Value) {
    if let Some(mut ch) = id.and_then(|id| rtc.channel(id)) {
        let _ = ch.write(false, msg.to_string().as_bytes());
    }
}

/* ---------------- Subscriber: a Studio window ---------------- */

/// Send `sub`'s frames to one webview until it closes, `close` fires or the source goes away.
pub async fn run_subscriber(mut rtc: Rtc, sock: PeerSocket, mut sub: Subscription, close: Arc<Notify>) {
    let mut buf = vec![0u8; 2000];
    let mut events = Vec::new();
    let mut mid: Option<Mid> = None;
    let mut need_key = true;
    let mut backlog: std::collections::VecDeque<Arc<Frame>> = std::mem::take(&mut sub.backlog).into();
    let started = Instant::now();
    let mut connected = false;

    loop {
        let deadline = match drive(&mut rtc, &sock, &mut events) {
            Ok(t) => t,
            Err(e) => {
                tracing::warn!("window peer: {e}");
                break;
            }
        };
        for ev in events.drain(..) {
            match ev {
                RtcEvent::Connected => connected = true,
                RtcEvent::IceConnectionStateChange(IceConnectionState::Disconnected) => rtc.disconnect(),
                RtcEvent::MediaAdded(m) if m.kind == MediaKind::Video && m.direction == Direction::SendOnly => {
                    mid = Some(m.mid);
                }
                RtcEvent::KeyframeRequest(_) => {
                    sub.source.keyframe_wanted.notify_one();
                }
                _ => {}
            }
        }
        if !rtc.is_alive() {
            break;
        }
        if !connected && started.elapsed() > Duration::from_secs(20) {
            break;
        }
        // Replay the cached GOP once media can flow.
        if connected && mid.is_some() {
            while let Some(f) = backlog.pop_front() {
                write_frame(&mut rtc, mid, &f, &mut need_key);
            }
        }

        let wait = deadline.saturating_duration_since(Instant::now());
        tokio::select! {
            r = sock.sock.recv_from(&mut buf) => match r {
                Ok((n, from)) => {
                    if let Some(input) = input_from(&sock, &buf[..n], from) {
                        if let Err(e) = rtc.handle_input(input) { tracing::debug!("input: {e}"); }
                    }
                }
                Err(e) => tracing::debug!("udp recv: {e}"),
            },
            _ = tokio::time::sleep(wait) => {
                let _ = rtc.handle_input(Input::Timeout(Instant::now()));
            }
            f = sub.rx.recv() => match f {
                Ok(frame) => {
                    if connected { write_frame(&mut rtc, mid, &frame, &mut need_key); }
                }
                Err(broadcast::error::RecvError::Lagged(_)) => {
                    need_key = true;
                    sub.source.keyframe_wanted.notify_one();
                }
                Err(broadcast::error::RecvError::Closed) => break,
            },
            _ = close.notified() => break,
        }
    }
    rtc.disconnect();
}

fn write_frame(rtc: &mut Rtc, mid: Option<Mid>, frame: &Frame, need_key: &mut bool) {
    if *need_key && !frame.keyframe {
        return;
    }
    let Some(mut writer) = mid.and_then(|m| rtc.writer(m)) else { return };
    // Same codec as the source; for H.264 prefer the matching profile, though any decodes.
    let mut pt = None;
    for p in writer.payload_params() {
        let spec = p.spec();
        if spec.codec != frame.codec {
            continue;
        }
        if pt.is_none() || (frame.profile.is_some() && spec.format.profile_level_id == frame.profile) {
            pt = Some(p.pt());
        }
    }
    let Some(pt) = pt else { return };
    if let Some(o) = frame.orientation {
        writer = writer.video_orientation(o);
    }
    match writer.write(pt, Instant::now(), frame.time, frame.data.clone()) {
        Ok(()) => *need_key = false,
        Err(e) => tracing::debug!("write: {e}"),
    }
}

pub fn add_candidates(rtc: &mut Rtc, addrs: &[SocketAddr]) {
    for a in addrs {
        match Candidate::host(*a, "udp") {
            Ok(c) => {
                rtc.add_local_candidate(c);
            }
            Err(e) => tracing::debug!("candidate {a}: {e}"),
        }
    }
}
