//! Go 代理 sidecar 管理。
//! 复用原 fntv-electron 的 src/modules/proxy（gin，监听 127.0.0.1:22345）。
//! 关键点：secret 走 stdin 传递，绝不进命令行参数或环境变量；
//! 启动后必须等待健康检查通过才算就绪；异常退出触发有限次重启。

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::AppHandle;
use tauri_plugin_shell::process::{CommandChild, CommandEvent};
use tauri_plugin_shell::ShellExt;

const PROXY_PORT: u16 = 22345;
const HEALTH_PATH: &str = "/health";
const MAX_RESTART: u32 = 5;
const RESTART_DELAY: Duration = Duration::from_secs(3);

pub struct ProxyManager {
    child: Mutex<Option<CommandChild>>,
    secret: String,
    shutting_down: AtomicBool,
    restarts: Mutex<u32>,
}

impl ProxyManager {
    pub fn new(secret: String) -> Self {
        Self {
            child: Mutex::new(None),
            // 64 位 hex，由 ConfigStore::proxy_secret() 从 keyring 读取或生成
            secret,
            shutting_down: AtomicBool::new(false),
            restarts: Mutex::new(0),
        }
    }

    pub fn secret(&self) -> &str {
        &self.secret
    }

    /// 启动 sidecar 并阻塞至健康检查通过。
    pub async fn start(&self, app: &AppHandle) -> Result<(), String> {
        // 已有健康实例则复用（对应原 probeProxyHealth 的反重入逻辑）
        if self.health_check().await {
            tracing::info!("检测到已运行的 Go 代理，复用端口 {}", PROXY_PORT);
            return Ok(());
        }

        self.spawn(app).await?;
        Ok(())
    }

    async fn spawn(&self, app: &AppHandle) -> Result<(), String> {
        let shell = app.shell();
        let (mut rx, child) = shell
            .sidecar("proxy")
            .map_err(|e| format!("找不到 proxy sidecar: {}", e))?
            .spawn()
            .map_err(|e| format!("spawn proxy 失败: {}", e))?;

        // secret 写入 stdin（CommandChild::write），Go 侧 ReadString('\n') 读取
        let mut child = child;
        child
            .write(format!("{}\n", self.secret).as_bytes())
            .map_err(|e| format!("写入 secret 失败: {}", e))?;

        *self.child.lock().unwrap() = Some(child);

        // 必须持续消费 stdout/stderr，否则管道写满会阻塞子进程
        tauri::async_runtime::spawn(async move {
            while let Some(event) = rx.recv().await {
                match event {
                    CommandEvent::Stdout(data) | CommandEvent::Stderr(data) => {
                        tracing::debug!("proxy: {}", String::from_utf8_lossy(&data).trim());
                    }
                    CommandEvent::Terminated(payload) => {
                        tracing::warn!("proxy 退出: code={:?} signal={:?}", payload.code, payload.signal);
                    }
                    CommandEvent::Error(err) => {
                        tracing::error!("proxy 事件错误: {}", err);
                    }
                    _ => {}
                }
            }
        });

        // 等待健康检查，最多 10s（对应原 waitForProxyHealth(10000)）
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        while tokio::time::Instant::now() < deadline {
            if self.health_check().await {
                tracing::info!("Go 代理就绪，端口 {}", PROXY_PORT);
                *self.restarts.lock().unwrap() = 0;
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(300)).await;
        }

        Err(format!(
            "proxy 健康检查超时，请确认端口 {} 未被占用且 proxy.exe 已放入 src-tauri/binaries/",
            PROXY_PORT
        ))
    }

    /// 由前端探活调用：若进程已死且非主动关闭，则重启。
    pub async fn restart_if_dead(&self, app: &AppHandle) -> Result<bool, String> {
        if self.shutting_down.load(Ordering::SeqCst) {
            return Ok(false);
        }
        if self.health_check().await {
            return Ok(false);
        }

        let attempt = {
            let mut count = self.restarts.lock().unwrap();
            if *count >= MAX_RESTART {
                return Err(format!("proxy 连续重启 {} 次仍失败，请检查日志", MAX_RESTART));
            }
            *count += 1;
            *count
        };
        tracing::warn!("proxy 不健康，第 {} 次重启", attempt);
        self.shutdown();
        tokio::time::sleep(RESTART_DELAY).await;
        self.spawn(app).await?;
        Ok(true)
    }

    pub async fn is_healthy(&self) -> bool {
        self.health_check().await
    }

    async fn health_check(&self) -> bool {
        let url = format!("http://127.0.0.1:{}{}", PROXY_PORT, HEALTH_PATH);
        match reqwest::Client::builder()
            .timeout(Duration::from_millis(800))
            .build()
        {
            Ok(client) => match client
                .get(&url)
                .header("X-FNTV-Proxy-Secret", &self.secret)
                .send()
                .await
            {
                Ok(resp) => resp.status().is_success(),
                Err(_) => false,
            },
            Err(_) => false,
        }
    }

    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().take() {
            let _ = child.kill();
        }
    }

    /// 注册播放会话：把 token/account/domain/cookie 交给 Go 代理换取一次性 session。
    /// 对应原 proxySession.registerPlaybackSession。
    pub async fn register_session(
        &self,
        base_url: &str,
        token: &str,
        account: &str,
        item_guids: &[String],
        skip_verify: bool,
        use_nas_local: bool,
    ) -> Result<String, String> {
        let url = format!("http://127.0.0.1:{}/api/v1/session", PROXY_PORT);
        let client = reqwest::Client::new();
        let payload = serde_json::json!({
            "token": token,
            "account": account,
            "domain": base_url,
            "accessCookie": "",
            "skipVerify": skip_verify,
            "useNasLocal": use_nas_local,
            "itemGuids": item_guids,
        });
        let resp = client
            .post(&url)
            .header("X-FNTV-Proxy-Secret", &self.secret)
            .json(&payload)
            .send()
            .await
            .map_err(|e| format!("注册播放会话失败: {}", e))?;

        if !resp.status().is_success() {
            return Err(format!("注册播放会话被拒: HTTP {}", resp.status()));
        }
        let body: serde_json::Value = resp
            .json()
            .await
            .map_err(|e| format!("解析 session 响应失败: {}", e))?;
        body.get("session")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .ok_or_else(|| "响应缺少 session 字段".to_string())
    }

    /// 构造 MPV 可直接播放的代理 URL
    pub fn playback_url(&self, item_guid: &str, session: &str, source_index: u32) -> String {
        format!(
            "http://127.0.0.1:{}/api/v1/playvideo/{}?session={}&sourceIndex={}",
            PROXY_PORT, item_guid, session, source_index
        )
    }
}

impl Drop for ProxyManager {
    /// 进程退出（含正常析构路径）时结束代理，避免残留孤儿进程占住端口
    fn drop(&mut self) {
        self.shutdown();
    }
}
