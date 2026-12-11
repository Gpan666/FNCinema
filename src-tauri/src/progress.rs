//! 播放进度跟踪与「继续观看」回传。
//!
//! 关键事实（已对飞牛服务端实测确认）：
//!   · 「继续观看」= 服务端 `GET /v/api/v1/play/list` 台账，**只写本地永远不会出现**；
//!   · `POST /v/api/v1/play/record` 必须带齐 8 个字段
//!     （item_guid / media_guid / video_guid / audio_guid / subtitle_guid /
//!      play_link / ts / duration），缺字段服务端直接返回 `Invalid Params`，
//!     记录不会落库 → 下次点播放自然从第一集开始；
//!   · 其中 media_guid / video_guid / audio_guid / subtitle_guid 只有
//!     `play/info` 响应里有，因此回传前必须先取一次 play/info 并缓存。
//!
//! 与原版 fntv-electron 的 media.ts 一致：起播后按节流回传，退出时结算一次。
//! 额外补两点（原版依赖前端 IPC 事件，这里全部放在 Rust 侧，不依赖前端）：
//!   · **起播即记一次**：原版首帧后 15 秒才回传，中途退出就丢了整条记录；
//!   · **切集跟手**：用 mpv 的 path（代理直链 URL）解析当前集 guid，
//!     而不是播放列表下标 —— 整季连播时下标会与实际播放项错位。

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use crate::fapi::ApiResponse;
use crate::state::AppState;

/// 回传节流：播放中最多每 N 秒回传一次。
const REPORT_INTERVAL_MS: u64 = 15_000;
/// 切集/退出结算时强制回传，不受节流限制。
const FORCE_REPORT: bool = true;

/// 一条播放元信息（play/info 的流信息）。
#[derive(Clone, Debug, Default)]
struct PlayMeta {
    media_guid: String,
    video_guid: String,
    audio_guid: String,
    subtitle_guid: String,
}

fn meta_cache() -> &'static Mutex<HashMap<String, PlayMeta>> {
    static CACHE: OnceLock<Mutex<HashMap<String, PlayMeta>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// 当前播放项的跟踪状态。
#[derive(Clone, Debug, Default)]
struct Tracker {
    /// 当前正在播放的那一集 guid（由 mpv path 解析）
    item_guid: String,
    /// 该集已知的播放位置（秒）
    ts: f64,
    /// 该集总时长（秒）
    duration: f64,
    /// 上次回传时刻
    last_report_ms: u64,
    /// 本次播放是否已经回传过（首帧即回传一次）
    reported: bool,
}

fn tracker() -> &'static Mutex<Tracker> {
    static T: OnceLock<Mutex<Tracker>> = OnceLock::new();
    T.get_or_init(|| Mutex::new(Tracker::default()))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 从代理直链 `/api/v1/playvideo/<guid>?...` 解析条目 guid。
fn parse_item_guid(url: &str) -> String {
    const MARK: &str = "/api/v1/playvideo/";
    let Some(idx) = url.find(MARK) else {
        return String::new();
    };
    let rest = &url[idx + MARK.len()..];
    rest.split(['?', '#', '/']).next().unwrap_or("").trim().to_string()
}

/// 服务端 host（对齐上游 `new URL(getVideoUrl(media_guid)).hostname`，不含端口）。
fn host_of(server: &str) -> String {
    let s = server.trim();
    let s = s.split("://").nth(1).unwrap_or(s);
    let host_port = s.split('/').next().unwrap_or(s);
    host_port.split(':').next().unwrap_or(host_port).to_string()
}

/// 起播：重置跟踪器，缓存该集的 play/info（首帧回传时零额外请求）。
pub fn begin(app: &AppHandle, item_guid: &str) {
    {
        let mut t = tracker().lock().unwrap();
        *t = Tracker {
            item_guid: item_guid.to_string(),
            ts: 0.0,
            duration: 0.0,
            // 从当前时刻开始计节流：起播瞬间 mpv 可能先给出 0 秒
            // （续播 seek 落地前），不能被当成一次“到期回传”写回 0。
            last_report_ms: now_ms(),
            reported: false,
        };
    }
    if item_guid.is_empty() {
        return;
    }
    let app = app.clone();
    let guid = item_guid.to_string();
    tauri::async_runtime::spawn(async move {
        let Some((base, token)) = app.state::<Arc<AppState>>().session() else {
            return;
        };
        if let Some(meta) = fetch_meta(&base, &token, &guid).await {
            if let Ok(mut cache) = meta_cache().lock() {
                cache.insert(guid, meta);
            }
        }
    });
}

/// 取 play/info 的流信息（带缓存）。
async fn fetch_meta(base: &str, token: &str, item_guid: &str) -> Option<PlayMeta> {
    if let Ok(cache) = meta_cache().lock() {
        if let Some(m) = cache.get(item_guid) {
            if !m.media_guid.is_empty() {
                return Some(m.clone());
            }
        }
    }
    let client = crate::fapi::FnClient::new();
    let resp: ApiResponse<Value> = client
        .post_json(
            base,
            "/v/api/v1/play/info",
            token,
            &json!({ "item_guid": item_guid }),
        )
        .await
        .ok()?;
    let data = resp.data?;
    let meta = PlayMeta {
        media_guid: str_of(&data, "media_guid"),
        video_guid: str_of(&data, "video_guid"),
        audio_guid: str_of(&data, "audio_guid"),
        subtitle_guid: str_of(&data, "subtitle_guid"),
    };
    if meta.media_guid.is_empty() {
        return None;
    }
    Some(meta)
}

