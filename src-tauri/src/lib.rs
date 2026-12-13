use std::sync::Arc;
use tauri::Manager;
use tracing_subscriber::layer::SubscriberExt;
use tracing_subscriber::util::SubscriberInitExt;

mod commands;
mod config;
mod fapi;
mod mpv;
mod progress;
mod proxy;
mod state;
mod tmdb;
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
            let state_for_proxy = state_clone.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = state_for_proxy.proxy.start(&app_handle).await {
                    tracing::error!("Go 代理启动失败: {}", e);
                }
            });

            // 预热内置 MPV（提前加载 exe/DLL 与配置缓存），缩短首次点击播放的等待
            {
                let resource_dir = app
                    .path()
                    .resource_dir()
                    .map(|p| p.to_string_lossy().to_string())
                    .unwrap_or_default();
                std::thread::spawn(move || crate::mpv::prewarm(&resource_dir));
            }

            // 播放进度回传 NAS。
            // 「继续观看」= 服务端 play/list 台账，必须走 play/record 且字段齐全
            // （缺 media_guid/video_guid/... 服务端返回 Invalid Params，记录不落库）。
            // 统一由 crate::progress 负责：首帧即记一次、播放中 15s 节流、
            // 切集按 mpv path 结算、退出时结算。
            // 这里不再注册旧的 progress_handler，避免与 progress 模块重复回传。
            {
                let state = state_clone.clone();
                state.mpv.set_progress_handler(Arc::new(move |_status: crate::mpv::PlayStatus| {
                    // 保留空实现位：前端进度条事件走 app.emit("mpv-progress")，
                    // 服务端回传不再经由这里。
                }));
            }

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
            commands::play_progress,
            commands::home_data,
            commands::fetch_image,
            commands::library_list,
            commands::library_items,
            commands::item_detail,
            commands::season_list,
            commands::episode_list,
            commands::search_items,
            commands::favorite_list,
            commands::favorite_set,
            commands::people_list,
            commands::genre_list,
            commands::mdb_list,
            commands::mdb_create,
            commands::mdb_scan,
            commands::mdb_scan_all,
            commands::mdb_delete,
            commands::task_schedule_list,
            commands::task_running,
            commands::user_list,
            commands::user_create,
            commands::user_update,
            commands::user_delete,
            commands::user_default_permission,
            commands::user_update_default_permission,
            commands::server_info,
            commands::server_update,
            commands::server_gpu_list,
            commands::server_all_vols,
            commands::server_authorized_dirs,
            commands::server_path,
            commands::task_schedule_setting,
            commands::task_schedule_set,
            commands::search_rebuild,
            commands::change_password,
            commands::get_tmdb_settings,
            commands::save_tmdb_settings,
            commands::clear_tmdb_settings,
            commands::test_tmdb,
            commands::get_danmaku_settings,
            commands::save_danmaku_settings,
            commands::tmdb_artwork,
            commands::tmdb_credits,
            commands::item_edit_detail,
            commands::item_save_edit,
            commands::item_refresh,
            commands::item_watched,
            commands::item_delete,
            commands::scrap_unscrap,
            commands::scrap_search,
            commands::scrap_rescrap,
            commands::scrap_batch_rescrap,
            commands::media_files,
            commands::media_batch_delete,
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
            commands::logout,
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
        .build(tauri::generate_context!())
        .expect("Tauri 应用启动失败")
        .run(|app_handle, event| {
            // 应用真正退出时收尾：结束代理 sidecar 与 MPV，避免残留后台进程
            if let tauri::RunEvent::Exit = event {
                if let Some(state) = app_handle.try_state::<Arc<AppState>>() {
                    state.proxy.shutdown();
                    state.mpv.stop();
                }
            }
        });
}
