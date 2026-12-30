mod dingtalk;
mod dnd;
mod gitlab;
mod models;
mod poller;
mod storage;
mod tray;

use chrono::{Duration, Local};
use gitlab::{extract_project_path, GitLabClient};
use models::{
    AppConfig, DingTalkConfig, GitLabUserInfo, IssueSummaryItem, LabelDetail, MyIssuesBundle,
    NotificationEvent, RuntimeStatus,
};
use std::collections::HashMap;
use poller::AppRuntime;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
async fn get_config(runtime: State<'_, Arc<AppRuntime>>) -> Result<AppConfig, String> {
    Ok(runtime.config.read().await.clone())
}

#[tauri::command]
async fn save_config(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
    config: AppConfig,
) -> Result<AppConfig, String> {
    storage::save_config(&app, &config)?;

    // Apply OS autostart setting
    let autolaunch = app.autolaunch();
    if config.desktop.autostart {
        let _ = autolaunch.enable();
    } else {
        let _ = autolaunch.disable();
    }

    // Update cached connected user if username provided
    if !config.gitlab.username.is_empty() {
        *runtime.connected_user.write().await = Some(GitLabUserInfo {
            id: 0,
            username: config.gitlab.username.clone(),
            name: if config.gitlab.display_name.is_empty() {
                config.gitlab.username.clone()
            } else {
                config.gitlab.display_name.clone()
            },
            avatar_url: None,
        });
    }

    runtime
        .minimize_to_tray_on_close
        .store(config.desktop.minimize_to_tray_on_close, Ordering::Relaxed);
    *runtime.config.write().await = config.clone();
    runtime.wake_notify.notify_one();
    let _ = app.emit("status-updated", runtime.status().await);
    Ok(config)
}

#[tauri::command]
async fn get_events(runtime: State<'_, Arc<AppRuntime>>) -> Result<Vec<NotificationEvent>, String> {
    Ok(runtime.state.read().await.events.clone())
}

#[tauri::command]
async fn clear_events(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
) -> Result<(), String> {
    let mut state = runtime.state.write().await;
    state.events.clear();
    state.pending_digest_ids.clear();
    storage::save_state(&app, &state)?;
    let _ = app.emit("events-updated", &state.events);
    Ok(())
}

#[tauri::command]
async fn retry_event(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
    event_id: String,
) -> Result<NotificationEvent, String> {
    let cfg = runtime.config.read().await.clone();
    let target = {
        let state = runtime.state.read().await;
        state
            .events
            .iter()
            .find(|e| e.id == event_id)
            .cloned()
            .ok_or_else(|| "未找到该通知记录".to_string())?
    };

    let (title, md) = dingtalk::build_event_markdown(&target, &cfg.dingtalk);
    let send_res = dingtalk::send_markdown(&cfg.dingtalk, &title, &md).await;

    let mut state = runtime.state.write().await;
    let updated = if let Some(ev) = state.events.iter_mut().find(|e| e.id == event_id) {
        ev.markdown_preview = md;
        match &send_res {
            Ok(_) => {
                ev.ding_status = "sent".to_string();
                ev.error_msg = None;
            }
            Err(err) => {
                ev.ding_status = "failed".to_string();
                ev.error_msg = Some(err.clone());
            }
        }
        ev.clone()
    } else {
        return Err("未找到该通知记录".to_string());
    };
    state.pending_digest_ids.retain(|id| id != &event_id);
    storage::save_state(&app, &state)?;
    let _ = app.emit("events-updated", &state.events);

    send_res.map(|_| updated)
}

#[tauri::command]
async fn get_status(runtime: State<'_, Arc<AppRuntime>>) -> Result<RuntimeStatus, String> {
    Ok(runtime.status().await)
}

#[tauri::command]
async fn trigger_poll(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
) -> Result<usize, String> {
    poller::run_single_poll(&app, runtime.inner()).await
}

#[tauri::command]
async fn set_polling(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
    enabled: bool,
) -> Result<RuntimeStatus, String> {
    *runtime.polling.write().await = enabled;
    if enabled {
        runtime.wake_notify.notify_one();
    }
    let status = runtime.status().await;
    let _ = app.emit("status-updated", &status);
    Ok(status)
}

#[tauri::command]
async fn set_manual_dnd(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
    minutes: Option<i64>,
) -> Result<RuntimeStatus, String> {
    let mut until = runtime.manual_dnd_until.write().await;
    *until = minutes.filter(|&m| m > 0).map(|m| Local::now() + Duration::minutes(m));
    drop(until);
    let status = runtime.status().await;
    let _ = app.emit("status-updated", &status);
    Ok(status)
}

#[tauri::command]
async fn test_gitlab_connection(
    base_url: String,
    token: String,
    insecure_tls: Option<bool>,
) -> Result<GitLabUserInfo, String> {
    let client = GitLabClient::new(&base_url, &token, insecure_tls.unwrap_or(false))?;
    client.get_current_user().await
}

