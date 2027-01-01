//! MPV 进程管理：外部进程 + Windows named pipe IPC。
//! 迁移自原 node-mpv-2 的用法：
//!   - --input-ipc-server=\\.\pipe\fntv-mpv-<uuid>
//!   - --http-header-fields 注入代理 session 所需头
//!   - observe_property time-pos / playlist-pos 监听进度
//!   - 15 秒节流回传（原 throttleInterval=15000）
//!
//! IPC 响应分发的坑：get_property 的 "success" 响应与 property-change 事件
//! 走同一条管道。所有带 request_id 的响应必须由分发表路由回对应的 oneshot，
//! 不能假设下一条就是自己的响应。
//!
//! 进程启动的关键坑：必须自己接管 stdout/stderr（丢弃或落文件）。
//! 若沿用继承的管道且无人读取，MPV 输出写满缓冲区后会永久阻塞，
//! 表现为既不播放也不建立 IPC。

use std::collections::HashMap;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};

const PROGRESS_THROTTLE_MS: u64 = 15_000;
const REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(3);

#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayStatus {
    pub item_guid: String,
    pub ts: u64,
    pub duration: u64,
    pub percentage: u32,
}

type PendingMap = Arc<Mutex<HashMap<u64, tokio::sync::oneshot::Sender<serde_json::Value>>>>;
type CmdSender = tokio::sync::mpsc::UnboundedSender<String>;
type StatusMap = Arc<Mutex<Option<PlayStatus>>>;
type ChildSlot = Arc<Mutex<Option<Child>>>;
/// 播放进度回调：用于把进度回传飞牛服务器
pub type ProgressHandler = Arc<dyn Fn(PlayStatus) + Send + Sync>;

pub struct MpvManager {
    running: AtomicBool,
    next_request_id: AtomicU64,
    pending: PendingMap,
    cmd_tx: Arc<Mutex<Option<CmdSender>>>,
    item_guids: Mutex<Vec<String>>,
    /// 最近一次进度快照，供 get_playback_status 查询
    last_status: StatusMap,
    progress_handler: Mutex<Option<ProgressHandler>>,
    child: ChildSlot,
}

impl MpvManager {
    pub fn new() -> Self {
        Self {
            running: AtomicBool::new(false),
            next_request_id: AtomicU64::new(1),
            pending: Arc::new(Mutex::new(HashMap::new())),
            cmd_tx: Arc::new(Mutex::new(None)),
            item_guids: Mutex::new(Vec::new()),
            last_status: Arc::new(Mutex::new(None)),
            progress_handler: Mutex::new(None),
            child: Arc::new(Mutex::new(None)),
        }
    }

    /// 注册进度回调（回传 NAS 用）
    pub fn set_progress_handler(&self, handler: ProgressHandler) {
        *self.progress_handler.lock().unwrap() = Some(handler);
    }

    pub fn is_playing(&self) -> bool {
        self.running.load(Ordering::SeqCst)
    }

    pub fn last_status(&self) -> Option<PlayStatus> {
        self.last_status.lock().unwrap().clone()
    }

    /// 启动 MPV 播放。urls 与 item_guids 一一对应。
    #[allow(clippy::too_many_arguments)]
    pub async fn play(
        &self,
        app: &AppHandle,
        urls: Vec<String>,
        titles: Vec<String>,
        item_guids: Vec<String>,
        start_index: usize,
        headers: &str,
        resource_dir: &str,
        sub_files: Vec<String>,
        start_seconds: u64,
        danmaku_api_server: Option<String>,
        danmaku_platform: Option<String>,
        danmaku_match_file: Option<String>,
        danmaku_style_opts: Vec<String>,
    ) -> Result<(), String> {
        if urls.is_empty() || urls.len() != item_guids.len() {
            return Err("播放列表为空或 URL 与 GUID 数量不匹配".to_string());
        }
        if start_index >= urls.len() {
            return Err("起始播放索引越界".to_string());
        }

        *self.item_guids.lock().unwrap() = item_guids.clone();
        *self.last_status.lock().unwrap() = None;

        // 同一时间只允许一个 MPV 实例，避免旧窗口残留
        if self.is_playing() {
            self.stop();
            tokio::time::sleep(std::time::Duration::from_millis(150)).await;
        }

        let mpv = resolve_mpv(resource_dir);
        let mpv_path = mpv.exe.clone();
        let pipe_name = format!(r"\\.\pipe\fntv-mpv-{}", uuid::Uuid::new_v4());
        let playlist_path = write_m3u(&urls, &titles)?;
        // 初始窗口标题：直接传当前播放项的影片名（--title 属性展开在启动时求值，
        // 此时 media-title 尚未就绪，用展开会退化成文件名）。
        let initial_title = titles
            .get(start_index)
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty());