fn str_of(v: &Value, key: &str) -> String {
    v.get(key)
        .and_then(|x| x.as_str())
        .unwrap_or("")
        .trim()
        .to_string()
}

/// mpv path 变化（切集 / 起播）时调用：结算上一集并把跟踪器切到新的一集。
pub fn set_item_from_url(app: &AppHandle, url: &str) {
    let guid = parse_item_guid(url);
    if guid.is_empty() {
        return;
    }
    let previous = {
        let Ok(mut t) = tracker().lock() else { return };
        if t.item_guid == guid {
            return; // 同一集，无需结算
        }
        let prev = (t.item_guid.clone(), t.ts, t.duration);
        t.item_guid = guid.clone();
        t.ts = 0.0;
        t.duration = 0.0;
        t.reported = false;
        t.last_report_ms = now_ms();
        prev
    };
    let (old_guid, old_ts, old_duration) = previous;
    if !old_guid.is_empty() && old_ts > 0.0 && old_duration > 0.0 {
        report(app, &old_guid, old_ts, old_duration);
    }
    begin(app, &guid);
}

/// mpv 进度更新（time-pos / duration）。
/// `path` 用于切集判定；`force` 用于退出/结算等必须落盘的时机。
pub fn tick(app: &AppHandle, path: &str, ts: f64, duration: f64, force: bool) {
    // 切集检测：path 变了先结算上一集
    {
        let current = tracker().lock().unwrap().item_guid.clone();
        let parsed = parse_item_guid(path);
        if !parsed.is_empty() && !current.is_empty() && parsed != current {
            set_item_from_url(app, path);
        } else if current.is_empty() && !parsed.is_empty() {
            begin(app, &parsed);
        }
    }

    let (guid, ts, duration, should_report) = {
        let Ok(mut t) = tracker().lock() else { return };
        // 必须跟随最新的播放位置：用户拖回开头/回退后退出播放器，
        // 服务端要记录新的位置而不是历史最大值。
        // （以前这里用 max，导致回看后仍然从旧进度续播。）
        if ts.is_finite() && ts >= 0.0 {
            t.ts = ts;
        }
        if duration.is_finite() && duration > 0.0 {
            t.duration = t.duration.max(duration);
        }
        let now = now_ms();
        let elapsed = now.saturating_sub(t.last_report_ms);
        // 首帧即记一次：否则看不满一个节流周期就退出，整条记录会丢。
        // 但要求至少 1 秒：续播时 mpv 会先停在 0 秒再 seek，立即回传会把
        // 服务端进度覆盖成 0（真正的 0 进度由 force 的退出结算负责）。
        let first = !t.reported && t.ts >= 1.0 && t.duration > 0.0;
        let due = elapsed >= REPORT_INTERVAL_MS;
        let should = (first || due || (force && FORCE_REPORT))
            && t.ts >= 0.0
            && t.duration > 0.0
            && !t.item_guid.is_empty();
        if should {
            t.last_report_ms = now;
            t.reported = true;
        }
        (t.item_guid.clone(), t.ts, t.duration, should)
    };

    if should_report {
        report(app, &guid, ts, duration);
    }
}
/// 退出播放：结算最后一集。
pub fn flush(app: &AppHandle) {
    let (guid, ts, duration) = {
        let Ok(t) = tracker().lock() else { return };
        (t.item_guid.clone(), t.ts, t.duration)
    };
    // ts 允许为 0：用户拖回开头后退出，应把服务端进度重置为 0
    if guid.is_empty() || duration <= 0.0 {
        return;
    }
    report(app, &guid, ts.max(0.0), duration);
}

/// 回传一次播放进度到服务端（失败只记日志，绝不阻塞播放）。
pub fn report(app: &AppHandle, item_guid: &str, ts: f64, duration: f64) {
    if item_guid.is_empty() || ts < 0.0 || duration <= 0.0 {
        return;
    }
    let app = app.clone();
    let guid = item_guid.to_string();
    tauri::async_runtime::spawn(async move {
        let Some((base, token)) = app.state::<Arc<AppState>>().session() else {
            return;
        };
        let Some(meta) = fetch_meta(&base, &token, &guid).await else {
            tracing::warn!("回传进度失败：play/info 无 media_guid ({})", guid);
            return;
        };
        let body = json!({
            "item_guid": guid,
            "media_guid": meta.media_guid,
            "video_guid": meta.video_guid,
            "audio_guid": meta.audio_guid,
            "subtitle_guid": meta.subtitle_guid,
            "play_link": host_of(&base),
            "ts": ts.round() as i64,
            "duration": duration.round() as i64,
        });
        let client = crate::fapi::FnClient::new();
        let resp: ApiResponse<Value> = client
            .post_json(&base, "/v/api/v1/play/record", &token, &body)
            .await
            .unwrap_or_else(|e| {
                tracing::warn!("回传进度请求失败: {}", e);
                ApiResponse {
                    success: false,
                    code: -1,
                    message: e,
                    data: None,
                }
            });
        if !resp.success {
            tracing::warn!("回传进度被拒绝: {}", resp.message);
        } else {
            tracing::info!("已回传播放进度: {} ts={} duration={}", guid, ts, duration);
        }
    });
}
