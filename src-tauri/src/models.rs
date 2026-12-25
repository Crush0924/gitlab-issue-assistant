use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLabConfig {
    pub base_url: String,
    pub token: String,
    pub poll_interval_secs: u64,
    pub username: String,
    pub display_name: String,
    #[serde(default)]
    pub insecure_tls: bool,
}

impl Default for GitLabConfig {
    fn default() -> Self {
        Self {
            base_url: "https://gitlab.com".to_string(),
            token: String::new(),
            poll_interval_secs: 30,
            username: String::new(),
            display_name: String::new(),
            insecure_tls: false,
        }
    }
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RulesConfig {
    pub todos_enabled: bool,
    pub todo_mentions: bool,
    pub todo_assigned: bool,
    pub my_issues_enabled: bool,
    pub watch_assigned_to_me: bool,
    pub watch_created_by_me: bool,
    #[serde(default = "default_true")]
    pub watch_participated: bool,
    pub watch_state_change: bool,
    pub watch_label_change: bool,
    pub watch_assignee_change: bool,
    pub watch_comments: bool,
    #[serde(default = "default_true")]
    pub watch_content_change: bool,
    pub ignore_self: bool,
    #[serde(default = "default_true")]
    pub allow_self_mention: bool,
    pub dedup_same_note: bool,
    pub silent_first_sync: bool,
}

impl Default for RulesConfig {
    fn default() -> Self {
        Self {
            todos_enabled: true,
            todo_mentions: true,
            todo_assigned: true,
            my_issues_enabled: true,
            watch_assigned_to_me: true,
            watch_created_by_me: true,
            watch_participated: true,
            watch_state_change: true,
            watch_label_change: true,
            watch_assignee_change: true,
            watch_comments: true,
            watch_content_change: true,
            ignore_self: true,
            allow_self_mention: true,
            dedup_same_note: true,
            silent_first_sync: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DingTalkConfig {
    pub enabled: bool,
    pub webhook_url: String,
    /// "secret" | "keyword" | "none"
    pub security_mode: String,
    pub secret: String,
    pub keyword: String,
    pub at_mobiles: Vec<String>,
    pub is_at_all: bool,
}

impl Default for DingTalkConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            webhook_url: String::new(),
            security_mode: "secret".to_string(),
            secret: String::new(),
            keyword: "GitLab".to_string(),
            at_mobiles: Vec::new(),
            is_at_all: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DndConfig {
    pub enabled: bool,
    /// "allow_window" (default for new configs; empty string triggers auto-migration from legacy DND window)
    #[serde(default)]
    pub mode: String,
    /// "HH:MM" 24-hour format: start of allowed notification window (e.g. "09:00")
    pub start_time: String,
    /// "HH:MM" 24-hour format: end of allowed notification window (e.g. "20:00")
    pub end_time: String,
    /// 1 = Monday .. 7 = Sunday: days allowed to notify; unchecked days are all-day DND
    pub days: Vec<u8>,
    /// "mute_all" | "allow_mentions" | "digest_after"
    pub policy: String,
}

impl Default for DndConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            mode: "allow_window".to_string(),
            start_time: "09:00".to_string(),
            end_time: "20:00".to_string(),
            days: vec![1, 2, 3, 4, 5],
            policy: "mute_all".to_string(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopConfig {
    pub autostart: bool,
    pub start_minimized: bool,
    pub minimize_to_tray_on_close: bool,
    pub system_notification: bool,
}

impl Default for DesktopConfig {
    fn default() -> Self {
        Self {
            autostart: false,
            start_minimized: false,
            minimize_to_tray_on_close: true,
            system_notification: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub gitlab: GitLabConfig,
    pub rules: RulesConfig,
    pub dingtalk: DingTalkConfig,
    pub dnd: DndConfig,
    pub desktop: DesktopConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationEvent {
    pub id: String,
    /// "mention" | "assign" | "state" | "label" | "assignee" | "comment"
    pub event_type: String,
    pub type_label: String,
    pub channel: String,
    pub project: String,
    pub iid: u64,
    pub title: String,
    pub actor: String,
    pub summary: String,
    pub url: String,
    pub created_at: String,
    /// "sent" | "muted" | "disabled" | "failed" | "pending_digest"
    pub ding_status: String,
    pub error_msg: Option<String>,
    pub markdown_preview: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueSnapshot {
    pub issue_id: u64,
    pub project_id: u64,
    pub project_path: String,
    pub iid: u64,
    pub title: String,
    pub state: String,
    pub labels: Vec<String>,
    pub assignees: Vec<String>,
    pub updated_at: String,
    pub last_note_id: u64,
    #[serde(default)]
    pub user_notes_count: u64,
    pub web_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct PersistedState {
    pub initialized: bool,
    #[serde(default)]
    pub last_todo_id: u64,
    #[serde(default)]
    pub baseline_at: Option<String>,
    pub seen_todo_ids: Vec<u64>,
    pub issue_snapshots: HashMap<u64, IssueSnapshot>,
    pub events: Vec<NotificationEvent>,
    pub pending_digest_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLabUserInfo {
    pub id: u64,
    pub username: String,
    pub name: String,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeStatus {
    pub polling: bool,
    pub in_dnd: bool,
    pub manual_dnd_until: Option<String>,
    pub last_sync_at: Option<String>,
    pub last_error: Option<String>,
    pub connected_user: Option<GitLabUserInfo>,
    pub poll_interval_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LabelDetail {
    pub name: String,
    pub color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IssueSummaryItem {
    pub id: u64,
    pub iid: u64,
    pub project: String,
    pub title: String,
    pub state: String,
    pub badge: String,
    pub labels: Vec<String>,
    #[serde(default)]
    pub label_details: Vec<LabelDetail>,
    pub updated_at: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct MyIssuesBundle {
    pub todos: Vec<IssueSummaryItem>,
    pub assigned: Vec<IssueSummaryItem>,
    pub created: Vec<IssueSummaryItem>,
}
