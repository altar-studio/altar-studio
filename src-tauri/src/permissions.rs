//! Camera permission handling for the app's own webviews.
//!
//! WebView2 shows its own "wants to use your cameras" prompt the first time a page calls
//! getUserMedia. In an audience window that prompt would appear on the projector, so cameras the
//! operator configured in Feeds (USB webcams, capture devices, virtual cameras such as Iriun
//! Webcam) are granted automatically — but only for Altar Studio's own pages. Microphones stay
//! blocked: camera inputs are video-only in the MVP (FEED intro, FEED06). Windows' own camera
//! privacy setting still applies.

use tauri::{Runtime, WebviewWindow};

#[cfg(windows)]
pub fn grant_camera<R: Runtime>(window: &WebviewWindow<R>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CAMERA, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW, COREWEBVIEW2_PERMISSION_STATE_DENY,
    };
    use webview2_com::PermissionRequestedEventHandler;

    let label = window.label().to_string();
    let result = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else {
            eprintln!("camera permissions: no CoreWebView2 for {label}");
            return;
        };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            let Some(args) = args else { return Ok(()) };
            let mut uri = windows_core::PWSTR::null();
            args.Uri(&mut uri)?;
            let uri = webview2_com::take_pwstr(uri);
            if !is_app_origin(&uri) {
                return Ok(()); // leave anything else to WebView2's default behaviour
            }
            let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
            args.PermissionKind(&mut kind)?;
            if kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
            } else if kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
                args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
            }
            Ok(())
        }));
        let mut token = 0i64;
        if let Err(e) = core.add_PermissionRequested(&handler, &mut token) {
            eprintln!("camera permissions: could not register handler for {label}: {e}");
        }
    });
    if let Err(e) = result {
        eprintln!("camera permissions: {e}");
    }
}

#[cfg(not(windows))]
pub fn grant_camera<R: Runtime>(_window: &WebviewWindow<R>) {
    // macOS uses the system camera permission (Info.plist usage string); nothing to do here.
}

/// Only the bundled app (tauri.localhost / tauri://) or the local dev server.
fn is_app_origin(uri: &str) -> bool {
    let lower = uri.to_ascii_lowercase();
    ["http://tauri.localhost", "https://tauri.localhost", "tauri://localhost", "http://localhost:1420", "http://127.0.0.1:1420"]
        .iter()
        .any(|p| lower.starts_with(p))
}

#[cfg(test)]
mod tests {
    use super::is_app_origin;

    #[test]
    fn only_app_origins() {
        assert!(is_app_origin("http://tauri.localhost/index.html"));
        assert!(is_app_origin("http://localhost:1420/"));
        assert!(!is_app_origin("https://example.com/"));
        assert!(!is_app_origin("http://localhost:8080/"));
    }
}
