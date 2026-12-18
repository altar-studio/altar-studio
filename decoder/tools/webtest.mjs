// Manual interop test for the camera decoder against a real browser WebRTC stack.
//
//   cargo build --manifest-path decoder/Cargo.toml
//   node decoder/tools/webtest.mjs            then open http://localhost:8099
//
// The page plays both parts: a "phone" that sends an animated canvas as H.264 (its requests are
// signed here exactly as Altar Companion signs them), and a "Studio window" that plays the phone
// back through the decoder. Add ?rtsp=rtsp://… to play a network camera instead.
import { spawn } from "node:child_process";
import { createHash, createHmac, randomBytes } from "node:crypto";
import { createServer, request } from "node:http";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const exe = join(here, "..", "target", "debug", process.platform === "win32" ? "altar-decoder.exe" : "altar-decoder");
const LAN_PORT = 47999;
const DEVICE = "web-test";
const KEY = createHash("sha256").update("altar webtest key").digest();

const lanIp =
  Object.values(networkInterfaces())
    .flat()
    .find((i) => i && i.family === "IPv4" && !i.internal && /^(192\.168|10\.|172\.)/.test(i.address))?.address ?? "127.0.0.1";

const dec = spawn(exe, ["--studio-id", "webtest", "--studio-name", "Web test", "--lan-port", String(LAN_PORT)], { stdio: ["pipe", "pipe", "inherit"] });
const send = (o) => dec.stdin.write(JSON.stringify(o) + "\n");
const waiting = new Map();
const events = [];
createInterface({ input: dec.stdout }).on("line", (line) => {
  const ev = JSON.parse(line);
  events.push(ev);
  if (ev.event !== "play_answer") console.log("[event]", line.slice(0, 200));
  if (ev.event === "play_answer") waiting.get(ev.req_id)?.(ev);
});
send({ cmd: "set_devices", devices: [{ id: DEVICE, name: "Browser", key: KEY.toString("hex") }] });

function sign(path, body) {
  const time = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString("hex");
  const msg = `req\nPOST\n${path}\n${time}\n${nonce}\n${createHash("sha256").update(body).digest("hex")}`;
  return { time, nonce, sig: createHmac("sha256", KEY).update(msg).digest("hex") };
}

const readBody = (req) => new Promise((res) => { let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => res(b)); });

createServer(async (req, res) => {
  if (req.method === "GET" && req.url.startsWith("/events")) {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify(events));
  }
  if (req.method === "GET") {
    res.writeHead(200, { "content-type": "text/html" });
    return res.end(PAGE);
  }
  const body = await readBody(req);
  if (req.url === "/publish") {
    const { time, nonce, sig } = sign("/v1/publish", body);
    const r = request({ host: lanIp, port: LAN_PORT, path: "/v1/publish", method: "POST", headers: { "content-type": "application/json", "x-altar-time": time, "x-altar-nonce": nonce, "x-altar-sig": sig, "x-altar-device": DEVICE } }, async (rr) => {
      const text = await readBody(rr);
      const expect = createHmac("sha256", KEY).update(`res\n/v1/publish\n${nonce}\n${createHash("sha256").update(text).digest("hex")}`).digest("hex");
      const ok = rr.headers["x-altar-sig"] === expect;
      console.log("[publish]", rr.statusCode, "response signature", ok ? "valid" : "INVALID");
      res.writeHead(ok ? rr.statusCode : 502, { "content-type": "application/json" });
      res.end(text);
    });
    r.end(body);
    return;
  }
  if (req.url === "/play") {
    const { source, offer } = JSON.parse(body);
    const req_id = randomBytes(6).toString("hex");
    const ev = await new Promise((r) => { waiting.set(req_id, r); send({ cmd: "play", req_id, source, offer }); });
    res.writeHead(ev.error ? 500 : 200, { "content-type": "application/json" });
    return res.end(JSON.stringify(ev));
  }
  if (req.url === "/tally") {
    send({ cmd: "tally", device_id: DEVICE, state: JSON.parse(body).state });
    return res.end("{}");
  }
  res.writeHead(404).end();
}).listen(8099, () => console.log(`open http://localhost:8099  (decoder LAN ${lanIp}:${LAN_PORT})`));

