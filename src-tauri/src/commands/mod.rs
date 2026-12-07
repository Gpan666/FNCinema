//! Tauri commands：React 界面与 Rust 后端的唯一边界。
//! 所有敏感操作（token、secret、进程）只留在 Rust 侧，前端不接触。

use crate::config::HistoryItem;
use crate::fapi::fn_connect;
use crate::fapi::{AccessCodeError, FnClient, Subtitle};
use crate::mpv::PlayStatus;
use crate::state::AppState;
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State, Window};

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub running: bool,
    pub port: u16,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginParams {
    pub base_url: String,
    pub username: String,
    pub password: String,
    #[serde(default)]
    pub access_code: String,
}

/// 统一登录入口：自动识别 FN ID（OAuth）与常规账号密码。
/// 返回用户信息；token 存入 keyring + 会话状态。
#[tauri::command]
pub async fn login(
    params: LoginParams,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    if fn_connect::is_fn_id(&params.base_url) {
        return Err("FN ID 请使用 fn_id_login 命令完成 OAuth 登录".to_string());
    }

    // 1. 访问码验证（若有）
    let (base, _cookie) = state
        .access_code
        .establish(&params.base_url, &params.access_code)
        .await
        .map_err(|e| match e {
            AccessCodeError::Rejected(m) => format!("访问码错误: {}", m),
            AccessCodeError::Network(m) => format!("连接失败: {}", m),
        })?;

    // 2. 用带 Cookie 的客户端登录（FnClient 从 grants 读取）
    let cookie = state.grants.get(&base);
    let client = FnClient::with_cookie(if cookie.is_empty() { None } else { Some(cookie) });
    let token = client.login(&base, &params.username, &params.password).await?;

    let info: serde_json::Value = client
        .get_json(&base, "/v/api/v1/user/info", &token)
        .await?
        .data
        .unwrap_or(serde_json::Value::Null);

    // 3. 持久化（token 进 keyring）
    state.config.save_session(&params.username, &base, &token, Some(&params.access_code))?;
    state.set_session(base, token);

    // 4. 通知前端打开主界面
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.eval("window.dispatchEvent(new CustomEvent('fntv-logged-in'))");
    }
    Ok(info)
}

/// 自动登录：从配置恢复 token，验证有效性后恢复会话。
#[tauri::command]
pub async fn auto_login(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    let cfg = state.config.read();
    let (Some(domain), Some(account)) = (cfg.domain.clone(), cfg.account.clone()) else {
        return Ok(false);
    };
    let Some(token) = state.config.get_token() else {
        return Ok(false);
    };
    let result: Result<crate::fapi::ApiResponse<serde_json::Value>, String> = state
        .fapi
        .get_json(&domain, "/v/api/v1/user/info", &token)
        .await;
    match result {
        Ok(resp) if resp.success => {
            state.set_session(domain, token);
            tracing::info!("自动登录成功: {}", account);
            Ok(true)
        }
        _ => {
            tracing::warn!("已保存的 token 无效，需要重新登录");
            Ok(false)
        }
    }
}

/// 构造 FN ID OAuth 登录 URL，前端据此打开登录窗口
#[tauri::command]
pub fn fn_id_login_url(fn_id: String) -> Result<String, String> {
    if !fn_connect::is_fn_id(&fn_id) {
        return Err("FN ID 格式不正确".to_string());
    }
    Ok(fn_connect::build_fn_connect_url(&fn_id))
}

/// 从 OAuth 回调 URL 提取授权码（前端 Webview 导航事件调用）
#[tauri::command]
pub fn fn_id_extract_code(url: String) -> Option<String> {
    fn_connect::extract_code_from_url(&url)
}

/// OAuth 授权码换取 token 并完成登录
#[tauri::command]
pub async fn fn_id_exchange_code(
    code: String,
    base_url: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let base = fn_connect::apply_verified_origin(&base_url, &base_url);
    let token = state.fapi.auth(&base, &code).await?;
    let info: serde_json::Value = state
        .fapi
        .get_json(&base, "/v/api/v1/user/info", &token)
        .await?
        .data
        .unwrap_or(serde_json::Value::Null);
    state.config.save_session("fn-connect", &base, &token, None)?;
    state.set_session(base, token);
    Ok(info)
}

