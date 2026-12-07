//! MPV 进程管理：外部进程 + Windows named pipe IPC。
//! 迁移自原 node-mpv-2 的用法：
//!   - --input-ipc-server=\\.\pipe\fntv-mpv-<uuid>
//!   - --http-header-fields 注入代理 session 所需头
//!   - observe_property time-pos / playlist-pos 监听进度
//!   - 15 秒节流回传（原 throttleInterval=15000）
//!
//! IPC 响应分发的坑：get_property 的 "success" 响应与 property-change 事件
//! 走同一条管道，必须用 request_id -> oneshot 分发表路由，不能假设下一条
//! 就是自己的响应。

use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

const PROGRESS_THROTTLE_MS: u64 = 15_000;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayStatus {
    pub item_guid: String,
    pub ts: u64,
    pub duration: u64,
    pub percentage: u32,
}

/// 共享的 IPC 写端，供命令层（seek / set_property）复用
type PendingMap = Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<serde_json::Value>>>>;

pub struct MpvManager {
    running: AtomicBool,
    next_request_id: AtomicU64,
    pending: PendingMap,
    writer: Arc<Mutex<Option<tokio::sync::mpsc::UnboundedSender<String>>>>,
    item_guids: Mutex<Vec<String>>,
}

impl MpvManager {
    pub fn new() -> Self {
        Self {
            running: AtomicBool::new(false),
            next_request_id: AtomicU64::new(1),
            pending: Arc::new(Mutex::new(HashMap::new())),
            writer: Arc::new(Mutex::new(None)),
            item_guids: Mutex::new(Vec::new()),
        }
    }

