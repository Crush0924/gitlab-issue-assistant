use crate::models::GitLabUserInfo;
use reqwest::Client;
use serde::Deserialize;
use std::error::Error;
use std::sync::OnceLock;
use std::time::Duration;

static SECURE_CLIENT: OnceLock<Client> = OnceLock::new();
static INSECURE_CLIENT: OnceLock<Client> = OnceLock::new();

fn shared_http_client(insecure_tls: bool) -> Result<Client, String> {
    let build = |insecure: bool| {
        Client::builder()
            .timeout(Duration::from_secs(15))
            .pool_idle_timeout(Duration::from_secs(60))
            .pool_max_idle_per_host(4)
            .danger_accept_invalid_certs(insecure)
            .build()
    };

    if insecure_tls {
        if let Some(c) = INSECURE_CLIENT.get() {
            return Ok(c.clone());
        }
        let client = build(true).map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
        let _ = INSECURE_CLIENT.set(client.clone());
        Ok(client)
    } else {
        if let Some(c) = SECURE_CLIENT.get() {
            return Ok(c.clone());
        }
        let client = build(false).map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
        let _ = SECURE_CLIENT.set(client.clone());
        Ok(client)
    }
}

fn format_reqwest_error(prefix: &str, err: &reqwest::Error) -> String {
    let mut details = vec![err.to_string()];
    let mut source = err.source();
    while let Some(s) = source {
        details.push(s.to_string());
        source = s.source();
    }
    format!("{prefix}: {}", details.join(" -> "))
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabAuthor {
    pub username: String,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabProjectRef {
    #[serde(default)]
    pub id: Option<u64>,
    pub path_with_namespace: Option<String>,
    pub name_with_namespace: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabTodoTarget {
    pub id: u64,
    pub iid: u64,
    pub title: String,
    pub state: Option<String>,
    pub labels: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabTodo {
    pub id: u64,
    pub project: Option<GitLabProjectRef>,
    pub author: Option<GitLabAuthor>,
    pub action_name: String,
    pub target_type: String,
    pub target: Option<GitLabTodoTarget>,
    pub target_url: String,
    pub body: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabIssueReferences {
    pub full: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum GitLabLabel {
    Detailed {
        name: String,
        color: Option<String>,
    },
    Name(String),
}

impl GitLabLabel {
    pub fn name(&self) -> &str {
        match self {
            GitLabLabel::Detailed { name, .. } => name,
            GitLabLabel::Name(s) => s,
        }
    }

    pub fn color(&self) -> Option<&str> {
        match self {
            GitLabLabel::Detailed { color, .. } => color.as_deref(),
            GitLabLabel::Name(_) => None,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabIssue {
    pub id: u64,
    pub iid: u64,
    pub project_id: u64,
    pub title: String,
    pub state: String,
    #[serde(default)]
    pub labels: Vec<GitLabLabel>,
    #[serde(default)]
    pub assignees: Vec<GitLabAuthor>,
    #[serde(default)]
    pub closed_by: Option<GitLabAuthor>,
    #[serde(default)]
    pub user_notes_count: u64,
    pub updated_at: String,
    pub web_url: String,
    pub references: Option<GitLabIssueReferences>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabEventNote {
    #[serde(default)]
    pub noteable_type: Option<String>,
    #[serde(default)]
    pub noteable_iid: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabUserEvent {
    #[serde(default)]
    pub project_id: Option<u64>,
    #[serde(default)]
    pub note: Option<GitLabEventNote>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabResourceEvent {
    pub user: Option<GitLabAuthor>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabNote {
    pub id: u64,
    pub body: String,
    pub author: GitLabAuthor,
    #[serde(default)]
    pub system: bool,
    #[serde(default)]
    pub created_at: String,
}

pub struct GitLabClient {
    base_url: String,
    token: String,
    client: Client,
}

impl GitLabClient {
    pub fn new(base_url: &str, token: &str, insecure_tls: bool) -> Result<Self, String> {
        let base = base_url.trim().trim_end_matches('/').to_string();
        if base.is_empty() {
            return Err("GitLab 地址不能为空".to_string());
        }
        if token.trim().is_empty() {
            return Err("GitLab Personal Access Token 不能为空".to_string());
        }
        let client = shared_http_client(insecure_tls)?;
        Ok(Self {
            base_url: base,
            token: token.trim().to_string(),
            client,
        })
    }

    pub async fn get_current_user(&self) -> Result<GitLabUserInfo, String> {
        let url = format!("{}/api/v4/user", self.base_url);
        let resp = self
            .client
            .get(&url)
            .header("PRIVATE-TOKEN", &self.token)
            .send()
            .await
            .map_err(|e| format_reqwest_error("连接 GitLab 失败", &e))?;

        if !resp.status().is_success() {
            return Err(format!("GitLab 认证失败 (HTTP {})，请检查 Token 与权限", resp.status()));
        }
        resp.json::<GitLabUserInfo>()
            .await
            .map_err(|e| format!("解析用户信息失败: {e}"))
    }

    pub async fn fetch_issue_todos(&self) -> Result<Vec<GitLabTodo>, String> {
        self.fetch_issue_todos_paginated(1).await
    }

    pub async fn fetch_all_issue_todos(&self) -> Result<Vec<GitLabTodo>, String> {
        self.fetch_issue_todos_paginated(20).await
    }

    async fn fetch_issue_todos_paginated(&self, max_pages: u32) -> Result<Vec<GitLabTodo>, String> {
        let mut all = Vec::new();
        let mut page: u32 = 1;

        while page <= max_pages {
            let url = format!(
                "{}/api/v4/todos?type=Issue&state=pending&per_page=100&page={page}",
                self.base_url
            );
            let resp = self
                .client
                .get(&url)
                .header("PRIVATE-TOKEN", &self.token)
                .send()
                .await
                .map_err(|e| format!("拉取 Todos 失败: {e}"))?;

            if !resp.status().is_success() {
                return Err(format!("拉取 Todos 返回 HTTP {}", resp.status()));
            }

            let next_page = resp
                .headers()
                .get("x-next-page")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<u32>().ok())
                .filter(|&p| p > page);

            let mut batch = resp
                .json::<Vec<GitLabTodo>>()
                .await
                .map_err(|e| format!("解析 Todos 失败: {e}"))?;
            let batch_len = batch.len();
            all.append(&mut batch);

            match next_page {
                Some(np) if batch_len > 0 => page = np,
                _ => break,
            }
        }

        Ok(all)
    }

    pub async fn fetch_issues_by_scope(&self, scope: &str) -> Result<Vec<GitLabIssue>, String> {
        self.fetch_issues_by_scope_and_state(scope, "all", 1, None, |_| {})
            .await
    }

    /// Fetch issues by scope and state (`"opened"`, `"closed"`, or `"all"`),
    /// following GitLab `x-next-page` headers up to `max_pages` (100 items per page),
    /// with optional `created_after` RFC3339 cutoff and per-page progress callback.
    pub async fn fetch_issues_by_scope_and_state<F>(
        &self,
        scope: &str,
        state: &str,
        max_pages: u32,
        created_after: Option<&str>,
        on_batch: F,
    ) -> Result<Vec<GitLabIssue>, String>
    where
        F: Fn(usize),
    {
        let mut all = Vec::new();
        let mut page: u32 = 1;
        let created_after_param = created_after
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| format!("&created_after={}", urlencoding::encode(s)))
            .unwrap_or_default();

        while page <= max_pages {
            let url = format!(
                "{}/api/v4/issues?scope={scope}&state={state}&with_labels_details=true&order_by=updated_at&sort=desc&per_page=100&page={page}{created_after_param}",
                self.base_url
            );
            let resp = self
                .client
                .get(&url)
                .header("PRIVATE-TOKEN", &self.token)
                .send()
                .await
                .map_err(|e| format!("拉取 Issues ({scope}/{state}) 失败: {e}"))?;

            if !resp.status().is_success() {
                return Err(format!(
                    "拉取 Issues ({scope}/{state}) 返回 HTTP {}",
                    resp.status()
                ));
            }

            let next_page = resp
                .headers()
                .get("x-next-page")
                .and_then(|v| v.to_str().ok())
                .and_then(|s| s.trim().parse::<u32>().ok())
                .filter(|&p| p > page);

            let mut batch = resp
                .json::<Vec<GitLabIssue>>()
                .await
                .map_err(|e| format!("解析 Issues 失败: {e}"))?;
            let batch_len = batch.len();
            on_batch(batch_len);
            all.append(&mut batch);

            match next_page {
                Some(np) if batch_len > 0 => page = np,
                _ => break,
            }
        }

        Ok(all)
    }

    pub async fn fetch_issue_notes(
        &self,
        project_id: u64,
        issue_iid: u64,
    ) -> Result<Vec<GitLabNote>, String> {
        // Fetch newest notes first so issues with >50 historical notes never miss recent activity,
        // then reverse to chronological ascending order.
        let url = format!(
            "{}/api/v4/projects/{project_id}/issues/{issue_iid}/notes?sort=desc&per_page=30",
            self.base_url
        );
        let resp = self
            .client
            .get(&url)
            .header("PRIVATE-TOKEN", &self.token)
            .send()
            .await
            .map_err(|e| format!("拉取 Issue 评论失败: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("拉取评论返回 HTTP {}", resp.status()));
        }
        let mut notes = resp
            .json::<Vec<GitLabNote>>()
            .await
            .map_err(|e| format!("解析评论失败: {e}"))?;
        notes.reverse();
        Ok(notes)
    }

    pub async fn fetch_latest_label_actor(
        &self,
        project_id: u64,
        issue_iid: u64,
    ) -> Option<GitLabAuthor> {
        let url = format!(
            "{}/api/v4/projects/{project_id}/issues/{issue_iid}/resource_label_events?per_page=50",
            self.base_url
        );
        let resp = self
            .client
            .get(&url)
            .header("PRIVATE-TOKEN", &self.token)
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let events = resp.json::<Vec<GitLabResourceEvent>>().await.ok()?;
        events.into_iter().rev().find_map(|e| e.user)
    }

    pub async fn fetch_latest_state_actor(
        &self,
        project_id: u64,
        issue_iid: u64,
    ) -> Option<GitLabAuthor> {
        let url = format!(
            "{}/api/v4/projects/{project_id}/issues/{issue_iid}/resource_state_events?per_page=50",
            self.base_url
        );
        let resp = self
            .client
            .get(&url)
            .header("PRIVATE-TOKEN", &self.token)
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let events = resp.json::<Vec<GitLabResourceEvent>>().await.ok()?;
        events.into_iter().rev().find_map(|e| e.user)
    }

    /// Discover recent `(project_id, issue_iid)` pairs where the current user participated:
    /// 1) `events?action=commented` (highest priority: issues the user recently commented on)
    /// 2) `todos?type=Issue&state=done` (issues where user was @mentioned/assigned and already viewed in GitLab)
    /// 3) `todos?type=Issue&state=pending` (unread mentions/assignments; note GitLab defaults to `pending` if omitted)
    pub async fn fetch_participated_issue_refs(&self) -> Vec<(u64, u64)> {
        let events_url = format!(
            "{}/api/v4/events?action=commented&per_page=50",
            self.base_url
        );
        let done_todos_url = format!(
            "{}/api/v4/todos?type=Issue&state=done&per_page=50",
            self.base_url
        );
        let pending_todos_url = format!(
            "{}/api/v4/todos?type=Issue&state=pending&per_page=50",
            self.base_url
        );

        let events_fut = async {
            let resp = self
                .client
                .get(&events_url)
                .header("PRIVATE-TOKEN", &self.token)
                .send()
                .await
                .ok()?;
            if !resp.status().is_success() {
                return None;
            }
            resp.json::<Vec<GitLabUserEvent>>().await.ok()
        };

        let done_todos_fut = async {
            let resp = self
                .client
                .get(&done_todos_url)
                .header("PRIVATE-TOKEN", &self.token)
                .send()
                .await
                .ok()?;
            if !resp.status().is_success() {
                return None;
            }
            resp.json::<Vec<GitLabTodo>>().await.ok()
        };

        let pending_todos_fut = async {
            let resp = self
                .client
                .get(&pending_todos_url)
                .header("PRIVATE-TOKEN", &self.token)
                .send()
                .await
                .ok()?;
            if !resp.status().is_success() {
                return None;
            }
            resp.json::<Vec<GitLabTodo>>().await.ok()
        };

        let (events_opt, done_todos_opt, pending_todos_opt) =
            tokio::join!(events_fut, done_todos_fut, pending_todos_fut);

        let mut refs: Vec<(u64, u64)> = Vec::new();
        let mut seen = std::collections::HashSet::new();

        // Priority 1: Issues the user recently commented on (most active discussions!)
        if let Some(events) = events_opt {
            for ev in events {
                if let (Some(pid), Some(note)) = (ev.project_id, ev.note) {
                    if note.noteable_type.as_deref() == Some("Issue") {
                        if let Some(iid) = note.noteable_iid {
                            if iid > 0 && seen.insert((pid, iid)) {
                                refs.push((pid, iid));
                            }
                        }
                    }
                }
            }
        }

        // Priority 2: Done Todos (when user views an @mention in GitLab web UI, GitLab marks the Todo done!)
        let mut push_todos = |todos_opt: Option<Vec<GitLabTodo>>| {
            if let Some(todos) = todos_opt {
                for todo in todos {
                    if todo.target_type != "Issue" {
                        continue;
                    }
                    if let (Some(pid), Some(target)) = (
                        todo.project.as_ref().and_then(|p| p.id),
                        todo.target.as_ref(),
                    ) {
                        if target.iid > 0 && seen.insert((pid, target.iid)) {
                            refs.push((pid, target.iid));
                        }
                    }
                }
            }
        };

        push_todos(done_todos_opt);
        // Priority 3: Pending Todos
        push_todos(pending_todos_opt);

        refs.truncate(60);
        refs
    }

    pub async fn fetch_single_issue(
        &self,
        project_id: u64,
        issue_iid: u64,
    ) -> Option<GitLabIssue> {
        let url = format!(
            "{}/api/v4/projects/{project_id}/issues/{issue_iid}?with_labels_details=true",
            self.base_url
        );
        let resp = self
            .client
            .get(&url)
            .header("PRIVATE-TOKEN", &self.token)
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        resp.json::<GitLabIssue>().await.ok()
    }
}

pub fn extract_project_path(issue: &GitLabIssue) -> String {
    if let Some(refs) = &issue.references {
        if let Some(full) = &refs.full {
            if let Some((proj, _)) = full.rsplit_once('#') {
                if !proj.is_empty() {
                    return proj.to_string();
                }
            }
        }
    }
    // Fallback: parse from web_url e.g. https://host/group/project/-/issues/123
    if let Some(idx) = issue.web_url.find("/-/issues/") {
        let prefix = &issue.web_url[..idx];
        if let Some(scheme_end) = prefix.find("://") {
            let after_scheme = &prefix[scheme_end + 3..];
            if let Some(slash) = after_scheme.find('/') {
                return after_scheme[slash + 1..].to_string();
            }
        }
    }
    format!("project-{}", issue.project_id)
}

pub fn extract_note_id_from_url(url: &str) -> Option<u64> {
    url.rsplit_once("#note_")
        .and_then(|(_, id_str)| id_str.parse::<u64>().ok())
}
