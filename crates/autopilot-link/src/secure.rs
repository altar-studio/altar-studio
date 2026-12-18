//! Network mode (mode B): pairing and the encrypted channel.
//!
//! **Pairing** happens once per computer. Altar Studio shows a six-digit code; the operator types it
//! into Autopilot. The two run SPAKE2, a password-authenticated key exchange: someone listening on
//! the network learns nothing about the code or the key, and someone pretending to be either side
//! gets one guess per attempt (Altar Studio closes pairing after a few wrong ones). Both sides then
//! prove they hold the same key, bound to both computers' ids, and keep a 256-bit pair key derived
//! from it.
//!
//! **Every connection** after that runs a Noise handshake (NNpsk0: fresh ephemeral keys, mixed with
//! the pair key) and encrypts every message with ChaCha20-Poly1305. Only a paired computer can
//! complete the handshake, each connection has its own keys, and nothing crosses church Wi-Fi in
//! plain text.

use hkdf::Hkdf;
use sha2::Sha256;
use spake2::{Ed25519Group, Identity, Password, Spake2};

pub const NOISE: &str = "Noise_NNpsk0_25519_ChaChaPoly_BLAKE2s";
/// Digits in a pairing code.
pub const CODE_DIGITS: usize = 6;
/// A Noise message carries at most this much (65535 bytes, less the 16-byte tag).
const CHUNK: usize = 65_535 - 16;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SecureError(pub &'static str);

impl std::fmt::Display for SecureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

impl std::error::Error for SecureError {}

type Result<T> = std::result::Result<T, SecureError>;

/* ---------------- Small helpers ---------------- */

pub fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn from_hex(text: &str) -> Result<Vec<u8>> {
    let bad = SecureError("Not a valid key");
    if text.len() % 2 != 0 {
        return Err(bad);
    }
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(text.get(i..i + 2).ok_or(bad.clone())?, 16).map_err(|_| bad.clone())).collect()
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).expect("the system random source is available");
    bytes
}

/// A new id for this computer (128 bits, hex). Kept for good once made.
pub fn new_id() -> String {
    to_hex(&random::<16>())
}

/// A fresh pairing code: six digits, every value equally likely.
pub fn new_code() -> String {
    let limit = u32::MAX - u32::MAX % 1_000_000;
    loop {
        let n = u32::from_le_bytes(random::<4>());
        if n < limit {
            return format!("{:06}", n % 1_000_000);
        }
    }
}

/// Codes are typed by people: spaces and dashes are ignored.
pub fn normalise_code(code: &str) -> String {
    code.chars().filter(|c| c.is_ascii_digit()).collect()
}

fn eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/* ---------------- Pairing ---------------- */

/// The two computers' ids, which the confirmation and the pair key are bound to.
#[derive(Debug, Clone)]
pub struct PairIds<'a> {
    /// Autopilot's computer.
    pub device: &'a str,
    /// Altar Studio's computer.
    pub studio: &'a str,
}

fn derive(shared: &[u8], label: &str, ids: &PairIds) -> [u8; 32] {
    let hk = Hkdf::<Sha256>::new(Some(b"altar-autopilot pairing v1"), shared);
    let mut out = [0u8; 32];
    let info = format!("{label}\0{}\0{}", ids.device, ids.studio);
    hk.expand(info.as_bytes(), &mut out).expect("32 bytes is a valid length");
    out
}

/// What pairing leaves both sides with: the key every later connection uses.
#[derive(Clone, PartialEq, Eq)]
pub struct PairKey(pub [u8; 32]);

impl PairKey {
    pub fn to_hex(&self) -> String {
        to_hex(&self.0)
    }
    pub fn from_hex(text: &str) -> Result<Self> {
        let bytes = from_hex(text)?;
        Ok(PairKey(bytes.try_into().map_err(|_| SecureError("Not a valid key"))?))
    }
}

impl std::fmt::Debug for PairKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("PairKey(…)")
    }
}

