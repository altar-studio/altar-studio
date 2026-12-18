//! Which graphics card WebView2 uses on Windows computers with two (a laptop's built-in graphics and
//! a dedicated card).
//!
//! Windows gives WebView2 the built-in graphics by default. The default here is the dedicated card
//! while the computer is plugged in; Settings → Displays changes it. WebView2 takes the choice as a
//! browser argument when its first window opens, so it is made once, at launch, and a change of
//! setting or power applies from the next launch. It belongs to the computer, not the workspace.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};

use crate::error::AppResult;

/// Chromium's switch for picking the dedicated card. Does nothing with a single card.
const DEDICATED_ARG: &str = "--force_high_performance_gpu";

#[derive(Serialize, Deserialize, Clone, Copy, Default, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum GraphicsMode {
    /// The dedicated card while plugged in, otherwise Windows' choice.
    #[default]
    Auto,
    Dedicated,
    /// Whatever Windows picks, normally the built-in graphics.
    System,
}

impl GraphicsMode {
    fn wants_dedicated(self, plugged_in: bool) -> bool {
        match self {
            GraphicsMode::Auto => plugged_in,
            GraphicsMode::Dedicated => true,
            GraphicsMode::System => false,
        }
    }
}

#[derive(Serialize, Deserialize, Default)]
struct GraphicsConfig {
    mode: GraphicsMode,
}

fn read_mode(file: &Path) -> GraphicsMode {
    std::fs::read(file)
        .ok()
        .and_then(|b| serde_json::from_slice::<GraphicsConfig>(&b).ok())
        .unwrap_or_default()
        .mode
}

/// What this launch is using.
pub struct GraphicsState {
    dedicated: bool,
}

/// Choose the card and pass it to every window in the config. Output windows copy the control
/// window's arguments, and WebView2 needs them identical everywhere. Call before building the app.
pub fn configure<R: Runtime>(context: &mut tauri::Context<R>) -> GraphicsState {
    // No AppHandle exists yet; this is the folder app_config_dir() returns on Windows.
    let mode = std::env::var_os("APPDATA")
        .map(|dir| read_mode(&PathBuf::from(dir).join(&context.config().identifier).join("graphics.json")))
        .unwrap_or_default();
    let dedicated = cfg!(windows) && mode.wants_dedicated(plugged_in());
    if dedicated {
        for window in &mut context.config_mut().app.windows {
            let args = window.additional_browser_args.get_or_insert_default();
            args.push(' ');
            args.push_str(DEDICATED_ARG);
        }
    }
    GraphicsState { dedicated }
}

/// True on mains power, and on computers without a battery.
#[cfg(windows)]
fn plugged_in() -> bool {
    /// SYSTEM_POWER_STATUS
    #[repr(C)]
    #[derive(Default)]
    struct PowerStatus {
        ac_line: u8,
        battery_flag: u8,
        battery_percent: u8,
        system_flag: u8,
        battery_seconds: u32,
        battery_full_seconds: u32,
    }
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetSystemPowerStatus(status: *mut PowerStatus) -> i32;
    }
    let mut status = PowerStatus::default();
    // 0 is battery, 1 is mains, 255 is unknown.
    let ok = unsafe { GetSystemPowerStatus(&mut status) } != 0;
    !ok || status.ac_line != 0
}

#[cfg(not(windows))]
fn plugged_in() -> bool {
    true
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphicsInfo {
    mode: GraphicsMode,
    /// The dedicated card was asked for at this launch.
    dedicated: bool,
    /// The next launch would choose differently from this one.
    restart_needed: bool,
}

#[tauri::command]
pub fn graphics_get(app: AppHandle, state: State<GraphicsState>) -> AppResult<GraphicsInfo> {
    let mode = read_mode(&app.path().app_config_dir()?.join("graphics.json"));
    Ok(GraphicsInfo { mode, dedicated: state.dedicated, restart_needed: mode.wants_dedicated(plugged_in()) != state.dedicated })
}

#[tauri::command]
pub fn graphics_set(app: AppHandle, mode: GraphicsMode) -> AppResult<()> {
    let dir = app.path().app_config_dir()?;
    std::fs::create_dir_all(&dir)?;
    std::fs::write(dir.join("graphics.json"), serde_json::to_vec_pretty(&GraphicsConfig { mode })?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{GraphicsConfig, GraphicsMode, read_mode};

    #[test]
    fn auto_follows_power() {
        assert!(GraphicsMode::Auto.wants_dedicated(true));
        assert!(!GraphicsMode::Auto.wants_dedicated(false));
        assert!(GraphicsMode::Dedicated.wants_dedicated(false));
        assert!(!GraphicsMode::System.wants_dedicated(true));
    }

    #[test]
    fn missing_or_damaged_settings_mean_auto() {
        assert_eq!(read_mode(std::path::Path::new("no-such-file.json")), GraphicsMode::Auto);
        assert!(serde_json::from_str::<GraphicsConfig>("{\"mode\":\"fastest\"}").is_err());
        assert_eq!(serde_json::from_str::<GraphicsConfig>("{\"mode\":\"dedicated\"}").unwrap().mode, GraphicsMode::Dedicated);
    }
}