        // 参数与原仓库 media.ts 保持一致（force-window=immediate / border=no / network-timeout）。
        // 不再覆盖 vo / hwdec / msg-level，交给 portable_config 的 mpv.conf 决定。
        let mut args: Vec<String> = vec![
            format!("--input-ipc-server={}", pipe_name),
            "--force-window=immediate".to_string(),
            "--border=no".to_string(),
            "--network-timeout=180".to_string(),
            "--volume=100".to_string(),
            // 保留 MPV 的诊断输出到 stderr 日志文件（便于排查不出流等问题）
            "--msg-level=all=info,cplayer=info".to_string(),
            format!("--http-header-fields={}", headers),
        ];
        if let Some(title) = initial_title {
            args.push(format!("--title={}", title));
        }
        if let Some(config_dir) = mpv.config_dir.as_ref() {
            args.push(format!("--config-dir={}", config_dir.to_string_lossy()));
        }
        // 弹幕服务地址同时注入网桥脚本与 uosc_danmaku 插件：
        // 网桥负责按「第 N 集 剧名」匹配并加载，插件负责渲染与手动搜索菜单。
        if let Some(server) = danmaku_api_server.as_deref().filter(|s| !s.is_empty()) {
            args.push(format!(
                "--script-opts-append=uosc_danmaku-api_server={}",
                server
            ));
            args.push(format!(
                "--script-opts-append=fntv_danmaku-api_server={}",
                server
            ));
        }
        if let Some(platform) = danmaku_platform.as_deref().filter(|s| !s.is_empty()) {
            args.push(format!(
                "--script-opts-append=fntv_danmaku-platform={}",
                platform
            ));
        }
        // 每集的弹幕匹配名（「剧名 SxxExx」），按播放列表下标读取
        if let Some(file) = danmaku_match_file.as_deref().filter(|s| !s.is_empty()) {
            args.push(format!(
                "--script-opts-append=fntv_danmaku-match_file={}",
                file
            ));
        }
        // 全局弹幕样式（字号、透明度、描边、阴影、速度、显示范围、加粗）
        for opt in &danmaku_style_opts {
            args.push(format!("--script-opts-append=uosc_danmaku-{}", opt));
        }
        // thumbfast 会 spawn 一个 --no-config 的子 mpv 去 seek 出缩略图，
        // 它默认从 PATH 找 mpv（本机没有），必须把内置 mpv 绝对路径注入。
        // Tauri 的 resource_dir 可能是 `\\?\F:\...` 形式，直接转正斜杠会得到
        // `//?/F:/...`，子进程无法启动；先去掉 verbatim 前缀再转正斜杠。
        // 另外 Lua script-opts 会把反斜杠当转义，也必须用正斜杠。
        let raw_path = mpv_path.to_string_lossy();
        let plain_path = raw_path
            .strip_prefix(r"\\?\")
            .or_else(|| raw_path.strip_prefix("//?/"))
            .unwrap_or(&raw_path);
        let mpv_path_lua = plain_path.replace('\\', "/");
        args.push(format!(
            "--script-opts-append=thumbfast-mpv_path={}",
            mpv_path_lua
        ));
        // mpv 的 --playlist-start 是 0-based（实测：传 1 播的是播放列表第 2 项），
        // 与 start_index（数组下标）同口径，无需 +1。
        args.push(format!("--playlist-start={}", start_index));
        for sub in &sub_files {
            args.push(format!("--sub-file={}", sub));
        }
        if start_seconds > 0 {
            // 续播位置不能再用 --start：它是逐文件生效的选项，切到下一集时
            // 会再次套用上一集的起播位置（表现为下一集进度条停在上集位置），
            // 且运行时无法清零。改由 fntv_resume.lua 在首个文件加载后 seek 一次。
            args.push(format!(
                "--script-opts-append=fntv_resume-resume-seconds={}",
                start_seconds
            ));
        }
        args.push(playlist_path.clone());

        // 自己接管 stdio，避免管道写满导致 MPV 阻塞。
        // stderr 落盘到临时文件：既避免管道写满，又保留排障信息
        // （MPV 启动失败/解码异常只有 stderr 里有）。
        let log_path = std::env::temp_dir().join(format!("fntv-mpv-{}.log", uuid::Uuid::new_v4()));
        let log_file = std::fs::File::create(&log_path).ok();
        let mut command = Command::new(&mpv_path);
        command
            .args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(match log_file {
                Some(f) => Stdio::from(f),
                None => Stdio::null(),
            });
        tracing::info!("启动 MPV: {:?} {:?}", mpv_path, args);
        tracing::info!("MPV 日志: {}", log_path.display());
        let child = command
            .spawn()
            .map_err(|e| format!("启动 MPV 失败: {}", e))?;

        let child_slot = self.child.clone();
        *child_slot.lock().unwrap() = Some(child);
        self.running.store(true, Ordering::SeqCst);

        let app = app.clone();
        let guids = item_guids;
        let pending = self.pending.clone();
        let cmd_slot = self.cmd_tx.clone();
        let running = Arc::new(AtomicBool::new(true));
        let last_status = self.last_status.clone();
        let handler = self.progress_handler.lock().unwrap().clone();

        tauri::async_runtime::spawn(async move {
            let result = ipc_loop(
                app.clone(),
                pipe_name,
                guids,
                start_index,
                pending,
                cmd_slot,
                running,
                last_status,
                handler,
                child_slot,
            )
            .await;
            if let Err(e) = result {
                tracing::error!("MPV IPC 循环异常: {}", e);
            }
            let _ = std::fs::remove_file(&playlist_path);
        });
        Ok(())
    }

