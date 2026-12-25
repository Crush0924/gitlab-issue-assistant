import React from "react";
import {
  Avatar,
  Badge,
  Button,
  Card,
  Descriptions,
  Divider,
  Drawer,
  Flex,
  Space,
  Tag,
  Typography,
  message,
} from "antd";
import {
  BellOutlined,
  CommentOutlined,
  CopyOutlined,
  EditOutlined,
  ExportOutlined,
  PushpinOutlined,
  ReloadOutlined,
  RobotOutlined,
  SwapOutlined,
  TagOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { NotificationEvent } from "../types";
import { api } from "../services/api";
import {
  formatActionHeadline,
  getDisplaySummary,
  getEventVisualMeta,
  hasRealActor,
  shortProjectName,
} from "../utils/eventFormat";

const { Text, Title } = Typography;

interface Props {
  event: NotificationEvent | null;
  onClose: () => void;
  onRetry: (eventId: string) => Promise<void>;
  retryingId: string | null;
}

export function renderEventIcon(eventType: string): React.ReactNode {
  switch (eventType) {
    case "mention":
      return <BellOutlined />;
    case "assign":
      return <PushpinOutlined />;
    case "comment":
      return <CommentOutlined />;
    case "state":
      return <SwapOutlined />;
    case "label":
      return <TagOutlined />;
    case "assignee":
      return <UserSwitchOutlined />;
    case "edit":
      return <EditOutlined />;
    default:
      return <BellOutlined />;
  }
}

export const EventDetailDrawer: React.FC<Props> = ({
  event,
  onClose,
  onRetry,
  retryingId,
}) => {
  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      message.success("已复制 GitLab 链接");
    } catch {
      message.error("复制失败");
    }
  };

  if (!event) {
    return (
      <Drawer
        title="通知详情"
        placement="right"
        width={500}
        open={false}
        onClose={onClose}
      />
    );
  }

  const meta = getEventVisualMeta(event.eventType);
  const headline = formatActionHeadline(event);
  const summary = getDisplaySummary(event);
  const project = shortProjectName(event.project);

  return (
    <Drawer
      title="通知详情"
      placement="right"
      width={500}
      open={Boolean(event)}
      onClose={onClose}
      extra={
        <Space>
          {event.dingStatus !== "sent" && (
            <Button
              icon={<ReloadOutlined />}
              loading={retryingId === event.id}
              onClick={() => void onRetry(event.id)}
            >
              补发钉钉
            </Button>
          )}
          <Button
            type="primary"
            icon={<ExportOutlined />}
            onClick={() => void api.openExternalUrl(event.url)}
          >
            打开 GitLab
          </Button>
        </Space>
      }
    >
      <Space direction="vertical" size={16} style={{ width: "100%" }}>
        {/* Header Summary */}
        <Flex align="flex-start" gap={12}>
          <Avatar
            size={40}
            icon={renderEventIcon(event.eventType)}
            style={{
              backgroundColor: meta.bgColor,
              color: meta.iconColor,
              flexShrink: 0,
            }}
          />
          <div style={{ minWidth: 0, flex: 1 }}>
            <Flex align="center" gap={8} wrap="wrap">
              <Text strong style={{ fontSize: 15 }}>
                {headline}
              </Text>
              <Tag color={meta.tagColor} style={{ marginInlineEnd: 0 }}>
                {event.typeLabel}
              </Tag>
            </Flex>
            <Title level={5} style={{ margin: "6px 0 6px 0", lineHeight: 1.45 }}>
              {event.title}
            </Title>
            <Space size={8} wrap>
              <Tag bordered={false} style={{ marginInlineEnd: 0 }}>
                {project} · #{event.iid}
              </Tag>
              <Text type="secondary" style={{ fontSize: 12 }}>
                {dayjs(event.createdAt).format("YYYY-MM-DD HH:mm:ss")}
              </Text>
            </Space>
          </div>
        </Flex>

        {/* Event Detail Quote */}
        {summary && (
          <Card
            size="small"
            style={{
              background: "var(--app-surface-subtle)",
              borderColor: "var(--app-border)",
              borderRadius: 8,
            }}
            styles={{ body: { padding: "10px 14px" } }}
          >
            <div
              style={{
                borderLeft: `3px solid ${meta.iconColor}`,
                paddingLeft: 10,
                fontSize: 13,
                lineHeight: 1.65,
                color: "var(--app-text)",
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
              }}
            >
              {summary}
            </div>
          </Card>
        )}

        {/* Structured Metadata */}
        <Descriptions column={1} size="small" bordered>
          {hasRealActor(event.actor) && (
            <Descriptions.Item label="触发人">{event.actor}</Descriptions.Item>
          )}
          <Descriptions.Item label="所属项目">
            <Text code>{project}</Text>{" "}
            <Text type="secondary">#{event.iid}</Text>
          </Descriptions.Item>
          <Descriptions.Item label="钉钉推送">
            {event.dingStatus === "sent" && (
              <Badge status="success" text="已成功推送至钉钉群" />
            )}
            {event.dingStatus === "muted" && (
              <Badge status="default" text="免打扰时段静默（未推送）" />
            )}
            {event.dingStatus === "pending_digest" && (
              <Badge status="warning" text="已加入免打扰结束后汇总队列" />
            )}
            {event.dingStatus === "disabled" && (
              <Badge status="default" text="未启用钉钉推送" />
            )}
            {event.dingStatus === "failed" && (
              <Space direction="vertical" size={2}>
                <Badge status="error" text="推送失败" />
                {event.errorMsg && (
                  <Text type="danger" style={{ fontSize: 12 }}>
                    {event.errorMsg}
                  </Text>
                )}
              </Space>
            )}
          </Descriptions.Item>
          <Descriptions.Item label="直达链接">
            <Flex align="center" justify="space-between" gap={8}>
              <Typography.Link
                onClick={() => void api.openExternalUrl(event.url)}
                ellipsis
                style={{ maxWidth: 280 }}
              >
                {event.url}
              </Typography.Link>
              <Button
                type="text"
                icon={<CopyOutlined />}
                onClick={() => void handleCopyUrl(event.url)}
              >
                复制
              </Button>
            </Flex>
          </Descriptions.Item>
        </Descriptions>

        {/* Realistic DingTalk Bubble Preview */}
        <div>
          <Text
            type="secondary"
            style={{ display: "block", fontSize: 12, marginBottom: 8 }}
          >
            钉钉群聊消息样式预览
          </Text>
          <div
            style={{
              background: "var(--app-chat-bg)",
              borderRadius: 10,
              padding: 14,
              border: "1px solid var(--app-chat-border)",
            }}
          >
            <Flex gap={10} align="flex-start">
              <Avatar
                size={32}
                icon={<RobotOutlined />}
                style={{ backgroundColor: "#5c6b7a", flexShrink: 0 }}
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <Space size={6} style={{ marginBottom: 4 }}>
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    GitLab 助手
                  </Text>
                  <Tag
                    style={{
                      fontSize: 10,
                      lineHeight: "16px",
                      padding: "0 4px",
                      marginInlineEnd: 0,
                    }}
                  >
                    机器人
                  </Tag>
                  <Text type="secondary" style={{ fontSize: 11 }}>
                    {dayjs(event.createdAt).format("HH:mm")}
                  </Text>
                </Space>

                <div
                  style={{
                    background: "var(--app-surface)",
                    borderRadius: 10,
                    padding: "12px 14px",
                    border: "1px solid var(--app-border)",
                    boxShadow: "0 1px 2px rgba(0, 0, 0, 0.04)",
                  }}
                >
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: 14,
                      color: "var(--app-text)",
                      marginBottom: 6,
                    }}
                  >
                    {meta.emoji} {headline}
                  </div>
                  <div
                    style={{
                      fontWeight: 600,
                      fontSize: 13,
                      color: "var(--app-text)",
                      marginBottom: summary ? 8 : 0,
                    }}
                  >
                    {event.title}
                  </div>

                  {summary && (
                    <div
                      style={{
                        borderLeft: "3px solid var(--app-border-strong)",
                        paddingLeft: 8,
                        color: "var(--app-text-secondary)",
                        fontSize: 12.5,
                        lineHeight: 1.6,
                        whiteSpace: "pre-wrap",
                        wordBreak: "break-word",
                      }}
                    >
                      {summary}
                    </div>
                  )}

                  <Divider style={{ margin: "10px 0 8px 0" }} />

                  <div
                    style={{
                      fontSize: 12,
                      lineHeight: 1.8,
                      color: "var(--app-text-secondary)",
                    }}
                  >
                    <div>
                      • <Text strong style={{ fontSize: 12 }}>项目：</Text>
                      <Text code style={{ fontSize: 11.5 }}>
                        {project}
                      </Text>{" "}
                      ·{" "}
                      <Text code style={{ fontSize: 11.5 }}>
                        #{event.iid}
                      </Text>
                    </div>
                    <div>
                      • <Text strong style={{ fontSize: 12 }}>链接：</Text>
                      <Typography.Link
                        style={{ fontSize: 12 }}
                        onClick={() => void api.openExternalUrl(event.url)}
                      >
                        打开 GitLab 查看 →
                      </Typography.Link>
                    </div>
                  </div>
                </div>
              </div>
            </Flex>
          </div>
        </div>
      </Space>
    </Drawer>
  );
};
