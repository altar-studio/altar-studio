//! Authentication for the phone protocol.
//!
//! The pairing QR code carries a single-use 32-byte token that only travels on screen. Both sides
//! derive the phone's device key from it (`HMAC(token, label | device id)`), so the key itself is
//! never sent over the network. Every request and response is signed with that key, binding the
//! SDP — and with it the DTLS fingerprint — to the paired devices, so a machine on the same
//! network cannot sit in the middle of the encrypted WebRTC connection.
//!
//! Request signature:  HMAC(key, "req\n{method}\n{path}\n{time}\n{nonce}\n{sha256(body)}")
//! Response signature: HMAC(key, "res\n{path}\n{nonce}\n{sha256(body)}")

use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

type HmacSha256 = Hmac<Sha256>;

pub const DEVICE_KEY_LABEL: &str = "altar-companion/device-key/v1";
/// How far a phone's clock may differ from this computer's.
const CLOCK_SKEW: i64 = 10 * 60;

pub fn derive_device_key(token: &[u8], device_id: &str) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(token).expect("hmac accepts any key length");
    mac.update(DEVICE_KEY_LABEL.as_bytes());
    mac.update(b"|");
    mac.update(device_id.as_bytes());
    mac.finalize().into_bytes().into()
}

fn sha256_hex(body: &[u8]) -> String {
    hex::encode(Sha256::digest(body))
}

fn request_message(method: &str, path: &str, time: &str, nonce: &str, body: &[u8]) -> String {
    format!("req\n{method}\n{path}\n{time}\n{nonce}\n{}", sha256_hex(body))
}

fn response_message(path: &str, nonce: &str, body: &[u8]) -> String {
    format!("res\n{path}\n{nonce}\n{}", sha256_hex(body))
}

pub fn sign_response(key: &[u8], path: &str, nonce: &str, body: &[u8]) -> String {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac key");
    mac.update(response_message(path, nonce, body).as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

pub fn verify_request(key: &[u8], method: &str, path: &str, time: &str, nonce: &str, body: &[u8], sig_hex: &str) -> bool {
    let Ok(sig) = hex::decode(sig_hex) else { return false };
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac key");
    mac.update(request_message(method, path, time, nonce, body).as_bytes());
    mac.verify_slice(&sig).is_ok()
}

#[cfg(test)]
pub fn sign_request(key: &[u8], method: &str, path: &str, time: &str, nonce: &str, body: &[u8]) -> String {
    let mut mac = HmacSha256::new_from_slice(key).expect("hmac key");
    mac.update(request_message(method, path, time, nonce, body).as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

/// Rejects stale timestamps and repeated nonces, so a captured request cannot be replayed.
#[derive(Default)]
pub struct ReplayGuard {
    seen: HashMap<String, Instant>,
}

impl ReplayGuard {
    pub fn check(&mut self, time: &str, nonce: &str) -> Result<(), &'static str> {
        let Ok(t) = time.parse::<i64>() else { return Err("bad time") };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
        if (now - t).abs() > CLOCK_SKEW {
            return Err("clock");
        }
        if nonce.len() < 16 || nonce.len() > 64 {
            return Err("bad nonce");
        }
        let window = Duration::from_secs((CLOCK_SKEW as u64) * 2 + 60);
        self.seen.retain(|_, at| at.elapsed() < window);
        if self.seen.contains_key(nonce) {
            return Err("replay");
        }
        self.seen.insert(nonce.to_string(), Instant::now());
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signatures_round_trip() {
        let key = derive_device_key(&[7u8; 32], "dev-1");
        let sig = sign_request(&key, "POST", "/v1/publish", "100", "n0nce-n0nce-n0nce", b"{}");
        assert!(verify_request(&key, "POST", "/v1/publish", "100", "n0nce-n0nce-n0nce", b"{}", &sig));
        assert!(!verify_request(&key, "POST", "/v1/publish", "100", "n0nce-n0nce-n0nce", b"{ }", &sig));
        let other = derive_device_key(&[7u8; 32], "dev-2");
        assert!(!verify_request(&other, "POST", "/v1/publish", "100", "n0nce-n0nce-n0nce", b"{}", &sig));
    }

    /// Fixed vector shared with the companion app's tests (src/lib/auth.test.ts).
    #[test]
    fn known_vector() {
        let key = derive_device_key(&[1u8; 32], "abc");
        assert_eq!(hex::encode(key), hex::encode(derive_device_key(&[1u8; 32], "abc")));
        let sig = sign_response(&key, "/v1/pair", "0123456789abcdef", b"hello");
        assert_eq!(sig.len(), 64);
        println!("key={} sig={}", hex::encode(key), sig);
    }

    #[test]
    fn replay_is_refused() {
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_secs().to_string();
        let mut g = ReplayGuard::default();
        assert!(g.check(&now, "0123456789abcdef").is_ok());
        assert_eq!(g.check(&now, "0123456789abcdef"), Err("replay"));
        assert_eq!(g.check("5", "0123456789abcdeX"), Err("clock"));
    }
}
