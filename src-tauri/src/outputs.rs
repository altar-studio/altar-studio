//! Output windows and display assignment (EXT01–EXT06, FR23, FR24, FR29).

use std::time::Duration;

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, PhysicalPosition, PhysicalSize, Position, Size,
    State, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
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
    /// Pixel resolution as reported by the runtime (for labels only).
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub scale_factor: f64,
    pub is_primary: bool,
    pub is_control: bool,
    /// Where the display sits in the desktop arrangement, in the coordinate space the OS uses to
    /// place windows. Displays tile here without overlapping; draw layout maps from this.
    pub bounds: DesktopRect,
}

/// The coordinate space an OS uses for one desktop spanning several displays.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DesktopSpace {
    /// macOS: one global space measured in points. The runtime reports each monitor's origin and
    /// size multiplied by that monitor's own scale factor, so on a Retina laptop next to a 1x
    /// external screen those "physical" rectangles overlap and must be divided back to points.
    Logical,
    /// Windows and X11: one virtual screen measured in physical pixels, reported as-is.
    Physical,
}

const DESKTOP_SPACE: DesktopSpace = if cfg!(target_os = "macos") { DesktopSpace::Logical } else { DesktopSpace::Physical };

#[derive(Serialize, Clone, Copy, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DesktopRect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// A monitor's rectangle in the desktop space, from the runtime's per-monitor physical values.
fn desktop_rect(pos: PhysicalPosition<i32>, size: PhysicalSize<u32>, scale_factor: f64, space: DesktopSpace) -> DesktopRect {
    let s = match space {
        DesktopSpace::Physical => 1.0,
        DesktopSpace::Logical if scale_factor.is_finite() && scale_factor > 0.0 => scale_factor,
        DesktopSpace::Logical => 1.0,
    };
    DesktopRect {
        x: f64::from(pos.x) / s,
        y: f64::from(pos.y) / s,
        width: f64::from(size.width) / s,
        height: f64::from(size.height) / s,
    }
}

/// Window position and size that cover `rect`, in the unit the OS places windows with. A physical
/// value would be divided by the scale factor of whichever screen the window is on *now* (macOS),
/// which sends it to the wrong display; a logical one would be multiplied by it (Windows).
fn window_placement(rect: DesktopRect, space: DesktopSpace) -> (Position, Size) {
    match space {
        DesktopSpace::Logical => (
            LogicalPosition::new(rect.x, rect.y).into(),
            LogicalSize::new(rect.width, rect.height).into(),
        ),
        DesktopSpace::Physical => (
            PhysicalPosition::new(rect.x.round() as i32, rect.y.round() as i32).into(),
            PhysicalSize::new(rect.width.round() as u32, rect.height.round() as u32).into(),
        ),
    }
}

fn monitor_bounds(m: &Monitor) -> DesktopRect {
    desktop_rect(*m.position(), *m.size(), m.scale_factor(), DESKTOP_SPACE)
}

/// Move and size a (hidden) window so it exactly covers monitor `m`.
fn place_on_monitor(window: &WebviewWindow, m: &Monitor) -> AppResult<()> {
    let (pos, size) = window_placement(monitor_bounds(m), DESKTOP_SPACE);
    window.set_position(pos)?;
    window.set_size(size)?;
    Ok(())
}

/// A screen as the OS names it in its own settings, e.g. "Built-in Retina Display" or "HP 524sf".
#[cfg_attr(not(target_os = "macos"), allow(dead_code))] // only read from AppKit
#[derive(Clone, Debug, PartialEq)]
struct NamedScreen {
    name: String,
    rect: DesktopRect,
}

/// Cocoa screen frames have their origin at the bottom-left of the primary display with y going
/// up; desktop rectangles (like CoreGraphics) start at its top-left with y going down.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))] // only read from AppKit
fn cocoa_frame_to_desktop(x: f64, y: f64, width: f64, height: f64, primary_height: f64) -> DesktopRect {
    DesktopRect { x, y: primary_height - (y + height), width, height }
}