    pub fn is_playing(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    /// 启动 MPV 播放。urls 与 item_guids 一一对应。
    pub async fn play(
        &self,
        app: &AppHandle,
        urls: Vec<String>,
        item_guids: Vec<String>,
        start_index: usize,
        headers: &str,
        mpv_dir: &str,
    ) -> Result<(), String> {
        if urls.is_empty() || urls.len() != item_guids.len() {
            return Err("播放列表为空或 URL 与 GUID 数量不匹配".to_string());
        }
        if start_index >= urls.len() {
            return Err("起始播放索引越界".to_string());
        }

        *self.item_guids.lock().unwrap() = item_guids.clone();

        let mpv_path = resolve_mpv_path(mpv_dir);
        let pipe_name = format!(r"\\.\pipe\fntv-mpv-{}", uuid::Uuid::new_v4());
        let playlist_path = write_m3u8(&urls)?;

        // 构造 MPV 参数：硬解 + 直链 + 鉴权头 + IPC
        let mut args: Vec<String> = vec![
            format!("--input-ipc-server={}", pipe_name),
            "--vo=gpu".to_string(),
            "--hwdec=auto-safe".to_string(),
            "--force-window=yes".to_string(),
            format!("--http-header-fields={}", headers),
        ];
        if start_index > 0 {
            args.push(format!("--playlist-start={}", start_index));
        }
        args.push(playlist_path.clone());

        let shell = app.shell();
        let (rx, _child) = shell
            .command(&mpv_path)
            .args(&args)
            .spawn()
            .map_err(|e| format!("spawn mpv 失败: {}", e))?;
        // _child 默认 drop 不会杀进程（kill_on_drop=false），MPV 随 IPC quit 自行退出。
        // 由 ipc_loop 监听 Terminated 事件感知退出。

        self.running.store(true, Ordering::SeqCst);

        let app = app.clone();
        let guids = item_guids;
        let pending = self.pending.clone();
        let writer_slot = self.writer.clone();
        let running = Arc::new(AtomicBool::new(true));
        let running_flag = running.clone();

        tauri::async_runtime::spawn(async move {
            if let Err(e) = ipc_loop(app, rx, pipe_name, guids, pending, writer_slot, running_flag).await {
                tracing::error!("MPV IPC 循环异常: {}", e);
            }
            let _ = std::fs::remove_file(&playlist_path);
        });
        Ok(())
    }

    /// 向 MPV 发送命令并等待带 request_id 的响应。
    pub async fn command(&self, cmd: serde_json::Value) -> Result<serde_json::Value, String> {
        let id = self.next_request_id.fetch_add(1, Ordering::SeqCst);
        let mut payload = cmd;
        payload["request_id"] = serde_json::json!(id);

        let tx = self.writer.lock().unwrap().clone()
            .ok_or_else(|| "MPV 未运行或 IPC 尚未就绪".to_string())?;
        tx.send(payload.to_string())
            .map_err(|e| format!("写入 MPV IPC 失败: {}", e))?;

        let (resp_tx, resp_rx) = tokio::sync::oneshot::channel();
        self.pending.lock().unwrap().insert(id, resp_tx);

        tokio::time::timeout(std::time::Duration::from_secs(3), resp_rx)
            .await
            .map_err(|_| format!("MPV 命令超时: {}", payload))?
            .map_err(|_| "MPV IPC 响应通道关闭".to_string())
    }

    pub async fn seek(&self, seconds: f64) -> Result<(), String> {
        let resp = self
            .command(serde_json::json!({
                "command": ["set_property", "time-pos", seconds]
            }))
            .await?;
        if resp.get("error").and_then(|v| v.as_str()) == Some("success") {
            Ok(())
        } else {
            Err(format!("seek 失败: {:?}", resp.get("error")))
        }
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(tx) = self.writer.lock().unwrap().as_ref() {
            let _ = tx.send(
                serde_json::json!({ "command": ["quit"] }).to_string(),
            );
        }
        self.item_guids.lock().unwrap().clear();
    }
}

fn resolve_mpv_path(mpv_dir: &str) -> std::path::PathBuf {
    if !mpv_dir.is_empty() {
        let p = std::path::Path::new(mpv_dir).join("mpv.exe");
        if p.exists() {
            return p;
        }
    }
    let exe = std::env::current_exe().expect("无法取得当前可执行文件目录");
    let dir = exe.parent().expect("无法取得程序目录");
    let candidate = dir.join("third_party").join("fntv-mpv").join("mpv.exe");
    if candidate.exists() {
        candidate
    } else {
        std::path::PathBuf::from("mpv.exe")
    }
}

fn write_m3u8(urls: &[String]) -> Result<String, String> {
    let path = std::env::temp_dir().join(format!("fntv-mpv-{}.m3u8", uuid::Uuid::new_v4()));
    let mut content = String::from("#EXTM3U\n");
    for url in urls {
        content.push_str("#EXTINF:-1,fntv\n");
        content.push_str(url);
        content.push('\n');
    }
    std::fs::write(&path, content).map_err(|e| format!("写入播放列表失败: {}", e))?;
    path.to_string_lossy().to_string()
}

#[cfg(windows)]
async fn ipc_loop(
    app: AppHandle,
    mut rx: tauri::async_runtime::Receiver<tauri_plugin_shell::process::CommandEvent>,
    pipe_name: String,
    item_guids: Vec<String>,
    pending: PendingMap,
    writer_slot: Arc<Mutex<Option<tokio::sync::mpsc::UnboundedSender<String>>>>,
    running: Arc<AtomicBool>,
) -> Result<(), String> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::windows::named_pipe::ClientOptions;

