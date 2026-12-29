use crate::dingtalk;
use crate::dnd::{evaluate_dnd_policy, is_in_dnd, DndDecision};
use crate::gitlab::{
    extract_note_id_from_url, extract_project_path, GitLabClient, GitLabIssue,
};
use crate::models::{
    AppConfig, GitLabUserInfo, IssueSnapshot, NotificationEvent, PersistedState, RuntimeStatus,
};
use crate::storage;
use chrono::{DateTime, Local, Utc};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{Mutex, Notify, RwLock};
use tokio::time::Duration;
use uuid::Uuid;

const MAX_ISSUE_SNAPSHOTS: usize = 500;

pub struct AppRuntime {
    pub config: RwLock<AppConfig>,
    pub state: RwLock<PersistedState>,
    pub polling: RwLock<bool>,
    pub minimize_to_tray_on_close: AtomicBool,
    pub manual_dnd_until: RwLock<Option<DateTime<Local>>>,
    pub last_sync_at: RwLock<Option<String>>,
    pub last_error: RwLock<Option<String>>,
    pub connected_user: RwLock<Option<GitLabUserInfo>>,
    pub participated_refs: RwLock<Vec<(u64, u64)>>,
    pub participated_refs_synced_at: RwLock<Option<DateTime<Utc>>>,
    pub wake_notify: Notify,
    pub poll_lock: Mutex<()>,
}

impl AppRuntime {
    pub fn new(config: AppConfig, state: PersistedState) -> Self {
        let minimize_on_close = config.desktop.minimize_to_tray_on_close;
        let user = if !config.gitlab.username.is_empty() {
            Some(GitLabUserInfo {
                id: 0,
                username: config.gitlab.username.clone(),
                name: if config.gitlab.display_name.is_empty() {
                    config.gitlab.username.clone()
                } else {
                    config.gitlab.display_name.clone()
                },
                avatar_url: None,
            })
        } else {
            None
        };

        Self {
            config: RwLock::new(config),
            state: RwLock::new(state),
            polling: RwLock::new(true),
            minimize_to_tray_on_close: AtomicBool::new(minimize_on_close),
            manual_dnd_until: RwLock::new(None),
            last_sync_at: RwLock::new(None),
            last_error: RwLock::new(None),
            connected_user: RwLock::new(user),
            participated_refs: RwLock::new(Vec::new()),
            participated_refs_synced_at: RwLock::new(None),
            wake_notify: Notify::new(),
            poll_lock: Mutex::new(()),
        }
    }

    pub async fn status(&self) -> RuntimeStatus {
        let cfg = self.config.read().await;
        let polling = *self.polling.read().await;
        let manual_until = *self.manual_dnd_until.read().await;
        let now = Local::now();
        let in_dnd = is_in_dnd(&cfg.dnd, manual_until, now);
        let manual_dnd_until = manual_until
            .filter(|u| now < *u)
            .map(|u| u.to_rfc3339());

        RuntimeStatus {
            polling,
            in_dnd,
            manual_dnd_until,
            last_sync_at: self.last_sync_at.read().await.clone(),
            last_error: self.last_error.read().await.clone(),
            connected_user: self.connected_user.read().await.clone(),
            poll_interval_secs: cfg.gitlab.poll_interval_secs.max(10),
        }
    }
}

pub fn spawn_poller(app: AppHandle, runtime: Arc<AppRuntime>) {
    tauri::async_runtime::spawn(async move {
        // Initial short delay so window/tray finish initializing
        tokio::time::sleep(Duration::from_secs(2)).await;

        loop {
            let polling = *runtime.polling.read().await;
            let interval_secs = runtime.config.read().await.gitlab.poll_interval_secs.max(10);

            if polling {
                let _ = run_single_poll(&app, &runtime).await;
            } else {
                let _ = app.emit("status-updated", runtime.status().await);
            }

            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(interval_secs)) => {}
                _ = runtime.wake_notify.notified() => {}
            }
        }
    });
}