fn spake_ids() -> (Identity, Identity) {
    (Identity::new(b"altar-autopilot"), Identity::new(b"altar-studio"))
}

/// Autopilot's side of pairing.
pub struct PairClient(Spake2<Ed25519Group>);

impl PairClient {
    /// Start with the code the operator typed. Send the returned message to Altar Studio.
    pub fn start(code: &str) -> (Self, String) {
        let (a, b) = spake_ids();
        let (state, msg) = Spake2::<Ed25519Group>::start_a(&Password::new(normalise_code(code).as_bytes()), &a, &b);
        (PairClient(state), to_hex(&msg))
    }

    /// Finish with Altar Studio's reply. Fails if the codes differed (or someone else answered).
    /// Returns the pair key and the confirmation to send back.
    pub fn finish(self, reply: &str, studio_confirm: &str, ids: &PairIds) -> Result<(PairKey, String)> {
        let shared = self.0.finish(&from_hex(reply)?).map_err(|_| SecureError("Pairing failed"))?;
        if !eq(&derive(&shared, "studio confirms", ids), &from_hex(studio_confirm)?) {
            return Err(SecureError("The code did not match. Check the code shown in Altar Studio and try again."));
        }
        Ok((PairKey(derive(&shared, "pair key", ids)), to_hex(&derive(&shared, "autopilot confirms", ids))))
    }
}

/// Altar Studio's side of pairing, after Autopilot's first message.
pub struct PairServer {
    shared: Vec<u8>,
}

impl PairServer {
    /// Answer Autopilot's message using the code on screen. Returns the reply to send and, with it,
    /// [`PairServer::confirmation`].
    pub fn answer(code: &str, client_msg: &str) -> Result<(Self, String)> {
        let (a, b) = spake_ids();
        let (state, msg) = Spake2::<Ed25519Group>::start_b(&Password::new(normalise_code(code).as_bytes()), &a, &b);
        let shared = state.finish(&from_hex(client_msg)?).map_err(|_| SecureError("Pairing failed"))?;
        Ok((PairServer { shared }, to_hex(&msg)))
    }

    pub fn confirmation(&self, ids: &PairIds) -> String {
        to_hex(&derive(&self.shared, "studio confirms", ids))
    }

    /// Check Autopilot's confirmation. Only a computer that used the same code can make it.
    pub fn check(self, client_confirm: &str, ids: &PairIds) -> Result<PairKey> {
        if !eq(&derive(&self.shared, "autopilot confirms", ids), &from_hex(client_confirm)?) {
            return Err(SecureError("Wrong pairing code"));
        }
        Ok(PairKey(derive(&self.shared, "pair key", ids)))
    }
}

/* ---------------- The encrypted channel ---------------- */

fn builder<'a>(key: &'a PairKey, prologue: &'a [u8]) -> Result<snow::Builder<'a>> {
    let params = NOISE.parse().map_err(|_| SecureError("Unsupported encryption"))?;
    snow::Builder::new(params)
        .psk(0, &key.0)
        .and_then(|b| b.prologue(prologue))
        .map_err(|_| SecureError("Could not set up encryption"))
}

/// Both sides bind the handshake to the protocol and to which computer is connecting.
fn prologue(device_id: &str) -> Vec<u8> {
    format!("altar-autopilot/{} {device_id}", crate::PROTOCOL).into_bytes()
}

/// Autopilot's side of a connection's handshake.
pub struct Initiator(snow::HandshakeState);

impl Initiator {
    /// The first handshake message, to send as a binary frame.
    pub fn start(key: &PairKey, device_id: &str) -> Result<(Self, Vec<u8>)> {
        let p = prologue(device_id);
        let mut hs = builder(key, &p)?.build_initiator().map_err(|_| SecureError("Could not set up encryption"))?;
        let mut buf = vec![0u8; 256];
        let n = hs.write_message(&[], &mut buf).map_err(|_| SecureError("Could not set up encryption"))?;
        buf.truncate(n);
        Ok((Initiator(hs), buf))
    }

