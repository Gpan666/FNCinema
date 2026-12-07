//! 系统托盘：对齐原 src/main/common/tray.ts。
//! 左键单击显示/隐藏窗口，右键菜单含显示、退出。

use crate::state::AppState;
use std::sync::Arc;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};

fn current_window(app: &AppHandle) -> Option<tauri::WebviewWindow> {
    app.get_webview_window("webui")
        .or_else(|| app.get_webview_window("main"))
}

pub fn setup(app: &AppHandle) -> Result<(), String> {
    let show = MenuItem::with_id(app, "show", "显示窗口", true, None::<&str>)
        .map_err(|e| format!("创建托盘菜单失败: {}", e))?;
    let logout = MenuItem::with_id(app, "logout", "退出登录", true, None::<&str>)
        .map_err(|e| format!("创建托盘菜单失败: {}", e))?;
    let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)
        .map_err(|e| format!("创建托盘菜单失败: {}", e))?;
    let separator = PredefinedMenuItem::separator(app)
        .map_err(|e| format!("创建分隔符失败: {}", e))?;
    let menu = Menu::with_items(app, &[&show, &logout, &separator, &quit])
        .map_err(|e| format!("创建托盘菜单失败: {}", e))?;

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or_else(|| "缺少默认窗口图标".to_string())?;

    TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .menu(&menu)
        .tooltip("飞牛影视")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            "show" => {
                if let Some(w) = current_window(app) {
                    let _ = w.show();
                    let _ = w.set_focus();
                }
            }
            "logout" => {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    let _ = state.config.clear_session();
                    *state.token.lock().unwrap() = None;
                    *state.base_url.lock().unwrap() = None;
                }
                if let Some(webui) = app.get_webview_window("webui") {
                    let _ = webui.hide();
                }
                if let Some(main) = app.get_webview_window("main") {
                    if let Ok(base) = main.url() {
                        if let Ok(target) = base.join("index.html") {
                            let _ = main.navigate(target);
                        }
                    }
                    let _ = main.show();
                    let _ = main.set_focus();
                }
            }
            "quit" => {
                if let Some(state) = app.try_state::<Arc<AppState>>() {
                    state.proxy.shutdown();
                    state.mpv.stop();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(w) = current_window(app) {
                    if w.is_visible().unwrap_or(false) {
                        let _ = w.hide();
                    } else {
                        let _ = w.show();
                        let _ = w.set_focus();
                    }
                }
            }
        })
        .build(app)
        .map_err(|e| format!("构建托盘图标失败: {}", e))?;

    Ok(())
}