    /// 向 MPV 发送命令并等待带 request_id 的响应。
    async fn command(&self, payload: serde_json::Value) -> Result<serde_json::Value, String> {
        let id = self.next_request_id.fetch_add(1, Ordering::SeqCst);
        let mut payload = payload;
        payload["request_id"] = serde_json::json!(id);

        let tx = self
            .cmd_tx
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| "MPV 未运行或 IPC 尚未就绪".to_string())?;
        tx.send(payload.to_string())
            .map_err(|e| format!("写入 MPV IPC 失败: {}", e))?;

        let (resp_tx, resp_rx) = tokio::sync::oneshot::channel();
        self.pending.lock().unwrap().insert(id, resp_tx);

        let result = tokio::time::timeout(REQUEST_TIMEOUT, resp_rx)
            .await
            .map_err(|_| format!("MPV 命令超时: {}", payload))?
            .map_err(|_| "MPV IPC 响应通道关闭".to_string());

        // 超时/异常时清理残留，避免分发表泄漏
        self.pending.lock().unwrap().remove(&id);
        result
    }

    pub async fn get_property(&self, name: &str) -> Result<serde_json::Value, String> {
        let resp = self
            .command(serde_json::json!({ "command": ["get_property", name] }))
            .await?;
        if resp.get("error").and_then(|v| v.as_str()) == Some("success") {
            Ok(resp.get("data").cloned().unwrap_or(serde_json::Value::Null))
        } else {
            Err(format!("get_property {} 失败: {:?}", name, resp.get("error")))
        }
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

    pub async fn current_position(&self) -> Result<f64, String> {
        self.get_property("time-pos")
            .await?
            .as_f64()
            .ok_or_else(|| "time-pos 不是数值".to_string())
    }

    pub fn stop(&self) {
        self.running.store(false, Ordering::SeqCst);
        if let Some(tx) = self.cmd_tx.lock().unwrap().as_ref() {
            let _ = tx.send(serde_json::json!({ "command": ["quit"] }).to_string());
        }
        if let Some(mut child) = self.child.lock().unwrap().take() {
            // 先给 mpv 一小段时间优雅退出：`quit` 会触发 Lua 脚本的 shutdown 事件，
            // thumbfast 借此时机关闭常驻的缩略图子进程。之前的实现发出 quit 后
            // 立刻强杀，脚本来不及清理，会导致缩略图 mpv 进程残留在后台。
            let deadline = std::time::Instant::now() + std::time::Duration::from_millis(300);
            let mut exited = false;
            while std::time::Instant::now() < deadline {
                match child.try_wait() {
                    Ok(Some(_)) => {
                        exited = true;
                        break;
                    }
                    Ok(None) => std::thread::sleep(std::time::Duration::from_millis(10)),
                    Err(_) => break,
                }
            }
            if !exited {
                // 超时或 IPC 不可用时兜底强杀
                let _ = child.kill();
                let _ = child.wait();
            }
        }
        self.item_guids.lock().unwrap().clear();
    }

    /// 播放结束或异常退出后清理状态
    pub fn mark_stopped(&self) {
        self.running.store(false, Ordering::SeqCst);
        *self.cmd_tx.lock().unwrap() = None;
        self.pending.lock().unwrap().clear();
        *self.last_status.lock().unwrap() = None;
    }
}

