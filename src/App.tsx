import React, { useEffect, useRef, useState } from "react";
import {
  Avatar,
  Badge,
  Button,
  ConfigProvider,
  Divider,
  Dropdown,
  Flex,
  Layout,
  Menu,
  Space,
  Switch,
  Tag,
  Tooltip,
  Typography,
  message,
  theme as antdTheme,
} from "antd";
import zhCN from "antd/locale/zh_CN";
import {
  BellOutlined,
  BorderOutlined,
  CloseCircleOutlined,
  CloseOutlined,
  IssuesCloseOutlined,
  LineOutlined,
  MoonOutlined,
  ReloadOutlined,
  SettingOutlined,
  SunOutlined,
  SwitcherOutlined,
  SyncOutlined,
  UserOutlined,
} from "@ant-design/icons";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { AppConfig, NotificationEvent, RuntimeStatus } from "./types";
import { api } from "./services/api";
import { useAppUpdater } from "./hooks/useAppUpdater";
import { DashboardView } from "./components/DashboardView";
import { IssuesView } from "./components/IssuesView";
import {
  SettingsView,
  type SettingsSection,
} from "./components/SettingsView";

const { Header, Sider, Content } = Layout;
const { Text } = Typography;

const THEME_STORAGE_KEY = "gitlab_assistant_theme_mode";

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
    watchParticipated: true,
    watchStateChange: true,
    watchLabelChange: true,
    watchAssigneeChange: true,
    watchComments: true,
    watchContentChange: true,
    ignoreSelf: true,
    allowSelfMention: true,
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
  const [themeMode, setThemeMode] = useState<"light" | "dark">(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  });
  const [activeTab, setActiveTab] = useState<string>("dashboard");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialSection, setSettingsInitialSection] =
    useState<SettingsSection | undefined>(undefined);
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
    document.documentElement.dataset.theme = themeMode;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // Ignore storage errors
    }
  }, [themeMode]);

  useEffect(() => {
    let disposed = false;
    let unlistenEvents: (() => void) | undefined;
    let unlistenStatus: (() => void) | undefined;
    let unlistenResize: (() => void) | undefined;
    let resizeTimer: number | null = null;

    (async () => {
      try {
        const win = getCurrentWindow();
        const initialMax = await win.isMaximized();
        if (!disposed) {
          setIsMaximized(initialMax);
        }
        const unlisten = await win.onResized(() => {
          if (disposed) return;
          if (resizeTimer !== null) {
            window.clearTimeout(resizeTimer);
          }
          resizeTimer = window.setTimeout(() => {
            resizeTimer = null;
            if (disposed) return;
            void win
              .isMaximized()
              .then((max) => {
                if (!disposed) setIsMaximized(max);
              })
              .catch(() => {});
          }, 120);
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenResize = unlisten;
        }
      } catch {
        // Ignore when running outside Tauri webview
      }

      try {
        const [cfg, evs, st] = await Promise.all([
          api.getConfig(),
          api.getEvents(),
          api.getStatus(),
        ]);
        if (!disposed) {
          setConfig(cfg);
          setEvents(evs);
          setStatus(st);
        }
      } catch (err) {
        console.error("Failed to load initial state:", err);
      }

      try {
        const uEvents = await listen<NotificationEvent[]>(
          "events-updated",
          (e) => {
            if (!disposed) setEvents(e.payload);
          }
        );
        if (disposed) {
          uEvents();
        } else {
          unlistenEvents = uEvents;
        }

        const uStatus = await listen<RuntimeStatus>("status-updated", (e) => {
          if (!disposed) setStatus(e.payload);
        });
        if (disposed) {
          uStatus();
        } else {
          unlistenStatus = uStatus;
        }
      } catch (err) {
        console.error("Failed to bind Tauri event listeners:", err);
      }
    })();

    return () => {
      disposed = true;
      if (resizeTimer !== null) {
        window.clearTimeout(resizeTimer);
        resizeTimer = null;
      }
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
    const target = e.target as HTMLElement;
    if (!e.currentTarget.contains(target)) return;
    if (
      target.closest(
        "button, a, input, [role='button'], [role='menuitem'], [role='menu'], .ant-dropdown"
      )
    ) {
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
        message.success(`同步完成，捕获到 ${count} 条新动态`);
      } else {
        message.info("同步完成，暂无新动态");
      }
    } catch (err) {
      message.error(`同步失败：${err}`);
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

  const handleToggleManualDnd = async (enabled?: boolean) => {
    try {
      const nextMinutes =
        typeof enabled === "boolean"
          ? enabled
            ? 60
            : null
          : status.manualDndUntil
          ? null
          : 60;
      const st = await api.setManualDnd(nextMinutes);
      setStatus(st);
      message.info(
        nextMinutes ? "已开启临时免打扰（1 小时）" : "已取消临时免打扰"
      );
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

  const isDark = themeMode === "dark";

  const statusBadge = !status.polling ? (
    <Badge status="default" text="已暂停" />
  ) : status.inDnd ? (
    <Badge status="warning" text={`免打扰中 · ${status.pollIntervalSecs}s`} />
  ) : (
    <Badge status="processing" text={`监听中 · ${status.pollIntervalSecs}s`} />
  );

  return (
    <ConfigProvider
      locale={zhCN}
      theme={{
        algorithm: isDark
          ? antdTheme.darkAlgorithm
          : antdTheme.defaultAlgorithm,
        token: {
          colorPrimary: "#1677ff",
          borderRadius: 8,
        },
      }}
    >
      <Layout className="app-layout">
        <Sider width={232} theme={themeMode} className="app-sider">
          {/* Brand Header */}
          <div
            onMouseDown={handleHeaderMouseDown}
            style={{
              height: 56,
              padding: "0 16px",
              display: "flex",
              alignItems: "center",
              gap: 10,
              borderBottom: "1px solid var(--app-border)",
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
              <div
                style={{
                  fontWeight: 600,
                  fontSize: 14,
                  lineHeight: 1.2,
                  color: "var(--app-text)",
                }}
              >
                GitLab Issue 助手
              </div>
              <Text type="secondary" style={{ fontSize: 11 }}>
                双通道 · 钉钉通知
              </Text>
            </div>
          </div>

          {/* Primary Navigation */}
          <Menu
            mode="inline"
            theme={themeMode}
            selectedKeys={[activeTab]}
            onClick={({ key }) => setActiveTab(key)}
            style={{
              borderInlineEnd: 0,
              flex: 1,
              paddingTop: 8,
              background: "transparent",
            }}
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
                      <Badge
                        count={events.length}
                        size="small"
                        color="#1677ff"
                      />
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

          {/* Bottom Left Unified Control Card (Plan A) */}
          <div
            style={{
              padding: 12,
              borderTop: "1px solid var(--app-border)",
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            <div
              style={{
                padding: 10,
                borderRadius: 10,
                background: "var(--app-surface-subtle)",
                border: "1px solid var(--app-border)",
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              {/* Account Row + Settings Gear on the right */}
              <Flex justify="space-between" align="center" gap={8}>
                <Space size={8} style={{ minWidth: 0 }}>
                  <Avatar
                    size={30}
                    src={status.connectedUser?.avatarUrl || undefined}
                    icon={<UserOutlined />}
                    style={{ backgroundColor: "#1677ff", flexShrink: 0 }}
                  />
                  <div style={{ minWidth: 0 }}>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 600,
                        color: "var(--app-text)",
                        lineHeight: 1.25,
                      }}
                    >
                      {status.connectedUser?.name || "未连接 GitLab"}
                    </div>
                    <Text
                      type="secondary"
                      style={{ fontSize: 11, display: "block", maxWidth: 112 }}
                      ellipsis
                    >
                      {status.connectedUser
                        ? `@${status.connectedUser.username}`
                        : "点击右侧齿轮配置"}
                    </Text>
                  </div>
                </Space>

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
              </Flex>

              <Divider style={{ margin: 0 }} />

              {/* Polling Switch */}
              <Flex justify="space-between" align="center" style={{ fontSize: 12 }}>
                <Space size={6}>
                  <BellOutlined style={{ color: "var(--app-text-muted)" }} />
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    后台轮询
                  </Text>
                </Space>
                <Switch
                  checked={status.polling}
                  onChange={handleTogglePolling}
                />
              </Flex>

              {/* Temporary DND 1h Switch */}
              <Flex justify="space-between" align="center" style={{ fontSize: 12 }}>
                <Space size={6}>
                  <MoonOutlined style={{ color: "var(--app-text-muted)" }} />
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    临时免打扰 1h
                  </Text>
                </Space>
                <Switch
                  checked={Boolean(status.manualDndUntil)}
                  onChange={(checked) => void handleToggleManualDnd(checked)}
                />
              </Flex>

              {/* Explicit Sync GitLab Button */}
              <Button
                block
                icon={<SyncOutlined spin={pollingNow} />}
                loading={pollingNow}
                onClick={() => void handleManualPoll()}
              >
                同步 GitLab 动态
              </Button>
            </div>

            {/* Schedule & DingTalk Summary */}
            <div style={{ fontSize: 12, padding: "0 4px" }}>
              <Flex justify="space-between" align="center">
                <Text type="secondary" style={{ fontSize: 12 }}>
                  通知时段
                </Text>
                <Text style={{ fontSize: 12 }}>
                  {config.dnd.enabled
                    ? `${config.dnd.startTime}-${config.dnd.endTime}`
                    : "全天"}
                </Text>
              </Flex>
              <Flex
                justify="space-between"
                align="center"
                style={{ marginTop: 4 }}
              >
                <Text type="secondary" style={{ fontSize: 12 }}>
                  钉钉推送
                </Text>
                <Tag
                  color={config.dingtalk.enabled ? "success" : "default"}
                  style={{ marginInlineEnd: 0 }}
                >
                  {config.dingtalk.enabled ? "已启用" : "未启用"}
                </Tag>
              </Flex>
            </div>
          </div>
        </Sider>

        <Layout style={{ background: "var(--app-bg)" }}>
          {/* Ultra-Clean Minimal Header */}
          <Header
            onMouseDown={handleHeaderMouseDown}
            style={{
              height: 56,
              lineHeight: "56px",
              background: "var(--app-surface)",
              borderBottom: "1px solid var(--app-border)",
              padding: "0 12px 0 20px",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              userSelect: "none",
              cursor: "default",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                flex: 1,
                height: "100%",
              }}
            >
              <span style={{ pointerEvents: "none" }}>{statusBadge}</span>
            </div>

            <Space size={8} style={{ flexShrink: 0 }}>
              {updater.availableUpdate &&
                (updater.phase === "downloading" ? (
                  <Dropdown
                    trigger={["click"]}
                    placement="bottomRight"
                    menu={{
                      items: [
                        {
                          key: "retry",
                          icon: <ReloadOutlined />,
                          label: "重新下载（刷新网络连接）",
                        },
                        {
                          key: "cancel",
                          icon: <CloseCircleOutlined />,
                          danger: true,
                          label: "取消下载",
                        },
                        { type: "divider" },
                        {
                          key: "details",
                          icon: <SettingOutlined />,
                          label: "查看下载详情",
                        },
                      ],
                      onClick: ({ key }) => {
                        if (key === "retry") {
                          void updater.retryDownload();
                        } else if (key === "cancel") {
                          updater.cancelDownload();
                        } else if (key === "details") {
                          setSettingsInitialSection("about");
                          setSettingsOpen(true);
                        }
                      },
                    }}
                  >
                    <Button
                      type="primary"
                      className="header-update-btn"
                      icon={<SyncOutlined spin />}
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      {`Update ${updater.downloadPercent}%`}
                    </Button>
                  </Dropdown>
                ) : (
                  <Tooltip
                    title={
                      updater.phase === "ready"
                        ? `v${updater.availableUpdate.version} 已下载完成，点击立即安装并重启`
                        : `发现新版本 v${updater.availableUpdate.version}，点击立即更新`
                    }
                  >
                    <Button
                      type="primary"
                      className="header-update-btn"
                      loading={updater.phase === "installing"}
                      onClick={() => void updater.triggerPrimaryAction()}
                    >
                      {updater.phase === "ready"
                        ? "Install"
                        : updater.phase === "installing"
                        ? "Installing..."
                        : "Update"}
                    </Button>
                  </Tooltip>
                ))}

              <Tooltip title={isDark ? "切换为浅色主题" : "切换为深色主题"}>
                <Button
                  icon={isDark ? <SunOutlined /> : <MoonOutlined />}
                  onClick={() => setThemeMode(isDark ? "light" : "dark")}
                />
              </Tooltip>

              <Divider type="vertical" style={{ margin: "0 2px" }} />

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
              background: "var(--app-bg)",
            }}
          >
            {activeTab === "dashboard" && (
              <DashboardView
                config={config}
                status={status}
                events={events}
                onRetryEvent={handleRetryEvent}
                onClearEvents={handleClearEvents}
                onCancelManualDnd={() => handleToggleManualDnd(false)}
                onGoSettings={() => setSettingsOpen(true)}
              />
            )}
            {activeTab === "issues" && (
              <IssuesView
                config={config}
                isDark={isDark}
                onGoSettings={() => setSettingsOpen(true)}
              />
            )}
          </Content>
        </Layout>

        <SettingsView
          open={settingsOpen}
          onClose={() => {
            setSettingsOpen(false);
            setSettingsInitialSection(undefined);
          }}
          config={config}
          onSave={handleSaveConfig}
          updater={updater}
          initialSection={settingsInitialSection}
        />
      </Layout>
    </ConfigProvider>
  );
};

export default App;
