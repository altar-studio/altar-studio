//! Output windows and display assignment (EXT01–EXT06, FR23, FR24, FR29).

use std::time::Duration;

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder,
};

use crate::coordinator::{Coordinator, OutputInfo, OutputMode, broadcast};
use crate::error::{AppError, AppResult};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    /// Stable-ish key for this session: name + position. Revalidated at every launch.
    pub key: String,
    pub index: usize,
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
    pub is_control: bool,
}

fn monitor_key(m: &Monitor) -> String {
    format!("{}@{},{}", m.name().cloned().unwrap_or_default(), m.position().x, m.position().y)
}

/// WebView2 requires every webview sharing a profile to use identical browser arguments, so output
/// windows inherit whatever the control window was configured with.
fn browser_args(app: &AppHandle) -> Option<String> {
    app.config()
        .app
        .windows
        .iter()
        .find(|w| w.label == "control")
        .and_then(|w| w.additional_browser_args.clone())
}

fn control(app: &AppHandle) -> AppResult<WebviewWindow> {
    app.get_webview_window("control").ok_or_else(|| AppError::invalid("Control window missing"))
}

pub fn list_monitors(app: &AppHandle) -> AppResult<Vec<MonitorInfo>> {
    let ctl = control(app)?;
    let monitors = ctl.available_monitors()?;
    let primary = ctl.primary_monitor()?.map(|m| monitor_key(&m));
    let current = ctl.current_monitor()?.map(|m| monitor_key(&m));
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(i, m)| {
            let key = monitor_key(m);
            MonitorInfo {
                index: i,
                name: m.name().cloned().unwrap_or_else(|| format!("Display {}", i + 1)),
                width: m.size().width,
                height: m.size().height,
                x: m.position().x,
                y: m.position().y,
                scale_factor: m.scale_factor(),
                is_primary: primary.as_deref() == Some(key.as_str()),
                is_control: current.as_deref() == Some(key.as_str()),
                key,
            }
        })
        .collect())
}

#[tauri::command]
pub async fn monitors_list(app: AppHandle) -> AppResult<Vec<MonitorInfo>> {
    list_monitors(&app)
}

fn find_monitor(app: &AppHandle, key: &str) -> AppResult<Monitor> {
    let ctl = control(app)?;
    let monitors = ctl.available_monitors()?;
    // Display IDs and arrangements can change between launches: match the exact key first, then
    // the same device name, then the same position (FR23 revalidation).
    let (name, pos) = key.rsplit_once('@').unwrap_or((key, ""));
    let by_key = monitors.iter().position(|m| monitor_key(m) == key);
    let by_name = || monitors.iter().position(|m| m.name().map(|n| n == name).unwrap_or(false));
    let by_pos = || monitors.iter().position(|m| format!("{},{}", m.position().x, m.position().y) == pos);
    by_key
        .or_else(by_name)
        .or_else(by_pos)
        .map(|i| monitors[i].clone())
        .ok_or_else(|| AppError::invalid("That display is no longer connected. Choose a display again."))
}

/// Create (or recreate) an output window on the chosen monitor. The window is created hidden with a
/// black background, positioned with physical coordinates, made fullscreen and only then shown.
#[tauri::command]
pub async fn output_open(app: AppHandle, coord: State<'_, Coordinator>, role: String, monitor_key: String) -> AppResult<()> {
    if role != "audience" && role != "confidence" {
        return Err(AppError::invalid("Unknown output role"));
    }
    let monitor = find_monitor(&app, &monitor_key)?;
    if let Some(existing) = app.get_webview_window(&role) {
        let _ = existing.destroy();
    }
    let session = uuid::Uuid::new_v4().to_string();
    let title = if role == "audience" { "Altar Studio — Audience" } else { "Altar Studio — Confidence" };
    let pos: PhysicalPosition<i32> = *monitor.position();
    let size: PhysicalSize<u32> = *monitor.size();
    // Role and window-session ID are injected before any page script runs (query strings are not
    // reliable for app URLs, and inline scripts are blocked by the CSP).
    let init = format!(
        "window.__ALTAR__ = {};",
        serde_json::json!({ "role": role, "session": session })
    );

    let builder = WebviewWindowBuilder::new(&app, &role, WebviewUrl::App("index.html".into()))
        .title(title)
        .decorations(false)
        .resizable(false)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .shadow(false)
        .initialization_script(&init);
    let builder = match browser_args(&app) {
        Some(args) => builder.additional_browser_args(&args),
        None => builder,
    };
    let window = builder.build()?;
    // Cameras in the scene must never trigger a permission prompt on the projector.
    crate::permissions::grant_camera(&window);
    // Physical coordinates; never multiply an already-physical position by the scale factor.
    window.set_position(pos)?;
    window.set_size(size)?;
    // The window stays hidden until it acknowledges its first (black) frame, so no unstyled or
    // white content can reach the projector. A bounded fallback reveals it anyway.
    let app2 = app.clone();
    let role2 = role.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(2500));
        reveal(&app2, &role2);
    });

    let info = OutputInfo {
        role: role.clone(),
        session,
        monitor: self::monitor_key(&monitor),
        monitor_name: monitor.name().cloned().unwrap_or_default(),
        ack_revision: 0,
        ack_at: 0,
    };
    let mut st = coord.state.lock().map_err(|_| AppError::invalid("lock poisoned"))?;
    if role == "audience" {
        st.audience = Some(info);
    } else {
        st.confidence = Some(info);
    }
    broadcast(&app, &st);
    Ok(())
}

