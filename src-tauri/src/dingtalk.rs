use crate::models::{DingTalkConfig, NotificationEvent};
use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use chrono::Utc;
use hmac::{Hmac, Mac};
use reqwest::Client;
use serde::Deserialize;
use serde_json::json;
use sha2::Sha256;
use std::sync::OnceLock;
use std::time::Duration;

static DINGTALK_CLIENT: OnceLock<Client> = OnceLock::new();

fn shared_dingtalk_client() -> Result<Client, String> {
    if let Some(c) = DINGTALK_CLIENT.get() {
        return Ok(c.clone());
    }
    let client = Client::builder()
        .timeout(Duration::from_secs(10))
        .pool_idle_timeout(Duration::from_secs(60))
        .pool_max_idle_per_host(2)
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {e}"))?;
    let _ = DINGTALK_CLIENT.set(client.clone());
    Ok(client)
}

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Deserialize)]
struct DingTalkResponse {
    errcode: i64,
    errmsg: String,
}

fn sign_webhook_url(webhook_url: &str, secret: &str) -> Result<String, String> {
    let timestamp = Utc::now().timestamp_millis();
    let string_to_sign = format!("{timestamp}\n{secret}");

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes())
        .map_err(|e| format!("初始化加签失败: {e}"))?;
    mac.update(string_to_sign.as_bytes());
    let signature = STANDARD.encode(mac.finalize().into_bytes());
    let encoded_sign = urlencoding::encode(&signature);

    let sep = if webhook_url.contains('?') { "&" } else { "?" };
    Ok(format!(
        "{webhook_url}{sep}timestamp={timestamp}&sign={encoded_sign}"
    ))
}

/// Extract clean display name from e.g. "张立金 (@zhanglijin)" -> "张立金"
fn clean_actor_name(actor: &str) -> String {
    let trimmed = actor.trim();
    if let Some((name, _)) = trimmed.split_once(" (@") {
        if !name.trim().is_empty() {
            return name.trim().to_string();
        }
    }
    trimmed.to_string()
}

/// Extract short project name from e.g. "jh-a216/issues" -> "jh-a216"
pub(crate) fn short_project_name(project: &str) -> String {
    let trimmed = project.trim();
    if let Some(stripped) = trimmed.strip_suffix("/issues") {
        if !stripped.is_empty() {
            return stripped.to_string();
        }
    }
    trimmed.to_string()
}

/// Replace Markdown image tags `![alt](url)` with `[图片]` so DingTalk won't render huge broken image boxes.
pub(crate) fn sanitize_markdown_images(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;

    while let Some(img_start) = rest.find("![") {
        out.push_str(&rest[..img_start]);
        let after_bang = &rest[img_start + 2..];
        if let Some(alt_end) = after_bang.find("](") {
            let after_mid = &after_bang[alt_end + 2..];
            if let Some(url_end) = after_mid.find(')') {
                out.push_str("[图片]");
                rest = &after_mid[url_end + 1..];
                continue;
            }
        }
        // Not a valid image markdown, emit "![" and advance
        out.push_str("![");
        rest = after_bang;
    }
    out.push_str(rest);
    out.trim().to_string()
}

pub(crate) fn build_action_headline(event: &NotificationEvent) -> String {
    let actor = clean_actor_name(&event.actor);
    let has_person = !actor.is_empty() && actor != "GitLab Issue" && actor != "未知用户";

    match event.event_type.as_str() {
        "mention" => {
            if has_person {
                format!("🔔 {actor} 在 Issue 中 @了你")
            } else {
                "🔔 有人在 Issue 中 @了你".to_string()
            }
        }
        "assign" => {
            if has_person {
                format!("📌 {actor} 指派了 Issue 给你")
            } else {
                "📌 有新 Issue 指派给你".to_string()
            }
        }
        "comment" => {
            if has_person {
                format!("💬 {actor} 评论了 Issue")
            } else {
                "💬 Issue 有新评论".to_string()
            }
        }
        "state" => {
            if has_person {
                format!("🔄 {actor} 变更了 Issue 状态")
            } else {
                "🔄 Issue 状态已变更".to_string()
            }
        }
        "label" => {
            if has_person {
                format!("🏷️ {actor} 变更了 Issue 标签")
            } else {
                "🏷️ Issue 标签已变更".to_string()
            }
        }
        "assignee" => {
            if has_person {
                format!("👤 {actor} 变更了 Issue 指派人")
            } else {
                "👤 Issue 指派人已变更".to_string()
            }
        }
        "edit" => {
            if has_person {
                format!("✏️ {actor} 编辑了 Issue 内容")
            } else {
                "✏️ Issue 内容已编辑".to_string()
            }
        }
        _ => {
            if has_person {
                format!("📣 {actor} 更新了 Issue")
            } else {
                "📣 Issue 有新动态".to_string()
            }
        }
    }
}

