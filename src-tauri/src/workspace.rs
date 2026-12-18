//! Workspace location and first-run configuration.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};

use crate::AppState;
use crate::db::Workspace;
use crate::error::{AppError, AppResult};

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct LocalConfig {
    workspace_path: Option<String>,
}

fn config_path(app: &AppHandle) -> AppResult<PathBuf> {
    let dir = app.path().app_config_dir()?;
    std::fs::create_dir_all(&dir)?;
    Ok(dir.join("config.json"))
}

fn read_config(app: &AppHandle) -> LocalConfig {
    config_path(app)
        .ok()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn write_config(app: &AppHandle, cfg: &LocalConfig) -> AppResult<()> {
    std::fs::write(config_path(app)?, serde_json::to_vec_pretty(cfg)?)?;
    Ok(())
}

pub fn default_workspace_path(app: &AppHandle) -> AppResult<PathBuf> {
    Ok(app.path().document_dir().or_else(|_| app.path().app_data_dir())?.join("Altar Studio"))
}

/// Open the configured workspace at startup (or the default location).
pub fn open_initial(app: &AppHandle) -> AppResult<()> {
    let cfg = read_config(app);
    let path = match cfg.workspace_path {
        Some(p) => PathBuf::from(p),
        None => default_workspace_path(app)?,
    };
    open_at(app, &path)
}

fn open_at(app: &AppHandle, path: &Path) -> AppResult<()> {
    let ws = Workspace::open(path)?;
    // Allow the asset protocol to serve this workspace's media files.
    let _ = app.asset_protocol_scope().allow_directory(path.join("assets"), true);
    let state = app.state::<AppState>();
    *state.workspace.write().map_err(|_| AppError::invalid("lock poisoned"))? = Some(Arc::new(ws));
    crate::media_host::attach_all(app);
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub path: String,
    pub default_path: String,
    pub first_run: bool,
    pub version: String,
}

#[tauri::command]
pub fn workspace_info(app: AppHandle, state: State<AppState>) -> AppResult<WorkspaceInfo> {
    let ws = state.workspace()?;
    let first_run = ws.get_setting("firstRunComplete")?.and_then(|v| v.as_bool()) != Some(true);
    Ok(WorkspaceInfo {
        path: ws.root.to_string_lossy().into_owned(),
        default_path: default_workspace_path(&app)?.to_string_lossy().into_owned(),
        first_run,
        version: app.package_info().version.to_string(),
    })
}

#[tauri::command]
pub fn workspace_open(app: AppHandle, path: String) -> AppResult<()> {
    let p = PathBuf::from(&path);
    if !p.is_absolute() {
        return Err(AppError::invalid("Workspace path must be absolute"));
    }
    open_at(&app, &p)?;
    write_config(&app, &LocalConfig { workspace_path: Some(path) })?;
    Ok(())
}

#[tauri::command]
pub fn workspace_reveal(app: AppHandle, state: State<AppState>) -> AppResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let ws = state.workspace()?;
    app.opener()
        .open_path(ws.root.to_string_lossy(), None::<&str>)
        .map_err(|e| AppError::invalid(e.to_string()))
}