#[tauri::command]
pub async fn output_close(app: AppHandle, coord: State<'_, Coordinator>, role: String) -> AppResult<()> {
    if let Some(w) = app.get_webview_window(&role) {
        let _ = w.destroy();
    }
    let mut st = coord.state.lock().map_err(|_| AppError::invalid("lock poisoned"))?;
    match role.as_str() {
        "audience" => st.audience = None,
        "confidence" => st.confidence = None,
        _ => {}
    }
    broadcast(&app, &st);
    Ok(())
}

/// Show a numbered test pattern on every display for a few seconds.
#[tauri::command]
pub async fn output_identify(app: AppHandle, seconds: Option<u64>) -> AppResult<()> {
    let ctl = control(&app)?;
    let monitors = ctl.available_monitors()?;
    let mut labels = Vec::new();
    for (i, m) in monitors.iter().enumerate() {
        let label = format!("identify-{i}");
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.destroy();
        }
        let name = m.name().cloned().unwrap_or_default();
        let init = format!(
            "window.__ALTAR__ = {};",
            serde_json::json!({ "role": "identify", "n": i + 1, "name": name, "w": m.size().width, "h": m.size().height })
        );
        let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::App("index.html".into()))
            .decorations(false)
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .background_color(tauri::window::Color(0, 0, 0, 255))
            .initialization_script(&init);
        let builder = match browser_args(&app) {
            Some(args) => builder.additional_browser_args(&args),
            None => builder,
        };
        let w = builder.build()?;
        w.set_position(*m.position())?;
        w.set_size(*m.size())?;
        w.show()?;
        labels.push(label);
    }
    let _ = ctl.set_focus();
    let secs = seconds.unwrap_or(4).clamp(1, 30);
    let app2 = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(secs));
        for l in labels {
            if let Some(w) = app2.get_webview_window(&l) {
                let _ = w.destroy();
            }
        }
    });
    Ok(())
}


/// Show an output window (once) and make it fullscreen on its assigned monitor, keeping keyboard
/// focus on the control window.
pub fn reveal(app: &AppHandle, role: &str) {
    let Some(w) = app.get_webview_window(role) else { return };
    if w.is_visible().unwrap_or(true) {
        return;
    }
    let _ = w.show();
    let _ = w.set_fullscreen(true);
    if let Ok(ctl) = control(app) {
        let _ = ctl.set_focus();
    }
}

/// Bounded display check while an output is armed. If the assigned screen disappears the output is
/// closed (never rerouted onto the control display), pending transitions are cancelled, foreground
/// media is paused and the operator is warned (EXT06, FR29).
pub fn spawn_display_watch(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(2000));
        let coord = app.state::<Coordinator>();
        let assigned: Vec<(String, String)> = match coord.state.lock() {
            Ok(st) => [st.audience.as_ref(), st.confidence.as_ref()]
                .into_iter()
                .flatten()
                .map(|o| (o.role.clone(), o.monitor.clone()))
                .collect(),
            Err(_) => continue,
        };
        if assigned.is_empty() {
            continue;
        }
        let Ok(ctl) = control(&app) else { continue };
        let Ok(monitors) = ctl.available_monitors() else { continue };
        let keys: Vec<String> = monitors.iter().map(monitor_key).collect();
        for (role, key) in assigned {
            if keys.contains(&key) {
                continue;
            }
            if let Some(w) = app.get_webview_window(&role) {
                let _ = w.destroy();
            }
            if let Ok(mut st) = coord.state.lock() {
                if role == "audience" {
                    st.audience = None;
                    st.transition = None;
                    if st.media.state == "playing" {
                        st.media.state = "paused".into();
                        st.media.nonce += 1;
                    }
                    // Reconnection resumes from black until the operator confirms the new route.
                    st.mode = OutputMode::Black;
                    st.revision += 1;
                } else {
                    st.confidence = None;
                }
                broadcast(&app, &st);
            }
            let _ = app.emit("output:lost", serde_json::json!({ "role": role, "monitor": key }));
        }
    });
}
