use crate::poller::AppRuntime;
use chrono::{Duration, Local};
use std::sync::Arc;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

pub fn setup_tray(app: &AppHandle, runtime: Arc<AppRuntime>) -> Result<(), tauri::Error> {
    let show_item = MenuItem::with_id(app, "show", "打开主窗口", true, None::<&str>)?;
    let poll_item = MenuItem::with_id(app, "poll_now", "立即检查一次", true, None::<&str>)?;
    let toggle_poll_item = MenuItem::with_id(app, "toggle_poll", "暂停 / 恢复监听", true, None::<&str>)?;
    let dnd_item = MenuItem::with_id(app, "toggle_dnd", "临时免打扰（1 小时）/ 取消", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出程序", true, None::<&str>)?;

    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &poll_item,
            &toggle_poll_item,
            &dnd_item,
            &sep,
            &quit_item,
        ],
    )?;

    let runtime_for_menu = runtime.clone();
    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .tooltip("GitLab Issue 助手")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app, event| {
            let rt = runtime_for_menu.clone();
            match event.id.as_ref() {
                "show" => {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.show();
                        let _ = win.unminimize();
                        let _ = win.set_focus();
                    }
                }
                "poll_now" => {
                    rt.wake_notify.notify_one();
                }
                "toggle_poll" => {
                    let app_handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let mut p = rt.polling.write().await;
                        *p = !*p;
                        drop(p);
                        rt.wake_notify.notify_one();
                        let _ = app_handle.emit("status-updated", rt.status().await);
                    });
                }
                "toggle_dnd" => {
                    let app_handle = app.clone();
                    tauri::async_runtime::spawn(async move {
                        let mut until = rt.manual_dnd_until.write().await;
                        let now = Local::now();
                        if until.map(|u| now < u).unwrap_or(false) {
                            *until = None;
                        } else {
                            *until = Some(now + Duration::hours(1));
                        }
                        drop(until);
                        let _ = app_handle.emit("status-updated", rt.status().await);
                    });
                }
                "quit" => {
                    app.exit(0);
                }
                _ => {}
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app = tray.app_handle();
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.unminimize();
                    let _ = win.set_focus();
                }
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app)?;
    Ok(())
}
