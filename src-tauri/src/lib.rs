use std::sync::Arc;
use tauri::Manager;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

mod commands;
mod fapi;
mod mpv;
mod proxy;
mod state;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::registry()
        .with(tracing_subscriber::fmt::layer())
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .manage(Arc::new(AppState::new()))
        .setup(|app| {
            // Windows 11 Mica 材质（无边框窗口 + DWM 扩展背景）
            #[cfg(windows)]
            {
                use window_vibrancy::{apply_mica, apply_acrylic};
                if let Some(window) = app.get_webview_window("main") {
                    // Tauri 返回 windows crate 的 HWND(pub *mut c_void)；
                    // window-vibrancy 用 windows-sys 的 HWND = *mut c_void。
                    // 用 .0 取出裸指针对齐两个 crate 的类型。
                    let raw_hwnd = window.hwnd().expect("获取窗口句柄失败").0;
                    if apply_mica(raw_hwnd, None).is_err() {
                        tracing::warn!("Mica 不可用，回退到亚克力（Windows 10 或低版本）");
                        let _ = apply_acrylic(raw_hwnd, None);
                    }
                }
            }

            // 启动 Go 代理 sidecar（健康检查 + stdin 传 secret + 崩溃重启）
            let state = app.state::<Arc<AppState>>();
            let app_handle = app.handle().clone();
            let state_clone = state.inner().clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = state_clone.proxy.start(&app_handle).await {
                    tracing::error!("Go 代理启动失败: {}", e);
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::login,
            commands::get_sys_config,
            commands::get_user_info,
            commands::list_items,
            commands::get_play_info,
            commands::play,
            commands::stop_playback,
            commands::get_playback_status,
            commands::seek,
            commands::report_progress,
            commands::get_proxy_status,
            commands::minimize_window,
            commands::maximize_window,
            commands::close_window,
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if let Some(state) = window.try_state::<Arc<AppState>>() {
                    state.proxy.shutdown();
                    state.mpv.stop();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("Tauri 应用启动失败");
}
