use crate::config::ConfigStore;
use crate::fapi::{AccessCodeSession, AccessGrants, FnClient, SubtitleManager};
use crate::mpv::MpvManager;
use crate::proxy::ProxyManager;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// 全局应用状态。所有可变运行时句柄集中在此，命令层通过 Arc<AppState> 访问。
pub struct AppState {
    pub config: ConfigStore,
    pub proxy: ProxyManager,
    pub mpv: MpvManager,
    pub grants: Arc<AccessGrants>,
    pub access_code: AccessCodeSession,
    pub fapi: FnClient,
    pub subtitles: SubtitleManager,
    /// 当前会话的飞牛 token，登录后由命令层写入
    pub token: Mutex<Option<String>>,
    /// 当前服务器 base URL
    pub base_url: Mutex<Option<String>>,
    /// 首页图片缓存：key = path@width，value = data URL
    pub image_cache: Mutex<HashMap<String, String>>,
}

impl AppState {
    pub fn new() -> Self {
        let grants = Arc::new(AccessGrants::new());
        let config = ConfigStore::new();
        let secret = config
            .proxy_secret()
            .unwrap_or_else(|e| {
                tracing::warn!("无法持久化 proxy secret，使用临时值: {}", e);
                uuid::Uuid::new_v4().simple().to_string()
            });
        Self {
            proxy: ProxyManager::new(secret),
            config,
            mpv: MpvManager::new(),
            access_code: AccessCodeSession::new(grants.clone()),
            grants,
            fapi: FnClient::new(),
            subtitles: SubtitleManager::new(),
            token: Mutex::new(None),
            base_url: Mutex::new(None),
            image_cache: Mutex::new(HashMap::new()),
        }
    }

    pub fn set_session(&self, base_url: String, token: String) {
        *self.base_url.lock().unwrap() = Some(base_url);
        *self.token.lock().unwrap() = Some(token);
    }

    pub fn session(&self) -> Option<(String, String)> {
        let url = self.base_url.lock().unwrap().clone()?;
        let token = self.token.lock().unwrap().clone()?;
        Some((url, token))
    }

    /// 带访问码 Cookie 的 API 客户端（访问码场景下接口需要该 Cookie）。
    pub fn client(&self) -> FnClient {
        let base = self.base_url.lock().unwrap().clone().unwrap_or_default();
        let cookie = self.grants.get(&base);
        FnClient::with_cookie(if cookie.is_empty() { None } else { Some(cookie) })
    }
}
