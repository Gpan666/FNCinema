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

            // 播放进度回传 NAS（对齐原版 handlers/plugins/media.ts 的 PROGRESS 分支）
            {
                let state = state_clone.clone();
                let handler_state = state.clone();
                state.mpv.set_progress_handler(Arc::new(move |status: crate::mpv::PlayStatus| {
                    let state = handler_state.clone();
                    tauri::async_runtime::spawn(async move {
                        let Some((base, token)) = state.session() else {
                            return;
                        };
                        let client = state.client();
                        let info: crate::fapi::ApiResponse<serde_json::Value> = match client
                            .post_json(
                                &base,
                                "/v/api/v1/play/info",
                                &token,
                                &serde_json::json!({ "item_guid": status.item_guid }),
                            )
                            .await
                        {
                            Ok(resp) => resp,
                            Err(e) => {
                                tracing::warn!("回传进度时获取播放信息失败: {}", e);
                                return;
                            }
                        };
                        let Some(info) = info.data else { return };
                        let play_link = url::Url::parse(&base)
                            .ok()
                            .and_then(|u| u.host_str().map(|h| h.to_string()))
                            .unwrap_or_default();
                        let body = serde_json::json!({
                            "item_guid": status.item_guid,
                            "media_guid": info["media_guid"],
                            "video_guid": info["video_guid"],
                            "audio_guid": info["audio_guid"],
                            "subtitle_guid": info["subtitle_guid"],
                            "play_link": play_link,
                            "ts": status.ts,
                            "duration": status.duration,
                        });
                        let _ = client
                            .post_json::<_, serde_json::Value>(
                                &base,
                                "/v/api/v1/play/record",
                                &token,
                                &body,
                            )
                            .await;
                    });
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
