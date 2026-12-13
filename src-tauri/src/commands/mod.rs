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

/// 官方 Web UI 的详情页路由（对齐官方前端 OW 组件的类型 → 路径映射）
fn detail_path(item: &serde_json::Value) -> String {
    let guid = item["guid"].as_str().unwrap_or_default();
    match item["type"].as_str().unwrap_or_default() {
        "Episode" => format!("/v/tv/episode/{}", guid),
        "Movie" => format!("/v/movie/{}", guid),
        "TV" => format!("/v/tv/{}", guid),
        "Season" => format!("/v/tv/season/{}", guid),
        "Video" => format!("/v/other/{}", guid),
        _ => "/v".to_string(),
    }
}

fn watch_percent(ts: &serde_json::Value, duration: &serde_json::Value) -> f64 {
    let ts = ts.as_f64().unwrap_or(0.0);
    let duration = duration.as_f64().unwrap_or(0.0);
    if duration <= 0.0 {
        return 0.0;
    }
    ((ts / duration) * 100.0).round().clamp(0.0, 100.0)
}

fn non_empty_str(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
}

/// 图片字段可能是单个路径或路径数组，统一转为数组。
fn image_list(value: &serde_json::Value) -> Vec<String> {
    match value {
        serde_json::Value::String(path) if !path.is_empty() => vec![path.clone()],
        serde_json::Value::Array(items) => items
            .iter()
            .filter_map(|item| item.as_str())
            .filter(|path| !path.is_empty())
            .map(|path| path.to_string())
            .collect(),
        _ => Vec::new(),
    }
}

