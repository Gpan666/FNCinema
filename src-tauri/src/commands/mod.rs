//! Tauri commands：React 界面与 Rust 后端的唯一边界。
//! 所有敏感操作（token、secret、进程）只留在 Rust 侧，前端不接触。

use crate::fapi::FnClient;
use crate::mpv::PlayStatus;
use crate::state::AppState;
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, State, Window};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub running: bool,
    pub port: u16,
}

#[tauri::command]
pub async fn login(
    base_url: String,
    username: String,
    password: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let client = FnClient::new();
    let token = client.login(&base_url, &username, &password).await?;

    let info: serde_json::Value = client
        .get_json(&base_url, "/v/api/v1/user/info", &token)
        .await?
        .data
        .unwrap_or(serde_json::Value::Null);

    state.set_session(base_url, token);
    Ok(info)
}

#[tauri::command]
pub async fn get_sys_config(
    base_url: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let token = state
        .session()
        .map(|(_, t)| t)
        .ok_or_else(|| "尚未登录".to_string())?;
    let client = FnClient::new();
    let resp = client
        .get_json(&base_url, "/v/api/v1/sys/config", &token)
        .await?;
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub async fn get_user_info(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = FnClient::new();
    let resp = client
        .get_json(&base, "/v/api/v1/user/info", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub async fn list_items(
    parent_guid: String,
    sort_column: Option<String>,
    sort_type: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = FnClient::new();
    client
        .list_items(
            &base,
            &token,
            &parent_guid,
            sort_column.as_deref().unwrap_or("sort_title"),
            sort_type.as_deref().unwrap_or("ASC"),
        )
        .await
}

#[tauri::command]
pub async fn get_play_info(
    item_guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = FnClient::new();
    let body = serde_json::json!({ "item_guid": item_guid });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = client
        .post_json(&base, "/v/api/v1/play/info", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 播放：注册 Go 代理 session → 构造代理直链列表 → 拉起 MPV。
#[tauri::command]
pub async fn play(
    app: AppHandle,
    item_guids: Vec<String>,
    start_index: usize,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let account = "fntv-tauri".to_string();

    // 1. 向 Go 代理注册一次性播放会话（token/cookie 不进 MPV 命令行）
    let session = state
        .proxy
        .register_session(&base, &token, &account, &item_guids, true, false)
        .await?;

    // 2. 构造每项对应的本地代理直链
    let urls: Vec<String> = item_guids
        .iter()
        .map(|guid| state.proxy.playback_url(guid, &session, 0))
        .collect();

    // 3. HTTP 头由 Go 代理凭 session 注入；MPV 只需带 proxy secret 标识
    let headers = format!("X-FNTV-Proxy-Secret: {}", state.proxy.secret());
    let mpv_dir = app
        .path()
        .resource_dir()
        .map(|p| p.join("third_party").join("fntv-mpv").to_string_lossy().to_string())
        .unwrap_or_default();

    state
        .mpv
        .play(&app, urls, item_guids, start_index, &headers, &mpv_dir)
        .await
}

#[tauri::command]
pub fn stop_playback(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.mpv.stop();
    Ok(())
}

#[tauri::command]
pub fn get_playback_status(state: State<'_, Arc<AppState>>) -> bool {
    state.mpv.is_playing()
}

#[tauri::command]
pub async fn seek(seconds: f64, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.mpv.seek(seconds).await
}

/// 进度回传：前端收到 mpv-progress 事件后调用，由 Rust 写回飞牛服务器。
#[tauri::command]
pub async fn report_progress(
    status: PlayStatus,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = FnClient::new();
    let body = serde_json::json!({
        "item_guid": status.item_guid,
        "ts": status.ts,
        "duration": status.duration,
    });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = client
        .post_json(&base, "/v/api/v1/play/record", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

#[tauri::command]
pub async fn get_proxy_status(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> ProxyStatus {
    // 前端定时调用此命令探活：若代理异常退出则自动重启（最多 MAX_RESTART 次）。
    let restarted = state.proxy.restart_if_dead(&app).await.ok().unwrap_or(false);
    if restarted {
        tracing::info!("代理已自动重启");
    }
    ProxyStatus {
        running: state.proxy.is_healthy().await,
        port: 22345,
    }
}

#[tauri::command]
pub fn minimize_window(window: Window) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn maximize_window(window: Window) {
    let _ = if window.is_maximized().unwrap_or(false) {
        window.unmaximize()
    } else {
        window.maximize()
    };
}

#[tauri::command]
pub fn close_window(window: Window) {
    let _ = window.close();
}