/// For each monitor, the name of the OS screen covering the same desktop rectangle, if any.
fn match_screen_names(monitors: &[DesktopRect], screens: &[NamedScreen]) -> Vec<Option<String>> {
    let same = |a: &DesktopRect, b: &DesktopRect| {
        (a.x - b.x).abs() < 0.5 && (a.y - b.y).abs() < 0.5 && (a.width - b.width).abs() < 0.5 && (a.height - b.height).abs() < 0.5
    };
    monitors
        .iter()
        .map(|m| {
            screens
                .iter()
                .find(|s| same(&s.rect, m) && !s.name.trim().is_empty())
                .map(|s| s.name.trim().to_string())
        })
        .collect()
}

/// The OS's names for the connected screens. On macOS the runtime only offers "Monitor #<model
/// number>", so read NSScreen.localizedName (AppKit requires the main thread).
#[cfg(target_os = "macos")]
fn os_screens(app: &AppHandle) -> Vec<NamedScreen> {
    use objc2::MainThreadMarker;
    use objc2_app_kit::NSScreen;

    fn read(mtm: MainThreadMarker) -> Vec<NamedScreen> {
        let screens = NSScreen::screens(mtm);
        // The first screen holds the menu bar and is the origin of both coordinate systems.
        let Some(primary_height) = screens.iter().next().map(|s| s.frame().size.height) else {
            return Vec::new();
        };
        screens
            .iter()
            .map(|s| {
                let f = s.frame();
                NamedScreen {
                    name: s.localizedName().to_string(),
                    rect: cocoa_frame_to_desktop(f.origin.x, f.origin.y, f.size.width, f.size.height, primary_height),
                }
            })
            .collect()
    }

    if let Some(mtm) = MainThreadMarker::new() {
        return read(mtm);
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let dispatched = app.run_on_main_thread(move || {
        if let Some(mtm) = MainThreadMarker::new() {
            let _ = tx.send(read(mtm));
        }
    });
    if dispatched.is_err() {
        return Vec::new();
    }
    rx.recv_timeout(Duration::from_secs(2)).unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
fn os_screens(_app: &AppHandle) -> Vec<NamedScreen> {
    Vec::new()
}

/// Display names for `monitors`: the OS's own name where known, else the runtime's.
fn monitor_names(app: &AppHandle, monitors: &[Monitor]) -> Vec<String> {
    let rects: Vec<DesktopRect> = monitors.iter().map(monitor_bounds).collect();
    let screens = os_screens(app);
    match_screen_names(&rects, &screens)
        .into_iter()
        .zip(monitors)
        .map(|(named, m)| named.or_else(|| m.name().cloned()).unwrap_or_default())
        .collect()
}

/// Identifies a monitor in saved settings. Built from the runtime's name (not the friendlier OS
/// name) so existing display assignments keep matching.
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
    let names = monitor_names(app, &monitors);
    Ok(monitors
        .iter()
        .zip(names)
        .enumerate()
        .map(|(i, (m, name))| {
            let key = monitor_key(m);
            MonitorInfo {
                index: i,
                name: if name.is_empty() { format!("Display {}", i + 1) } else { name },
                width: m.size().width,
                height: m.size().height,
                x: m.position().x,
                y: m.position().y,
                scale_factor: m.scale_factor(),
                is_primary: primary.as_deref() == Some(key.as_str()),
                is_control: current.as_deref() == Some(key.as_str()),
                bounds: monitor_bounds(m),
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
/// black background and placed over the monitor in the OS's desktop coordinates; `reveal` shows it
/// and makes it fullscreen there.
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
    crate::media_host::attach(&window);
    // Cameras in the scene must never trigger a permission prompt on the projector.
    crate::permissions::grant_camera(&window);
    // Cover the target display before the window is shown: fullscreen (in `reveal`) applies to
    // whichever display the window is on at that moment.
    place_on_monitor(&window, &monitor)?;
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
        monitor_name: monitor_names(&app, std::slice::from_ref(&monitor)).pop().unwrap_or_default(),
        ack_revision: 0,
        ack_at: 0,
    };
    let mut st = coord.state.lock().map_err(|_| AppError::invalid("lock poisoned"))?;
    if role == "audience" {
        st.audience = Some(info);
    } else {
        st.confidence = Some(info);
    }
    broadcast(&app, &mut st);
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
    broadcast(&app, &mut st);
    Ok(())
}

/// Show a numbered test pattern on every display for a few seconds.
#[tauri::command]
pub async fn output_identify(app: AppHandle, seconds: Option<u64>) -> AppResult<()> {
    let ctl = control(&app)?;
    let monitors = ctl.available_monitors()?;
    let mut labels = Vec::new();
    let names = monitor_names(&app, &monitors);
    for (i, (m, name)) in monitors.iter().zip(names).enumerate() {
        let label = format!("identify-{i}");
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.destroy();
        }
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
        place_on_monitor(&w, m)?;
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
                broadcast(&app, &mut st);
            }
            let _ = app.emit("output:lost", serde_json::json!({ "role": role, "monitor": key }));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rect(x: f64, y: f64, width: f64, height: f64) -> DesktopRect {
        DesktopRect { x, y, width, height }
    }

    fn overlaps(a: DesktopRect, b: DesktopRect) -> bool {
        a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    }

    /// What the runtime reports on macOS for a 1512×982 pt Retina laptop (2x) with a 1920×1080 1x
    /// display arranged to its right: origins and sizes multiplied by each display's own scale.
    fn mac_laptop() -> (PhysicalPosition<i32>, PhysicalSize<u32>, f64) {
        (PhysicalPosition::new(0, 0), PhysicalSize::new(3024, 1964), 2.0)
    }
    fn mac_external() -> (PhysicalPosition<i32>, PhysicalSize<u32>, f64) {
        (PhysicalPosition::new(1512, 0), PhysicalSize::new(1920, 1080), 1.0)
    }

    #[test]
    fn mac_reported_rectangles_overlap_without_conversion() {
        // The bug: read as physical pixels, the external display sits inside the laptop.
        let (lp, ls, _) = mac_laptop();
        let (ep, es, _) = mac_external();
        let laptop = desktop_rect(lp, ls, 2.0, DesktopSpace::Physical);
        let external = desktop_rect(ep, es, 1.0, DesktopSpace::Physical);
        assert!(overlaps(laptop, external));
    }

    #[test]
    fn mac_displays_tile_side_by_side_in_points() {
        let (lp, ls, lsf) = mac_laptop();
        let (ep, es, esf) = mac_external();
        let laptop = desktop_rect(lp, ls, lsf, DesktopSpace::Logical);
        let external = desktop_rect(ep, es, esf, DesktopSpace::Logical);
        assert_eq!(laptop, rect(0.0, 0.0, 1512.0, 982.0));
        assert_eq!(external, rect(1512.0, 0.0, 1920.0, 1080.0));
        assert!(!overlaps(laptop, external));
        assert_eq!(laptop.x + laptop.width, external.x);
    }

    #[test]
    fn mac_retina_display_left_of_and_above_the_main_one() {
        // A 2x display at (-1512, -982) pt is reported at (-3024, -1964).
        let r = desktop_rect(PhysicalPosition::new(-3024, -1964), PhysicalSize::new(3024, 1964), 2.0, DesktopSpace::Logical);
        assert_eq!(r, rect(-1512.0, -982.0, 1512.0, 982.0));
    }

    #[test]
    fn invalid_scale_factor_is_treated_as_one() {
        for sf in [0.0, -2.0, f64::NAN, f64::INFINITY] {
            let r = desktop_rect(PhysicalPosition::new(1920, 0), PhysicalSize::new(1280, 720), sf, DesktopSpace::Logical);
            assert_eq!(r, rect(1920.0, 0.0, 1280.0, 720.0));
        }
    }

    #[test]
    fn windows_physical_virtual_screen_is_unchanged() {
        // Windows reports true virtual-screen pixels: a 150% laptop and a 100% monitor to its
        // right already tile, so nothing may be divided by the scale factor.
        let laptop = desktop_rect(PhysicalPosition::new(0, 0), PhysicalSize::new(2880, 1800), 1.5, DesktopSpace::Physical);
        let external = desktop_rect(PhysicalPosition::new(2880, 0), PhysicalSize::new(1920, 1080), 1.0, DesktopSpace::Physical);
        assert_eq!(laptop, rect(0.0, 0.0, 2880.0, 1800.0));
        assert_eq!(external, rect(2880.0, 0.0, 1920.0, 1080.0));
        assert!(!overlaps(laptop, external));
        let left = desktop_rect(PhysicalPosition::new(-1920, -200), PhysicalSize::new(1920, 1080), 1.25, DesktopSpace::Physical);
        assert_eq!(left, rect(-1920.0, -200.0, 1920.0, 1080.0));
    }

    #[test]
    fn mac_windows_are_placed_in_points() {
        let (pos, size) = window_placement(rect(1512.0, 0.0, 1920.0, 1080.0), DesktopSpace::Logical);
        assert_eq!(pos, Position::Logical(LogicalPosition::new(1512.0, 0.0)));
        assert_eq!(size, Size::Logical(LogicalSize::new(1920.0, 1080.0)));
    }

    #[test]
    fn windows_windows_are_placed_in_pixels() {
        let (pos, size) = window_placement(rect(-1920.0, -200.0, 1920.0, 1080.0), DesktopSpace::Physical);
        assert_eq!(pos, Position::Physical(PhysicalPosition::new(-1920, -200)));
        assert_eq!(size, Size::Physical(PhysicalSize::new(1920, 1080)));
    }

    #[test]
    fn placement_round_trips_the_reported_monitor_on_each_platform() {
        let (ep, es, esf) = mac_external();
        let (pos, _) = window_placement(desktop_rect(ep, es, esf, DesktopSpace::Physical), DesktopSpace::Physical);
        assert_eq!(pos, Position::Physical(ep));
        let (lp, ls, lsf) = mac_laptop();
        let (_, size) = window_placement(desktop_rect(lp, ls, lsf, DesktopSpace::Logical), DesktopSpace::Logical);
        assert_eq!(size.to_physical::<u32>(lsf), ls);
    }

    fn named(name: &str, rect: DesktopRect) -> NamedScreen {
        NamedScreen { name: name.into(), rect }
    }

    #[test]
    fn cocoa_frames_flip_to_top_left_desktop_rects() {
        // NSScreen frames for the laptop and an HP display whose top is level with it: Cocoa puts
        // the taller external display's origin 98 pt below the primary's bottom edge.
        assert_eq!(cocoa_frame_to_desktop(0.0, 0.0, 1512.0, 982.0, 982.0), rect(0.0, 0.0, 1512.0, 982.0));
        assert_eq!(cocoa_frame_to_desktop(1512.0, -98.0, 1920.0, 1080.0, 982.0), rect(1512.0, 0.0, 1920.0, 1080.0));
        // A display above the primary one has a positive Cocoa y and a negative desktop y.
        assert_eq!(cocoa_frame_to_desktop(0.0, 982.0, 1920.0, 1080.0, 982.0), rect(0.0, -1080.0, 1920.0, 1080.0));
    }

    #[test]
    fn screen_names_follow_the_matching_rectangle_not_the_order() {
        let (lp, ls, lsf) = mac_laptop();
        let (ep, es, esf) = mac_external();
        let monitors = [desktop_rect(lp, ls, lsf, DesktopSpace::Logical), desktop_rect(ep, es, esf, DesktopSpace::Logical)];
        let screens = [
            named("HP 524sf", cocoa_frame_to_desktop(1512.0, -98.0, 1920.0, 1080.0, 982.0)),
            named("Built-in Retina Display", cocoa_frame_to_desktop(0.0, 0.0, 1512.0, 982.0, 982.0)),
        ];
        assert_eq!(
            match_screen_names(&monitors, &screens),
            vec![Some("Built-in Retina Display".to_string()), Some("HP 524sf".to_string())]
        );
    }

    #[test]
    fn unmatched_or_blank_screen_names_fall_back() {
        let monitors = [rect(0.0, 0.0, 1512.0, 982.0), rect(1512.0, 0.0, 1920.0, 1080.0)];
        let screens = [named("  ", rect(0.0, 0.0, 1512.0, 982.0)), named("Elsewhere", rect(-1920.0, 0.0, 1920.0, 1080.0))];
        assert_eq!(match_screen_names(&monitors, &screens), vec![None, None]);
        assert_eq!(match_screen_names(&monitors, &[]), vec![None, None]);
        let padded = [named(" HP 524sf\n", rect(1512.2, 0.0, 1920.0, 1080.0))];
        assert_eq!(match_screen_names(&monitors[1..], &padded), vec![Some("HP 524sf".to_string())]);
    }

    #[test]
    fn desktop_space_matches_the_platform() {
        let expected = if cfg!(target_os = "macos") { DesktopSpace::Logical } else { DesktopSpace::Physical };
        assert_eq!(DESKTOP_SPACE, expected);
    }
}
