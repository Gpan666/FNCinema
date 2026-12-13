//! 配置持久化：对齐原 src/modules/fn_config/config.ts。
//! - 明文配置存 ~/.fntv/config.json（与原版同路径，便于迁移老用户）
//! - 敏感数据（token / 密码 / proxy secret）存系统凭据管理器（keyring）
//! 原版用 electron safeStorage + 固定密钥 AES；这里改用 OS 原生凭据存储，更安全。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

const KEYRING_SERVICE: &str = "com.qiaokes.fntv.tauri";
const HISTORY_LIMIT: usize = 5;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub account: Option<String>,
    pub domain: Option<String>,
    pub access_code: Option<String>,
    pub use_https: Option<bool>,
    pub history: Vec<HistoryItem>,
    pub hide_original_play_button: Option<bool>,
    pub nas_proxy_enabled: Option<bool>,
    pub exit_mode: Option<String>,
    /// TMDB API Key（v3 key 或 v4 Bearer Token）
    pub tmdb_api_key: Option<String>,
    /// 访问 TMDB 时使用的代理，例如 http://192.168.5.219:7890
    pub tmdb_proxy: Option<String>,
    /// 弹幕聚合服务地址（danmu_api，兼容弹弹play 协议）
    /// 例如 http://<服务器IP>:9321/<TOKEN>
    pub danmaku_api_server: Option<String>,
    /// 弹幕源平台优先级（danmu_api 的 @平台 语法），如 qiyi / tencent / youku / bilibili
    pub danmaku_platform: Option<String>,
    /// 全局弹幕样式：字号
    pub danmaku_font_size: Option<u32>,
    /// 全局弹幕样式：透明度（0.1-1）
    pub danmaku_opacity: Option<f64>,
    /// 全局弹幕样式：描边（0-4）
    pub danmaku_outline: Option<f64>,
    /// 全局弹幕样式：阴影（0-4）
    pub danmaku_shadow: Option<f64>,
    /// 全局弹幕样式：滚动时长（秒）
    pub danmaku_scroll_time: Option<u32>,
    /// 全局弹幕样式：显示范围（0.3-1）
    pub danmaku_display_area: Option<f64>,
    /// 全局弹幕样式：加粗
    pub danmaku_bold: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryItem {
    pub domain: String,
    pub account: String,
    pub access_code: Option<String>,
    pub use_https: Option<bool>,
}

pub struct ConfigStore {
    path: PathBuf,
}

impl ConfigStore {
    pub fn new() -> Self {
        let home = std::env::var("USERPROFILE")
            .or_else(|_| std::env::var("HOME"))
            .unwrap_or_else(|_| ".".to_string());
        Self {
            path: PathBuf::from(home).join(".fntv").join("config.json"),
        }
    }

    pub fn read(&self) -> Config {
        match std::fs::read_to_string(&self.path) {
            Ok(s) => serde_json::from_str(&s).unwrap_or_default(),
            Err(_) => Config::default(),
        }
    }

    pub fn write(&self, config: &Config) -> Result<(), String> {
        if let Some(parent) = self.path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败: {}", e))?;
        }
        let json = serde_json::to_string_pretty(config)
            .map_err(|e| format!("序列化配置失败: {}", e))?;
        std::fs::write(&self.path, json).map_err(|e| format!("写入配置失败: {}", e))
    }

    /// 保存登录信息（token 存 keyring，其余存 JSON）
    pub fn save_session(
        &self,
        account: &str,
        domain: &str,
        token: &str,
        access_code: Option<&str>,
    ) -> Result<(), String> {
        self.set_secret("token", token)?;
        let mut cfg = self.read();
        cfg.account = Some(account.to_string());
        cfg.domain = Some(domain.to_string());
        cfg.access_code = access_code.map(|s| s.to_string());
        cfg.use_https = Some(domain.starts_with("https://"));
        self.write(&cfg)
    }

    pub fn add_history(&self, item: HistoryItem) -> Result<(), String> {
        let mut cfg = self.read();
        cfg.history.retain(|h| !(h.domain == item.domain && h.account == item.account));
        cfg.history.insert(0, item);
        cfg.history.truncate(HISTORY_LIMIT);
        self.write(&cfg)
    }

    pub fn clear_history(&self) -> Result<(), String> {
        let mut cfg = self.read();
        cfg.history.clear();
        self.write(&cfg)
    }

    pub fn delete_history(&self, domain: &str, account: &str) -> Result<(), String> {
        let mut cfg = self.read();
        cfg.history
            .retain(|h| !(h.domain == domain && h.account == account));
        self.write(&cfg)
    }

    /// 读取 token。优先 keyring，失败时尝试从旧版 config.json 迁移。
    pub fn get_token(&self) -> Option<String> {
        if let Ok(t) = self.get_secret("token") {
            if !t.is_empty() {
                return Some(t);
            }
        }
        // 迁移老版本：config.json 里可能还有明文 token 字段
        let json = std::fs::read_to_string(&self.path).ok()?;
        let value: serde_json::Value = serde_json::from_str(&json).ok()?;
        let token = value.get("token")?.as_str()?.to_string();
        if token.is_empty() {
            return None;
        }
        let _ = self.set_secret("token", &token);
        let mut cfg: serde_json::Value = value;
        if let Some(obj) = cfg.as_object_mut() {
            obj.remove("token");
        }
        let _ = std::fs::write(&self.path, serde_json::to_string_pretty(&cfg).unwrap_or_default());
        Some(token)
    }

    /// 清除登录信息（token 从 keyring 删除，其余字段清空）。
    pub fn clear_session(&self) -> Result<(), String> {
        if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, "token") {
            let _ = entry.delete_credential();
        }
        let mut cfg = self.read();
        cfg.account = None;
        cfg.domain = None;
        cfg.access_code = None;
        self.write(&cfg)
    }

    pub fn set_secret(&self, key: &str, value: &str) -> Result<(), String> {        keyring::Entry::new(KEYRING_SERVICE, key)
            .map_err(|e| format!("打开凭据存储失败: {}", e))?
            .set_password(value)
            .map_err(|e| format!("保存凭据失败: {}", e))
    }

    pub fn get_secret(&self, key: &str) -> Result<String, String> {
        keyring::Entry::new(KEYRING_SERVICE, key)
            .map_err(|e| format!("打开凭据存储失败: {}", e))?
            .get_password()
            .map_err(|e| format!("读取凭据失败: {}", e))
    }

    /// 生成或读取 proxy secret：64 位 hex，与 Go 侧 22345 端口鉴权对齐。
    pub fn proxy_secret(&self) -> Result<String, String> {
        if let Ok(s) = self.get_secret("proxy-secret") {
            if is_valid_proxy_secret(&s) {
                return Ok(s);
            }
        }
        // 4 个 UUID v4 = 128 hex 字符，截半得到 64 位 hex secret
        let mut secret = String::with_capacity(64);
        while secret.len() < 64 {
            secret.push_str(&uuid::Uuid::new_v4().simple().to_string());
        }
        secret.truncate(64);
        self.set_secret("proxy-secret", &secret)?;
        Ok(secret)
    }
}

fn is_valid_proxy_secret(value: &str) -> bool {
    value.len() == 64 && value.chars().all(|c| c.is_ascii_hexdigit())
}
