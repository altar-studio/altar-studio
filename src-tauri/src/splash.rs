//! Launch sequence. The small borderless "splash" window (splash.html) opens first and stays for
//! SPLASH_FOR. Then the control window, which tauri.conf.json leaves uncreated (`"create": false`),
//! opens maximized and the splash closes. The control window shows its own in-window splash
//! (index.html, src/lib/splash.ts) while the workspace loads.

use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager, WebviewWindowBuilder};

const SPLASH_FOR: Duration = Duration::from_secs(2);

/// Called from setup, after Tauri has created the splash window.
pub fn start(app: &AppHandle, launched: Instant) {
    let Some(splash) = app.get_webview_window("splash") else {
        open_control(app);
        return;
    };
    #[cfg(target_os = "macos")]
    round_corners(&splash);
    drop(splash);

    let app = app.clone();
    std::thread::spawn(move || {
        #[cfg(target_os = "macos")]
        {
            // Once the page has painted, give the shadow the rounded outline too.
            std::thread::sleep(Duration::from_millis(300));
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || {
                if let Some(w) = handle.get_webview_window("splash") {
                    round_corners(&w);
                }
            });
        }
        std::thread::sleep(SPLASH_FOR.saturating_sub(launched.elapsed()));
        // Open the control window before closing the splash: closing the last window quits the app.
        open_control(&app);
        if let Some(w) = app.get_webview_window("splash") {
            let _ = w.destroy();
        }
    });
}

/// Creates the control window from its tauri.conf.json entry, or brings it forward if it exists.
fn open_control(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("control") {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let Some(config) = app.config().app.windows.iter().find(|w| w.label == "control").cloned() else {
        eprintln!("No control window in tauri.conf.json");
        return;
    };
    match WebviewWindowBuilder::from_config(app, &config).and_then(|b| b.build()) {
        Ok(ctl) => {
            crate::media_host::attach(&ctl);
            crate::permissions::grant_camera(&ctl);
            let _ = ctl.set_focus();
        }
        Err(e) => eprintln!("Failed to open the control window: {e}"),
    }
}

/// Borderless macOS windows have square corners; clip the content to the system's 12 pt radius and
/// let the window's shadow follow it. Public AppKit calls only (no private API). Main thread only.
#[cfg(target_os = "macos")]
fn round_corners(window: &tauri::WebviewWindow) {
    use objc2::runtime::AnyObject;
    use objc2::{class, msg_send};

    let Ok(ns_window) = window.ns_window() else { return };
    let ns_window = ns_window.cast::<AnyObject>();
    if ns_window.is_null() {
        return;
    }
    unsafe {
        let clear: *mut AnyObject = msg_send![class!(NSColor), clearColor];
        let _: () = msg_send![ns_window, setOpaque: false];
        let _: () = msg_send![ns_window, setBackgroundColor: clear];
        let view: *mut AnyObject = msg_send![ns_window, contentView];
        if !view.is_null() {
            let _: () = msg_send![view, setWantsLayer: true];
            let layer: *mut AnyObject = msg_send![view, layer];
            if !layer.is_null() {
                let _: () = msg_send![layer, setCornerRadius: 12.0f64];
                let _: () = msg_send![layer, setMasksToBounds: true];
            }
        }
        let _: () = msg_send![ns_window, invalidateShadow];
    }
}