pub fn build_event_markdown(event: &NotificationEvent, config: &DingTalkConfig) -> (String, String) {
    let headline = build_action_headline(event);
    let project = short_project_name(&event.project);
    let cleaned_summary = sanitize_markdown_images(&event.summary);

    // Avoid repeating identical text when GitLab Todo's body equals the Issue title
    let show_quote = !cleaned_summary.is_empty() && cleaned_summary != event.title.trim();

    let quote_block = if show_quote {
        let quoted = cleaned_summary
            .lines()
            .map(|line| format!("> {}", line.trim()))
            .collect::<Vec<_>>()
            .join("\n");
        format!("\n\n{quoted}")
    } else {
        String::new()
    };

    let at_footer = if config.is_at_all {
        "\n\n@所有人".to_string()
    } else if !config.at_mobiles.is_empty() {
        let mentions = config
            .at_mobiles
            .iter()
            .filter(|m| !m.trim().is_empty())
            .map(|m| format!("@{}", m.trim()))
            .collect::<Vec<_>>()
            .join(" ");
        if mentions.is_empty() {
            String::new()
        } else {
            format!("\n\n{mentions}")
        }
    } else {
        String::new()
    };

    let keyword_note = if config.security_mode == "keyword" && !config.keyword.trim().is_empty() {
        let kw = config.keyword.trim();
        if !headline.contains(kw) && !event.title.contains(kw) && !kw.eq_ignore_ascii_case("gitlab") {
            format!(" · {kw}")
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    // DingTalk preview title in chat list
    let preview_title = format!("{headline}：{}", event.title);

    let markdown = format!(
        "### {headline}\n\n**{}**{}\n\n---\n- **项目**：`{}` · `#{}`{}\n- **链接**：[打开 GitLab 查看 →]({}){}",
        event.title.trim(),
        quote_block,
        project,
        event.iid,
        keyword_note,
        event.url,
        at_footer
    );

    (preview_title, markdown)
}

pub fn build_digest_markdown(
    events: &[NotificationEvent],
    config: &DingTalkConfig,
) -> (String, String) {
    // Always include "GitLab" (and custom keyword if configured) so DingTalk keyword security
    // rules never reject digest messages even when combined with Secret signing.
    let keyword_suffix = if !config.keyword.trim().is_empty()
        && !config.keyword.trim().eq_ignore_ascii_case("gitlab")
    {
        format!(" · {}", config.keyword.trim())
    } else {
        String::new()
    };
    let title = format!(
        "🌙 GitLab 免打扰期间汇总（共 {} 条 Issue 动态）{}",
        events.len(),
        keyword_suffix
    );
    let mut lines = Vec::new();
    lines.push(format!("### {title}\n"));
    for ev in events.iter().take(15) {
        let actor = clean_actor_name(&ev.actor);
        let project = short_project_name(&ev.project);
        lines.push(format!(
            "- **{}** · `{}` `#{}` [{}]({})",
            if actor.is_empty() || actor == "GitLab Issue" {
                ev.type_label.as_str()
            } else {
                actor.as_str()
            },
            project,
            ev.iid,
            ev.title,
            ev.url
        ));
    }
    if events.len() > 15 {
        lines.push(format!(
            "\n> 另有 {} 条动态请在桌面端通知看板查看。",
            events.len() - 15
        ));
    }
    if config.is_at_all {
        lines.push("\n@所有人".to_string());
    } else if !config.at_mobiles.is_empty() {
        let mentions = config
            .at_mobiles
            .iter()
            .filter(|m| !m.trim().is_empty())
            .map(|m| format!("@{}", m.trim()))
            .collect::<Vec<_>>()
            .join(" ");
        if !mentions.is_empty() {
            lines.push(format!("\n{mentions}"));
        }
    }
    (title, lines.join("\n"))
}

pub async fn send_markdown(
    config: &DingTalkConfig,
    title: &str,
    markdown_text: &str,
) -> Result<(), String> {
    let webhook = config.webhook_url.trim();
    if webhook.is_empty() {
        return Err("未配置钉钉机器人 Webhook URL".to_string());
    }

    let final_url = if config.security_mode == "secret" && !config.secret.trim().is_empty() {
        sign_webhook_url(webhook, config.secret.trim())?
    } else {
        webhook.to_string()
    };

    let at_mobiles: Vec<String> = config
        .at_mobiles
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    let payload = json!({
        "msgtype": "markdown",
        "markdown": {
            "title": title,
            "text": markdown_text
        },
        "at": {
            "atMobiles": at_mobiles,
            "isAtAll": config.is_at_all
        }
    });

    let client = shared_dingtalk_client()?;

    let resp = client
        .post(&final_url)
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("请求钉钉接口失败: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("钉钉返回 HTTP {}", resp.status()));
    }

    let body: DingTalkResponse = resp
        .json()
        .await
        .map_err(|e| format!("解析钉钉响应失败: {e}"))?;

    if body.errcode != 0 {
        return Err(format!("钉钉返回错误 ({}): {}", body.errcode, body.errmsg));
    }

    Ok(())
}

pub async fn send_test_message(config: &DingTalkConfig) -> Result<(), String> {
    let title = "🔔 GitLab Issue 助手 · 测试通知";
    let text = "### 🔔 张立金 在 Issue 中 @了你\n\n**【示例】钉钉机器人连接测试成功**\n\n> 后续 Issue 有新评论、指派或 @你 时，将以这种精简清晰的方式推送到这里。\n\n---\n- **项目**：`jh-a216` · `#384`\n- **链接**：[打开 GitLab 查看 →](https://gitlab.com)";
    send_markdown(config, title, text).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_broken_markdown_images() {
        let raw = "3.4.1.7184这几个还没有图标\n![image](/uploads/abc/1.png) 以及报告也需要加上";
        assert_eq!(
            sanitize_markdown_images(raw),
            "3.4.1.7184这几个还没有图标\n[图片] 以及报告也需要加上"
        );
    }

    #[test]
    fn suppresses_duplicate_summary_and_formats_cleanly() {
        let ev = NotificationEvent {
            id: "1".into(),
            event_type: "assign".into(),
            type_label: "指派给我".into(),
            channel: "Todos".into(),
            project: "jh-a216/issues".into(),
            iid: 384,
            title: "【链接适配】需要适配一下".into(),
            actor: "张立金 (@zhanglijin)".into(),
            summary: "【链接适配】需要适配一下".into(),
            url: "https://gitlab.example.com/jh-a216/issues/-/issues/384".into(),
            created_at: String::new(),
            ding_status: "sent".into(),
            error_msg: None,
            markdown_preview: String::new(),
        };
        let cfg = DingTalkConfig::default();
        let (title, md) = build_event_markdown(&ev, &cfg);
        assert!(title.contains("张立金 指派了 Issue 给你"));
        assert!(!md.contains("[GitLab"));
        assert!(!md.contains("来源通道"));
        assert!(md.contains("`jh-a216` · `#384`"));
        assert!(!md.contains("> 【链接适配】"));
    }

    #[test]
    fn digest_markdown_always_contains_gitlab_keyword() {
        let ev = NotificationEvent {
            id: "1".into(),
            event_type: "state".into(),
            type_label: "状态变更".into(),
            channel: "我的 Issue".into(),
            project: "jh-a216/issues".into(),
            iid: 316,
            title: "【导出报告】新增的应用需要设置图标".into(),
            actor: "张立金 (@zhanglijin)".into(),
            summary: "状态变更：opened → closed".into(),
            url: "https://gitlab.example.com/jh-a216/issues/-/issues/316".into(),
            created_at: String::new(),
            ding_status: "pending_digest".into(),
            error_msg: None,
            markdown_preview: String::new(),
        };
        let cfg = DingTalkConfig::default();
        let (title, md) = build_digest_markdown(&[ev], &cfg);
        assert!(title.contains("GitLab"));
        assert!(md.contains("GitLab"));
        assert!(md.contains("张立金"));
    }
}