struct MpvPaths {
    exe: std::path::PathBuf,
    /// 实际传给 --config-dir 的配置目录（用户目录，可写）
    config_dir: Option<std::path::PathBuf>,
}

/// 定位内置 MPV，并把随包的 portable_config 同步到用户目录。
/// 与原仓库一致：配置写到 %APPDATA%\mpv，避免往安装目录写入运行时状态。
fn resolve_mpv(resource_dir: &str) -> MpvPaths {
    let mut candidates: Vec<std::path::PathBuf> = Vec::new();
    if !resource_dir.is_empty() {
        let root = std::path::Path::new(resource_dir);
        candidates.push(root.join("fntv-mpv"));
        candidates.push(root.join("resources").join("fntv-mpv"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("fntv-mpv"));
            candidates.push(dir.join("resources").join("fntv-mpv"));
        }
    }

    for dir in candidates {
        let exe = dir.join("mpv.exe");
        if exe.exists() {
            let bundled_config = dir.join("portable_config");
            let config_dir = prepare_user_config(&bundled_config);
            tracing::info!(
                "MPV 路径: {:?}，配置目录: {:?}",
                exe,
                config_dir.clone().unwrap_or_else(|| bundled_config.clone())
            );
            return MpvPaths { exe, config_dir };
        }
    }

    tracing::error!("未找到内置 MPV，回退到 PATH 中的 mpv.exe");
    MpvPaths {
        exe: std::path::PathBuf::from("mpv.exe"),
        config_dir: None,
    }
}

/// 预热 MPV：应用启动时先空跑一次 `--version`，把 mpv.exe / 依赖 DLL 与配置
/// 提前载入系统缓存，避免首次点击播放时因冷启动（磁盘读取、杀毒扫描）明显等待。
pub fn prewarm(resource_dir: &str) {
    let paths = resolve_mpv(resource_dir);
    let mut command = Command::new(&paths.exe);
    command.arg("--version");
    if let Some(dir) = paths.config_dir.as_ref() {
        command.arg(format!("--config-dir={}", dir.to_string_lossy()));
    }
    command
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    match command.spawn() {
        Ok(mut child) => {
            let _ = child.wait();
            tracing::info!("MPV 预热完成: {:?}", paths.exe);
        }
        Err(e) => tracing::warn!("MPV 预热失败: {}", e),
    }
}

/// 把随包配置同步到 %APPDATA%\mpv（只补齐缺失文件，不覆盖用户改动）。
fn prepare_user_config(bundled: &std::path::Path) -> Option<std::path::PathBuf> {
    if !bundled.exists() {
        return None;
    }
    let base = std::env::var_os("APPDATA")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config")))?;
    let user_dir = base.join("mpv");

    // 先补齐所有缺失文件（用户目录初始化）
    if let Err(e) = copy_missing(bundled, &user_dir) {
        tracing::warn!("同步 MPV 配置失败，直接使用随包配置: {}", e);
        return Some(bundled.to_path_buf());
    }

    // 应用托管的脚本/配置必须随版本强制覆盖，否则升级后仍读旧文件。
    // 对齐原仓库 synchronizeMpvConfig 的思路（托管文件覆盖，用户文件保留）。
    for managed in MANAGED_CONFIG_FILES {
        let src = bundled.join(managed);
        let dst = user_dir.join(managed);
        if let Some(parent) = dst.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        match std::fs::copy(&src, &dst) {
            Ok(_) => tracing::debug!("同步托管 MPV 配置: {}", managed),
            Err(e) => tracing::warn!("同步托管 MPV 配置失败 {}: {}", managed, e),
        }
    }

    cleanup_stale_script_dirs(&user_dir);

    Some(user_dir)
}

