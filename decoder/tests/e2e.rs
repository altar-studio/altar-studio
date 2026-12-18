//! End to end: a simulated phone pairs and publishes H.264 over WebRTC; a simulated Studio window
//! plays it back through the decoder. Checks pairing, request signing, the relay and tally.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use str0m::change::{SdpAnswer, SdpOffer};
use str0m::format::Codec;
use str0m::media::{Direction, MediaKind, MediaTime};
use str0m::net::{Protocol, Receive};
use str0m::{Candidate, Event, Input, Output, Rtc, RtcConfig};

type HmacSha256 = Hmac<Sha256>;

struct Decoder {
    child: Child,
    stdin: ChildStdin,
    events: mpsc::Receiver<serde_json::Value>,
}

impl Decoder {
    fn start() -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_altar-decoder"))
            .args(["--studio-id", "studio-test", "--studio-name", "Test Studio", "--lan-port", "0"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .expect("start decoder");
        let stdin = child.stdin.take().unwrap();
        let stdout = child.stdout.take().unwrap();
        let (tx, events) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&line) {
                    let _ = tx.send(v);
                }
            }
        });
        Decoder { child, stdin, events }
    }

    fn send(&mut self, v: serde_json::Value) {
        writeln!(self.stdin, "{v}").unwrap();
        self.stdin.flush().unwrap();
    }

    fn wait(&self, name: &str) -> serde_json::Value {
        let deadline = Instant::now() + Duration::from_secs(15);
        loop {
            let left = deadline.saturating_duration_since(Instant::now());
            let ev = self.events.recv_timeout(left).unwrap_or_else(|_| panic!("no {name} event"));
            if ev["event"] == name {
                return ev;
            }
        }
    }
}

impl Drop for Decoder {
    fn drop(&mut self) {
        let _ = self.child.kill();
    }
}

fn hmac_hex(key: &[u8], msg: &str) -> String {
    let mut m = HmacSha256::new_from_slice(key).unwrap();
    m.update(msg.as_bytes());
    hex::encode(m.finalize().into_bytes())
}

fn device_key(token: &[u8], device_id: &str) -> Vec<u8> {
    let mut m = HmacSha256::new_from_slice(token).unwrap();
    m.update(format!("altar-companion/device-key/v1|{device_id}").as_bytes());
    m.finalize().into_bytes().to_vec()
}

/// Minimal signed HTTP/1.1 POST, as the phone does it.
fn post(port: u16, path: &str, key: &[u8], device: Option<&str>, body: &str) -> (u16, String, String) {
    let time = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs().to_string();
    let nonce = hex::encode(rand_bytes());
    let msg = format!("req\nPOST\n{path}\n{time}\n{nonce}\n{}", hex::encode(Sha256::digest(body.as_bytes())));
    let sig = hmac_hex(key, &msg);
    let mut s = TcpStream::connect(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(30))).unwrap();
    let dev = device.map(|d| format!("X-Altar-Device: {d}\r\n")).unwrap_or_default();
    write!(
        s,
        "POST {path} HTTP/1.1\r\nHost: test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nX-Altar-Time: {time}\r\nX-Altar-Nonce: {nonce}\r\nX-Altar-Sig: {sig}\r\n{dev}Connection: close\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut raw = String::new();
    s.read_to_string(&mut raw).unwrap();
    let (head, resp_body) = raw.split_once("\r\n\r\n").unwrap();
    let status: u16 = head.split(' ').nth(1).unwrap().parse().unwrap();
    let resp_sig = head
        .lines()
        .find_map(|l| l.to_ascii_lowercase().strip_prefix("x-altar-sig: ").map(str::to_string))
        .unwrap_or_default();
    // The response must be signed with the device key and bound to our nonce.
    if status == 200 {
        let expect = hmac_hex(key, &format!("res\n{path}\n{nonce}\n{}", hex::encode(Sha256::digest(resp_body.as_bytes()))));
        assert_eq!(resp_sig, expect, "response signature");
    }
    (status, resp_body.to_string(), resp_sig)
}

fn rand_bytes() -> [u8; 16] {
    rand::random()
}

struct Peer {
    rtc: Rtc,
    sock: std::net::UdpSocket,
}

