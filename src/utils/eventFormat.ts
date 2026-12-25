import type { NotificationEvent } from "../types";

export function cleanActorName(actor: string): string {
  const trimmed = (actor || "").trim();
  const idx = trimmed.indexOf(" (@");
  if (idx > 0) return trimmed.slice(0, idx).trim();
  return trimmed;
}

export function shortProjectName(project: string): string {
  const trimmed = (project || "").trim();
  if (trimmed.endsWith("/issues") && trimmed.length > 7) {
    return trimmed.slice(0, -7);
  }
  return trimmed;
}

export function sanitizeMarkdownImages(text: string): string {
  return (text || "").replace(/!\[[^\]]*\]\([^)]+\)/g, "[图片]").trim();
}

export function hasRealActor(actor: string): boolean {
  const name = cleanActorName(actor);
  return Boolean(name && name !== "GitLab Issue" && name !== "未知用户");
}

export function formatActionHeadline(event: NotificationEvent): string {
  const name = cleanActorName(event.actor);
  const real = hasRealActor(event.actor);

  switch (event.eventType) {
    case "mention":
      return real ? `${name} 在 Issue 中 @了你` : "有人在 Issue 中 @了你";
    case "assign":
      return real ? `${name} 指派了 Issue 给你` : "有新 Issue 指派给你";
    case "comment":
      return real ? `${name} 评论了 Issue` : "Issue 有新评论";
    case "state":
      return real ? `${name} 变更了 Issue 状态` : "Issue 状态已变更";
    case "label":
      return real ? `${name} 变更了 Issue 标签` : "Issue 标签已变更";
    case "assignee":
      return real ? `${name} 变更了 Issue 指派人` : "Issue 指派人已变更";
    case "edit":
      return real ? `${name} 编辑了 Issue 内容` : "Issue 内容已编辑";
    default:
      return real ? `${name} 更新了 Issue` : "Issue 有新动态";
  }
}

export function getDisplaySummary(event: NotificationEvent): string | null {
  const cleaned = sanitizeMarkdownImages(event.summary);
  if (!cleaned) return null;
  if (cleaned === event.title.trim()) return null;
  return cleaned;
}

export interface EventVisualMeta {
  tagColor: string;
  bgColor: string;
  iconColor: string;
  emoji: string;
}

export function getEventVisualMeta(eventType: string): EventVisualMeta {
  switch (eventType) {
    case "mention":
      return {
        tagColor: "blue",
        bgColor: "#e6f4ff",
        iconColor: "#1677ff",
        emoji: "🔔",
      };
    case "assign":
      return {
        tagColor: "cyan",
        bgColor: "#e6fffb",
        iconColor: "#08979c",
        emoji: "📌",
      };
    case "comment":
      return {
        tagColor: "geekblue",
        bgColor: "#f0f5ff",
        iconColor: "#2f54eb",
        emoji: "💬",
      };
    case "state":
      return {
        tagColor: "green",
        bgColor: "#f6ffed",
        iconColor: "#389e0d",
        emoji: "🔄",
      };
    case "label":
      return {
        tagColor: "gold",
        bgColor: "#fffbe6",
        iconColor: "#d48806",
        emoji: "🏷️",
      };
    case "assignee":
      return {
        tagColor: "purple",
        bgColor: "#f9f0ff",
        iconColor: "#722ed1",
        emoji: "👤",
      };
    case "edit":
      return {
        tagColor: "orange",
        bgColor: "#fff7e6",
        iconColor: "#d46b08",
        emoji: "✏️",
      };
    default:
      return {
        tagColor: "default",
        bgColor: "#f5f5f5",
        iconColor: "#595959",
        emoji: "📣",
      };
  }
}