pub async fn run_single_poll(
    app: &AppHandle,
    runtime: &Arc<AppRuntime>,
) -> Result<usize, String> {
    // Serialize background timer ticks and manual trigger_poll calls to prevent duplicate work/notifications
    let _poll_guard = runtime.poll_lock.lock().await;

    let cfg = runtime.config.read().await.clone();
    if cfg.gitlab.base_url.trim().is_empty() || cfg.gitlab.token.trim().is_empty() {
        *runtime.last_error.write().await = None;
        let _ = app.emit("status-updated", runtime.status().await);
        return Ok(0);
    }

    let client = match GitLabClient::new(
        &cfg.gitlab.base_url,
        &cfg.gitlab.token,
        cfg.gitlab.insecure_tls,
    ) {
        Ok(c) => c,
        Err(e) => {
            *runtime.last_error.write().await = Some(e.clone());
            let _ = app.emit("status-updated", runtime.status().await);
            return Err(e);
        }
    };

    // Ensure we know current username for ignore_self
    let my_username = {
        let existing = runtime.connected_user.read().await.clone();
        if let Some(u) = existing {
            u.username
        } else {
            match client.get_current_user().await {
                Ok(u) => {
                    let uname = u.username.clone();
                    *runtime.connected_user.write().await = Some(u);
                    uname
                }
                Err(e) => {
                    *runtime.last_error.write().await = Some(e.clone());
                    let _ = app.emit("status-updated", runtime.status().await);
                    return Err(e);
                }
            }
        }
    };

    let mut state = runtime.state.read().await.clone();
    let mut state_dirty = false;
    let is_baseline_run = !state.initialized && cfg.rules.silent_first_sync;

    // Seamless migration for existing state.json files without last_todo_id / baseline_at
    if state.last_todo_id == 0 && !state.seen_todo_ids.is_empty() {
        state.last_todo_id = state.seen_todo_ids.iter().copied().max().unwrap_or(0);
        state_dirty = true;
    }
    if state.baseline_at.is_none() {
        state.baseline_at = Some(Utc::now().to_rfc3339());
        state_dirty = true;
    }
    let baseline_dt = state
        .baseline_at
        .as_deref()
        .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
        .map(|dt| dt.with_timezone(&Utc));

    let mut new_events: Vec<NotificationEvent> = Vec::new();
    let mut handled_note_ids: HashSet<u64> = HashSet::new();
    let mut handled_assigned_issue_ids: HashSet<u64> = HashSet::new();

    // ==================== CHANNEL 1: TODOS ====================
    if cfg.rules.todos_enabled {
        match client.fetch_issue_todos().await {
            Ok(todos) => {
                let prev_last_todo_id = state.last_todo_id;
                let mut max_todo_id = prev_last_todo_id;
                let mut seen_set: HashSet<u64> = state.seen_todo_ids.iter().copied().collect();

                for todo in todos {
                    if todo.id > max_todo_id {
                        max_todo_id = todo.id;
                    }
                    if todo.target_type != "Issue" {
                        continue;
                    }
                    let already_seen = seen_set.contains(&todo.id);
                    if !already_seen {
                        seen_set.insert(todo.id);
                        state.seen_todo_ids.push(todo.id);
                        state_dirty = true;
                    }

                    // Strict high-water mark & baseline timestamp guard:
                    // prevents months-old pending Todos from firing as "ghost" notifications
                    // when newer Todos are marked done and old ones slide into per_page=50.
                    if is_baseline_run
                        || !should_notify_todo(
                            todo.id,
                            &todo.created_at,
                            already_seen,
                            prev_last_todo_id,
                            baseline_dt,
                        )
                    {
                        continue;
                    }

                    if let Some(nid) = extract_note_id_from_url(&todo.target_url) {
                        handled_note_ids.insert(nid);
                    }
                    if todo.action_name == "assigned" {
                        if let Some(target) = &todo.target {
                            handled_assigned_issue_ids.insert(target.id);
                        }
                    }

                    let (event_type, type_label) = match todo.action_name.as_str() {
                        "mentioned" | "directly_addressed" if cfg.rules.todo_mentions => {
                            ("mention", "@我")
                        }
                        "assigned" if cfg.rules.todo_assigned => ("assign", "指派给我"),
                        _ => continue,
                    };

                    let actor_username = todo
                        .author
                        .as_ref()
                        .map(|a| a.username.as_str())
                        .unwrap_or("");
                    // @mention has the highest priority: even self-@ still notifies;
                    // other self-triggered todos (e.g. assigning an issue to yourself) are skipped when ignore_self is on.
                    if should_skip_self_action(
                        cfg.rules.ignore_self,
                        cfg.rules.allow_self_mention,
                        event_type,
                        actor_username,
                        &my_username,
                    ) {
                        continue;
                    }

                    let project = todo
                        .project
                        .as_ref()
                        .and_then(|p| {
                            p.path_with_namespace
                                .clone()
                                .or_else(|| p.name_with_namespace.clone())
                                .or_else(|| p.name.clone())
                        })
                        .unwrap_or_else(|| "unknown".to_string());

                    let (iid, title) = todo
                        .target
                        .as_ref()
                        .map(|t| (t.iid, t.title.clone()))
                        .unwrap_or((0, "GitLab Issue".to_string()));

                    let actor = todo
                        .author
                        .as_ref()
                        .map(|a| format!("{} (@{})", a.name, a.username))
                        .unwrap_or_else(|| "未知用户".to_string());

                    let summary = todo
                        .body
                        .clone()
                        .filter(|b| !b.trim().is_empty())
                        .unwrap_or_else(|| {
                            if event_type == "assign" {
                                format!("将 Issue 指派给了 @{my_username}")
                            } else {
                                "在 Issue 中提到了你".to_string()
                            }
                        });

                    let mut ev = NotificationEvent {
                        id: Uuid::new_v4().to_string(),
                        event_type: event_type.to_string(),
                        type_label: type_label.to_string(),
                        channel: "Todos".to_string(),
                        project,
                        iid,
                        title,
                        actor,
                        summary: truncate_text(&summary, 280),
                        url: todo.target_url.clone(),
                        created_at: Utc::now().to_rfc3339(),
                        ding_status: "disabled".to_string(),
                        error_msg: None,
                        markdown_preview: String::new(),
                    };
                    let (_, md) = dingtalk::build_event_markdown(&ev, &cfg.dingtalk);
                    ev.markdown_preview = md;
                    new_events.push(ev);
                }

                if max_todo_id > state.last_todo_id {
                    state.last_todo_id = max_todo_id;
                    state_dirty = true;
                }

                // Cap seen_todo_ids to latest 1000
                if state.seen_todo_ids.len() > 1000 {
                    let drop_count = state.seen_todo_ids.len() - 1000;
                    state.seen_todo_ids.drain(0..drop_count);
                    state_dirty = true;
                }
            }
            Err(e) => {
                *runtime.last_error.write().await = Some(e.clone());
                let _ = app.emit("status-updated", runtime.status().await);
                return Err(e);
            }
        }
    }

    // ==================== CHANNEL 2: MY ISSUES ====================
    if cfg.rules.my_issues_enabled {
        let mut combined: HashMap<u64, GitLabIssue> = HashMap::new();
        if cfg.rules.watch_assigned_to_me {
            if let Ok(list) = client.fetch_issues_by_scope("assigned_to_me").await {
                for issue in list {
                    combined.insert(issue.id, issue);
                }
            }
        }
        if cfg.rules.watch_created_by_me {
            if let Ok(list) = client.fetch_issues_by_scope("created_by_me").await {
                for issue in list {
                    combined.insert(issue.id, issue);
                }
            }
        }
        if cfg.rules.watch_participated {
            // Refresh participated issue list every 2 minutes (or immediately on first run / new Todo)
            let need_refresh = {
                let last_opt = *runtime.participated_refs_synced_at.read().await;
                match last_opt {
                    None => true,
                    Some(ts) => {
                        !new_events.is_empty()
                            || Utc::now() - ts > chrono::Duration::minutes(2)
                    }
                }
            };
            if need_refresh {
                let refs = client.fetch_participated_issue_refs().await;
                *runtime.participated_refs.write().await = refs;
                *runtime.participated_refs_synced_at.write().await = Some(Utc::now());
            }

            let existing_keys: HashSet<(u64, u64)> = combined
                .values()
                .map(|i| (i.project_id, i.iid))
                .collect();
            let now_utc = Utc::now();
            let mut candidate_refs: Vec<(u64, u64)> = runtime
                .participated_refs
                .read()
                .await
                .clone();

            // Also retain any recently active opened snapshots (updated within 14 days) so active
            // discussions like #703 never drop out of monitoring even if pushed past top 50 events.
            let mut recent_opened: Vec<((u64, u64), String)> = state
                .issue_snapshots
                .values()
                .filter(|s| {
                    s.state == "opened"
                        && parse_utc(&s.updated_at)
                            .map(|dt| now_utc - dt <= chrono::Duration::days(14))
                            .unwrap_or(false)
                })
                .map(|s| ((s.project_id, s.iid), s.updated_at.clone()))
                .collect();
            recent_opened.sort_by(|a, b| b.1.cmp(&a.1));
            for (pair, _) in recent_opened {
                if !candidate_refs.contains(&pair) {
                    candidate_refs.push(pair);
                }
            }

            let refs_to_fetch: Vec<(u64, u64)> = candidate_refs
                .into_iter()
                .filter(|(pid, iid)| {
                    if existing_keys.contains(&(*pid, *iid)) {
                        return false;
                    }
                    // Skip issues that have been closed for more than 7 days to avoid wasting requests
                    let stale_closed = state.issue_snapshots.values().any(|s| {
                        s.project_id == *pid
                            && s.iid == *iid
                            && s.state == "closed"
                            && parse_utc(&s.updated_at)
                                .map(|dt| now_utc - dt > chrono::Duration::days(7))
                                .unwrap_or(false)
                    });
                    !stale_closed
                })
                .take(40)
                .collect();

            if !refs_to_fetch.is_empty() {
                let mut join_set = tokio::task::JoinSet::new();
                for (pid, iid) in refs_to_fetch {
                    let base = cfg.gitlab.base_url.clone();
                    let tok = cfg.gitlab.token.clone();
                    let insecure = cfg.gitlab.insecure_tls;
                    join_set.spawn(async move {
                        let c = GitLabClient::new(&base, &tok, insecure).ok()?;
                        c.fetch_single_issue(pid, iid).await
                    });
                }
                while let Some(res) = join_set.join_next().await {
                    if let Ok(Some(issue)) = res {
                        combined.entry(issue.id).or_insert(issue);
                    }
                }
            }
        }

        for issue in combined.into_values() {
            let project_path = extract_project_path(&issue);
            let issue_label_names: Vec<String> = issue
                .labels
                .iter()
                .map(|l| l.name().to_string())
                .collect();
            let assignee_names: Vec<String> = issue
                .assignees
                .iter()
                .map(|a| a.username.clone())
                .collect();

            if let Some(prev) = state.issue_snapshots.get(&issue.id).cloned() {
                let mut latest_note_id = prev.last_note_id;

                let notes_count_increased =
                    prev.user_notes_count > 0 && issue.user_notes_count > prev.user_notes_count;
                let issue_advanced = is_issue_update_newer(
                    &prev.updated_at,
                    &issue.updated_at,
                    baseline_dt,
                ) || notes_count_increased;

                if !is_baseline_run && issue_advanced {
                    // Fetch recent notes once so we can resolve exact actors from system notes AND capture new human comments
                    let fetched_notes = client
                        .fetch_issue_notes(issue.project_id, issue.iid)
                        .await
                        .unwrap_or_default();
                    let mut new_system_notes = Vec::new();
                    let mut new_human_notes = Vec::new();
                    for note in fetched_notes {
                        if note.id > latest_note_id {
                            latest_note_id = note.id;
                        }
                        if note.id <= prev.last_note_id {
                            continue;
                        }
                        if note.system {
                            new_system_notes.push(note);
                        } else {
                            new_human_notes.push(note);
                        }
                    }

                    // 1. State change
                    if cfg.rules.watch_state_change && prev.state != issue.state {
                        let state_actor = new_system_notes
                            .iter()
                            .rev()
                            .find(|n| {
                                let b = n.body.to_lowercase();
                                b.contains("closed") || b.contains("reopened")
                            })
                            .map(|n| n.author.clone())
                            .or_else(|| {
                                if issue.state == "closed" {
                                    issue.closed_by.clone()
                                } else {
                                    None
                                }
                            });
                        let state_actor = match state_actor {
                            Some(a) => Some(a),
                            None => {
                                client
                                    .fetch_latest_state_actor(issue.project_id, issue.iid)
                                    .await
                            }
                        };
                        let actor_username = state_actor
                            .as_ref()
                            .map(|a| a.username.as_str())
                            .unwrap_or("");
                        if !should_skip_self_action(
                            cfg.rules.ignore_self,
                            cfg.rules.allow_self_mention,
                            "state",
                            actor_username,
                            &my_username,
                        ) {
                            let actor_display = state_actor
                                .as_ref()
                                .map(|a| format!("{} (@{})", a.name, a.username))
                                .unwrap_or_else(|| "GitLab Issue".to_string());
                            let summary = format!("状态变更：{} → {}", prev.state, issue.state);
                            let mut ev = NotificationEvent {
                                id: Uuid::new_v4().to_string(),
                                event_type: "state".to_string(),
                                type_label: "状态变更".to_string(),
                                channel: "我的 Issue".to_string(),
                                project: project_path.clone(),
                                iid: issue.iid,
                                title: issue.title.clone(),
                                actor: actor_display,
                                summary,
                                url: issue.web_url.clone(),
                                created_at: Utc::now().to_rfc3339(),
                                ding_status: "disabled".to_string(),
                                error_msg: None,
                                markdown_preview: String::new(),
                            };
                            let (_, md) = dingtalk::build_event_markdown(&ev, &cfg.dingtalk);
                            ev.markdown_preview = md;
                            new_events.push(ev);
                        }
                    }

                    // 2. Label change
                    if cfg.rules.watch_label_change {
                        let prev_set: HashSet<&String> = prev.labels.iter().collect();
                        let curr_set: HashSet<&String> = issue_label_names.iter().collect();
                        let added: Vec<String> = curr_set
                            .difference(&prev_set)
                            .map(|s| (*s).clone())
                            .collect();
                        let removed: Vec<String> = prev_set
                            .difference(&curr_set)
                            .map(|s| (*s).clone())
                            .collect();
                        if !added.is_empty() || !removed.is_empty() {
                            let label_actor = client
                                .fetch_latest_label_actor(issue.project_id, issue.iid)
                                .await;
                            let actor_username = label_actor
                                .as_ref()
                                .map(|a| a.username.as_str())
                                .unwrap_or("");
                            if !should_skip_self_action(
                                cfg.rules.ignore_self,
                                cfg.rules.allow_self_mention,
                                "label",
                                actor_username,
                                &my_username,
                            ) {
                                let actor_display = label_actor
                                    .as_ref()
                                    .map(|a| format!("{} (@{})", a.name, a.username))
                                    .unwrap_or_else(|| "GitLab Issue".to_string());
                                let mut parts = Vec::new();
                                if !added.is_empty() {
                                    parts.push(format!("新增标签：{}", added.join(", ")));
                                }
                                if !removed.is_empty() {
                                    parts.push(format!("移除标签：{}", removed.join(", ")));
                                }
                                let mut ev = NotificationEvent {
                                    id: Uuid::new_v4().to_string(),
                                    event_type: "label".to_string(),
                                    type_label: "标签变更".to_string(),
                                    channel: "我的 Issue".to_string(),
                                    project: project_path.clone(),
                                    iid: issue.iid,
                                    title: issue.title.clone(),
                                    actor: actor_display,
                                    summary: parts.join("；"),
                                    url: issue.web_url.clone(),
                                    created_at: Utc::now().to_rfc3339(),
                                    ding_status: "disabled".to_string(),
                                    error_msg: None,
                                    markdown_preview: String::new(),
                                };
                                let (_, md) = dingtalk::build_event_markdown(&ev, &cfg.dingtalk);
                                ev.markdown_preview = md;
                                new_events.push(ev);
                            }
                        }
                    }

                    // 3. Assignee change (dedup both same-poll and cross-poll against Channel 1 "assigned" Todo)
                    if cfg.rules.watch_assignee_change {
                        let prev_set: HashSet<&String> = prev.assignees.iter().collect();
                        let curr_set: HashSet<&String> = assignee_names.iter().collect();
                        let newly_assigned_to_me = !my_username.is_empty()
                            && !prev_set.contains(&my_username)
                            && curr_set.contains(&my_username);
                        let covered_by_todo_channel = cfg.rules.dedup_same_note
                            && (handled_assigned_issue_ids.contains(&issue.id)
                                || (cfg.rules.todos_enabled
                                    && cfg.rules.todo_assigned
                                    && newly_assigned_to_me));

                        if prev_set != curr_set && !covered_by_todo_channel {
                            let assignee_actor = new_system_notes
                                .iter()
                                .rev()
                                .find(|n| {
                                    let b = n.body.to_lowercase();
                                    b.contains("assigned") || b.contains("unassigned")
                                })
                                .map(|n| n.author.clone());
                            let actor_username = assignee_actor
                                .as_ref()
                                .map(|a| a.username.as_str())
                                .unwrap_or("");
                            if !should_skip_self_action(
                                cfg.rules.ignore_self,
                                cfg.rules.allow_self_mention,
                                "assignee",
                                actor_username,
                                &my_username,
                            ) {
                                let actor_display = assignee_actor
                                    .as_ref()
                                    .map(|a| format!("{} (@{})", a.name, a.username))
                                    .unwrap_or_else(|| "GitLab Issue".to_string());
                                let summary = format!(
                                    "指派人变更：{} → {}",
                                    if prev.assignees.is_empty() {
                                        "无".to_string()
                                    } else {
                                        prev.assignees.join(", ")
                                    },
                                    if assignee_names.is_empty() {
                                        "无".to_string()
                                    } else {
                                        assignee_names.join(", ")
                                    }
                                );
                                let mut ev = NotificationEvent {
                                    id: Uuid::new_v4().to_string(),
                                    event_type: "assignee".to_string(),
                                    type_label: "指派变更".to_string(),
                                    channel: "我的 Issue".to_string(),
                                    project: project_path.clone(),
                                    iid: issue.iid,
                                    title: issue.title.clone(),
                                    actor: actor_display,
                                    summary,
                                    url: issue.web_url.clone(),
                                    created_at: Utc::now().to_rfc3339(),
                                    ding_status: "disabled".to_string(),
                                    error_msg: None,
                                    markdown_preview: String::new(),
                                };
                                let (_, md) = dingtalk::build_event_markdown(&ev, &cfg.dingtalk);
                                ev.markdown_preview = md;
                                new_events.push(ev);
                            }
                        }
                    }

                    // 4. New human comments
                    if cfg.rules.watch_comments {
                        for note in new_human_notes {
                            if !should_notify_comment(
                                note.id,
                                &note.created_at,
                                prev.last_note_id,
                                &prev.updated_at,
                                baseline_dt,
                            ) {
                                continue;
                            }
                            let is_self_comment = !my_username.is_empty()
                                && note.author.username.eq_ignore_ascii_case(&my_username);
                            let mentions_me = !my_username.is_empty()
                                && note
                                    .body
                                    .to_lowercase()
                                    .contains(&format!("@{}", my_username.to_lowercase()));
                            if cfg.rules.ignore_self
                                && is_self_comment
                                && !(cfg.rules.allow_self_mention && mentions_me)
                            {
                                continue;
                            }
                            if cfg.rules.dedup_same_note && handled_note_ids.contains(&note.id) {
                                // Mark matching todo event as deduped
                                for ev in &mut new_events {
                                    if extract_note_id_from_url(&ev.url) == Some(note.id) {
                                        ev.channel = "Todos (已合并去重)".to_string();
                                    }
                                }
                                continue;
                            }

                            let mut ev = NotificationEvent {
                                id: Uuid::new_v4().to_string(),
                                event_type: "comment".to_string(),
                                type_label: "新评论".to_string(),
                                channel: "我的 Issue".to_string(),
                                project: project_path.clone(),
                                iid: issue.iid,
                                title: issue.title.clone(),
                                actor: format!("{} (@{})", note.author.name, note.author.username),
                                summary: truncate_text(&note.body, 280),
                                url: format!("{}#note_{}", issue.web_url, note.id),
                                created_at: Utc::now().to_rfc3339(),
                                ding_status: "disabled".to_string(),
                                error_msg: None,
                                markdown_preview: String::new(),
                            };
                            let (_, md) = dingtalk::build_event_markdown(&ev, &cfg.dingtalk);
                            ev.markdown_preview = md;
                            new_events.push(ev);
                        }
                    }
                    // 5. Title / description edits ("changed the description" / "changed title")
                    if cfg.rules.watch_content_change {
                        let edit_notes: Vec<_> = new_system_notes
                            .iter()
                            .filter(|n| {
                                should_notify_comment(
                                    n.id,
                                    &n.created_at,
                                    prev.last_note_id,
                                    &prev.updated_at,
                                    baseline_dt,
                                ) && {
                                    let b = n.body.to_lowercase();
                                    b.contains("changed the description")
                                        || b.contains("changed title")
                                }
                            })
                            .collect();

                        let title_changed = prev.title != issue.title
                            || edit_notes
                                .iter()
                                .any(|n| n.body.to_lowercase().contains("changed title"));
                        let desc_changed = edit_notes
                            .iter()
                            .any(|n| n.body.to_lowercase().contains("changed the description"));

                        if title_changed || desc_changed {
                            // Use the latest edit note's author when available (coalesce rapid saves in one poll)
                            let edit_actor = edit_notes.last().map(|n| n.author.clone());
                            let actor_username = edit_actor
                                .as_ref()
                                .map(|a| a.username.as_str())
                                .unwrap_or("");
                            if !should_skip_self_action(
                                cfg.rules.ignore_self,
                                cfg.rules.allow_self_mention,
                                "edit",
                                actor_username,
                                &my_username,
                            ) {
                                let actor_display = edit_actor
                                    .as_ref()
                                    .map(|a| format!("{} (@{})", a.name, a.username))
                                    .unwrap_or_else(|| "GitLab Issue".to_string());

                                let summary = match (title_changed, desc_changed) {
                                    (true, true) => format!(
                                        "修改了 Issue 标题与描述（原标题：{}）",
                                        truncate_text(&prev.title, 80)
                                    ),
                                    (true, false) => format!(
                                        "修改了 Issue 标题：{} → {}",
                                        truncate_text(&prev.title, 80),
                                        truncate_text(&issue.title, 80)
                                    ),
                                    (false, true) => {
                                        let desc_count = edit_notes
                                            .iter()
                                            .filter(|n| {
                                                n.body
                                                    .to_lowercase()
                                                    .contains("changed the description")
                                            })
                                            .count();
                                        if desc_count > 1 {
                                            format!("连续编辑了 Issue 描述（{desc_count} 次），请前往查看最新内容")
                                        } else {
                                            "编辑了 Issue 描述，请前往查看最新内容".to_string()
                                        }
                                    }
                                    (false, false) => unreachable!(),
                                };

                                let mut ev = NotificationEvent {
                                    id: Uuid::new_v4().to_string(),
                                    event_type: "edit".to_string(),
                                    type_label: "内容编辑".to_string(),
                                    channel: "我的 Issue".to_string(),
                                    project: project_path.clone(),
                                    iid: issue.iid,
                                    title: issue.title.clone(),
                                    actor: actor_display,
                                    summary,
                                    url: issue.web_url.clone(),
                                    created_at: Utc::now().to_rfc3339(),
                                    ding_status: "disabled".to_string(),
                                    error_msg: None,
                                    markdown_preview: String::new(),
                                };
                                let (_, md) = dingtalk::build_event_markdown(&ev, &cfg.dingtalk);
                                ev.markdown_preview = md;
                                new_events.push(ev);
                            }
                        }
                    }
                }

                if prev.updated_at != issue.updated_at
                    || latest_note_id != prev.last_note_id
                    || prev.user_notes_count != issue.user_notes_count
                {
                    state.issue_snapshots.insert(
                        issue.id,
                        IssueSnapshot {
                            issue_id: issue.id,
                            project_id: issue.project_id,
                            project_path,
                            iid: issue.iid,
                            title: issue.title,
                            state: issue.state,
                            labels: issue_label_names,
                            assignees: assignee_names,
                            updated_at: issue.updated_at,
                            last_note_id: latest_note_id,
                            user_notes_count: issue.user_notes_count,
                            web_url: issue.web_url,
                        },
                    );
                    state_dirty = true;
                }
            } else {
                // First time seeing this issue: record baseline snapshot (including latest note id)
                let mut latest_note_id = 0;
                if cfg.rules.watch_comments {
                    if let Ok(notes) = client.fetch_issue_notes(issue.project_id, issue.iid).await {
                        latest_note_id = notes.iter().map(|n| n.id).max().unwrap_or(0);
                    }
                }
                state.issue_snapshots.insert(
                    issue.id,
                    IssueSnapshot {
                        issue_id: issue.id,
                        project_id: issue.project_id,
                        project_path,
                        iid: issue.iid,
                        title: issue.title,
                        state: issue.state,
                        labels: issue_label_names,
                        assignees: assignee_names,
                        updated_at: issue.updated_at,
                        last_note_id: latest_note_id,
                        user_notes_count: issue.user_notes_count,
                        web_url: issue.web_url,
                    },
                );
                state_dirty = true;
            }
        }

        // Cap issue_snapshots to prevent unbounded RAM & state.json growth over months
        if state.issue_snapshots.len() > MAX_ISSUE_SNAPSHOTS {
            let mut entries: Vec<(u64, String)> = state
                .issue_snapshots
                .iter()
                .map(|(id, snap)| (*id, snap.updated_at.clone()))
                .collect();
            entries.sort_by(|a, b| b.1.cmp(&a.1));
            for (stale_id, _) in entries.into_iter().skip(MAX_ISSUE_SNAPSHOTS) {
                state.issue_snapshots.remove(&stale_id);
            }
            state_dirty = true;
        }
    }

    if !state.initialized {
        state.initialized = true;
        state_dirty = true;
    }

    // ==================== DND & DISPATCH ====================
    let manual_until = *runtime.manual_dnd_until.read().await;
    let now = Local::now();
    let in_dnd = is_in_dnd(&cfg.dnd, manual_until, now);
    let mut flushed_digest = false;

    // If we are no longer in DND and have queued digest events, flush them as one summary!
    if !in_dnd && !state.pending_digest_ids.is_empty() && cfg.dingtalk.enabled {
        let digest_ids: HashSet<String> = state.pending_digest_ids.iter().cloned().collect();
        let queued: Vec<NotificationEvent> = state
            .events
            .iter()
            .filter(|e| digest_ids.contains(&e.id))
            .cloned()
            .collect();

        if !queued.is_empty() {
            let (title, md) = dingtalk::build_digest_markdown(&queued, &cfg.dingtalk);
            match dingtalk::send_markdown(&cfg.dingtalk, &title, &md).await {
                Ok(_) => {
                    for ev in &mut state.events {
                        if digest_ids.contains(&ev.id) {
                            ev.ding_status = "sent".to_string();
                            ev.error_msg = None;
                        }
                    }
                    state.pending_digest_ids.clear();
                    flushed_digest = true;
                    state_dirty = true;
                    if cfg.desktop.system_notification {
                        let _ = send_os_notification(
                            app,
                            &format!("🌙 免打扰汇总已补发（共 {} 条）", queued.len()),
                            "已将免打扰期间积压的 Issue 动态汇总发送至钉钉机器人。",
                        );
                    }
                }
                Err(err) => {
                    eprintln!("免打扰汇总补发失败: {err}");
                    for ev in &mut state.events {
                        if digest_ids.contains(&ev.id) {
                            ev.error_msg = Some(format!("汇总补发失败：{err}"));
                        }
                    }
                    state_dirty = true;
                }
            }
        } else {
            state.pending_digest_ids.clear();
            state_dirty = true;
        }
    }

    let dispatched_count = new_events.len();
    for ev in &mut new_events {
        let decision = evaluate_dnd_policy(&cfg.dnd, in_dnd, &ev.event_type);

        if !cfg.dingtalk.enabled {
            ev.ding_status = "disabled".to_string();
        } else {
            match decision {
                DndDecision::Mute => {
                    ev.ding_status = "muted".to_string();
                }
                DndDecision::QueueDigest => {
                    ev.ding_status = "pending_digest".to_string();
                    state.pending_digest_ids.push(ev.id.clone());
                }
                DndDecision::Send => {
                    let (title, md) = dingtalk::build_event_markdown(ev, &cfg.dingtalk);
                    ev.markdown_preview = md.clone();
                    match dingtalk::send_markdown(&cfg.dingtalk, &title, &md).await {
                        Ok(_) => {
                            ev.ding_status = "sent".to_string();
                            ev.error_msg = None;
                        }
                        Err(err) => {
                            ev.ding_status = "failed".to_string();
                            ev.error_msg = Some(err);
                        }
                    }
                }
            }
        }

        // Native desktop notification (Windows Action Center / Linux D-Bus / macOS Notification Center)
        if cfg.desktop.system_notification && decision == DndDecision::Send {
            let headline = dingtalk::build_action_headline(ev);
            let project = dingtalk::short_project_name(&ev.project);
            let cleaned_summary = dingtalk::sanitize_markdown_images(&ev.summary);
            let title = format!("{headline} · {project} #{}", ev.iid);
            let body = if cleaned_summary.is_empty() || cleaned_summary == ev.title.trim() {
                ev.title.clone()
            } else {
                format!("{}\n{}", ev.title, cleaned_summary)
            };
            if let Err(err) = send_os_notification(app, &title, &body) {
                eprintln!("发送系统原生通知失败: {err}");
            }
        }
    }

    let events_changed = dispatched_count > 0 || flushed_digest;
    if dispatched_count > 0 {
        state_dirty = true;
    }

    // Prepend newest events & cap to 200
    for ev in new_events.into_iter().rev() {
        state.events.insert(0, ev);
    }
    if state.events.len() > 200 {
        state.events.truncate(200);
    }

    // Only write state.json & emit full events payload when data actually changed
    if state_dirty {
        *runtime.state.write().await = state.clone();
        let app_clone = app.clone();
        let state_to_save = state.clone();
        let _ = tokio::task::spawn_blocking(move || {
            let _ = storage::save_state(&app_clone, &state_to_save);
        })
        .await;
    }
    *runtime.last_sync_at.write().await = Some(Utc::now().to_rfc3339());
    *runtime.last_error.write().await = None;

    if events_changed {
        let _ = app.emit("events-updated", &state.events);
    }
    let _ = app.emit("status-updated", runtime.status().await);

    Ok(dispatched_count)
}