/// 某条目的播放记录（续播集与进度）。
///
/// 必须用 `play/info` 而不是 `play/list`：
///   · `play/list` 是「最近播放」台账，**每部剧只保留一条记录**，
///     会被其它客户端/误播覆盖，无法可靠判断"上次看到哪一集"；
///   · `play/info` 传 TV/季 guid 时，服务端会直接返回该剧上次观看的
///     那一集（Episode）及其 ts —— 这也是官方 Web 端详情页「继续播放」的做法。
///
/// 返回值里 guid 是服务端解析出的「实际要播的条目」：
/// 剧集为具体某一集，电影为电影本身。
#[tauri::command]
pub async fn play_progress(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();
    let resp: crate::fapi::ApiResponse<serde_json::Value> = client
        .post_json(
            &base,
            "/v/api/v1/play/info",
            &token,
            &serde_json::json!({ "item_guid": guid }),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    let Some(data) = resp.data else {
        return Ok(serde_json::json!({ "hasProgress": false }));
    };
    Ok(progress_from_play_info(&data))
}

/// play/info 的响应 → 统一的前端结构。
fn progress_from_play_info(data: &serde_json::Value) -> serde_json::Value {
    let item = &data["item"];
    let ts = data["ts"].as_u64().unwrap_or(0);
    let duration = item["duration"].as_u64().unwrap_or(0);
    // 进度接近片尾视为已看完 → 显示「播放」而不是「继续播放」
    let has_progress = ts > 0 && duration > 0 && ts + 30 < duration;
    serde_json::json!({
        "hasProgress": has_progress,
        "guid": data["guid"].as_str().unwrap_or_default(),
        "ts": ts,
        "duration": duration,
        "title": item["title"].as_str().unwrap_or_default(),
        "tvTitle": item["tv_title"].as_str().unwrap_or_default(),
        "seasonNumber": item["season_number"].as_u64().unwrap_or(0),
        "episodeNumber": item["episode_number"].as_u64().unwrap_or(0),
    })
}

/// 首页数据：继续观看（play/list）+ 最近添加（item/list）+ Hero 信息。
#[tauri::command]
pub async fn home_data(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();

    let play: serde_json::Value = client
        .get_json(&base, "/v/api/v1/play/list", &token)
        .await?
        .data
        .unwrap_or_else(|| serde_json::json!([]));
    let recent = client
        .list_items(&base, &token, "", "created_at", "DESC")
        .await
        .unwrap_or_else(|_| serde_json::json!({}));

    let plays = play.as_array().cloned().unwrap_or_default();
    let recents = recent
        .get("list")
        .and_then(|v| v.as_array())
        .cloned()
        .or_else(|| recent.as_array().cloned())
        .unwrap_or_default();

    let continue_watching: Vec<serde_json::Value> = plays
        .iter()
        .take(12)
        .map(|p| {
            let series = non_empty_str(&p["tv_title"]);
            let title = series
                .clone()
                .or_else(|| non_empty_str(&p["title"]))
                .unwrap_or_else(|| "未知标题".to_string());
            let subtitle = if series.is_some() {
                non_empty_str(&p["title"]).unwrap_or_default()
            } else {
                String::new()
            };
            serde_json::json!({
                "guid": p["guid"],
                "title": title,
                "subtitle": subtitle,
                "poster": p["poster"],
                "type": p["type"],
                "seasonNumber": p["season_number"],
                "episodeNumber": p["episode_number"],
                "ts": p["ts"],
                "duration": p["duration"],
                "progress": watch_percent(&p["ts"], &p["duration"]),
                "detailPath": detail_path(p),
            })
        })
        .collect();

    let hero = plays
        .first()
        .map(|p| {
            let series = non_empty_str(&p["tv_title"]);
            let title = series
                .clone()
                .or_else(|| non_empty_str(&p["title"]))
                .unwrap_or_else(|| "未知标题".to_string());
            let subtitle = if series.is_some() {
                non_empty_str(&p["title"]).unwrap_or_default()
            } else {
                String::new()
            };
            let matched = recents.iter().find(|r| {
                let recent_title = r["title"].as_str().unwrap_or_default();
                recent_title == title || recent_title == p["title"].as_str().unwrap_or_default()
            });
            let meta = matched.unwrap_or(p);
            let year = meta["release_date"]
                .as_str()
                .or_else(|| meta["air_date"].as_str())
                .and_then(|s| s.get(0..4))
                .unwrap_or_default();
            serde_json::json!({
                "guid": p["guid"],
                "title": title,
                "subtitle": subtitle,
                "poster": p["poster"],
                "type": p["type"],
                "overview": meta["overview"],
                "rating": meta["vote_average"],
                "year": year,
                "seasonNumber": p["season_number"],
                "episodeNumber": p["episode_number"],
                "progress": watch_percent(&p["ts"], &p["duration"]),
                "detailPath": detail_path(p),
            })
        })
        .unwrap_or(serde_json::Value::Null);

    let recent_items: Vec<serde_json::Value> = recents
        .iter()
        .take(20)
        .map(|r| {
            let year = r["release_date"]
                .as_str()
                .or_else(|| r["air_date"].as_str())
                .and_then(|s| s.get(0..4))
                .unwrap_or_default();
            serde_json::json!({
                "guid": r["guid"],
                "title": r["title"],
                "poster": r["poster"],
                "type": r["type"],
                "year": year,
                "rating": r["vote_average"],
                "detailPath": detail_path(r),
            })
        })
        .collect();

    // 首页轮播候选：全部影片与剧集，补上详情里的官方背景图 / Logo / IMDb ID。
    let mut heroes: Vec<serde_json::Value> = Vec::new();
    for r in recents.iter() {
        let guid = r["guid"].as_str().unwrap_or_default();
        if guid.is_empty() {
            continue;
        }
        let detail = client
            .get_json::<serde_json::Value>(&base, &format!("/v/api/v1/item/{}", guid), &token)
            .await
            .ok()
            .and_then(|resp| resp.data)
            .unwrap_or(serde_json::Value::Null);
        let title = r["title"].as_str().unwrap_or_default().to_string();
        let ty = r["type"].as_str().unwrap_or_default();
        let year = detail["release_date"]
            .as_str()
            .or_else(|| detail["air_date"].as_str())
            .or_else(|| r["release_date"].as_str())
            .or_else(|| r["air_date"].as_str())
            .and_then(|s| s.get(0..4))
            .unwrap_or_default();

        let matched_play = plays.iter().find(|p| {
            let series = non_empty_str(&p["tv_title"]);
            series.as_deref() == Some(title.as_str())
                || p["title"].as_str() == Some(title.as_str())
        });
        let (subtitle, progress, play_guid, season, episode) = match matched_play {
            Some(p) => (
                non_empty_str(&p["title"]).unwrap_or_default(),
                watch_percent(&p["ts"], &p["duration"]),
                p["guid"].as_str().unwrap_or_default().to_string(),
                p["season_number"].as_i64().unwrap_or(0),
                p["episode_number"].as_i64().unwrap_or(0),
            ),
            None => (
                String::new(),
                0.0,
                if ty == "Movie" {
                    guid.to_string()
                } else {
                    String::new()
                },
                0,
                0,
            ),
        };

        heroes.push(serde_json::json!({
            "guid": guid,
            "playGuid": play_guid,
            "title": title,
            "subtitle": subtitle,
            "backdrop": detail["backdrops"],
            "backdrops": image_list(&detail["backdrops"]),
            "logo": detail["logos"],
            "poster": if detail["poster"].is_null() { r["poster"].clone() } else { detail["poster"].clone() },
            "type": ty,
            "overview": if detail["overview"].is_null() { r["overview"].clone() } else { detail["overview"].clone() },
            "rating": if detail["vote_average"].is_null() { r["vote_average"].clone() } else { detail["vote_average"].clone() },
            "year": year,
            "originalTitle": detail["original_title"],
            "imdbId": detail["imdb_id"],
            "progress": progress,
            "seasonNumber": season,
            "episodeNumber": episode,
        }));
    }

    Ok(serde_json::json!({
        "hero": hero,
        "heroes": heroes,
        "continueWatching": continue_watching,
        "recent": recent_items,
    }))
}

/// 通过 Rust 侧带 token 拉取图片（海报/剧照），返回 data URL；本地页面无法直接带 NAS 凭证。
#[tauri::command]
pub async fn fetch_image(
    path: String,
    width: Option<u32>,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    use base64::Engine;
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    if !path.starts_with('/') || path.contains("..") {
        return Err("非法图片路径".to_string());
    }
    let key = format!("{}@{}", path, width.unwrap_or(0));
    if let Some(cached) = state.image_cache.lock().unwrap().get(&key).cloned() {
        return Ok(cached);
    }

    let mut url = format!("{}/v/api/v1/sys/img{}", base.trim_end_matches('/'), path);
    if let Some(w) = width {
        url.push_str(&format!("?w={}", w));
    }
    let bytes = state.client().http_get_raw(&url, &token).await?;
    if bytes.len() < 64 {
        return Err("图片响应异常".to_string());
    }
    let mime = if bytes.starts_with(&[0xff, 0xd8, 0xff]) {
        "image/jpeg"
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(&b"WEBP"[..]) {
        "image/webp"
    } else if bytes.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
        "image/png"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else {
        "application/octet-stream"
    };
    let data = format!(
        "data:{};base64,{}",
        mime,
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    );
    let mut cache = state.image_cache.lock().unwrap();
    if cache.len() > 300 {
        cache.clear();
    }
    cache.insert(key, data.clone());
    Ok(data)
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
    let (account, danmaku_api_server, danmaku_platform) = {
        let cfg = state.config.read();
        (
            cfg.account.clone().unwrap_or_else(|| "fntv-tauri".to_string()),
            cfg.danmaku_api_server.clone(),
            cfg.danmaku_platform.clone(),
        )
    };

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
            Vec::new(),
            item_guids,
            start_index,
            &headers,
            &resource_dir,
            Vec::new(),
            0,
            danmaku_api_server,
            danmaku_platform,
            None,
            Vec::new(),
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
/// 注意：服务端 play/record 要求 8 个字段齐全，缺一个就返回 Invalid Params，
/// 因此这里先取 play/info 补齐流信息，再回传（与 crate::progress 同一套字段口径）。
#[tauri::command]
pub async fn report_progress(
    status: PlayStatus,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();
    let info: crate::fapi::ApiResponse<serde_json::Value> = client
        .post_json(
            &base,
            "/v/api/v1/play/info",
            &token,
            &serde_json::json!({ "item_guid": status.item_guid }),
        )
        .await?;
    if !info.success {
        return Err(info.message);
    }
    let Some(info) = info.data else {
        return Err("播放信息为空".to_string());
    };
    let play_link = url::Url::parse(&base)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_string()))
        .unwrap_or_default();
    let body = serde_json::json!({
        "item_guid": status.item_guid,
        "media_guid": info["media_guid"],
        "video_guid": info["video_guid"],
        "audio_guid": info["audio_guid"],
        "subtitle_guid": info["subtitle_guid"],
        "play_link": play_link,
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
    let mut titles: Vec<String> = Vec::new();
    let mut episode_numbers: Vec<u64> = Vec::new();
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
                        titles.push(item_play_title(&item));
                        episode_numbers.push(item["episode_number"].as_u64().unwrap_or(0));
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
                    titles.push(item_play_title(&item));
                }
            }
        }
    }

    if guids.is_empty() {
        guids.push(item_guid.clone());
        titles.push(item_play_title(info.get("item").unwrap_or(&info)));
    }

    // 弹幕匹配标题：剧集标题只是「第 N 集 剧情摘要」，不能用于匹配，
    // 必须换成「剧名 SxxExx」；电影等直接用标题。
    let mut match_titles = titles.clone();
    if kind == "Episode" && !parent_guid.is_empty() {
        if let Some((show_title, season_number)) =
            resolve_show_and_season(&client, &base, &token, parent_guid).await
        {
            match_titles = episode_numbers
                .iter()
                .enumerate()
                .map(|(index, number)| {
                    let episode = if *number == 0 { (index + 1) as u64 } else { *number };
                    format!("{} S{:02}E{:02}", show_title, season_number, episode)
                })
                .collect();
        }
    }
    let danmaku_match_file = write_danmaku_match_file(&match_titles);
    let start_index = guids
        .iter()
        .position(|g| g == &item_guid)
        .unwrap_or(0);

    let (account, danmaku_api_server, danmaku_platform, danmaku_style_opts) = {
        let cfg = state.config.read();
        let mut style: Vec<String> = Vec::new();
        if let Some(v) = cfg.danmaku_font_size {
            style.push(format!("fontsize={}", v.clamp(12, 80)));
        }
        if let Some(v) = cfg.danmaku_opacity {
            style.push(format!("opacity={:.2}", v.clamp(0.1, 1.0)));
        }
        if let Some(v) = cfg.danmaku_outline {
            style.push(format!("outline={:.1}", v.clamp(0.0, 4.0)));
        }
        if let Some(v) = cfg.danmaku_shadow {
            style.push(format!("shadow={:.1}", v.clamp(0.0, 4.0)));
        }
        if let Some(v) = cfg.danmaku_scroll_time {
            style.push(format!("scrolltime={}", v.clamp(5, 30)));
        }
        if let Some(v) = cfg.danmaku_display_area {
            style.push(format!("displayarea={:.2}", v.clamp(0.3, 1.0)));
        }
        if let Some(v) = cfg.danmaku_bold {
            style.push(format!("bold={}", if v { "yes" } else { "no" }));
        }
        (
            cfg.account.clone().unwrap_or_else(|| "fntv-tauri".to_string()),
            cfg.danmaku_api_server.clone(),
            cfg.danmaku_platform.clone(),
            style,
        )
    };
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

    // 起播前初始化进度跟踪：后端已知起始集 guid，
    // 不依赖 mpv 的 path 事件（万一 path 观察缺失，进度就永远无法回传）。
    if let Some(start_guid) = guids.get(start_index) {
        crate::progress::begin(&app, start_guid);
    }

    state
        .mpv
        .play(
            &app,
            urls,
            titles,
            guids,
            start_index,
            &headers,
            &resource_dir,
            sub_files,
            start_seconds,
            danmaku_api_server,
            danmaku_platform,
            danmaku_match_file,
            danmaku_style_opts,
        )
        .await
}