#[tauri::command]
async fn send_dingtalk_test(config: DingTalkConfig) -> Result<(), String> {
    dingtalk::send_test_message(&config).await
}

#[tauri::command]
async fn send_system_notification_test(app: AppHandle) -> Result<(), String> {
    poller::send_os_notification(
        &app,
        "🔔 GitLab Issue 助手 · 系统通知测试",
        "监听到新的 Issue 动态时，系统将在此处弹出原生桌面通知。",
    )
}

#[tauri::command]
async fn open_external_url(app: AppHandle, url: String) -> Result<(), String> {
    let trimmed = url.trim().to_string();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("仅支持打开 http/https 链接".to_string());
    }

    #[cfg(target_os = "linux")]
    {
        // On Linux (especially inside AppImage), inherited LD_LIBRARY_PATH / GTK / QT env vars
        // often break xdg-open or the target system browser. Spawn with a sanitized environment
        // and fall back across common Linux desktop openers.
        let url_clone = trimmed.clone();
        let res = tokio::task::spawn_blocking(move || -> Result<(), String> {
            use std::process::{Command, Stdio};

            const SANITIZE_VARS: &[&str] = &[
                "LD_LIBRARY_PATH",
                "LD_PRELOAD",
                "APPIMAGE",
                "APPDIR",
                "OWD",
                "GTK_PATH",
                "GDK_PIXBUF_MODULE_FILE",
                "QT_PLUGIN_PATH",
                "QML2_IMPORT_PATH",
                "PYTHONHOME",
                "PYTHONPATH",
            ];

            let candidates: &[(&str, &[&str])] = &[
                ("xdg-open", &[]),
                ("gio", &["open"]),
                ("sensible-browser", &[]),
                ("x-www-browser", &[]),
                ("google-chrome", &[]),
                ("chromium", &[]),
                ("chromium-browser", &[]),
                ("firefox", &[]),
            ];

            let mut last_err = String::new();
            for (bin, prefix_args) in candidates {
                let mut cmd = Command::new(bin);
                for var in SANITIZE_VARS {
                    cmd.env_remove(var);
                }
                for arg in *prefix_args {
                    cmd.arg(arg);
                }
                cmd.arg(&url_clone)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null());

                match cmd.spawn() {
                    Ok(mut child) => {
                        // Brief check for immediate launcher failure (e.g. xdg-open exit code != 0)
                        std::thread::sleep(std::time::Duration::from_millis(120));
                        match child.try_wait() {
                            Ok(Some(status)) if !status.success() => {
                                last_err = format!("{bin} 退出码 {:?}", status.code());
                                continue;
                            }
                            _ => return Ok(()),
                        }
                    }
                    Err(e) => {
                        last_err = format!("{bin}: {e}");
                    }
                }
            }

            Err(format!("未能调用系统浏览器打开链接（{last_err}）"))
        })
        .await
        .map_err(|e| format!("打开链接任务异常: {e}"))?;

        if res.is_ok() {
            return Ok(());
        }
        // Final fallback to Tauri opener plugin
        return app
            .opener()
            .open_url(&trimmed, None::<&str>)
            .map_err(|e| format!("{}; opener: {e}", res.unwrap_err()));
    }

    #[cfg(not(target_os = "linux"))]
    {
        app.opener()
            .open_url(&trimmed, None::<&str>)
            .map_err(|e| format!("打开链接失败: {e}"))
    }
}