pub fn send_os_notification(app: &AppHandle, title: &str, body: &str) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| format!("系统通知发送失败: {e}"))
}

fn parse_utc(ts: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(ts.trim())
        .ok()
        .map(|dt| dt.with_timezone(&Utc))
}

/// Returns true only when `curr_updated_at` is strictly newer than `prev_updated_at`
/// AND is not older than `baseline_dt` (blocks pre-baseline historical issues and
/// timezone-format-only string differences).
fn is_issue_update_newer(
    prev_updated_at: &str,
    curr_updated_at: &str,
    baseline_dt: Option<DateTime<Utc>>,
) -> bool {
    if prev_updated_at == curr_updated_at {
        return false;
    }
    match (parse_utc(prev_updated_at), parse_utc(curr_updated_at)) {
        (Some(prev_dt), Some(curr_dt)) => {
            if curr_dt <= prev_dt {
                return false;
            }
            if let Some(base) = baseline_dt {
                if curr_dt < base - chrono::Duration::seconds(10) {
                    return false;
                }
            }
            true
        }
        _ => true,
    }
}

/// Guards Channel 2 comments against ghost replays of historical comments (e.g., when
/// `prev_last_note_id` was 0 due to a transient fetch error or stuck behind an old `sort=asc`
/// 50-note window on long-running issues).
fn should_notify_comment(
    note_id: u64,
    note_created_at: &str,
    prev_last_note_id: u64,
    prev_issue_updated_at: &str,
    baseline_dt: Option<DateTime<Utc>>,
) -> bool {
    if note_id <= prev_last_note_id {
        return false;
    }
    if let Some(note_dt) = parse_utc(note_created_at) {
        // Never notify comments created before the app's baseline timestamp
        if let Some(base) = baseline_dt {
            if note_dt < base - chrono::Duration::seconds(10) {
                return false;
            }
        }
        // Never replay historical comments that already existed before the issue's previous snapshot
        // (allow 60s grace window for clock/processing skew)
        if let Some(prev_dt) = parse_utc(prev_issue_updated_at) {
            if note_dt < prev_dt - chrono::Duration::seconds(60) {
                return false;
            }
        }
    }
    true
}