const PAGE = `<!doctype html><meta charset="utf-8"><title>Decoder web test</title>
<style>body{font:14px system-ui;background:#111;color:#ddd;margin:16px}video,canvas{width:480px;height:270px;background:#000;margin:4px}#log{white-space:pre;font:12px monospace}</style>
<h3>Phone (canvas → H.264)</h3><canvas id=c width=1280 height=720></canvas>
<h3>Studio window (played back through altar-decoder)</h3><video id=v autoplay muted playsinline></video>
<div><button id=tally>Send tally: live</button></div><div id=log></div>
<script>
const log = (...a) => { document.getElementById('log').textContent += a.join(' ') + '\\n'; console.log(...a); };
window.results = { published: false, played: false, frames: 0, width: 0, codec: '', tally: [] };
const c = document.getElementById('c'), g = c.getContext('2d');
let n = 0;
(function draw(){ n++; g.fillStyle = 'hsl(' + (n % 360) + ',60%,35%)'; g.fillRect(0,0,1280,720); g.fillStyle='#fff'; g.font='bold 120px system-ui'; g.fillText('Frame ' + n, 80, 400); requestAnimationFrame(draw); })();
const rtsp = new URLSearchParams(location.search).get('rtsp');
async function publish() {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const track = c.captureStream(30).getVideoTracks()[0];
  const tr = pc.addTransceiver(track, { direction: 'sendonly' });
  const caps = RTCRtpSender.getCapabilities('video').codecs.filter(x => /h264/i.test(x.mimeType));
  if (!caps.length) { log('This browser cannot send H.264'); return; }
  tr.setCodecPreferences(caps);
  const dc = pc.createDataChannel('control');
  dc.onopen = () => { log('control channel open'); dc.send(JSON.stringify({ type: 'status', battery: 0.8, width: 1280, height: 720, fps: 30 })); };
  dc.onmessage = (e) => { log('control <- ' + e.data); window.results.tally.push(JSON.parse(e.data)); };
  pc.onconnectionstatechange = () => log('phone pc: ' + pc.connectionState);
  await pc.setLocalDescription(await pc.createOffer());
  const r = await fetch('/publish', { method: 'POST', body: JSON.stringify({ type: 'offer', sdp: pc.localDescription.sdp }) });
  if (!r.ok) { log('publish failed ' + r.status + ' ' + await r.text()); return; }
  await pc.setRemoteDescription(await r.json());
  window.results.published = true;
  window.phonePc = pc;
}
async function play() {
  const pc = new RTCPeerConnection({ iceServers: [], bundlePolicy: 'max-bundle' });
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.ontrack = (e) => { const v = document.getElementById('v'); v.srcObject = new MediaStream([e.track]); };
  pc.onconnectionstatechange = () => log('window pc: ' + pc.connectionState);
  await pc.setLocalDescription(await pc.createOffer());
  const source = rtsp ? { kind: 'rtsp', url: rtsp } : { kind: 'phone', device_id: 'web-test' };
  const r = await fetch('/play', { method: 'POST', body: JSON.stringify({ source, offer: { type: 'offer', sdp: pc.localDescription.sdp } }) });
  const ev = await r.json();
  if (ev.error) { log('play failed: ' + ev.error); return; }
  await pc.setRemoteDescription(ev.answer);
  window.results.played = true;
  window.windowPc = pc;
  setInterval(async () => {
    const st = await pc.getStats();
    st.forEach(s => { if (s.type === 'inbound-rtp' && s.kind === 'video') { window.results.frames = s.framesDecoded || 0; window.results.width = s.frameWidth || 0; const cd = st.get(s.codecId); if (cd) window.results.codec = cd.mimeType; } });
  }, 500);
}
document.getElementById('tally').onclick = () => fetch('/tally', { method: 'POST', body: JSON.stringify({ state: 'live' }) });
(async () => { if (!rtsp) await publish(); await new Promise(r => setTimeout(r, 800)); await play(); })().catch(e => log('error ' + e));
</script>`;

process.on("SIGINT", () => { dec.kill(); process.exit(0); });