    /// Finish with Altar Studio's answer. Fails unless Altar Studio holds the same pair key.
    pub fn finish(mut self, answer: &[u8]) -> Result<Channel> {
        let mut buf = vec![0u8; 256];
        self.0.read_message(answer, &mut buf).map_err(|_| SecureError("Altar Studio did not recognise this computer. Pair it again."))?;
        Ok(Channel(self.0.into_transport_mode().map_err(|_| SecureError("Could not set up encryption"))?))
    }
}

/// Altar Studio's side: answer the first handshake message. Fails unless Autopilot holds the pair
/// key stored for `device_id`.
pub fn respond(key: &PairKey, device_id: &str, first: &[u8]) -> Result<(Channel, Vec<u8>)> {
    let p = prologue(device_id);
    let mut hs = builder(key, &p)?.build_responder().map_err(|_| SecureError("Could not set up encryption"))?;
    let mut buf = vec![0u8; 256];
    hs.read_message(first, &mut buf).map_err(|_| SecureError("This computer is not paired"))?;
    let n = hs.write_message(&[], &mut buf).map_err(|_| SecureError("Could not set up encryption"))?;
    buf.truncate(n);
    Ok((Channel(hs.into_transport_mode().map_err(|_| SecureError("Could not set up encryption"))?), buf))
}

/// An established encrypted connection. Each WebSocket message holds one Link message, split into
/// Noise-sized chunks (a two-byte length, then the ciphertext) when it is long.
pub struct Channel(snow::TransportState);

impl Channel {
    pub fn seal(&mut self, text: &str) -> Result<Vec<u8>> {
        let bytes = text.as_bytes();
        let mut out = Vec::with_capacity(bytes.len() + 32);
        let chunks: Vec<&[u8]> = if bytes.is_empty() { vec![&[][..]] } else { bytes.chunks(CHUNK).collect() };
        let mut buf = vec![0u8; CHUNK + 16];
        for chunk in chunks {
            let n = self.0.write_message(chunk, &mut buf).map_err(|_| SecureError("Could not encrypt"))?;
            out.extend_from_slice(&(n as u16).to_be_bytes());
            out.extend_from_slice(&buf[..n]);
        }
        Ok(out)
    }

