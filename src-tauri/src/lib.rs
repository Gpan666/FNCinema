use std::sync::Arc;
use tauri::Manager;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

mod commands;
mod config;
mod fapi;
mod mpv;
mod proxy;
mod state;
mod tray;

use state::AppState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tracing_subscriber::registry()
        .with(tracing_subscriber::fmt::layer())
        .init();

    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            let window = app
                .get_webview_window("webui")
                .or_else(|| app.get_webview_window("main"));
            if let Some(window) = window {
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
                    // window-vibrancy 的公开 API 接受 impl HasWindowHandle，
                    // 直接传 WebviewWindow；内部用 raw_window_handle 取 HWND。
                    if apply_mica(&window, None).is_err() {
                        tracing::warn!("Mica 不可用，回退到亚克力（Windows 10 或低版本）");
                        let _ = apply_acrylic(&window, None);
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

            // 系统托盘
            if let Err(e) = tray::setup(app.handle()) {
                tracing::warn!("托盘初始化失败: {}", e);
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::login,
            commands::auto_login,
            commands::fn_id_login_url,
            commands::fn_id_extract_code,
            commands::fn_id_exchange_code,
            commands::get_saved_config,
            commands::save_config,
            commands::clear_history,
            commands::delete_history_item,
            commands::add_history_item,
            commands::get_sys_config,
            commands::get_user_info,
            commands::list_items,
            commands::get_play_info,
            commands::play,
            commands::stop_playback,
            commands::get_playback_status,
            commands::seek,
            commands::report_progress,
            commands::list_subtitles,
            commands::download_subtitles,
            commands::get_skip_info,
            commands::set_skip_info,
            commands::get_proxy_status,
            commands::minimize_window,
            commands::maximize_window,
            commands::close_window,
            commands::set_exit_mode,
            commands::get_exit_mode,
            commands::play_movie,
            commands::open_web_ui,
        ])
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::CloseRequested { api, .. } => {
                // 退出模式为 minimize 时隐藏到托盘（对齐原 getExitMode）
                if let Some(state) = window.try_state::<Arc<AppState>>() {
                    let mode = state.config.read().exit_mode.unwrap_or_else(|| "direct".to_string());
                    if mode == "minimize" {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
            tauri::WindowEvent::Destroyed => {
                if let Some(state) = window.try_state::<Arc<AppState>>() {
                    state.proxy.shutdown();
                    state.mpv.stop();
                }
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("Tauri 应用启动失败");
}