impl Peer {
    fn new() -> Self {
        let mut rtc = RtcConfig::new().clear_codecs().enable_h264(true).build(Instant::now());
        let sock = std::net::UdpSocket::bind("127.0.0.1:0").unwrap();
        rtc.add_local_candidate(Candidate::host(sock.local_addr().unwrap(), "udp").unwrap());
        Peer { rtc, sock }
    }

    /// Run str0m for up to `dur`, returning events.
    fn pump(&mut self, dur: Duration) -> Vec<Event> {
        let mut out = Vec::new();
        let end = Instant::now() + dur;
        let mut buf = vec![0u8; 2000];
        while Instant::now() < end {
            let timeout = loop {
                match self.rtc.poll_output().unwrap() {
                    Output::Timeout(t) => break t,
                    Output::Transmit(t) => {
                        let _ = self.sock.send_to(&t.contents, t.destination);
                    }
                    Output::Event(e) => out.push(e),
                }
            };
            let wait = timeout.saturating_duration_since(Instant::now()).min(end.saturating_duration_since(Instant::now())).max(Duration::from_millis(1));
            self.sock.set_read_timeout(Some(wait)).unwrap();
            match self.sock.recv_from(&mut buf) {
                Ok((n, from)) => {
                    let r = Receive { proto: Protocol::Udp, source: from, destination: self.sock.local_addr().unwrap(), contents: buf[..n].try_into().unwrap() };
                    let _ = self.rtc.handle_input(Input::Receive(Instant::now(), r));
                }
                Err(_) => {
                    let _ = self.rtc.handle_input(Input::Timeout(Instant::now()));
                }
            }
        }
        out
    }
}

fn frame(n: u32, key: bool) -> Vec<u8> {
    let mut v = Vec::new();
    if key {
        v.extend_from_slice(&[0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 0xda, 0x01, 0x40, 0x16, 0xe8]);
        v.extend_from_slice(&[0, 0, 0, 1, 0x68, 0xce, 0x3c, 0x80]);
        v.extend_from_slice(&[0, 0, 0, 1, 0x65, 0x88, 0x84]);
    } else {
        v.extend_from_slice(&[0, 0, 0, 1, 0x41, 0x9a, 0x02]);
    }
    v.extend_from_slice(&n.to_be_bytes());
    v.extend(std::iter::repeat_n(0xab, 3000)); // forces fragmentation (FU-A)
    v
}