/// 生成 MPV 窗口标题：电影用片名，剧集用「第 N 集 剧集名」。
fn item_play_title(item: &serde_json::Value) -> String {
    let title = item["title"]
        .as_str()
        .or_else(|| item["name"].as_str())
        .unwrap_or_default()
        .trim()
        .to_string();
    let episode = item["episode_number"].as_u64();
    match (episode, title.is_empty()) {
        (Some(number), false) => format!("第 {} 集 {}", number, title),
        (Some(number), true) => format!("第 {} 集", number),
        (None, false) => title,
        _ => String::new(),
    }
}

/// 解析剧集所属剧名与季号：集 -> 季 -> 剧集根条目。
/// 单集标题是剧情摘要（如「黄玲宋莹分到房成为邻居」），弹幕匹配必须用剧名。
async fn resolve_show_and_season(
    client: &crate::fapi::FnClient,
    base: &str,
    token: &str,
    season_guid: &str,
) -> Option<(String, u64)> {
    let season: crate::fapi::ApiResponse<serde_json::Value> = client
        .get_json(base, &format!("/v/api/v1/item/{}", season_guid), token)
        .await
        .ok()?;
    let season = season.data?;
    let mut title = season["title"].as_str().unwrap_or("").trim().to_string();
    let season_number = season["season_number"].as_u64().unwrap_or(1);

    if let Some(series_guid) = season["parent_guid"].as_str().filter(|g| !g.is_empty()) {
        if let Ok(series) = client
            .get_json::<serde_json::Value>(
                base,
                &format!("/v/api/v1/item/{}", series_guid),
                token,
            )
            .await
        {
            if let Some(data) = series.data {
                if let Some(value) = data["title"].as_str().map(str::trim).filter(|v| !v.is_empty()) {
                    title = value.to_string();
                }
            }
        }
    }

    if title.is_empty() {
        None
    } else {
        Some((title, season_number))
    }
}

