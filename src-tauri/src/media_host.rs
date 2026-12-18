//! Serves the workspace's media to the app's windows on Windows.
//!
//! Tauri's asset protocol answers WebView2 through a request handler: every chunk of a video crosses
//! into this process and is copied into an in-memory stream. A looping background keeps asking for
//! chunks, so over a service that work never stops, and WebView2 can end up crashing. Mapping the
//! workspace's `assets` folder to a host name lets WebView2 read the files itself, so playing a
//! video involves no Rust code at all.
//!
//! src/lib/mediaUrl.ts builds the matching addresses. macOS keeps using the asset protocol.

use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

/// Must match MEDIA_HOST in src/lib/mediaUrl.ts and the CSP in tauri.conf.json. `.example` is a
/// reserved ending: WebView2 may look real names up in DNS first, which delays every request.
#[cfg(windows)]
const MEDIA_HOST: &str = "altar-media.example";

/// A small file pages load to find out whether the mapping works (a missing file looks the same as
/// a missing host). Must match MEDIA_CHECK_FILE in src/lib/mediaUrl.ts.
#[cfg(windows)]
const CHECK_FILE: &str = "media-check.txt";

/// Let `window` load the open workspace's media. Call it right after the window is created: WebView2
/// applies the mapping when a page loads, so one that is already open needs a reload. The page checks
/// for the host at startup (checkMediaHost in src/lib/api.ts) and otherwise uses the asset protocol.
#[cfg(windows)]
pub fn attach<R: Runtime>(window: &WebviewWindow<R>) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW, ICoreWebView2_3};
    use windows_core::{HSTRING, Interface};

    // No workspace yet: attach_all runs when one opens.
    let Ok(ws) = window.state::<crate::AppState>().workspace() else { return };
    let assets = ws.root.join("assets");
    let check = assets.join(CHECK_FILE);
    if !check.exists()
        && let Err(e) = std::fs::write(&check, "Altar Studio uses this file to check that it can show media.\n")
    {
        eprintln!("media host: could not write {}: {e}", check.display());
    }
    let folder = HSTRING::from(assets.as_os_str());
    let label = window.label().to_string();
    let result = window.with_webview(move |webview| {
        let mapped = unsafe {
            webview.controller().CoreWebView2().and_then(|core| core.cast::<ICoreWebView2_3>()).and_then(|core| {
                // ALLOW also answers cross-origin requests, which the keyer needs to read video pixels.
                core.SetVirtualHostNameToFolderMapping(
                    &HSTRING::from(MEDIA_HOST),
                    &folder,
                    COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW,
                )
            })
        };
        if let Err(e) = mapped {
            eprintln!("media host: could not map the media folder for {label}: {e}");
        }
    });
    if let Err(e) = result {
        eprintln!("media host: {e}");
    }
}

#[cfg(not(windows))]
pub fn attach<R: Runtime>(_window: &WebviewWindow<R>) {}

/// Point every open window at the workspace that was just opened, from its next page load on.
pub fn attach_all(app: &AppHandle) {
    for window in app.webview_windows().values() {
        attach(window);
    }
}
