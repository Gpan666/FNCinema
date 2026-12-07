//! 官方 Web UI 窗口：承载飞牛影视页面（海报、侧边栏等完整功能）。
//!
//! 关键约束：Tauri 2 中在命令处理期间创建窗口会阻塞主线程（窗口创建需要事件循环），
//! 因此 webui 窗口统一在 setup 阶段创建，登录后仅执行导航与显示。

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// 注入脚本：对每个文档生效（含导航到远程后的文档），负责恢复登录态与接管播放。
const INJECT_SCRIPT: &str = include_str!("../resources/webui-inject.js");

/// 创建承载官方 Web UI 的窗口（初始加载本地空白页，登录后再导航到服务器）。
/// 保留系统标题栏，确保任何情况下用户都能关闭/最小化窗口。
pub fn create_window(app: &AppHandle) -> Result<(), String> {
    if app.get_webview_window("webui").is_some() {
        return Ok(());
    }
    WebviewWindowBuilder::new(app, "webui", WebviewUrl::App("blank.html".into()))
        .title("飞牛影视")
        .visible(false)
        .inner_size(1400.0, 800.0)
        .min_inner_size(900.0, 600.0)
        .initialization_script(INJECT_SCRIPT)
        .build()
        .map(|_| ())
        .map_err(|e| format!("创建 Web UI 窗口失败: {}", e))
}