/// 由应用托管、每次启动必须用随包版本覆盖的文件（相对 portable_config）。
/// 只列脚本和我们改过的配置；用户自己的 mpv.conf / input.conf 保持不动。
const MANAGED_CONFIG_FILES: &[&str] = &[
    "script-opts/uosc.conf",
    "script-opts/thumbfast.conf",
    "scripts/thumbfast.lua",
    // 自定义脚本：无边框窗口的最大化（保留任务栏）
    "scripts/fntv_winmax.lua",
    // 自定义脚本：起播续播定位（避免 --start 影响后续切集）
    "scripts/fntv_resume.lua",
    // 自定义脚本：字幕轨道记忆与中文字幕自动选择（按 itemGuid 持久化）
    "scripts/fntv_tracks.lua",
    // 改过最大化按钮行为，必须随版本覆盖，否则升级无效
    "scripts/uosc/elements/TopBar.lua",
    // 暂停时中央显示大播放按钮（改过图标与样式）
    "scripts/uosc/elements/PauseIndicator.lua",
    // 弹幕：网桥脚本、插件加载入口与开关配置必须随版本覆盖，否则升级后仍走旧的自动匹配逻辑
    "scripts/fntv_danmaku.lua",
    "scripts/uosc_danmaku/main.lua",
    "scripts/uosc_danmaku/modules/options.lua",
    "script-opts/uosc_danmaku.conf",
];

/// 旧版本把 thumbfast 放成 scripts/thumbfast/thumbfast.lua，升级后该目录
/// 没有 main.* 会被 mpv 当成脚本加载并报错。这里清理这种遗留目录。
fn cleanup_stale_script_dirs(user_dir: &std::path::Path) {
    let stale = user_dir.join("scripts").join("thumbfast");
    let Ok(meta) = std::fs::metadata(&stale) else {
        return;
    };
    if !meta.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(&stale) else {
        return;
    };
    let mut items: Vec<std::path::PathBuf> = Vec::new();
    for entry in entries.flatten() {
        items.push(entry.path());
    }
    // 只清理“仅含一份旧 thumbfast.lua”的目录，避免误删用户自己的脚本
    let only_stale_lua = items.iter().all(|p| {
        p.file_name().and_then(|n| n.to_str()) == Some("thumbfast.lua")
            && std::fs::metadata(p).map(|m| m.is_file()).unwrap_or(false)
    });
    if !only_stale_lua {
        return;
    }
    for item in &items {
        let _ = std::fs::remove_file(item);
    }
    match std::fs::remove_dir(&stale) {
        Ok(_) => tracing::info!("清理旧版 thumbfast 目录: {}", stale.display()),
        Err(e) => tracing::warn!("清理旧版 thumbfast 目录失败 {}: {}", stale.display(), e),
    }
}

fn copy_missing(src: &std::path::Path, dst: &std::path::Path) -> std::io::Result<()> {
    if !dst.exists() {
        std::fs::create_dir_all(dst)?;
    }
    for entry in std::fs::read_dir(src)? {
        let entry = entry?;
        let target = dst.join(entry.file_name());
        let file_type = entry.file_type()?;
        if file_type.is_dir() {
            copy_missing(&entry.path(), &target)?;
        } else if !target.exists() {
            std::fs::copy(entry.path(), &target)?;
        }
    }
    Ok(())
}

/// 写 M3U 播放列表。扩展名必须是 .m3u：MPV 会把 .m3u8 按 HLS 解析，普通列表无法加载。
fn write_m3u(urls: &[String], titles: &[String]) -> Result<String, String> {
    let path = std::env::temp_dir().join(format!("fntv-mpv-{}.m3u", uuid::Uuid::new_v4()));
    let mut content = String::from("#EXTM3U\n");
    for (index, url) in urls.iter().enumerate() {
        // EXTINF 标题会成为 MPV 的 media-title，也就是窗口标题
        let title = titles
            .get(index)
            .map(|value| value.trim())
            .filter(|value| !value.is_empty())
            .unwrap_or("FNCinema")
            .replace(['\r', '\n'], " ");
        content.push_str(&format!("#EXTINF:-1,{}\n", title));
        content.push_str(url);
        content.push('\n');
    }
    std::fs::write(&path, &content).map_err(|e| format!("写入播放列表失败: {}", e))?;
    // 保留一份固定名称，便于排查播放问题
    let _ = std::fs::write(
        std::env::temp_dir().join("fntv-mpv-latest.m3u"),
        &content,
    );
    Ok(path.to_string_lossy().to_string())
}