    /// Decrypt one message. Anything altered, replayed or out of order fails.
    pub fn open(&mut self, data: &[u8]) -> Result<String> {
        let mut out = Vec::with_capacity(data.len());
        let mut buf = vec![0u8; CHUNK + 16];
        let mut rest = data;
        while !rest.is_empty() {
            let bad = SecureError("A message could not be decrypted");
            let len = u16::from_be_bytes(rest.get(..2).ok_or(bad.clone())?.try_into().unwrap()) as usize;
            let chunk = rest.get(2..2 + len).ok_or(bad.clone())?;
            let n = self.0.read_message(chunk, &mut buf).map_err(|_| bad.clone())?;
            out.extend_from_slice(&buf[..n]);
            rest = &rest[2 + len..];
        }
        String::from_utf8(out).map_err(|_| SecureError("A message could not be decrypted"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const IDS: PairIds = PairIds { device: "desk", studio: "studio" };

    fn pair(client_code: &str, studio_code: &str) -> Result<(PairKey, PairKey)> {
        let (client, hello) = PairClient::start(client_code);
        let (server, reply) = PairServer::answer(studio_code, &hello)?;
        let (client_key, confirm) = client.finish(&reply, &server.confirmation(&IDS), &IDS)?;
        let studio_key = server.check(&confirm, &IDS)?;
        Ok((client_key, studio_key))
    }

    #[test]
    fn the_same_code_pairs_and_both_sides_get_the_same_key() {
        let (a, b) = pair("123 456", "123456").unwrap();
        assert_eq!(a, b);
        // Every pairing makes a different key, even with the same code.
        let (c, _) = pair("123456", "123456").unwrap();
        assert_ne!(a, c);
    }

    #[test]
    fn a_different_code_does_not_pair() {
        assert!(pair("123456", "123457").is_err());
    }

    #[test]
    fn a_studio_with_another_code_cannot_fake_its_confirmation() {
        let (client, hello) = PairClient::start("111111");
        let (server, reply) = PairServer::answer("222222", &hello).unwrap();
        let err = client.finish(&reply, &server.confirmation(&IDS), &IDS).unwrap_err();
        assert!(err.0.contains("did not match"));
    }

    #[test]
    fn the_key_is_bound_to_both_computers() {
        let (client, hello) = PairClient::start("123456");
        let (server, reply) = PairServer::answer("123456", &hello).unwrap();
        let other = PairIds { device: "someone-else", studio: "studio" };
        // Confirmations made for other ids are refused.
        assert!(client.finish(&reply, &server.confirmation(&other), &IDS).is_err());
    }

    #[test]
    fn codes_are_six_digits() {
        for _ in 0..200 {
            let c = new_code();
            assert_eq!(c.len(), CODE_DIGITS);
            assert!(c.chars().all(|ch| ch.is_ascii_digit()));
        }
        assert_eq!(normalise_code("12-34 56"), "123456");
        assert_eq!(new_id().len(), 32);
    }

    fn connect(key: &PairKey, studio_key: &PairKey, device: &str, studio_thinks: &str) -> Result<(Channel, Channel)> {
        let (init, first) = Initiator::start(key, device)?;
        let (server, answer) = respond(studio_key, studio_thinks, &first)?;
        Ok((init.finish(&answer)?, server))
    }

    #[test]
    fn a_paired_computer_gets_an_encrypted_channel() {
        let (key, studio_key) = pair("654321", "654321").unwrap();
        let (mut client, mut server) = connect(&key, &studio_key, "desk", "desk").unwrap();
        let sealed = client.seal(r#"{"type":"hello"}"#).unwrap();
        assert!(!String::from_utf8_lossy(&sealed).contains("hello"), "not plain text");
        assert_eq!(server.open(&sealed).unwrap(), r#"{"type":"hello"}"#);
        let back = server.seal("welcome").unwrap();
        assert_eq!(client.open(&back).unwrap(), "welcome");
    }

    #[test]
    fn long_messages_are_split_and_rejoined() {
        let (key, studio_key) = pair("000001", "000001").unwrap();
        let (mut client, mut server) = connect(&key, &studio_key, "desk", "desk").unwrap();
        let sermon: String = "In the beginning was the Word. ".repeat(10_000); // 310 KB
        let sealed = server.seal(&sermon).unwrap();
        assert_eq!(client.open(&sealed).unwrap(), sermon);
        assert_eq!(client.open(&server.seal("").unwrap()).unwrap(), "");
    }

    #[test]
    fn altered_or_replayed_messages_are_refused() {
        let (key, studio_key) = pair("424242", "424242").unwrap();
        let (mut client, mut server) = connect(&key, &studio_key, "desk", "desk").unwrap();
        let mut sealed = client.seal("step").unwrap();
        let last = sealed.len() - 1;
        sealed[last] ^= 1;
        assert!(server.open(&sealed).is_err());

        let (mut client, mut server) = connect(&key, &studio_key, "desk", "desk").unwrap();
        let sealed = client.seal("step").unwrap();
        assert!(server.open(&sealed).is_ok());
        assert!(server.open(&sealed).is_err(), "the same message twice");
    }

    #[test]
    fn an_unpaired_or_misnamed_computer_cannot_connect() {
        let (key, studio_key) = pair("777777", "777777").unwrap();
        let (stranger, _) = pair("888888", "888888").unwrap();
        assert!(connect(&stranger, &studio_key, "desk", "desk").is_err(), "a key from another pairing");
        assert!(connect(&key, &studio_key, "desk", "other-device").is_err(), "claims another computer's id");
    }
}