    let client = loop {
        match ClientOptions::new().open(&pipe_name) {
            Ok(c) => break c,
            Err(e) if e.raw_os_error() == Some(231) => {
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            Err(e) => return Err(format!("连接 MPV IPC 失败: {}", e)),
        }
    };
    let (reader, mut writer) = tokio::io::split(client);

    // 命令写端：额外开一个 mpsc，命令层通过它写，避免与读循环争用 writer
    let (cmd_tx, mut cmd_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    *writer_slot.lock().unwrap() = Some(cmd_tx);

    for prop in ["time-pos", "duration", "playlist-pos", "path"] {
        let cmd = serde_json::json!({ "command": ["observe_property", 1, prop] });
        writer
            .write_all(format!("{}\n", cmd).as_bytes())
            .await
            .map_err(|e| format!("订阅 {} 失败: {}", prop, e))?;
    }

    let mut last_report =
        std::time::Instant::now() - std::time::Duration::from_millis(PROGRESS_THROTTLE_MS);
    let mut current_index: usize = 0;
    let mut line = String::new();
    let mut reader = BufReader::new(reader);

    loop {
        tokio::select! {
            Some(cmd) = cmd_rx.recv() => {
                if let Err(e) = writer.write_all(format!("{}\n", cmd).as_bytes()).await {
                    tracing::warn!("写 IPC 命令失败: {}", e);
                }
            }
            Some(event) = rx.recv() => {
                if let tauri_plugin_shell::process::CommandEvent::Terminated(p) = event {
                    tracing::info!("MPV 进程退出: code={:?}", p.code);
                    running.store(false, Ordering::SeqCst);
                    let _ = app.emit("mpv-exited", p.code);
                    break;
                }
            }
            n = reader.read_line(&mut line) => {
                let n = n.map_err(|e| format!("读取 IPC 失败: {}", e))?;
                if n == 0 { break; }
                let msg: serde_json::Value = match serde_json::from_str(line.trim()) {
                    Ok(v) => v,
                    Err(_) => { line.clear(); continue; }
                };

                // 带 request_id 的响应路由回对应的 oneshot
                if let Some(id) = msg.get("request_id").and_then(|v| v.as_u64()) {
                    if let Some(tx) = pending.lock().unwrap().remove(&id) {
                        let _ = tx.send(msg);
                    }
                    line.clear();
                    continue;
                }

                if msg.get("event").and_then(|e| e.as_str()) != Some("property-change") {
                    line.clear();
                    continue;
                }
                let prop = msg.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let value = msg.get("value");

                match prop {
                    "playlist-pos" => {
                        if let Some(idx) = value.and_then(|v| v.as_u64()) {
                            current_index = idx as usize;
                        }
                    }
                    "time-pos" => {
                        if std::time::Instant::now()
                            .duration_since(last_report)
                            .as_millis()
                            < PROGRESS_THROTTLE_MS as u128
                        {
                            line.clear();
                            continue;
                        }
                        let ts = value.and_then(|v| v.as_f64()).unwrap_or(0.0);
                        // duration 从最近一次 property-change 缓存读取，见下方 duration_cache
                        let duration = DURATION_CACHE.load(std::sync::atomic::Ordering::SeqCst) as f64;
                        if duration <= 0.0 {
                            line.clear();
                            continue;
                        }
                        let guid = item_guids.get(current_index).cloned().unwrap_or_default();
                        if guid.is_empty() {
                            line.clear();
                            continue;
                        }
                        let status = PlayStatus {
                            item_guid: guid,
                            ts: ts.floor() as u64,
                            duration: duration.floor() as u64,
                            percentage: ((ts / duration) * 100.0).floor() as u32,
                        };
                        let _ = app.emit("mpv-progress", status);
                        last_report = std::time::Instant::now();
                    }
                    "duration" => {
                        if let Some(d) = value.and_then(|v| v.as_f64()) {
                            DURATION_CACHE.store(d as u64, std::sync::atomic::Ordering::SeqCst);
                        }
                    }
                    _ => {}
                }
                line.clear();
            }
        }
    }
    *writer_slot.lock().unwrap() = None;
    Ok(())
}

static DURATION_CACHE: AtomicU64 = AtomicU64::new(0);

#[cfg(not(windows))]
async fn ipc_loop(
    _app: AppHandle,
    _rx: tauri::async_runtime::Receiver<tauri_plugin_shell::process::CommandEvent>,
    _pipe_name: String,
    _item_guids: Vec<String>,
    _pending: PendingMap,
    _writer_slot: Arc<Mutex<Option<tokio::sync::mpsc::UnboundedSender<String>>>>,
    _running: Arc<AtomicBool>,
) -> Result<(), String> {
    Err("MPV IPC 当前仅实现 Windows named pipe".to_string())
}