/// 播放结束时兜底构造最终进度快照。
/// 优先用已节流的 last_status；若播放时长不足节流间隔（如看了几秒就关），
/// 则用观察到的最新 time-pos/duration 现算一条，确保历史记录不丢。
fn final_status(
    properties: &HashMap<String, f64>,
    item_guids: &[String],
    current_index: usize,
    last_status: &StatusMap,
) -> Option<PlayStatus> {
    if let Some(status) = last_status.lock().unwrap().clone() {
        return Some(status);
    }
    let ts = properties.get("time-pos").copied().unwrap_or(0.0);
    let duration = properties.get("duration").copied().unwrap_or(0.0);
    if duration <= 0.0 {
        return None;
    }
    let guid = item_guids.get(current_index).filter(|g| !g.is_empty())?.clone();
    Some(PlayStatus {
        item_guid: guid,
        ts: ts.floor() as u64,
        duration: duration.floor() as u64,
        percentage: ((ts / duration) * 100.0).floor() as u32,
    })
}

/// 轮询请求的 request_id 起点（与业务命令的 request_id 区分）。
const POLL_REQUEST_ID_BASE: u64 = 1_000_000;

/// 轮询时属性名与 request_id 的对应。
/// 轮询按 ["time-pos", "duration", "path"] 顺序发送，request_id 依次 +1，
/// 因此偏移 1 → time-pos、2 → duration、0（第三轮）→ path。
fn poll_property_name(id: u64) -> &'static str {
    match (id - POLL_REQUEST_ID_BASE) % 3 {
        1 => "time-pos",
        2 => "duration",
        _ => "path",
    }
}

/// 处理一个属性值（property-change 事件与轮询响应共用）。
#[allow(clippy::too_many_arguments)]
fn apply_property(
    app: &AppHandle,
    properties: &mut HashMap<String, f64>,
    current_path: &mut String,
    current_index: &mut usize,
    last_report: &mut std::time::Instant,
    prop: &str,
    value: serde_json::Value,
    item_guids: &[String],
    last_status: &StatusMap,
    handler: &Option<ProgressHandler>,
) {
    match prop {
        "playlist-pos" => {
            if let Some(v) = value.as_f64() {
                *current_index = v as usize;
            }
        }
        "path" => {
            if let Some(url) = value.as_str() {
                if url != current_path {
                    *current_path = url.to_string();
                    crate::progress::set_item_from_url(app, current_path);
                }
            }
        }
        "time-pos" | "duration" => {
            let Some(v) = value.as_f64() else { return };
            // NaN（未开始播放时 mpv 返回 NaN）会污染快照，必须过滤
            if !v.is_finite() {
                return;
            }
            properties.insert(prop.to_string(), v);
            let ts = properties.get("time-pos").copied().unwrap_or(0.0);
            let duration = properties.get("duration").copied().unwrap_or(0.0);
            if duration <= 0.0 {
                return;
            }
            // 服务端「继续观看」回传：首帧即记一次，之后按节流回传，
            // 切集由 path 变化触发结算（见 crate::progress）。
            crate::progress::tick(app, current_path, ts, duration, false);
            let Some(guid) = item_guids.get(*current_index).filter(|g| !g.is_empty()) else {
                return;
            };
            let throttled = std::time::Instant::now()
                .duration_since(*last_report)
                .as_millis()
                < PROGRESS_THROTTLE_MS as u128;
            let status = PlayStatus {
                item_guid: guid.clone(),
                ts: ts.floor() as u64,
                duration: duration.floor() as u64,
                percentage: ((ts / duration) * 100.0).floor() as u32,
            };
            *last_status.lock().unwrap() = Some(status.clone());
            if throttled {
                return;
            }
            let _ = app.emit("mpv-progress", status.clone());
            if let Some(handler) = handler.as_ref() {
                handler(status);
            }
            *last_report = std::time::Instant::now();
        }
        _ => {}
    }
}