/// 把弹幕匹配标题写入临时 JSON，供 MPV 侧 fntv_danmaku.lua 按播放列表下标读取。
fn write_danmaku_match_file(titles: &[String]) -> Option<String> {
    let json = serde_json::to_string(titles).ok()?;
    let path = std::env::temp_dir().join(format!("fntv-danmaku-{}.json", uuid::Uuid::new_v4()));
    std::fs::write(&path, &json).ok()?;
    let _ = std::fs::write(std::env::temp_dir().join("fntv-danmaku-latest.json"), json);
    // script-opts 里的反斜杠会被当作转义，统一用正斜杠
    Some(path.to_string_lossy().replace('\\', "/"))
}

/// 读取弹幕设置（服务地址 + 平台偏好）。
#[tauri::command]
pub fn get_danmaku_settings(state: State<'_, Arc<AppState>>) -> serde_json::Value {
    let cfg = state.config.read();
    serde_json::json!({
        "apiServer": cfg.danmaku_api_server,
        "platform": cfg.danmaku_platform,
        // 与 uosc_danmaku.conf / 插件默认值保持一致
        "fontSize": cfg.danmaku_font_size.unwrap_or(25),
        "opacity": cfg.danmaku_opacity.unwrap_or(0.6),
        "outline": cfg.danmaku_outline.unwrap_or(1.0),
        "shadow": cfg.danmaku_shadow.unwrap_or(0.0),
        "scrollTime": cfg.danmaku_scroll_time.unwrap_or(15),
        "displayArea": cfg.danmaku_display_area.unwrap_or(0.85),
        "bold": cfg.danmaku_bold.unwrap_or(true),
    })
}

/// 保存弹幕设置（服务地址、平台与全局样式）。
#[tauri::command]
pub fn save_danmaku_settings(
    api_server: String,
    platform: Option<String>,
    font_size: Option<u32>,
    opacity: Option<f64>,
    outline: Option<f64>,
    shadow: Option<f64>,
    scroll_time: Option<u32>,
    display_area: Option<f64>,
    bold: Option<bool>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let mut cfg = state.config.read();
    let server = api_server.trim();
    cfg.danmaku_api_server = if server.is_empty() {
        None
    } else {
        Some(server.to_string())
    };
    let platform = platform.unwrap_or_default();
    let platform = platform.trim();
    cfg.danmaku_platform = if platform.is_empty() {
        None
    } else {
        Some(platform.to_string())
    };
    cfg.danmaku_font_size = font_size.map(|v| v.clamp(12, 80));
    cfg.danmaku_opacity = opacity.map(|v| v.clamp(0.1, 1.0));
    cfg.danmaku_outline = outline.map(|v| v.clamp(0.0, 4.0));
    cfg.danmaku_shadow = shadow.map(|v| v.clamp(0.0, 4.0));
    cfg.danmaku_scroll_time = scroll_time.map(|v| v.clamp(5, 30));
    cfg.danmaku_display_area = display_area.map(|v| v.clamp(0.3, 1.0));
    cfg.danmaku_bold = bold;
    state.config.write(&cfg)
}

