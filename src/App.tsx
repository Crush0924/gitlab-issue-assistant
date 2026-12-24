import React, { useEffect, useRef, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  Divider,
  Layout,
  Menu,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import {
  BellOutlined,
  BorderOutlined,
  CloseOutlined,
  IssuesCloseOutlined,
  LineOutlined,
  MoonOutlined,
  ReloadOutlined,
  SettingOutlined,
  SwitcherOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppConfig, NotificationEvent, RuntimeStatus } from "./types";
import { api } from "./services/api";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { DashboardView } from "./components/DashboardView";
import { IssuesView } from "./components/IssuesView";
import { SettingsView } from "./components/SettingsView";

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const DEFAULT_CONFIG: AppConfig = {
  gitlab: {
    baseUrl: "https://gitlab.com",
    token: "",
    pollIntervalSecs: 30,
    username: "",
    displayName: "",
    insecureTls: false,
  },
  rules: {
    todosEnabled: true,
    todoMentions: true,
    todoAssigned: true,
    myIssuesEnabled: true,
    watchAssignedToMe: true,
    watchCreatedByMe: true,
    watchStateChange: true,
    watchLabelChange: true,
    watchAssigneeChange: true,
    watchComments: true,
    ignoreSelf: true,
    dedupSameNote: true,
    silentFirstSync: true,
  },
  dingtalk: {
    enabled: false,
    webhookUrl: "",
    securityMode: "secret",
    secret: "",
    keyword: "GitLab",
    atMobiles: [],
    isAtAll: false,
  },
  dnd: {
    enabled: true,
    mode: "allow_window",
    startTime: "09:00",
    endTime: "20:00",
    days: [1, 2, 3, 4, 5],
    policy: "mute_all",
  },
  desktop: {
    autostart: false,
    startMinimized: false,
    minimizeToTrayOnClose: true,
    systemNotification: true,
  },
};

const DEFAULT_STATUS: RuntimeStatus = {
  polling: true,
  inDnd: false,
  pollIntervalSecs: 30,
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<string>("dashboard");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const updater = useAppUpdater();
  const [status, setStatus] = useState<RuntimeStatus>(DEFAULT_STATUS);
  const [events, setEvents] = useState<NotificationEvent[]>([]);
  const [pollingNow, setPollingNow] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const lastHeaderClickRef = useRef<{ time: number; x: number; y: number }>({
    time: 0,
    x: 0,
    y: 0,
  });

  useEffect(() => {
    let unlistenEvents: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenResize: (() => void) | undefined;

    (async () => {
      try {
        const win = getCurrentWindow();
        setIsMaximized(await win.isMaximized());
        unlistenResize = await win.onResized(async () => {
          setIsMaximized(await win.isMaximized());
        });
      } catch {
        // Ignore when running outside Tauri webview
      }

      try {
        const [cfg, evs, st] = await Promise.all([
          api.getConfig(),
          api.getEvents(),
          api.getStatus(),
        ]);
        setConfig(cfg);
        setEvents(evs);
        setStatus(st);
      } catch (err) {
        console.error("Failed to load initial state:", err);
      }

      try {
        unlistenEvents = await listen<NotificationEvent[]>(
          "events-updated",
          (e) => setEvents(e.payload)
        );
        unlistenStatus = await listen<RuntimeStatus>("status-updated", (e) =>
          setStatus(e.payload)
        );
      } catch (err) {
        console.error("Failed to bind Tauri event listeners:", err);
      }
    })();

    return () => {
      unlistenEvents?.();
      unlistenStatus?.();
      unlistenResize?.();
    };
  }, []);

  const handleWindowMinimize = () => {
    void getCurrentWindow().minimize();
  };

  const handleWindowToggleMaximize = async () => {
    const win = getCurrentWindow();
    await win.toggleMaximize();
    setIsMaximized(await win.isMaximized());
  };

  const handleWindowClose = () => {
    void getCurrentWindow().close();
  };

  const handleHeaderMouseDown = (e: React.MouseEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, a, input, [role='button']")) {
      return;
    }

    const now = performance.now();
    const prev = lastHeaderClickRef.current;
    const isDoubleClick =
      e.detail === 2 ||
      (now - prev.time < 380 &&
        Math.hypot(e.clientX - prev.x, e.clientY - prev.y) < 10);

    if (isDoubleClick) {
      e.preventDefault();
      lastHeaderClickRef.current = { time: 0, x: 0, y: 0 };
      void handleWindowToggleMaximize();
      return;
    }

    lastHeaderClickRef.current = { time: now, x: e.clientX, y: e.clientY };
    void getCurrentWindow().startDragging();
  };

  const handleManualPoll = async () => {
    setPollingNow(true);
    try {
      const count = await api.triggerPoll();
      if (count > 0) {
        message.success(`检查完成，捕获到 ${count} 条新变动`);
      } else {
        message.info("检查完成，暂无新变动");
      }
    } catch (err) {
      message.error(`检查失败：${err}`);
    } finally {
      setPollingNow(false);
    }
  };

  const handleTogglePolling = async (enabled: boolean) => {
    try {
      const st = await api.setPolling(enabled);
      setStatus(st);
      message.info(enabled ? "已恢复后台轮询" : "已暂停后台轮询");
    } catch (err) {
      message.error(String(err));
    }
  };

  const handleToggleManualDnd = async () => {
    try {
      const nextMinutes = status.manualDndUntil ? null : 60;
      const st = await api.setManualDnd(nextMinutes);
      setStatus(st);
      message.info(nextMinutes ? "已开启临时免打扰（1 小时）" : "已取消临时免打扰");
    } catch (err) {
      message.error(String(err));
    }
  };

  const handleSaveConfig = async (next: AppConfig) => {
    const saved = await api.saveConfig(next);
    setConfig(saved);
  };

  const handleRetryEvent = async (eventId: string) => {
    try {
      await api.retryEvent(eventId);
      message.success("已重新推送到钉钉机器人");
    } catch (err) {
      message.error(`重发失败：${err}`);
    }
  };

  const handleClearEvents = async () => {
    await api.clearEvents();
    setEvents([]);
    message.success("已清空通知记录");
  };

  const statusBadge = !status.polling ? (
    <Badge status="default" text="已暂停" />
  ) : status.inDnd ? (
    <Badge status="warning" text={`免打扰中 · ${status.pollIntervalSecs}s`} />
  ) : (
    <Badge status="processing" text={`监听中 · ${status.pollIntervalSecs}s`} />
  );

  return (
    <Layout className="app-layout">
      <Sider
        width={220}
        theme="light"
        className="app-sider"
        style={{
          borderRight: "1px solid #f0f0f0",
        }}
      >
        <div
          onMouseDown={handleHeaderMouseDown}
          style={{
            height: 56,
            padding: "0 16px",
            display: "flex",
            alignItems: "center",
            gap: 10,
            borderBottom: "1px solid #f0f0f0",
            userSelect: "none",
            cursor: "default",
          }}
        >
          <Avatar
            size={30}
            style={{ backgroundColor: "#1677ff", pointerEvents: "none" }}
            icon={<BellOutlined />}
          />
          <div style={{ pointerEvents: "none" }}>
            <div style={{ fontWeight: 600, fontSize: 14, lineHeight: 1.2 }}>
              GitLab Issue 助手
            </div>
            <Text type="secondary" style={{ fontSize: 11 }}>
              双通道 · 钉钉通知
            </Text>
          </div>
        </div>

        <Menu
          mode="inline"
          selectedKeys={[activeTab]}
          onClick={({ key }) => setActiveTab(key)}
          style={{ borderInlineEnd: 0, flex: 1, paddingTop: 8 }}
          items={[
            {
              key: "dashboard",
              icon: <BellOutlined />,
              label: (
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                  }}
                >
                  <span>通知看板</span>
                  {events.length > 0 && (
                    <Badge count={events.length} size="small" color="#1677ff" />
                  )}
                </div>
              ),
            },
            {
              key: "issues",
              icon: <IssuesCloseOutlined />,
              label: "我的 Issue",
            },
          ]}
        />

        <div
          style={{
            padding: 12,
            borderTop: "1px solid #f0f0f0",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <div
            style={{
              padding: 10,
              borderRadius: 8,
              background: "#fafafa",
              border: "1px solid #f0f0f0",
            }}
          >
            <Space size={8}>
              <Avatar
                size={28}
                src={status.connectedUser?.avatarUrl || undefined}
                icon={<UserOutlined />}
                style={{ backgroundColor: "#1677ff" }}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 600 }}>
                  {status.connectedUser?.name || "未连接 GitLab"}
                </div>
                <Text
                  type="secondary"
                  style={{ fontSize: 11, display: "block", maxWidth: 130 }}
                  ellipsis
                >
                  {status.connectedUser
                    ? `@${status.connectedUser.username}`
                    : "请在设置中配置 Token"}
                </Text>
              </div>
            </Space>
            <div
              style={{
                marginTop: 10,
                paddingTop: 8,
                borderTop: "1px solid #f0f0f0",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                fontSize: 12,
              }}
            >
              <Text type="secondary">后台轮询</Text>
              <Switch
                checked={status.polling}
                onChange={handleTogglePolling}
              />
            </div>
          </div>

          <div style={{ fontSize: 12, padding: "0 4px" }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <Text type="secondary">通知时段</Text>
              <Text>
                {config.dnd.enabled
                  ? `${config.dnd.startTime}-${config.dnd.endTime}`
                  : "全天"}
              </Text>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                marginTop: 4,
              }}
            >
              <Text type="secondary">钉钉推送</Text>
              <Tag
                color={config.dingtalk.enabled ? "success" : "default"}
                style={{ marginInlineEnd: 0 }}
              >
                {config.dingtalk.enabled ? "已启用" : "未启用"}
              </Tag>
            </div>
          </div>
        </div>
      </Sider>

      <Layout>
        <Header
          onMouseDown={handleHeaderMouseDown}
          style={{
            height: 56,
            lineHeight: "56px",
            background: "#fff",
            borderBottom: "1px solid #f0f0f0",
            padding: "0 12px 0 20px",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            userSelect: "none",
            cursor: "default",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", flex: 1, height: "100%" }}>
            <span style={{ pointerEvents: "none" }}>{statusBadge}</span>
          </div>

          <Space size={6} style={{ flexShrink: 0 }}>
            <Tooltip
              title={
                status.manualDndUntil
                  ? "点击取消临时免打扰"
                  : "临时开启 1 小时免打扰"
              }
            >
              <Button
                type={status.manualDndUntil ? "primary" : "default"}
                ghost={Boolean(status.manualDndUntil)}
                icon={<MoonOutlined />}
                onClick={handleToggleManualDnd}
              >
                {status.manualDndUntil ? "取消免打扰" : "免打扰 1h"}
              </Button>
            </Tooltip>
            <Button
              icon={<ReloadOutlined />}
              loading={pollingNow}
              onClick={handleManualPoll}
            >
              立即检查
            </Button>

            <Tooltip
              title={
                updater.availableUpdate
                  ? `系统设置（发现新版本 v${updater.availableUpdate.version}）`
                  : "系统设置"
              }
            >
              <Badge dot={Boolean(updater.availableUpdate)} offset={[-2, 2]}>
                <Button
                  icon={<SettingOutlined />}
                  onClick={() => setSettingsOpen(true)}
                />
              </Badge>
            </Tooltip>

            {updater.availableUpdate && (
              <Tooltip
                title={
                  updater.phase === "ready"
                    ? `v${updater.availableUpdate.version} 已下载完成，点击立即安装并重启`
                    : updater.phase === "downloading"
                    ? `正在下载 v${updater.availableUpdate.version} (${updater.downloadPercent}%)`
                    : `发现新版本 v${updater.availableUpdate.version}，点击立即更新`
                }
              >
                <Button
                  type="primary"
                  className="header-update-btn"
                  loading={
                    updater.phase === "downloading" ||
                    updater.phase === "installing"
                  }
                  onClick={() => void updater.triggerPrimaryAction()}
                >
                  {updater.phase === "downloading"
                    ? `Update ${updater.downloadPercent}%`
                    : updater.phase === "ready"
                    ? "Install"
                    : updater.phase === "installing"
                    ? "Installing..."
                    : "Update"}
                </Button>
              </Tooltip>
            )}

            <Divider type="vertical" style={{ margin: "0 4px" }} />

            <button
              type="button"
              className="win-ctrl-btn"
              title="最小化"
              onClick={handleWindowMinimize}
            >
              <LineOutlined style={{ fontSize: 12 }} />
            </button>
            <button
              type="button"
              className="win-ctrl-btn"
              title={isMaximized ? "还原" : "最大化"}
              onClick={() => void handleWindowToggleMaximize()}
            >
              {isMaximized ? (
                <SwitcherOutlined style={{ fontSize: 12 }} />
              ) : (
                <BorderOutlined style={{ fontSize: 12 }} />
              )}
            </button>
            <button
              type="button"
              className="win-ctrl-btn win-close"
              title="关闭"
              onClick={handleWindowClose}
            >
              <CloseOutlined style={{ fontSize: 12 }} />
            </button>
          </Space>
        </Header>

        <Content
          style={{
            padding: 20,
            overflowY: "auto",
            maxHeight: "calc(100vh - 56px)",
          }}
        >
          {activeTab === "dashboard" && (
            <DashboardView
              config={config}
              status={status}
              events={events}
              onRetryEvent={handleRetryEvent}
              onClearEvents={handleClearEvents}
              onCancelManualDnd={handleToggleManualDnd}
              onGoSettings={() => setSettingsOpen(true)}
            />
          )}
          {activeTab === "issues" && (
            <IssuesView
              config={config}
              onGoSettings={() => setSettingsOpen(true)}
            />
          )}
        </Content>
      </Layout>

      <SettingsView
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        config={config}
        onSave={handleSaveConfig}
        updater={updater}
      />
    </Layout>
  );
};

export default App;