#[cfg(windows)]
#[allow(clippy::too_many_arguments)]
async fn ipc_loop(
    app: AppHandle,
    pipe_name: String,
    item_guids: Vec<String>,
    start_index: usize,
    pending: PendingMap,
    cmd_slot: Arc<Mutex<Option<CmdSender>>>,
    running: Arc<AtomicBool>,
    last_status: StatusMap,
    handler: Option<ProgressHandler>,
    child_slot: ChildSlot,
) -> Result<(), String> {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::windows::named_pipe::ClientOptions;

    // MPV 启动需要时间（加载 portable_config 脚本），pipe 可能尚未创建。
    // 期间统一重试，避免错过 IPC 就绪时机。
    let mut attempts: u32 = 0;
    let client = loop {
        match ClientOptions::new().open(&pipe_name) {
            Ok(c) => break c,
            Err(e) if attempts < 150 => {
                if attempts % 10 == 0 {
                    tracing::debug!("等待 MPV IPC 就绪 ({} 次): {}", attempts, e);
                }
                attempts += 1;
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
            Err(e) => return Err(format!("连接 MPV IPC 失败: {}", e)),
        }
    };
    tracing::info!("MPV IPC 已连接");
    let (reader, mut writer) = tokio::io::split(client);

    // 命令写端：独立 mpsc，避免与读循环争用 writer
    let (cmd_tx, mut cmd_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    *cmd_slot.lock().unwrap() = Some(cmd_tx);

    // 关键坑：observe_property 的 id 会被覆盖 —— 同一个 id 重复订阅时，
    // 前一个观察立即失效（mpv 手册：If an id is already in use, it will be overwritten）。
    // 之前所有属性都用 id=1，结果只有最后一个 media-title 生效，
    // time-pos / duration / path 全部收不到事件 → 进度快照恒为 null → 从不回传。
    // 因此每个属性必须用独立 id。
    for (idx, prop) in ["time-pos", "duration", "playlist-pos", "path", "media-title"]
        .iter()
        .enumerate()
    {
        let id = idx as i64 + 1;
        let cmd = serde_json::json!({ "command": ["observe_property", id, prop] });
        writer
            .write_all(format!("{}\n", cmd).as_bytes())
            .await
            .map_err(|e| format!("订阅 {} 失败: {}", prop, e))?;
    }

    let mut properties: HashMap<String, f64> = HashMap::new();
    let mut current_index: usize = start_index;
    /// 当前播放的代理直链 URL（切集判定依据）
    let mut current_path = String::new();
    let mut last_report =
        std::time::Instant::now() - std::time::Duration::from_millis(PROGRESS_THROTTLE_MS);
    let mut ticker = tokio::time::interval(std::time::Duration::from_millis(500));
    // 主动轮询间隔：即使 property 观察事件失效，也能拿到播放位置。
    let mut last_poll = std::time::Instant::now() - std::time::Duration::from_secs(1);
    // 轮询用的 request_id 计数器（与观察 id 分开，避免与观察响应混淆）
    let mut poll_id: u64 = POLL_REQUEST_ID_BASE;

    // 关键坑：不能在 select! 里直接 await reader.read_line()。
    // select! 会随机选就绪分支，一旦 ticker 分支先赢，read_line 被取消，
    // 已经从管道读到的半行数据会丢失 → JSON 解析失败被静默丢弃 →
    // 表现为"MPV 在播但 time-pos 永远收不到"。
    // 解决：把读取放到独立 task，用 channel 传完整行，读取永不被打断。
    let (line_tx, mut line_rx) = tokio::sync::mpsc::unbounded_channel::<String>();
    tokio::spawn(async move {
        let mut buf = BufReader::new(reader);
        let mut line = String::new();
        loop {
            line.clear();
            match buf.read_line(&mut line).await {
                Ok(0) => break, // 管道关闭
                Ok(_) => {
                    let trimmed = line.trim().to_string();
                    if !trimmed.is_empty() && line_tx.send(trimmed).is_err() {
                        break;
                    }
                }
                Err(e) => {
                    tracing::warn!("读取 MPV IPC 失败: {}", e);
                    break;
                }
            }
        }
    });

    loop {
        tokio::select! {
            Some(cmd) = cmd_rx.recv() => {
                if let Err(e) = writer.write_all(format!("{}\n", cmd).as_bytes()).await {
                    tracing::warn!("写 IPC 命令失败: {}", e);
                }
            }
            Some(raw) = line_rx.recv() => {
                let msg: serde_json::Value = match serde_json::from_str(&raw) {
                    Ok(v) => v,
                    Err(e) => {
                        tracing::debug!("解析 MPV IPC 消息失败: {} ({})", e, &raw[..raw.len().min(120)]);
                        continue;
                    }
                };
                // 带 request_id 的响应：分发表路由回对应 oneshot。
                // 轮询用的 request_id（>= POLL_REQUEST_ID_BASE）在这里就地处理，
                // 因为轮询是"拿值即用"，不需要等待方。
                if let Some(id) = msg.get("request_id").and_then(|v| v.as_u64()) {
                    if id >= POLL_REQUEST_ID_BASE {
                        if let Some(data) = msg.get("data") {
                            apply_property(
                                &app,
                                &mut properties,
                                &mut current_path,
                                &mut current_index,
                                &mut last_report,
                                poll_property_name(id),
                                data.clone(),
                                &item_guids,
                                &last_status,
                                &handler,
                            );
                        }
                        continue;
                    }
                    if let Some(tx) = pending.lock().unwrap().remove(&id) {
                        let _ = tx.send(msg);
                    }
                    continue;
                }

                let event = msg.get("event").and_then(|e| e.as_str()).unwrap_or("");
                if event != "property-change" {
                    continue;
                }
                let prop = msg.get("name").and_then(|v| v.as_str()).unwrap_or("");
                tracing::debug!("MPV 属性变化: {} = {:?}", prop, msg.get("value"));
                // media-title 才是当前播放项的真实影片名（来自播放列表 EXTINF）。
                // 窗口标题以它为唯一来源，避免 playlist-pos 初始值与实际播放项不同步。
                if prop == "media-title" {
                    if let Some(title) = msg
                        .get("value")
                        .and_then(|v| v.as_str())
                        .map(|value| value.trim())
                        .filter(|value| !value.is_empty())
                    {
                        let cmd = serde_json::json!({ "command": ["set_property", "title", title] });
                        if let Err(e) = writer.write_all(format!("{}\n", cmd).as_bytes()).await {
                            tracing::warn!("设置 MPV 窗口标题失败: {}", e);
                        }
                    }
                    continue;
                }
                // path 是当前播放的代理直链 URL：它是判断"切到了哪一集"的唯一可靠依据
                // （播放列表下标 playlist-pos 在整季连播时会与实际播放项错位）。
                if prop == "path" {
                    if let Some(url) = msg.get("value").and_then(|v| v.as_str()) {
                        if url != current_path {
                            current_path = url.to_string();
                            crate::progress::set_item_from_url(&app, &current_path);
                        }
                    }
                    continue;
                }
                if let Some(value) = msg.get("value") {
                    apply_property(
                        &app,
                        &mut properties,
                        &mut current_path,
                        &mut current_index,
                        &mut last_report,
                        prop,
                        value.clone(),
                        &item_guids,
                        &last_status,
                        &handler,
                    );
                }
            }
            _ = ticker.tick() => {
                // 主动轮询 time-pos / duration / path：
                // property 观察在部分 mpv 构建上会漏事件（尤其 GUI 模式），
                // 轮询保证进度与「继续观看」回传不依赖观察事件是否送达。
                if last_poll.elapsed() >= std::time::Duration::from_millis(1000) {
                    last_poll = std::time::Instant::now();
                    for prop in ["time-pos", "duration", "path"] {
                        poll_id += 1;
                        let cmd = serde_json::json!({
                            "command": ["get_property", prop],
                            "request_id": poll_id
                        });
                        if let Err(e) = writer.write_all(format!("{}\n", cmd).as_bytes()).await {
                            tracing::warn!("轮询 {} 失败: {}", prop, e);
                        }
                    }
                }
                // 检测 MPV 进程是否已退出
                let exited = {
                    let mut guard = child_slot.lock().unwrap();
                    match guard.as_mut() {
                        Some(child) => matches!(child.try_wait(), Ok(Some(_))),
                        None => true,
                    }
                };
                if exited {
                    tracing::info!("MPV 进程已退出");
                    // 退出结算：把最后一集的进度回传服务端，「继续观看」才有这一条。
                    crate::progress::flush(&app);
                    // 对齐原版 EXIT 事件：退出时强制回传最后一次进度。
                    // 播放不足 15 秒时 last_status 可能为空，此时取已观察到的
                    // 最新 time-pos/duration 现算一条，避免"看了几秒关掉就没记录"。
                    if let Some(status) = final_status(&properties, &item_guids, current_index, &last_status) {
                        let _ = app.emit("mpv-progress", status.clone());
                        if let Some(handler) = handler.as_ref() {
                            handler(status);
                        }
                    }
                    let _ = app.emit("mpv-exited", 0i32);
                    break;
                }
            }
        }
    }

    *cmd_slot.lock().unwrap() = None;
    pending.lock().unwrap().clear();
    running.store(false, Ordering::SeqCst);
    Ok(())
}

#[cfg(not(windows))]
#[allow(clippy::too_many_arguments)]
async fn ipc_loop(
    _app: AppHandle,
    _pipe_name: String,
    _item_guids: Vec<String>,
    _start_index: usize,
    _pending: PendingMap,
    _cmd_slot: Arc<Mutex<Option<CmdSender>>>,
    _running: Arc<AtomicBool>,
    _last_status: StatusMap,
    _handler: Option<ProgressHandler>,
    _child_slot: ChildSlot,
) -> Result<(), String> {
    Err("MPV IPC 当前仅实现 Windows named pipe".to_string())
}