/// 媒体库分类列表：/mediadb/list + /mediadb/sum，给每个分类补上条目数。
#[tauri::command]
pub async fn library_list(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();

    let libs: crate::fapi::ApiResponse<serde_json::Value> = client
        .get_json(&base, "/v/api/v1/mediadb/list", &token)
        .await?;
    if !libs.success {
        return Err(libs.message);
    }
    let sum: serde_json::Value = client
        .get_json::<serde_json::Value>(&base, "/v/api/v1/mediadb/sum", &token)
        .await
        .ok()
        .and_then(|r| r.data)
        .unwrap_or_else(|| serde_json::json!({}));

    let mut libraries = libs.data.unwrap_or_else(|| serde_json::json!([]));
    if let Some(arr) = libraries.as_array_mut() {
        for lib in arr.iter_mut() {
            if let Some(guid) = lib["guid"].as_str() {
                let count = sum.get(guid).and_then(|v| v.as_i64()).unwrap_or(0);
                lib["count"] = serde_json::json!(count);
            }
        }
    }

    Ok(serde_json::json!({ "libraries": libraries, "sum": sum }))
}

/// 某个媒体库下的条目；不传 ancestor_guid 时返回顶层全部（TV/Movie）。
#[tauri::command]
pub async fn library_items(
    ancestor_guid: Option<String>,
    sort_column: Option<String>,
    sort_type: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();
    let sort_column = sort_column.unwrap_or_else(|| "sort_title".to_string());
    let sort_type = sort_type.unwrap_or_else(|| "ASC".to_string());

    let body = match ancestor_guid.as_deref().filter(|s| !s.is_empty()) {
        Some(ancestor) => serde_json::json!({
            "parent_guid": "",
            "ancestor_guid": ancestor,
            "exclude_folder": 0,
            "sort_column": sort_column,
            "sort_type": sort_type,
        }),
        None => serde_json::json!({
            "parent_guid": "",
            "exclude_folder": 0,
            "sort_column": sort_column,
            "sort_type": sort_type,
        }),
    };

    let resp: crate::fapi::ApiResponse<serde_json::Value> = client
        .post_json(&base, "/v/api/v1/item/list", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!({ "list": [], "total": 0 })))
}

