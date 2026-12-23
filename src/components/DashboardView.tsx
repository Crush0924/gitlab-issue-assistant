import React, { useMemo, useState } from "react";
import {
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Col,
  Empty,
  Flex,
  Input,
  List,
  Popconfirm,
  Row,
  Segmented,
  Space,
  Statistic,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  BellOutlined,
  CheckCircleOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  MoonOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { AppConfig, NotificationEvent, RuntimeStatus } from "../types";
import { api } from "../services/api";
import { EventDetailDrawer, renderEventIcon } from "./EventDetailDrawer";
import {
  formatActionHeadline,
  getDisplaySummary,
  getEventVisualMeta,
  shortProjectName,
} from "../utils/eventFormat";

const { Text } = Typography;

interface Props {
  config: AppConfig;
  status: RuntimeStatus;
  events: NotificationEvent[];
  onRetryEvent: (eventId: string) => Promise<void>;
  onClearEvents: () => Promise<void>;
  onCancelManualDnd: () => Promise<void>;
  onGoSettings: () => void;
}

export const DashboardView: React.FC<Props> = ({
  config,
  status,
  events,
  onRetryEvent,
  onClearEvents,
  onCancelManualDnd,
  onGoSettings,
}) => {
  const [filterType, setFilterType] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<NotificationEvent | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const isConfigured = Boolean(
    config.gitlab.baseUrl.trim() && config.gitlab.token.trim()
  );

  const stats = useMemo(() => {
    const todayStr = dayjs().format("YYYY-MM-DD");
    const todayCount = events.filter(
      (e) => dayjs(e.createdAt).format("YYYY-MM-DD") === todayStr
    ).length;
    const mentionCount = events.filter((e) => e.eventType === "mention").length;
    const sentCount = events.filter((e) => e.dingStatus === "sent").length;
    const failedCount = events.filter((e) => e.dingStatus === "failed").length;
    return { todayCount, mentionCount, sentCount, failedCount };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((e) => {
      if (filterType !== "all" && e.eventType !== filterType) return false;
      if (!q) return true;
      return (
        e.project.toLowerCase().includes(q) ||
        e.title.toLowerCase().includes(q) ||
        e.summary.toLowerCase().includes(q) ||
        e.actor.toLowerCase().includes(q) ||
        `#${e.iid}`.includes(q)
      );
    });
  }, [events, filterType, search]);

  const handleRetry = async (eventId: string) => {
    setRetryingId(eventId);
    try {
      await onRetryEvent(eventId);
    } finally {
      setRetryingId(null);
    }
  };

  const renderDingStatus = (item: NotificationEvent) => {
    switch (item.dingStatus) {
      case "sent":
        return <Badge status="success" text="钉钉已推" />;
      case "muted":
        return <Badge status="default" text="免打扰静默" />;
      case "pending_digest":
        return <Badge status="warning" text="待汇总补发" />;
      case "disabled":
        return <Badge status="default" text="未启钉钉" />;
      case "failed":
        return (
          <Space size={6} onClick={(e) => e.stopPropagation()}>
            <Tag color="error" icon={<ExclamationCircleOutlined />}>
              推送失败
            </Tag>
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={retryingId === item.id}
              onClick={() => void handleRetry(item.id)}
            >
              重发
            </Button>
          </Space>
        );
      default:
        return null;
    }
  };

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      {!isConfigured && (
        <Alert
          type="info"
          showIcon
          message="尚未配置 GitLab 连接信息"
          description="请先前往「系统设置」填写 GitLab 地址与 Personal Access Token（仅需 read_api 权限），保存后即自动开启双通道监听。"
          action={
            <Button type="primary" size="small" onClick={onGoSettings}>
              去配置
            </Button>
          }
        />
      )}

      {status.lastError && (
        <Alert
          type="error"
          showIcon
          message="最近一次轮询出错"
          description={status.lastError}
        />
      )}

      {status.inDnd && (
        <Alert
          type="warning"
          showIcon
          icon={<MoonOutlined />}
          message={
            status.manualDndUntil
              ? `临时免打扰生效中（至 ${dayjs(status.manualDndUntil).format("HH:mm")}）`
              : `当前处于免打扰时段（${config.dnd.startTime} - ${config.dnd.endTime}）`
          }
          description="新捕获的事件仍会记录在下方列表中，将按设定的免打扰策略处理钉钉推送。"
          action={
            status.manualDndUntil ? (
              <Button size="small" onClick={onCancelManualDnd}>
                提前结束
              </Button>
            ) : undefined
          }
        />
      )}

      <Row gutter={[12, 12]}>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="今日捕获事件"
              value={stats.todayCount}
              prefix={<BellOutlined />}
            />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="@我 提及"
              value={stats.mentionCount}
              valueStyle={{ color: "#1677ff" }}
            />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="钉钉已推送"
              value={stats.sentCount}
              prefix={<CheckCircleOutlined />}
              suffix={
                stats.failedCount > 0 ? (
                  <Text type="danger" style={{ fontSize: 12 }}>
                    ({stats.failedCount} 失败)
                  </Text>
                ) : undefined
              }
            />
          </Card>
        </Col>
        <Col xs={12} lg={6}>
          <Card size="small">
            <Statistic
              title="上次同步时间"
              value={
                status.lastSyncAt
                  ? dayjs(status.lastSyncAt).format("HH:mm:ss")
                  : "等待中"
              }
              valueStyle={{ fontSize: 20 }}
            />
          </Card>
        </Col>
      </Row>

      <Card size="small" styles={{ body: { padding: 12 } }}>
        <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
          <Segmented
            size="small"
            value={filterType}
            onChange={(val) => setFilterType(String(val))}
            options={[
              { label: "全部", value: "all" },
              { label: "@我", value: "mention" },
              { label: "指派给我", value: "assign" },
              { label: "状态变更", value: "state" },
              { label: "新评论", value: "comment" },
              { label: "标签变更", value: "label" },
            ]}
          />
          <Space>
            <Input
              allowClear
              size="small"
              prefix={<SearchOutlined />}
              placeholder="搜索项目、标题、操作人..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ width: 220 }}
            />
            {events.length > 0 && (
              <Popconfirm
                title="清空所有通知记录？"
                description="不会影响已同步的 GitLab 基线快照。"
                onConfirm={onClearEvents}
              >
                <Button size="small" icon={<DeleteOutlined />}>
                  清空
                </Button>
              </Popconfirm>
            )}
          </Space>
        </Flex>
      </Card>

      <Card styles={{ body: { padding: 0 } }}>
        {filteredEvents.length === 0 ? (
          <div style={{ padding: "48px 16px" }}>
            <Empty
              description={
                events.length === 0
                  ? "暂无捕获到的 Issue 变动（首次启动会静默同步基线，之后的新变动将自动出现在这里）"
                  : "没有匹配当前筛选条件的记录"
              }
            />
          </div>
        ) : (
          <List
            dataSource={filteredEvents}
            renderItem={(item) => {
              const meta = getEventVisualMeta(item.eventType);
              const headline = formatActionHeadline(item);
              const summary = getDisplaySummary(item);
              const project = shortProjectName(item.project);

              return (
                <List.Item
                  className="event-row"
                  onClick={() => setSelectedEvent(item)}
                >
                  <Flex gap={12} align="flex-start" style={{ width: "100%" }}>
                    <Avatar
                      size={36}
                      icon={renderEventIcon(item.eventType)}
                      style={{
                        backgroundColor: meta.bgColor,
                        color: meta.iconColor,
                        flexShrink: 0,
                        marginTop: 2,
                      }}
                    />

                    <div style={{ flex: 1, minWidth: 0 }}>
                      {/* Line 1: Who did what + Project #iid + Status & Time */}
                      <Flex
                        justify="space-between"
                        align="center"
                        wrap="wrap"
                        gap={8}
                        style={{ marginBottom: 4 }}
                      >
                        <Space size={8} wrap>
                          <Text strong style={{ fontSize: 13.5 }}>
                            {headline}
                          </Text>
                          <Tag
                            bordered={false}
                            style={{
                              marginInlineEnd: 0,
                              fontSize: 12,
                              fontFamily:
                                "ui-monospace, SFMono-Regular, Menlo, monospace",
                            }}
                          >
                            {project} · #{item.iid}
                          </Tag>
                        </Space>

                        <Space size={10} onClick={(e) => e.stopPropagation()}>
                          {renderDingStatus(item)}
                          <Text
                            type="secondary"
                            style={{
                              fontSize: 12,
                              fontVariantNumeric: "tabular-nums",
                            }}
                          >
                            {dayjs(item.createdAt).format("MM-DD HH:mm")}
                          </Text>
                          <Tooltip title="在 GitLab 中打开">
                            <Button
                              size="small"
                              type="text"
                              icon={<ExportOutlined />}
                              onClick={() => void api.openExternalUrl(item.url)}
                            />
                          </Tooltip>
                        </Space>
                      </Flex>

                      {/* Line 2: Hero Issue Title */}
                      <div
                        style={{
                          fontWeight: 600,
                          fontSize: 14.5,
                          color: "#1f1f1f",
                          lineHeight: 1.45,
                          marginBottom: summary ? 6 : 0,
                        }}
                      >
                        {item.title}
                      </div>

                      {/* Line 3: Quote summary (only when distinct from title) */}
                      {summary && (
                        <div
                          style={{
                            borderLeft: `3px solid ${meta.iconColor}44`,
                            paddingLeft: 10,
                            color: "#595959",
                            fontSize: 13,
                            lineHeight: 1.55,
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                            wordBreak: "break-word",
                          }}
                        >
                          {summary}
                        </div>
                      )}
                    </div>
                  </Flex>
                </List.Item>
              );
            }}
          />
        )}
      </Card>

      <EventDetailDrawer
        event={selectedEvent}
        onClose={() => setSelectedEvent(null)}
        onRetry={handleRetry}
        retryingId={retryingId}
      />
    </Space>
  );
};