#[tauri::command]
async fn fetch_my_issues(
    app: AppHandle,
    runtime: State<'_, Arc<AppRuntime>>,
    include_closed: Option<bool>,
    created_after: Option<String>,
) -> Result<MyIssuesBundle, String> {
    let cfg = runtime.config.read().await.clone();
    let client = GitLabClient::new(
        &cfg.gitlab.base_url,
        &cfg.gitlab.token,
        cfg.gitlab.insecure_tls,
    )?;

    let include_closed = include_closed.unwrap_or(false);
    let issue_state = if include_closed { "all" } else { "opened" };
    let created_after_ref = created_after.as_deref();
    let loaded_counter = Arc::new(AtomicUsize::new(0));

    let emit_progress = |delta: usize| {
        let total = loaded_counter.fetch_add(delta, Ordering::Relaxed) + delta;
        let _ = app.emit("issues-fetch-progress", total);
    };

    // Fetch ALL pages (up to 50 pages = 5,000 issues per scope) so no data is ever silently omitted.
    // Default (`include_closed = false`) fetches all `opened` issues quickly; when the user disables
    // "隐藏已关闭", fetches all `opened` + `closed` issues across all pages (honoring user-chosen `created_after`).
    let (todos_res, assigned_res, created_res) = tokio::join!(
        client.fetch_all_issue_todos(),
        client.fetch_issues_by_scope_and_state(
            "assigned_to_me",
            issue_state,
            50,
            created_after_ref,
            &emit_progress
        ),
        client.fetch_issues_by_scope_and_state(
            "created_by_me",
            issue_state,
            50,
            created_after_ref,
            &emit_progress
        )
    );

    let assigned_raw = assigned_res?;
    let created_raw = created_res?;

    // Build a lookup map of real GitLab label colors from detailed issues
    let mut label_color_map: HashMap<String, String> = HashMap::new();
    for issue in assigned_raw.iter().chain(created_raw.iter()) {
        for lbl in &issue.labels {
            if let Some(color) = lbl.color() {
                label_color_map.insert(lbl.name().to_string(), color.to_string());
            }
        }
    }

    let todos = todos_res
        .unwrap_or_default()
        .into_iter()
        .filter(|t| t.target_type == "Issue")
        .map(|t| {
            let project = t
                .project
                .as_ref()
                .and_then(|p| p.path_with_namespace.clone().or_else(|| p.name.clone()))
                .unwrap_or_else(|| "unknown".to_string());
            let (id, iid, title, state, labels) = t
                .target
                .as_ref()
                .map(|tg| {
                    (
                        tg.id,
                        tg.iid,
                        tg.title.clone(),
                        tg.state.clone().unwrap_or_else(|| "opened".to_string()),
                        tg.labels.clone().unwrap_or_default(),
                    )
                })
                .unwrap_or((t.id, 0, "Issue".to_string(), "opened".to_string(), vec![]));
            let label_details = labels
                .iter()
                .map(|name| LabelDetail {
                    name: name.clone(),
                    color: label_color_map.get(name).cloned(),
                })
                .collect();
            let badge = match t.action_name.as_str() {
                "mentioned" | "directly_addressed" => "@我 提及".to_string(),
                "assigned" => "指派给我".to_string(),
                other => other.to_string(),
            };
            IssueSummaryItem {
                id,
                iid,
                project,
                title,
                state,
                badge,
                labels,
                label_details,
                updated_at: t.created_at,
                url: t.target_url,
            }
        })
        .collect();

    let assigned = assigned_raw
        .into_iter()
        .map(|i| {
            let labels: Vec<String> = i.labels.iter().map(|l| l.name().to_string()).collect();
            let label_details: Vec<LabelDetail> = i
                .labels
                .iter()
                .map(|l| LabelDetail {
                    name: l.name().to_string(),
                    color: l
                        .color()
                        .map(|c| c.to_string())
                        .or_else(|| label_color_map.get(l.name()).cloned()),
                })
                .collect();
            IssueSummaryItem {
                id: i.id,
                iid: i.iid,
                project: extract_project_path(&i),
                title: i.title,
                state: i.state,
                badge: "指派给我".to_string(),
                labels,
                label_details,
                updated_at: i.updated_at,
                url: i.web_url,
            }
        })
        .collect();

    let created = created_raw
        .into_iter()
        .map(|i| {
            let labels: Vec<String> = i.labels.iter().map(|l| l.name().to_string()).collect();
            let label_details: Vec<LabelDetail> = i
                .labels
                .iter()
                .map(|l| LabelDetail {
                    name: l.name().to_string(),
                    color: l
                        .color()
                        .map(|c| c.to_string())
                        .or_else(|| label_color_map.get(l.name()).cloned()),
                })
                .collect();
            IssueSummaryItem {
                id: i.id,
                iid: i.iid,
                project: extract_project_path(&i),
                title: i.title,
                state: i.state,
                badge: "我创建的".to_string(),
                labels,
                label_details,
                updated_at: i.updated_at,
                url: i.web_url,
            }
        })
        .collect();

    Ok(MyIssuesBundle {
        todos,
        assigned,
        created,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--minimized"]),
        ))
        .setup(|app| {
            let handle = app.handle().clone();
            let config = storage::load_config(&handle);
            let state = storage::load_state(&handle);
            let start_minimized = config.desktop.start_minimized
                || std::env::args().any(|arg| arg == "--minimized");

            let runtime = Arc::new(AppRuntime::new(config, state));
            app.manage(runtime.clone());

            // Setup system tray
            let _ = tray::setup_tray(&handle, runtime.clone());

            // Hide main window if configured to start minimized
            if start_minimized {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }

            // Spawn background dual-channel poller
            poller::spawn_poller(handle, runtime);

            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                let app = window.app_handle();
                if let Some(runtime) = app.try_state::<Arc<AppRuntime>>() {
                    if runtime.minimize_to_tray_on_close.load(Ordering::Relaxed) {
                        api.prevent_close();
                        let _ = window.hide();
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_config,
            save_config,
            get_events,
            clear_events,
            retry_event,
            get_status,
            trigger_poll,
            set_polling,
            set_manual_dnd,
            test_gitlab_connection,
            send_dingtalk_test,
            send_system_notification_test,
            open_external_url,
            fetch_my_issues,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GitLab Issue Assistant");
}
