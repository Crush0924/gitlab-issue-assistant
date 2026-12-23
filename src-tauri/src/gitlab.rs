use crate::models::GitLabUserInfo;
use reqwest::Client;
use serde::Deserialize;
use std::error::Error;
use std::time::Duration;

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
    pub updated_at: String,
    pub web_url: String,
    pub references: Option<GitLabIssueReferences>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct GitLabNote {
    pub id: u64,
    pub body: String,
    pub author: GitLabAuthor,
    #[serde(default)]
    pub system: bool,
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
        let client = Client::builder()
            .timeout(Duration::from_secs(15))
            .danger_accept_invalid_certs(insecure_tls)
            .build()
            .map_err(|e| format!("初始化 HTTP 客户端失败: {e}"))?;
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
        let url = format!(
            "{}/api/v4/todos?type=Issue&state=pending&per_page=50",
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
        resp.json::<Vec<GitLabTodo>>()
            .await
            .map_err(|e| format!("解析 Todos 失败: {e}"))
    }

    pub async fn fetch_issues_by_scope(&self, scope: &str) -> Result<Vec<GitLabIssue>, String> {
        let url = format!(
            "{}/api/v4/issues?scope={scope}&state=all&with_labels_details=true&order_by=updated_at&sort=desc&per_page=50",
            self.base_url
        );
        let resp = self
            .client
            .get(&url)
            .header("PRIVATE-TOKEN", &self.token)
            .send()
            .await
            .map_err(|e| format!("拉取 Issues ({scope}) 失败: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!("拉取 Issues ({scope}) 返回 HTTP {}", resp.status()));
        }
        resp.json::<Vec<GitLabIssue>>()
            .await
            .map_err(|e| format!("解析 Issues 失败: {e}"))
    }

    pub async fn fetch_issue_notes(
        &self,
        project_id: u64,
        issue_iid: u64,
    ) -> Result<Vec<GitLabNote>, String> {
        let url = format!(
            "{}/api/v4/projects/{project_id}/issues/{issue_iid}/notes?sort=asc&per_page=50",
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
        resp.json::<Vec<GitLabNote>>()
            .await
            .map_err(|e| format!("解析评论失败: {e}"))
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