fn should_skip_self_action(
    ignore_self: bool,
    allow_self_mention: bool,
    event_type: &str,
    actor_username: &str,
    my_username: &str,
) -> bool {
    if !ignore_self || my_username.is_empty() || actor_username.is_empty() {
        return false;
    }
    // When allow_self_mention is enabled, @mention has highest priority (even self-@ still notifies)
    if allow_self_mention && event_type == "mention" {
        return false;
    }
    actor_username.eq_ignore_ascii_case(my_username)
}

fn should_notify_todo(
    todo_id: u64,
    todo_created_at: &str,
    already_seen: bool,
    prev_last_todo_id: u64,
    baseline_dt: Option<DateTime<Utc>>,
) -> bool {
    if already_seen {
        return false;
    }
    if prev_last_todo_id > 0 && todo_id <= prev_last_todo_id {
        return false;
    }
    if let (Some(base), Ok(created)) = (baseline_dt, DateTime::parse_from_rfc3339(todo_created_at)) {
        // Allow 10s clock-skew grace window
        if created.with_timezone(&Utc) < base - chrono::Duration::seconds(10) {
            return false;
        }
    }
    true
}

fn truncate_text(s: &str, max_chars: usize) -> String {
    let trimmed = s.trim();
    if trimmed.chars().count() <= max_chars {
        trimmed.to_string()
    } else {
        let mut out: String = trimmed.chars().take(max_chars).collect();
        out.push('…');
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_old_todo_sliding_into_window() {
        let baseline = DateTime::parse_from_rfc3339("2026-12-23T10:00:00Z")
            .unwrap()
            .with_timezone(&Utc);

        // Old todo from 3 months ago sliding into per_page=50 (not in seen_todo_ids, id < last_todo_id)
        assert!(!should_notify_todo(
            1200,
            "2026-09-15T08:00:00Z",
            false,
            5000,
            Some(baseline),
        ));

        // Even if prev_last_todo_id was 0, baseline_dt still blocks old todos created before baseline
        assert!(!should_notify_todo(
            1200,
            "2026-09-15T08:00:00Z",
            false,
            0,
            Some(baseline),
        ));

        // Brand new todo created after baseline with id > prev_last_todo_id -> allowed!
        assert!(should_notify_todo(
            5001,
            "2026-12-23T10:05:00Z",
            false,
            5000,
            Some(baseline),
        ));
    }

    #[test]
    fn ignore_self_skips_own_actions_except_mentions() {
        // Own close / label / assignee / assign -> skipped when ignore_self = true
        assert!(should_skip_self_action(true, true, "state", "chenxiaolong", "chenxiaolong"));
        assert!(should_skip_self_action(true, true, "label", "chenxiaolong", "chenxiaolong"));
        assert!(should_skip_self_action(true, true, "assignee", "chenxiaolong", "chenxiaolong"));
        assert!(should_skip_self_action(true, true, "assign", "chenxiaolong", "chenxiaolong"));

        // Self-@mention -> STILL NOTIFIES when allow_self_mention = true; skipped when false
        assert!(!should_skip_self_action(true, true, "mention", "chenxiaolong", "chenxiaolong"));
        assert!(should_skip_self_action(true, false, "mention", "chenxiaolong", "chenxiaolong"));

        // Other people's actions -> always notify
        assert!(!should_skip_self_action(true, true, "state", "zhanglijin", "chenxiaolong"));

        // Unknown actor (empty) -> do not accidentally swallow
        assert!(!should_skip_self_action(true, true, "state", "", "chenxiaolong"));
    }

    #[test]
    fn blocks_historical_comment_ghost_replay_but_allows_new_comments() {
        let baseline = parse_utc("2026-12-23T10:00:00Z");
        let prev_updated = "2026-12-24T12:00:00+08:00"; // 04:00Z

        // Half-month-old comment replayed because prev_last_note_id was 0 or behind old 50-note window -> BLOCKED
        assert!(!should_notify_comment(
            8500,
            "2026-12-10T09:00:00+08:00",
            0,
            prev_updated,
            baseline,
        ));
        assert!(!should_notify_comment(
            8500,
            "2026-12-24T10:00:00+08:00",
            5000,
            prev_updated,
            baseline,
        ));

        // Real new comment written after prev_updated and after baseline -> ALLOWED
        assert!(should_notify_comment(
            9999,
            "2026-12-25T15:00:00+08:00",
            5000,
            prev_updated,
            baseline,
        ));

        // Same instant with different timezone formatting -> NOT newer
        assert!(!is_issue_update_newer(
            "2026-12-24T12:00:00+08:00",
            "2026-12-24T04:00:00Z",
            baseline,
        ));
        // Pre-baseline historical issue -> NOT newer
        assert!(!is_issue_update_newer(
            "2026-12-01T10:00:00Z",
            "2026-12-10T10:00:00Z",
            baseline,
        ));
        // Real newer update after baseline -> NEWER
        assert!(is_issue_update_newer(
            "2026-12-24T12:00:00+08:00",
            "2026-12-25T15:00:00+08:00",
            baseline,
        ));
    }
}
