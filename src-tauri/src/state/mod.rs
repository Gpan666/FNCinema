use crate::mpv::MpvManager;
use crate::proxy::ProxyManager;
use std::sync::Mutex;

/// 全局应用状态。所有可变运行时句柄集中在此，命令层通过 Arc<AppState> 访问。
pub struct AppState {
    pub proxy: ProxyManager,
    pub mpv: MpvManager,
    /// 当前会话的飞牛 token，登录后由命令层写入
    pub token: Mutex<Option<String>>,
    /// 当前服务器 base URL
    pub base_url: Mutex<Option<String>>,
}

impl AppState {
    pub fn new() -> Self {
        Self {
            proxy: ProxyManager::new(),
            mpv: MpvManager::new(),
            token: Mutex::new(None),
            base_url: Mutex::new(None),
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
}
