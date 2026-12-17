//! RTSP ingest for network cameras: H.264 over interleaved TCP, pulled only while a Studio window
//! is watching, and reconnected with back-off while it is.

use std::sync::Arc;
use std::time::Duration;

use futures::StreamExt;
use retina::client::{PlayOptions, Session, SessionOptions, SetupOptions};
use retina::codec::{CodecItem, FrameFormat};
use str0m::media::MediaTime;

use crate::hub::{Frame, Hub, Source};

const IDLE_STOP: Duration = Duration::from_secs(10);

pub fn spawn(hub: Arc<Hub>, source: Arc<Source>, url: String) {
    tokio::spawn(async move {
        let mut backoff = Duration::from_secs(1);
        loop {
            if source.subscriber_count() == 0 {
                // Wait for a viewer, or give up the source after a while with none.
                tokio::select! {
                    _ = source.demand.notified() => {}
                    _ = tokio::time::sleep(IDLE_STOP) => {
                        if source.subscriber_count() == 0 {
                            hub.remove(&source.key);
                            source.set_status("offline", None);
                            return;
                        }
                    }
                }
                continue;
            }
            source.set_status("connecting", None);
            match pull(&source, &url).await {
                Ok(()) => backoff = Duration::from_secs(1),
                Err(e) => {
                    tracing::warn!("rtsp {}: {e}", redact(&url));
                    source.set_status("error", Some(e));
                }
            }
            source.clear_cache();
            tokio::time::sleep(backoff).await;
            backoff = (backoff * 2).min(Duration::from_secs(15));
        }
    });
}

fn redact(url: &str) -> String {
    match url::Url::parse(url) {
        Ok(mut u) => {
            let _ = u.set_password(None);
            let _ = u.set_username("");
            u.to_string()
        }
        Err(_) => "<invalid url>".into(),
    }
}

/// Runs until the camera drops or nobody is watching.
async fn pull(source: &Arc<Source>, raw: &str) -> Result<(), String> {
    let mut url = url::Url::parse(raw).map_err(|e| format!("Invalid address: {e}"))?;
    let creds = if !url.username().is_empty() {
        let c = retina::client::Credentials {
            username: url.username().to_string(),
            password: url.password().unwrap_or("").to_string(),
        };
        let _ = url.set_username("");
        let _ = url.set_password(None);
        Some(c)
    } else {
        None
    };
    let opts = SessionOptions::default().creds(creds).user_agent("Altar Studio".into());
    let mut session = tokio::time::timeout(Duration::from_secs(10), Session::describe(url, opts))
        .await
        .map_err(|_| "The camera did not answer".to_string())?
        .map_err(|e| e.to_string())?;

    let Some(i) = session.streams().iter().position(|s| s.media() == "video" && s.encoding_name().eq_ignore_ascii_case("h264")) else {
        return Err("The camera has no H.264 video stream. Set it to H.264 (not H.265).".into());
    };
    session
        .setup(i, SetupOptions::default().frame_format(FrameFormat::SIMPLE))
        .await
        .map_err(|e| e.to_string())?;
    let playing = session.play(PlayOptions::default()).await.map_err(|e| e.to_string())?;
    let mut demuxed = playing.demuxed().map_err(|e| e.to_string())?;

    let mut saw_key = false;
    let mut idle_since: Option<tokio::time::Instant> = None;
    loop {
        if source.subscriber_count() == 0 {
            let since = *idle_since.get_or_insert_with(tokio::time::Instant::now);
            if since.elapsed() > IDLE_STOP {
                return Ok(());
            }
        } else {
            idle_since = None;
        }
        let item = match tokio::time::timeout(Duration::from_secs(5), demuxed.next()).await {
            Err(_) => return Err("No video from the camera for 5 seconds".into()),
            Ok(None) => return Err("The camera closed the stream".into()),
            Ok(Some(Err(e))) => return Err(e.to_string()),
            Ok(Some(Ok(item))) => item,
        };
        if let CodecItem::VideoFrame(f) = item {
            let keyframe = f.is_random_access_point();
            if keyframe && !saw_key {
                saw_key = true;
                source.set_status("live", None);
            }
            // Retina timestamps are in the stream's clock (90 kHz for H.264) and may start anywhere.
            let ts = f.timestamp().timestamp().max(0) as u64;
            let time = MediaTime::from_90khz(ts);
            let data: Arc<[u8]> = f.into_data().into();
            source.publish(Frame { data, time, keyframe, codec: str0m::format::Codec::H264, profile: None, orientation: None });
        }
    }
}