/// 条目详情（TV/Movie/Season/Episode 均可用）。
#[tauri::command]
pub async fn item_detail(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    if guid.is_empty() || guid.contains('/') {
        return Err("非法条目 ID".to_string());
    }
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, &format!("/v/api/v1/item/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 剧集的季列表。
#[tauri::command]
pub async fn season_list(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, &format!("/v/api/v1/season/list/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 某一季的剧集列表。
#[tauri::command]
pub async fn episode_list(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, &format!("/v/api/v1/episode/list/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 全局搜索。
#[tauri::command]
pub async fn search_items(
    q: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json_query(&base, "/v/api/v1/search/list", &token, &[("q", &q)])
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 收藏列表。
#[tauri::command]
pub async fn favorite_list(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(&base, "/v/api/v1/favorite/list", &token, &serde_json::json!({}))
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    let data = resp.data.unwrap_or_else(|| serde_json::json!({}));
    Ok(data
        .get("list")
        .cloned()
        .unwrap_or_else(|| serde_json::json!([])))
}

/// 收藏 / 取消收藏。
#[tauri::command]
pub async fn favorite_set(
    guid: String,
    favorite: bool,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let client = state.client();
    let body = serde_json::json!({ "item_guid": guid });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = if favorite {
        client.put_json(&base, "/v/api/v1/item/favorite", &token, &body).await?
    } else {
        client.delete_json(&base, "/v/api/v1/item/favorite", &token, &body).await?
    };
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 演职员列表（可能为空）。
#[tauri::command]
pub async fn people_list(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            &format!("/v/api/v1/person/list/{}", guid),
            &token,
            &serde_json::json!({}),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    let data = resp.data.unwrap_or_else(|| serde_json::json!({}));
    Ok(data
        .get("list")
        .cloned()
        .unwrap_or_else(|| serde_json::json!([])))
}

/// 类型标签（genre id → 名称）。
#[tauri::command]
pub async fn genre_list(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/tag/genres", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 媒体库管理列表（含真实文件夹路径）。
#[tauri::command]
pub async fn mdb_list(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/mdb/list", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MdbCreateParams {
    pub name: String,
    /// Movie / TV / Mix / IPTV / Others
    pub category: String,
    /// 服务器上的媒体目录列表
    #[serde(default)]
    pub dir_list: Vec<String>,
    /// 元数据语言；"any" 表示任意语言
    #[serde(default)]
    pub meta_lang: Option<String>,
    #[serde(default)]
    pub include_adult: Option<bool>,
    #[serde(default)]
    pub prefer_local_nfo: Option<bool>,
    #[serde(default)]
    pub skip_file_size_enabled: Option<bool>,
    #[serde(default)]
    pub skip_file_size: Option<u32>,
    #[serde(default)]
    pub auto_scrap_subtitle: Option<bool>,
    #[serde(default)]
    pub subtitle_lang: Option<String>,
    /// Others 类型时的展示方式：0 = Folder，1 = Flatten
    #[serde(default)]
    pub view_type: Option<u32>,
    #[serde(default)]
    pub iptv: Option<IptvCreateParams>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IptvCreateParams {
    /// url / text / local_file
    pub source_type: String,
    #[serde(default)]
    pub source_url: Option<String>,
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub local_file_path: Option<String>,
    #[serde(default)]
    pub refresh_interval: Option<i64>,
}

fn language_param(value: Option<&String>) -> Option<&str> {
    value
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "any")
}

/// 新建媒体库（PUT /mdb/create）。
#[tauri::command]
pub async fn mdb_create(
    params: MdbCreateParams,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;

    let name = params.name.trim();
    if name.is_empty() {
        return Err("请输入媒体库名称".to_string());
    }
    if name.chars().count() > 32 {
        return Err("媒体库名称长度不超过 32 个字符".to_string());
    }

    // 电视直播：使用直播源配置，不需要媒体目录
    if params.category == "IPTV" {
        let iptv = params
            .iptv
            .ok_or_else(|| "请填写直播源信息".to_string())?;
        let mut source = serde_json::Map::new();
        source.insert("source_type".into(), serde_json::json!(iptv.source_type));
        source.insert(
            "refresh_interval".into(),
            serde_json::json!(iptv.refresh_interval.unwrap_or(3600)),
        );
        match iptv.source_type.as_str() {
            "url" => {
                let url = iptv.source_url.as_deref().unwrap_or("").trim();
                if url.is_empty() {
                    return Err("请填写直播源链接".to_string());
                }
                source.insert("source_url".into(), serde_json::json!(url));
            }
            "text" => {
                let content = iptv.content.as_deref().unwrap_or("");
                if content.trim().is_empty() {
                    return Err("请填写正确的直播源内容".to_string());
                }
                source.insert("content".into(), serde_json::json!(content));
            }
            "local_file" => {
                let path = iptv.local_file_path.as_deref().unwrap_or("").trim();
                if path.is_empty() {
                    return Err("请选择直播源文件".to_string());
                }
                source.insert("local_file_path".into(), serde_json::json!(path));
            }
            _ => return Err("不支持的直播源类型".to_string()),
        }
        let body = serde_json::json!({
            "name": name,
            "category": "IPTV",
            "iptv": serde_json::Value::Object(source),
        });
        let resp: crate::fapi::ApiResponse<serde_json::Value> = state
            .client()
            .put_json(&base, "/v/api/v1/mdb/create", &token, &body)
            .await?;
        if !resp.success {
            return Err(resp.message);
        }
        return Ok(resp.data.unwrap_or(serde_json::Value::Null));
    }

    let dirs: Vec<String> = params
        .dir_list
        .iter()
        .map(|d| d.trim().trim_end_matches('/').to_string())
        .filter(|d| !d.is_empty())
        .collect();
    if dirs.is_empty() {
        return Err("请先添加媒体文件夹".to_string());
    }

    let auto_scrap = params.auto_scrap_subtitle.unwrap_or(false);
    let mut body = serde_json::json!({
        "name": name,
        "category": params.category,
        "dir_list": dirs,
        "include_adult": params.include_adult.unwrap_or(false),
        "skip_filesize": if params.skip_file_size_enabled.unwrap_or(true) {
            params.skip_file_size.unwrap_or(3).clamp(1, 1024)
        } else {
            0
        },
        "auto_progress_thumb": 0,
        "prefer_local_nfo": if params.prefer_local_nfo.unwrap_or(true) { 1 } else { 0 },
        "auto_scrap_subtitle": if auto_scrap { 1 } else { 0 },
    });
    if let Some(lan) = language_param(params.meta_lang.as_ref()) {
        body["lan"] = serde_json::json!(lan);
    }
    if auto_scrap {
        if let Some(sub) = language_param(params.subtitle_lang.as_ref()) {
            body["subtitle_lan"] = serde_json::json!(sub);
        }
    }
    if params.category == "Others" {
        body["view_type"] = serde_json::json!(params.view_type.unwrap_or(0));
    }

    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .put_json(&base, "/v/api/v1/mdb/create", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 扫描单个媒体库。
#[tauri::command]
pub async fn mdb_scan(guid: String, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            &format!("/v/api/v1/mdb/scan/{}", guid),
            &token,
            &serde_json::json!({}),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 扫描全部媒体库。
#[tauri::command]
pub async fn mdb_scan_all(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(&base, "/v/api/v1/mdb/scanall", &token, &serde_json::json!({}))
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 删除媒体库（不会删除磁盘文件，仅移除媒体库配置）。
#[tauri::command]
pub async fn mdb_delete(guid: String, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .delete_no_body(&base, &format!("/v/api/v1/mdb/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 定时任务列表。
#[tauri::command]
pub async fn task_schedule_list(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/task/schedule/list", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 正在运行的任务。
#[tauri::command]
pub async fn task_running(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/task/running", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 用户列表。
#[tauri::command]
pub async fn user_list(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/manager/user/list", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 新增用户。
#[tauri::command]
pub async fn user_create(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .put_json(&base, "/v/api/v1/manager/user/create", &token, &payload)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 更新用户信息与媒体库权限。
#[tauri::command]
pub async fn user_update(
    guid: String,
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            &format!("/v/api/v1/manager/user/{}", guid),
            &token,
            &payload,
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 删除用户。
#[tauri::command]
pub async fn user_delete(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .delete_no_body(&base, &format!("/v/api/v1/manager/user/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 新注册用户的默认媒体库权限。
#[tauri::command]
pub async fn user_default_permission(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/manager/template/permission", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 更新新注册用户的默认媒体库权限。
#[tauri::command]
pub async fn user_update_default_permission(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            "/v/api/v1/manager/template/permission",
            &token,
            &payload,
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 服务器信息。
#[tauri::command]
pub async fn server_info(state: State<'_, Arc<AppState>>) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/server/info", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 定时任务开关设置。
#[tauri::command]
pub async fn task_schedule_setting(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            "/v/api/v1/task/schedule/getSetting",
            &token,
            &serde_json::json!({}),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 更新定时任务开关。
#[tauri::command]
pub async fn task_schedule_set(
    task_switch: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            "/v/api/v1/task/schedule/set",
            &token,
            &serde_json::json!({ "task_switch": task_switch }),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// GPU 列表（服务端可能返回单个对象，这里统一成数组）。
#[tauri::command]
pub async fn server_gpu_list(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/server/gpu/list", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    let data = resp.data.unwrap_or(serde_json::Value::Null);
    Ok(match data {
        serde_json::Value::Null => serde_json::json!([]),
        serde_json::Value::Array(_) => data,
        other => serde_json::json!([other]),
    })
}

/// 全部存储空间。
#[tauri::command]
pub async fn server_all_vols(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/server/allVols", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 影视应用已授权的媒体目录。
#[tauri::command]
pub async fn server_authorized_dirs(
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .get_json(&base, "/v/api/v1/server/getAppAuthorizedDir", &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 浏览服务器目录（仅限已授权目录及其子目录）。
#[tauri::command]
pub async fn server_path(
    path: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(
            &base,
            "/v/api/v1/server/path",
            &token,
            &serde_json::json!({ "path": path }),
        )
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or_else(|| serde_json::json!([])))
}

/// 更新服务器设置（提交完整 server/info 对象）。
#[tauri::command]
pub async fn server_update(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(&base, "/v/api/v1/server/info", &token, &payload)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 重建搜索索引。
#[tauri::command]
pub async fn search_rebuild(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(&base, "/v/api/v1/search/rebuild", &token, &serde_json::json!({}))
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 读取 TMDB 图片源设置。
#[tauri::command]
pub fn get_tmdb_settings(state: State<'_, Arc<AppState>>) -> serde_json::Value {
    let cfg = state.config.read();
    serde_json::json!({
        "apiKey": cfg.tmdb_api_key,
        "proxy": cfg.tmdb_proxy,
        "hasKey": cfg.tmdb_api_key.as_deref().map(|v| !v.trim().is_empty()).unwrap_or(false),
    })
}

/// 保存 TMDB API Key 与代理。
#[tauri::command]
pub fn save_tmdb_settings(
    api_key: String,
    proxy: Option<String>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let mut cfg = state.config.read();
    let key = api_key.trim();
    cfg.tmdb_api_key = if key.is_empty() {
        None
    } else {
        Some(key.to_string())
    };
    let proxy = proxy.unwrap_or_default();
    let proxy = proxy.trim();
    cfg.tmdb_proxy = if proxy.is_empty() {
        None
    } else {
        Some(proxy.to_string())
    };
    state.config.write(&cfg)
}

/// 清除 TMDB 配置。
#[tauri::command]
pub fn clear_tmdb_settings(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let mut cfg = state.config.read();
    cfg.tmdb_api_key = None;
    cfg.tmdb_proxy = None;
    state.config.write(&cfg)
}

/// 测试 TMDB Key 是否可用。
#[tauri::command]
pub async fn test_tmdb(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let cfg = state.config.read();
    let key = cfg
        .tmdb_api_key
        .clone()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| "未配置 TMDB API Key".to_string())?;
    crate::tmdb::test_key(&key, cfg.tmdb_proxy.as_deref()).await
}

/// 获取 TMDB 高清背景图与海报（data URL）。
#[tauri::command]
pub async fn tmdb_artwork(
    query: crate::tmdb::ArtworkQuery,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let cfg = state.config.read();
    let key = cfg
        .tmdb_api_key
        .clone()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| "未配置 TMDB API Key".to_string())?;
    let proxy = cfg.tmdb_proxy.clone();
    drop(cfg);
    crate::tmdb::fetch_artwork(&state, &key, proxy.as_deref(), query).await
}

/// 从 TMDB 获取演职人员（电影/剧集通用）。
#[tauri::command]
pub async fn tmdb_credits(
    query: crate::tmdb::CreditsQuery,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let cfg = state.config.read();
    let key = cfg
        .tmdb_api_key
        .clone()
        .filter(|v| !v.trim().is_empty())
        .ok_or_else(|| "未配置 TMDB API Key".to_string())?;
    let proxy = cfg.tmdb_proxy.clone();
    drop(cfg);
    crate::tmdb::fetch_credits(&state, &key, proxy.as_deref(), query).await
}

/// 读取条目可编辑的元数据。
#[tauri::command]
pub async fn item_edit_detail(
    item_guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let body = serde_json::json!({ "item_guid": item_guid });
    let resp = state
        .fapi
        .post_json(&base, "/v/api/v1/item/getEditDetail", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 保存条目元数据。
#[tauri::command]
pub async fn item_save_edit(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .post_json(&base, "/v/api/v1/item/saveEditDetail", &token, &payload)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 刷新条目元数据。
#[tauri::command]
pub async fn item_refresh(
    item_guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let body = serde_json::json!({ "item_guid": item_guid });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .post_json(&base, "/v/api/v1/item/refresh", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 标记 / 取消标记为已看。
#[tauri::command]
pub async fn item_watched(
    guid: String,
    watched: bool,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let body = serde_json::json!({ "item_guid": guid });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = if watched {
        state
            .fapi
            .post_json(&base, "/v/api/v1/item/watched", &token, &body)
            .await?
    } else {
        state
            .fapi
            .delete_json(&base, "/v/api/v1/item/watched", &token, &body)
            .await?
    };
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 删除条目（可选择同时删除文件）。
#[tauri::command]
pub async fn item_delete(
    guid: String,
    delete_file: Option<bool>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let body = serde_json::json!({
        "guid": guid,
        "delete_file": if delete_file.unwrap_or(false) { 1 } else { 0 },
        "media_guids": [],
    });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .delete_json(&base, &format!("/v/api/v1/item/{}", guid), &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 解除匹配。
#[tauri::command]
pub async fn scrap_unscrap(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .delete_no_body(&base, &format!("/v/api/v1/scrap/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 手动匹配搜索。
#[tauri::command]
pub async fn scrap_search(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp = state
        .fapi
        .post_json(&base, "/v/api/v1/scrap/search", &token, &payload)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 重新匹配（手动匹配确认）。
#[tauri::command]
pub async fn scrap_rescrap(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .post_json(&base, "/v/api/v1/scrap/rescrap", &token, &payload)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 批量重新匹配（管理剧集修改季/集号）。
#[tauri::command]
pub async fn scrap_batch_rescrap(
    payload: serde_json::Value,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .post_json(&base, "/v/api/v1/scrap/rescrap/batch", &token, &payload)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 媒体文件列表（管理剧集）。
#[tauri::command]
pub async fn media_files(
    guid: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let resp = state
        .fapi
        .get_json(&base, &format!("/v/api/v1/media/itemfile/{}", guid), &token)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(resp.data.unwrap_or(serde_json::Value::Null))
}

/// 批量删除/移除媒体文件。
#[tauri::command]
pub async fn media_batch_delete(
    media_guids: Vec<String>,
    delete_file: Option<bool>,
    state: State<'_, Arc<AppState>>,
) -> Result<(), String> {
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let body = serde_json::json!({
        "delete_file": if delete_file.unwrap_or(false) { 1 } else { 0 },
        "media_guids": media_guids,
    });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .fapi
        .delete_json(&base, "/v/api/v1/item/media/batch", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    Ok(())
}

/// 修改密码；成功后服务端会返回新 token，这里同步更新会话，避免立即掉线。
#[tauri::command]
pub async fn change_password(
    password: String,
    state: State<'_, Arc<AppState>>,
) -> Result<serde_json::Value, String> {
    let state = state.inner().clone();
    let (base, token) = state.session().ok_or_else(|| "尚未登录".to_string())?;
    let body = serde_json::json!({ "password": password });
    let resp: crate::fapi::ApiResponse<serde_json::Value> = state
        .client()
        .post_json(&base, "/v/api/v1/user/passwd", &token, &body)
        .await?;
    if !resp.success {
        return Err(resp.message);
    }
    let data = resp.data.unwrap_or(serde_json::Value::Null);
    let new_token = data
        .as_str()
        .map(|s| s.to_string())
        .or_else(|| data.get("token").and_then(|v| v.as_str()).map(|s| s.to_string()))
        .or_else(|| data.get("data").and_then(|v| v.as_str()).map(|s| s.to_string()));
    if let Some(new_token) = new_token.filter(|s| !s.is_empty()) {
        let account = state
            .config
            .read()
            .account
            .unwrap_or_else(|| "fntv-tauri".to_string());
        state
            .config
            .save_session(&account, &base, &new_token, None)
            .ok();
        state.set_session(base, new_token);
    }
    Ok(data)
}

/// 退出登录：清除凭据并回到登录页。
#[tauri::command]
pub fn logout(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    state.config.clear_session()?;
    *state.token.lock().unwrap() = None;
    *state.base_url.lock().unwrap() = None;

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