#[tauri::command]
pub fn get_saved_config(state: State<'_, Arc<AppState>>) -> serde_json::Value {
    let cfg = state.config.read();
    serde_json::json!({
        "account": cfg.account,
        "domain": cfg.domain,
        "accessCode": cfg.access_code,
        "useHttps": cfg.use_https,
        "history": cfg.history,
    })
}

#[tauri::command]
pub fn save_config(
    account: String,
    domain: String,
    token: String,
    access_code: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    state.config.save_session(&account, &domain, &token, access_code.as_deref())
}

#[tauri::command]
pub fn clear_history(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.config.clear_history()
}

#[tauri::command]
pub fn delete_history_item(
    domain: String,
    account: String,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    state.config.delete_history(&domain, &account)
}

#[tauri::command]
pub fn add_history_item(
    domain: String,
    account: String,
    access_code: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    state.config.add_history(HistoryItem {
        domain,
        account,
        access_code,
        use_https: None,
    })
}

#[tauri::command]
pub async fn get_sys_config(
    base_url: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let token = state.session().map(|(_, t)| t).ok_or_else(|| "尚未登录".to_string())?;
    let resp = state.fapi.get_json(&base_url, "/v/api/v1/sys/config", &token).await?;
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

#[tauri::command]
pub async fn get_user_info(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp = state.fapi.get_json(&base, "/v/api/v1/user/info", &token).await?;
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
    state
        .fapi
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
    let body = serde_json::json!({ "item_guid": item_guid });
    let resp = state.fapi.post_json(&base, "/v/api/v1/play/info", &token, &body).await?;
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
    let account = state
        .config
        .read()
        .account
        .unwrap_or_else(|| "fntv-tauri".to_string());

    let session = state
        .proxy
        .register_session(&base, &token, &account, &item_guids, true, false)
        .await?;
    let urls: Vec<String> = item_guids
        .iter()
        .map(|guid| state.proxy.playback_url(guid, &session, 0))
        .collect();

    let headers = format!("X-FNTV-Proxy-Secret: {}", state.proxy.secret());
    let resource_dir = app
        .path()
        .resource_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    state.mpv
        .play(
            &app,
            urls,
            item_guids,
            start_index,
            &headers,
            &resource_dir,
            Vec::new(),
            0,
        )
        .await
}

#[tauri::command]
pub fn stop_playback(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.mpv.stop();
    Ok(())
}

#[tauri::command]
pub fn get_playback_status(state: State<'_, Arc<AppState>>) -> serde_json::Value {
    serde_json::json!({
        "playing": state.mpv.is_playing(),
        "status": state.mpv.last_status(),
    })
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
    let body = serde_json::json!({
        "item_guid": status.item_guid,
        "ts": status.ts,
        "duration": status.duration,
    });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .post_json(&base, "/v/api/v1/play/record", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 字幕：列出外置字幕并下载到本地，供 MPV 加载
#[tauri::command]
pub async fn list_subtitles(
    item_guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<Subtitle>, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    state.subtitles.list(&state.fapi, &base, &token, &item_guid).await
}

#[tauri::command]
pub async fn download_subtitles(
    subs: Vec<Subtitle>,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<String>, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    state.subtitles.cleanup_if_needed();
    Ok(state.subtitles.download(&state.fapi, &base, &token, &subs).await)
}

/// 智能跳过：读取片头片尾时间点
#[tauri::command]
pub async fn get_skip_info(
    item_guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<(i64, i64), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    state.fapi.get_skip_info(&base, &token, &item_guid).await
}

#[tauri::command]
pub async fn set_skip_info(
    parent_guid: String,
    skip_start: i64,
    skip_end: i64,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    state.fapi.set_skip_info(&base, &token, &parent_guid, skip_start, skip_end).await
}

#[tauri::command]
pub async fn get_proxy_status(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<ProxyStatus, String> {
    // 先克隆 Arc，避免 State guard 跨越 await 导致 future 非 Send
    let state = state.inner().clone();
    let restarted = state.proxy.restart_if_dead(&app).await.ok().unwrap_or(false);
    if restarted {
        tracing::info!("代理已自动重启");
    }
    Ok(ProxyStatus {
        running: state.proxy.is_healthy().await,
        port: 22345,
    })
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

/// 退出模式：direct / minimize / ask（对齐原 getExitMode）
#[tauri::command]
pub fn set_exit_mode(mode: String, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let mut cfg = state.config.read();
    cfg.exit_mode = Some(mode);
    state.config.write(&cfg)
}

#[tauri::command]
pub fn get_exit_mode(state: State<'_, Arc<AppState>>) -> String {
    state.config.read().exit_mode.unwrap_or_else(|| "direct".to_string())
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayMovieRequest {
    pub id: String,
    #[serde(default)]
    pub source_index: usize,
}

/// 从官方 Web UI 的播放按钮接管：构造播放列表 → 注册代理会话 → 拉起 MPV。
/// 对齐原 Electron 版 handlers/plugins/media.ts 的 startPlayback。
#[tauri::command]
pub async fn play_movie(
    id: String,
    source_index: usize,
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let request = PlayMovieRequest { id, source_index };
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();

    let resp: crate::fapi::ApiResponse<serde_json::Value> = client
        .post_json(
            &base,
            "/v/api/v1/play/info",
            &token,
            &serde_json::json!({ "item_guid": request.id }),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    let info = resp.data.ok_or_else(|| "播放信息为空".to_string())?;
    let item_guid = info["guid"].as_str().unwrap_or(&request.id).to_string();
    let kind = info["type"].as_str().unwrap_or("");
    let parent_guid = info["parent_guid"].as_str().unwrap_or("");

    let mut guids: Vec<String> = Vec::new();
    if kind == "Episode" && !parent_guid.is_empty() {
        let path = format!("/v/api/v1/episode/list/{}", parent_guid);
        if let Ok(list_resp) = client.get_json::<serde_json::Value>(&base, &path, &token).await {
            if let Some(data) = list_resp.data {
                let list = data
                    .as_array()
                    .cloned()
                    .or_else(|| data["list"].as_array().cloned())
                    .unwrap_or_default();
                for item in list {
                    if let Some(guid) = item["guid"].as_str() {
                        guids.push(guid.to_string());
                    }
                }
            }
        }
    } else if kind == "Video" && !parent_guid.is_empty() {
        if let Ok(list) = client
            .list_items(&base, &token, parent_guid, "sort_title", "ASC")
            .await
        {
            let items = list
                .as_array()
                .cloned()
                .or_else(|| list["list"].as_array().cloned())
                .unwrap_or_default();
            for item in items {
                if let Some(guid) = item["guid"].as_str() {
                    guids.push(guid.to_string());
                }
            }
        }
    }

    if guids.is_empty() {
        guids.push(item_guid.clone());
    }
    let start_index = guids
        .iter()
        .position(|g| g == &item_guid)
        .unwrap_or(0);

    let account = state
        .config
        .read()
        .account
        .unwrap_or_else(|| "fntv-tauri".to_string());
    let session = state
        .proxy
        .register_session(&base, &token, &account, &guids, true, false)
        .await?;
    let urls: Vec<String> = guids
        .iter()
        .enumerate()
        .map(|(index, guid)| {
            let source = if index == start_index { request.source_index as u32 } else { 0 };
            state.proxy.playback_url(guid, &session, source)
        })
        .collect();

    let headers = format!("X-FNTV-Proxy-Secret: {}", state.proxy.secret());
    tracing::info!("播放 URL: {}", urls.get(start_index).cloned().unwrap_or_default());
    let resource_dir = app
        .path()
        .resource_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    // 外置字幕：下载后交给 MPV 加载
    state.subtitles.cleanup_if_needed();
    let sub_files = match state.subtitles.list(&client, &base, &token, &item_guid).await {
        Ok(subs) if !subs.is_empty() => state.subtitles.download(&client, &base, &token, &subs).await,
        _ => Vec::new(),
    };

    // 起始位置：续播进度（智能跳过片头由 MPV 的 smart_skip 插件负责）。
    // 进度越界（超过时长）时从头播放，避免 MPV 立即 EOF。
    let duration = info["item"]["duration"].as_u64().unwrap_or(0);
    let resume_ts = info["ts"].as_u64().unwrap_or(0);
    let mut start_seconds = resume_ts;
    if duration == 0 || start_seconds + 30 >= duration {
        start_seconds = 0;
    }
    tracing::info!(
        "播放会话: session={} items={} start_index={} start_seconds={} duration={} resource_dir={} url={}",
        &session[..session.len().min(8)],
        guids.len(),
        start_index,
        start_seconds,
        duration,
        resource_dir,
        urls.get(start_index).cloned().unwrap_or_default()
    );

    state
        .mpv
        .play(
            &app,
            urls,
            guids,
            start_index,
            &headers,
            &resource_dir,
            sub_files,
            start_seconds,
        )
        .await
}

/// 登录成功后打开官方 Web UI 窗口，并注入登录态 Cookie、播放接管与标题栏。
#[tauri::command]
pub fn open_web_ui(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let (base, _token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let url = format!("{}/v", base.trim_end_matches('/'));
    let parsed = url::Url::parse(&url).map_err(|e| format!("服务器地址无效: {}", e))?;

    let window = app
        .get_webview_window("webui")
        .ok_or_else(|| "Web UI 窗口未就绪".to_string())?;
    let _ = window.show();
    let _ = window.set_focus();

    // 优先用页面内跳转（绕开 Tauri 对外部 URL 的导航限制），失败再退回原生导航
    let js = format!(
        "window.location.href = {};",
        serde_json::to_string(url.as_str()).unwrap_or_else(|_| format!("\"{}\"", url))
    );
    if window.eval(&js).is_err() {
        let _ = window.navigate(parsed.clone());
    }
    tracing::info!("打开 Web UI: {}", url);

    // 兜底：4 秒后仍未跳到服务器页就把登录窗口显示回来，避免只剩白屏
    let host = parsed.host_str().unwrap_or_default().to_string();
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_secs(4)).await;
        let Some(webui) = app_handle.get_webview_window("webui") else {
            return;
        };
        let loaded = webui
            .url()
            .map(|u| u.host_str() == Some(host.as_str()))
            .unwrap_or(false);
        if !loaded {
            tracing::warn!("Web UI 未加载成功，回退显示登录窗口");
            if let Some(main) = app_handle.get_webview_window("main") {
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
    });

    if let Some(main) = app.get_webview_window("main") {
        let _ = main.hide();
    }
    Ok(())
}

/// 供注入脚本读取当前会话信息（token + 服务器地址）。
#[tauri::command]
pub fn get_webui_context(state: State<'_, Arc<AppState>>) -> serde_json::Value {
    match state.session() {
        Some((base, token)) => serde_json::json!({ "domain": base, "token": token }),
        None => serde_json::json!({ "domain": "", "token": "" }),
    }
}

/// 退出登录：清除凭据并回到登录页。
#[tauri::command]
pub fn logout(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.config.clear_session()?;
    *state.token.lock().unwrap() = None;
    *state.base_url.lock().unwrap() = None;

    if let Some(webui) = app.get_webview_window("webui") {
        let _ = webui.hide();
    }
    if let Some(main) = app.get_webview_window("main") {
        if let Ok(base) = main.url() {
            if let Ok(target) = base.join("index.html") {
                let _ = main.navigate(target);
            }
        }
        let _ = main.show();
        let _ = main.set_focus();
    }
    Ok(())
}