#[test]
fn phone_to_window_relay() {
    let mut d = Decoder::start();
    let ready = d.wait("ready");
    let port = ready["lan_port"].as_u64().unwrap() as u16;

    // --- Pairing ---
    d.send(serde_json::json!({ "cmd": "pair_start" }));
    let invite = d.wait("pair_invite");
    let uri = url::Url::parse(invite["uri"].as_str().unwrap()).unwrap();
    let q: std::collections::HashMap<_, _> = uri.query_pairs().into_owned().collect();
    assert_eq!(q["s"], "studio-test");
    assert_eq!(q["p"], port.to_string());
    let token = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(&q["t"]).unwrap();
    let device = "phone-1";
    let key = device_key(&token, device);

    // A wrong key is refused and does not burn the invitation.
    let (st, _, _) = post(port, "/v1/pair", &device_key(b"wrong", device), None, r#"{"deviceId":"phone-1","name":"x"}"#);
    assert_eq!(st, 401);

    let body = r#"{"deviceId":"phone-1","name":"Test Phone","platform":"android","model":"Pixel"}"#.to_string();
    let k2 = key.clone();
    let pair = std::thread::spawn(move || post(port, "/v1/pair", &k2, None, &body));
    let req = d.wait("pair_request");
    assert_eq!(req["device_id"], device);
    d.send(serde_json::json!({ "cmd": "pair_decision", "request_id": req["request_id"], "approve": true }));
    let paired = d.wait("device_paired");
    assert_eq!(paired["key"], hex::encode(&key));
    let (st, resp, _) = pair.join().unwrap();
    assert_eq!(st, 200, "{resp}");

    // The invitation is single-use.
    let (st, _, _) = post(port, "/v1/pair", &key, None, r#"{"deviceId":"phone-1","name":"x"}"#);
    assert_eq!(st, 410);

    // --- Phone publishes ---
    let mut phone = Peer::new();
    let mut api = phone.rtc.sdp_api();
    let vmid = api.add_media(MediaKind::Video, Direction::SendOnly, None, None, None);
    let cid = api.add_channel("control".into());
    let (offer, pending) = api.apply().unwrap();
    let (st, ans, _) = post(port, "/v1/publish", &key, Some(device), &serde_json::to_string(&offer).unwrap());
    assert_eq!(st, 200, "{ans}");
    let answer: SdpAnswer = serde_json::from_str(&ans).unwrap();
    phone.rtc.sdp_api().accept_answer(pending, answer).unwrap();

    let mut connected = false;
    let mut control_msgs: Vec<serde_json::Value> = Vec::new();
    let collect = |evs: Vec<Event>, connected: &mut bool, msgs: &mut Vec<serde_json::Value>| {
        for e in evs {
            match e {
                Event::Connected => *connected = true,
                Event::ChannelData(cd) => msgs.push(serde_json::from_slice(&cd.data).unwrap()),
                _ => {}
            }
        }
    };
    for _ in 0..100 {
        let evs = phone.pump(Duration::from_millis(50));
        collect(evs, &mut connected, &mut control_msgs);
        if connected {
            break;
        }
    }
    assert!(connected, "phone connected");
    d.wait("phone_status");

    // --- Studio window plays the phone ---
    let mut win = Peer::new();
    let mut api = win.rtc.sdp_api();
    api.add_media(MediaKind::Video, Direction::RecvOnly, None, None, None);
    let (woffer, wpending) = api.apply().unwrap();
    let offer_json: SdpOffer = woffer;
    d.send(serde_json::json!({ "cmd": "play", "req_id": "r1", "source": { "kind": "phone", "device_id": device }, "offer": offer_json }));
    let pa = d.wait("play_answer");
    assert!(pa["error"].is_null(), "{pa}");
    let wanswer: SdpAnswer = serde_json::from_value(pa["answer"].clone()).unwrap();
    win.rtc.sdp_api().accept_answer(wpending, wanswer).unwrap();

    // Send frames from the phone and check the window receives them intact.
    let pt = {
        let w = phone.rtc.writer(vmid).expect("writer");
        w.payload_params().find(|p| p.spec().codec == Codec::H264).unwrap().pt()
    };
    let mut received: Vec<Vec<u8>> = Vec::new();
    let mut sent: Vec<Vec<u8>> = Vec::new();
    for n in 0..90u32 {
        let data = frame(n, n % 30 == 0);
        sent.push(data.clone());
        let w = phone.rtc.writer(vmid).unwrap();
        w.write(pt, Instant::now(), MediaTime::from_90khz(n as u64 * 3000), data).unwrap();
        let evs = phone.pump(Duration::from_millis(15));
        collect(evs, &mut connected, &mut control_msgs);
        for e in win.pump(Duration::from_millis(15)) {
            if let Event::MediaData(md) = e {
                received.push(md.data.to_vec());
            }
        }
        if n == 45 {
            d.send(serde_json::json!({ "cmd": "tally", "device_id": device, "state": "live" }));
        }
    }
    for _ in 0..20 {
        for e in win.pump(Duration::from_millis(50)) {
            if let Event::MediaData(md) = e {
                received.push(md.data.to_vec());
            }
        }
        let evs = phone.pump(Duration::from_millis(20));
        collect(evs, &mut connected, &mut control_msgs);
    }
    assert!(received.len() >= 20, "window received {} frames", received.len());
    let first = &received[0];
    assert!(sent.iter().any(|s| s == first), "first received frame matches a sent frame");
    assert!(first.windows(5).any(|w| w == [0, 0, 0, 1, 0x65]) || first.windows(4).any(|w| w == [0, 0, 1, 0x65]), "window starts at a keyframe");
    for r in &received {
        assert!(sent.contains(r), "frame altered in relay");
    }

    // Control channel: hello on open, then the tally change.
    assert!(control_msgs.iter().any(|m| m["type"] == "hello"), "{control_msgs:?}");
    assert!(control_msgs.iter().any(|m| m["type"] == "tally" && m["state"] == "live"), "{control_msgs:?}");
    let _ = cid;

    // Unpaired devices cannot publish.
    let (st, _, _) = post(port, "/v1/publish", &device_key(&token, "phone-2"), Some("phone-2"), "{}");
    assert_eq!(st, 401);
}
