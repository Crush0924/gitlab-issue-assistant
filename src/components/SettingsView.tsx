import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Divider,
  Flex,
  Form,
  Input,
  Modal,
  Popover,
  Progress,
  Row,
  Select,
  Space,
  Switch,
  Tag,
  TimePicker,
  Typography,
  message,
} from "antd";
import {
  ApiOutlined,
  BellOutlined,
  CheckCircleOutlined,
  CloseCircleOutlined,
  CloudDownloadOutlined,
  DesktopOutlined,
  ExportOutlined,
  LinkOutlined,
  MoonOutlined,
  QuestionCircleOutlined,
  ReloadOutlined,
  RocketOutlined,
  SaveOutlined,
  SendOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { AppConfig } from "../types";
import { api } from "../services/api";
import type { AppUpdaterController } from "../hooks/useAppUpdater";

const { Text } = Typography;

const WEEKDAYS = [
  { label: "周一", value: 1 },
  { label: "周二", value: 2 },
  { label: "周三", value: 3 },
  { label: "周四", value: 4 },
  { label: "周五", value: 5 },
  { label: "周六", value: 6 },
  { label: "周日", value: 7 },
];

export type SettingsSection =
  | "connection"
  | "rules"
  | "schedule"
  | "desktop"
  | "about";

interface Props {
  open: boolean;
  onClose: () => void;
  config: AppConfig;
  onSave: (next: AppConfig) => Promise<void>;
  updater: AppUpdaterController;
  initialSection?: SettingsSection;
}

const previewBoxStyle: React.CSSProperties = {
  marginTop: 12,
  padding: "10px 12px",
  background: "var(--app-preview-bg)",
  border: "1px solid var(--app-preview-border)",
  borderRadius: 8,
  fontSize: 12,
  lineHeight: 1.75,
  color: "var(--app-text-secondary)",
};

const helpIconStyle: React.CSSProperties = {
  color: "var(--app-text-muted)",
  cursor: "pointer",
  fontSize: 15,
};

const cardTitleStyle: React.CSSProperties = {
  fontSize: 17,
  fontWeight: 600,
  color: "var(--app-text)",
};

function parseMobiles(text: string): string[] {
  return text
    .split(/[,，\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function countChangedFields(saved: AppConfig, current: AppConfig): number {
  let count = 0;
  const check = (a: unknown, b: unknown) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) count += 1;
  };

  // GitLab
  check(saved.gitlab.baseUrl, current.gitlab.baseUrl);
  check(saved.gitlab.token, current.gitlab.token);
  check(saved.gitlab.pollIntervalSecs, current.gitlab.pollIntervalSecs);
  check(saved.gitlab.insecureTls, current.gitlab.insecureTls);

  // Rules
  check(saved.rules.todosEnabled, current.rules.todosEnabled);
  check(saved.rules.todoMentions, current.rules.todoMentions);
  check(saved.rules.todoAssigned, current.rules.todoAssigned);
  check(saved.rules.myIssuesEnabled, current.rules.myIssuesEnabled);
  check(saved.rules.watchAssignedToMe, current.rules.watchAssignedToMe);
  check(saved.rules.watchCreatedByMe, current.rules.watchCreatedByMe);
  check(
    saved.rules.watchParticipated ?? true,
    current.rules.watchParticipated ?? true
  );
  check(saved.rules.watchStateChange, current.rules.watchStateChange);
  check(saved.rules.watchLabelChange, current.rules.watchLabelChange);
  check(saved.rules.watchAssigneeChange, current.rules.watchAssigneeChange);
  check(saved.rules.watchComments, current.rules.watchComments);
  check(
    saved.rules.watchContentChange ?? true,
    current.rules.watchContentChange ?? true
  );
  check(saved.rules.ignoreSelf, current.rules.ignoreSelf);
  check(
    saved.rules.allowSelfMention ?? true,
    current.rules.allowSelfMention ?? true
  );
  check(saved.rules.dedupSameNote, current.rules.dedupSameNote);
  check(saved.rules.silentFirstSync, current.rules.silentFirstSync);

  // DingTalk
  check(saved.dingtalk.enabled, current.dingtalk.enabled);
  check(saved.dingtalk.webhookUrl, current.dingtalk.webhookUrl);
  check(saved.dingtalk.securityMode, current.dingtalk.securityMode);
  check(saved.dingtalk.secret, current.dingtalk.secret);
  check(saved.dingtalk.keyword, current.dingtalk.keyword);
  check(saved.dingtalk.atMobiles, current.dingtalk.atMobiles);
  check(saved.dingtalk.isAtAll, current.dingtalk.isAtAll);

  // Schedule (DND)
  check(saved.dnd.enabled, current.dnd.enabled);
  check(saved.dnd.startTime, current.dnd.startTime);
  check(saved.dnd.endTime, current.dnd.endTime);
  check(
    [...saved.dnd.days].sort((a, b) => a - b),
    [...current.dnd.days].sort((a, b) => a - b)
  );
  check(saved.dnd.policy, current.dnd.policy);

  // Desktop
  check(saved.desktop.autostart, current.desktop.autostart);
  check(saved.desktop.startMinimized, current.desktop.startMinimized);
  check(saved.desktop.minimizeToTrayOnClose, current.desktop.minimizeToTrayOnClose);
  check(saved.desktop.systemNotification, current.desktop.systemNotification);

  return count;
}

export const SettingsView: React.FC<Props> = ({
  open,
  onClose,
  config,
  onSave,
  updater,
  initialSection,
}) => {
  const [section, setSection] = useState<SettingsSection>(
    initialSection ?? "connection"
  );
  const [draft, setDraft] = useState<AppConfig>(config);
  const [atMobilesText, setAtMobilesText] = useState(
    config.dingtalk.atMobiles.join(", ")
  );
  const [saving, setSaving] = useState(false);
  const [testingGitlab, setTestingGitlab] = useState(false);
  const [gitlabTestMsg, setGitlabTestMsg] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [testingDingTalk, setTestingDingTalk] = useState(false);
  const [testingSysNotify, setTestingSysNotify] = useState(false);

  const {
    appVersion,
    availableUpdate,
    phase: updateState,
    error: updateError,
    downloadPercent,
    downloadedBytes,
    totalBytes,
    speedBytesPerSec,
    isStalled,
  } = updater;

  const formatSpeed = (bps: number) => {
    if (bps <= 0) return "";
    if (bps >= 1024 * 1024) return ` · ${(bps / 1024 / 1024).toFixed(2)} MB/s`;
    return ` · ${Math.max(1, Math.round(bps / 1024))} KB/s`;
  };

  useEffect(() => {
    if (open) {
      setDraft(config);
      setAtMobilesText(config.dingtalk.atMobiles.join(", "));
      setGitlabTestMsg(null);
      if (initialSection) {
        setSection(initialSection);
      }
    }
  }, [config, initialSection, open]);

  const effectiveDraft = useMemo<AppConfig>(
    () => ({
      ...draft,
      dingtalk: {
        ...draft.dingtalk,
        atMobiles: parseMobiles(atMobilesText),
      },
    }),
    [draft, atMobilesText]
  );

  const dirtyCount = useMemo(
    () => countChangedFields(config, effectiveDraft),
    [config, effectiveDraft]
  );

  const handleTestGitLab = async () => {
    setTestingGitlab(true);
    setGitlabTestMsg(null);
    try {
      const user = await api.testGitLabConnection(
        draft.gitlab.baseUrl,
        draft.gitlab.token,
        draft.gitlab.insecureTls
      );
      setDraft((prev) => ({
        ...prev,
        gitlab: {
          ...prev.gitlab,
          username: user.username,
          displayName: user.name,
        },
      }));
      setGitlabTestMsg({
        ok: true,
        text: `连接成功！当前身份：${user.name} (@${user.username})`,
      });
      message.success("GitLab 连接测试通过");
    } catch (err) {
      setGitlabTestMsg({ ok: false, text: String(err) });
      message.error(`连接失败：${err}`);
    } finally {
      setTestingGitlab(false);
    }
  };

  const handleTestDingTalk = async () => {
    setTestingDingTalk(true);
    try {
      await api.sendDingTalkTest(effectiveDraft.dingtalk);
      message.success("测试消息已发送至钉钉群");
    } catch (err) {
      message.error(`钉钉测试失败：${err}`);
    } finally {
      setTestingDingTalk(false);
    }
  };

  const handleTestSystemNotification = async () => {
    setTestingSysNotify(true);
    try {
      await api.sendSystemNotificationTest();
      message.success("已触发系统原生通知，请查看桌面弹窗 / 通知中心");
    } catch (err) {
      message.error(`系统通知发送失败：${err}`);
    } finally {
      setTestingSysNotify(false);
    }
  };

  const handleCheckUpdate = () => updater.checkForUpdate(true);
  const handleDownloadUpdate = () => updater.startDownload();
  const handleInstallAndRelaunch = () => updater.installAndRelaunch();

  const handleReset = () => {
    setDraft(config);
    setAtMobilesText(config.dingtalk.atMobiles.join(", "));
    setGitlabTestMsg(null);
    message.info("已放弃未保存更改");
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave(effectiveDraft);
      message.success("配置已保存并热更新至后台引擎");
    } catch (err) {
      message.error(`保存失败：${err}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRequestClose = () => {
    if (dirtyCount > 0) {
      Modal.confirm({
        centered: true,
        title: "有未保存的配置更改",
        content: `当前有 ${dirtyCount} 项修改尚未保存，确定放弃并关闭设置窗口吗？`,
        okText: "放弃并关闭",
        cancelText: "继续编辑",
        okButtonProps: { danger: true },
        onOk: () => {
          setDraft(config);
          setAtMobilesText(config.dingtalk.atMobiles.join(", "));
          onClose();
        },
      });
      return;
    }
    onClose();
  };

  const rulesSummary =
    draft.rules.todosEnabled && draft.rules.myIssuesEnabled
      ? "双通道"
      : draft.rules.todosEnabled
      ? "Todos"
      : draft.rules.myIssuesEnabled
      ? "我的Issue"
      : "已关";

  const scheduleSummary = draft.dnd.enabled
    ? `${(draft.dnd.startTime || "09:00").slice(0, 2)}-${(draft.dnd.endTime || "20:00").slice(0, 2)}`
    : "全天";

  const gitlabHelpContent = (
    <div style={{ maxWidth: 340, fontSize: 12, lineHeight: 1.75 }}>
      <div>
        1. 登录 GitLab → 点击个人头像 → <Text strong>偏好设置 (Edit profile)</Text> → 左侧{" "}
        <Text strong>访问令牌 (Access tokens)</Text>。
      </div>
      <div>
        2. 新建令牌，权限仅勾选 <Text code>read_api</Text>，生成后立即复制{" "}
        <Text code>glpat-</Text> 开头密钥粘贴至此。
      </div>
      <div>
        3. 直达路径：<Text code>/-/user_settings/personal_access_tokens</Text>（旧版为{" "}
        <Text code>/-/profile/personal_access_tokens</Text>）。
      </div>
    </div>
  );

  const dingtalkHelpContent = (
    <div style={{ maxWidth: 340, fontSize: 12, lineHeight: 1.75 }}>
      <div>
        1. 打开接收通知的钉钉群 → 右上角 <Text strong>群设置</Text> →{" "}
        <Text strong>机器人</Text> → <Text strong>添加机器人</Text> → 选择{" "}
        <Text strong>自定义（Webhook）</Text>。
      </div>
      <div>
        2. 安全设置推荐勾选 <Text strong>加签</Text>，复制 <Text code>SEC</Text>{" "}
        开头密钥填入「加签 Secret」；完成后复制 <Text strong>Webhook 地址</Text> 填入上方。
      </div>
      <div>
        3. 在「@提醒手机号」填入自己钉钉绑定的手机号即可强提醒，最后点「发送测试」验证。
      </div>
    </div>
  );

  const rulesHelpContent = (
    <div style={{ maxWidth: 340, fontSize: 12, lineHeight: 1.75 }}>
      <div>
        • <Text strong>无需配置项目 ID</Text>：两个通道均通过 GitLab 全局接口拉取，自动覆盖你有权限的所有项目。
      </div>
      <div>
        • 开启「合并去重」后，同一评论或指派同时命中双通道时仅推送一条通知。
      </div>
    </div>
  );

  const navItems: Array<{
    key: SettingsSection;
    icon: React.ReactNode;
    label: string;
    extra?: React.ReactNode;
  }> = [
    {
      key: "connection",
      icon: <LinkOutlined />,
      label: "连接与推送",
      extra: (
        <Badge
          status={
            draft.gitlab.token && draft.dingtalk.enabled
              ? "success"
              : draft.gitlab.token
              ? "processing"
              : "default"
          }
        />
      ),
    },
    {
      key: "rules",
      icon: <BellOutlined />,
      label: "监听与降噪",
      extra: (
        <Text type="secondary" style={{ fontSize: 11 }}>
          {rulesSummary}
        </Text>
      ),
    },
    {
      key: "schedule",
      icon: <MoonOutlined />,
      label: "通知时段",
      extra: (
        <Text type="secondary" style={{ fontSize: 11 }}>
          {scheduleSummary}
        </Text>
      ),
    },
    {
      key: "desktop",
      icon: <DesktopOutlined />,
      label: "桌面与系统",
    },
    {
      key: "about",
      icon: <CloudDownloadOutlined />,
      label: "关于与更新",
      extra: availableUpdate ? (
        <Badge dot />
      ) : (
        <Text type="secondary" style={{ fontSize: 11 }}>
          v{appVersion}
        </Text>
      ),
    },
  ];

  return (
    <Modal
      open={open}
      onCancel={handleRequestClose}
      centered
      width={880}
      className="settings-modal"
      title={
        <Space size={10} align="baseline">
          <span
            style={{ fontSize: 18, fontWeight: 600, color: "var(--app-text)" }}
          >
            系统设置
          </span>
          <Text type="secondary" style={{ fontSize: 13, fontWeight: 400 }}>
            保存后立即热更新至后台引擎
          </Text>
        </Space>
      }
      footer={
        <Flex justify="space-between" align="center" gap={12}>
          <div>
            {dirtyCount > 0 ? (
              <Space size={8}>
                <Badge status="warning" />
                <Text strong style={{ fontSize: 13, color: "#d46b08" }}>
                  检测到 {dirtyCount} 项未保存更改
                </Text>
              </Space>
            ) : (
              <Space size={8}>
                <Badge status="success" />
                <Text type="secondary" style={{ fontSize: 12 }}>
                  所有配置均已生效
                </Text>
              </Space>
            )}
          </div>
          <Space size={8}>
            {dirtyCount > 0 && (
              <Button onClick={handleReset}>
                放弃修改
              </Button>
            )}
            <Button onClick={handleRequestClose}>
              关闭
            </Button>
            <Button
              type="primary"
              icon={<SaveOutlined />}
              loading={saving}
              disabled={dirtyCount === 0}
              onClick={() => void handleSave()}
            >
              保存并生效
            </Button>
          </Space>
        </Flex>
      }
    >
      <div className="settings-modal-shell">
        {/* Left Sub-Category Sider (Plan A inside Modal) */}
        <div className="settings-modal-sider">
          {navItems.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`settings-sub-nav-item ${
                section === item.key ? "active" : ""
              }`}
              onClick={() => setSection(item.key)}
            >
              <Space size={8}>
                {item.icon}
                <span>{item.label}</span>
              </Space>
              {item.extra}
            </button>
          ))}
        </div>

        {/* Right Focused Panel */}
        <div className="settings-modal-content">
        {/* SECTION 1: CONNECTION & DINGTALK */}
        {section === "connection" && (
          <Space direction="vertical" size={16} style={{ width: "100%" }}>
            <Card
              style={{ borderRadius: 10 }}
              title={
                <Space size={8}>
                  <span style={cardTitleStyle}>GitLab 账号连接</span>
                  <Popover
                    title="Token 获取教程"
                    content={gitlabHelpContent}
                    trigger={["hover", "click"]}
                  >
                    <QuestionCircleOutlined style={helpIconStyle} />
                  </Popover>
                  {draft.gitlab.username ? (
                    <Tag color="success" style={{ marginInlineEnd: 0 }}>
                      @{draft.gitlab.username}
                    </Tag>
                  ) : (
                    <Tag style={{ marginInlineEnd: 0 }}>未验证</Tag>
                  )}
                </Space>
              }
              extra={
                <Button
                  icon={<ApiOutlined />}
                  loading={testingGitlab}
                  onClick={() => void handleTestGitLab()}
                >
                  测试连接
                </Button>
              }
            >
              <Form layout="vertical">
                <Row gutter={16}>
                  <Col xs={24} md={14}>
                    <Form.Item label="GitLab 地址" style={{ marginBottom: 12 }}>
                      <Input
                        placeholder="https://gitlab.company.com"
                        value={draft.gitlab.baseUrl}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            gitlab: { ...draft.gitlab, baseUrl: e.target.value },
                          })
                        }
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={10}>
                    <Form.Item label="轮询间隔" style={{ marginBottom: 12 }}>
                      <Select
                        value={draft.gitlab.pollIntervalSecs}
                        onChange={(val) =>
                          setDraft({
                            ...draft,
                            gitlab: { ...draft.gitlab, pollIntervalSecs: val },
                          })
                        }
                        options={[
                          { label: "每 15 秒（高实时性）", value: 15 },
                          { label: "每 30 秒（推荐）", value: 30 },
                          { label: "每 60 秒", value: 60 },
                          { label: "每 5 分钟", value: 300 },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24}>
                    <Form.Item
                      label="Personal Access Token（仅需 read_api 权限）"
                      style={{ marginBottom: 8 }}
                    >
                      <Input.Password
                        placeholder="glpat-xxxxxxxxxxxxxxxxxxxx"
                        value={draft.gitlab.token}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            gitlab: { ...draft.gitlab, token: e.target.value },
                          })
                        }
                      />
                    </Form.Item>
                    <Checkbox
                      checked={draft.gitlab.insecureTls}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          gitlab: {
                            ...draft.gitlab,
                            insecureTls: e.target.checked,
                          },
                        })
                      }
                    >
                      允许自签名 / 内网 HTTPS 证书（自建 GitLab 报证书校验错误时勾选）
                    </Checkbox>
                  </Col>
                </Row>
              </Form>

              {gitlabTestMsg && (
                <Alert
                  style={{ marginTop: 12 }}
                  type={gitlabTestMsg.ok ? "success" : "error"}
                  showIcon
                  icon={gitlabTestMsg.ok ? <CheckCircleOutlined /> : undefined}
                  message={gitlabTestMsg.text}
                />
              )}
            </Card>

            <Card
              style={{ borderRadius: 10 }}
              title={
                <Space size={8}>
                  <span style={cardTitleStyle}>钉钉自定义机器人</span>
                  <Popover
                    title="钉钉机器人参数获取教程"
                    content={dingtalkHelpContent}
                    trigger={["hover", "click"]}
                  >
                    <QuestionCircleOutlined style={helpIconStyle} />
                  </Popover>
                  <Tag
                    color={draft.dingtalk.enabled ? "success" : "default"}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {draft.dingtalk.enabled ? "已启用" : "未启用"}
                  </Tag>
                </Space>
              }
              extra={
                <Space>
                  <Button
                    icon={<SendOutlined />}
                    loading={testingDingTalk}
                    onClick={() => void handleTestDingTalk()}
                  >
                    发送测试
                  </Button>
                  <Switch
                    checked={draft.dingtalk.enabled}
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        dingtalk: { ...draft.dingtalk, enabled: checked },
                      })
                    }
                  />
                </Space>
              }
            >
              <Form layout="vertical">
                <Row gutter={16}>
                  <Col xs={24}>
                    <Form.Item label="Webhook URL" style={{ marginBottom: 12 }}>
                      <Input
                        placeholder="https://oapi.dingtalk.com/robot/send?access_token=..."
                        value={draft.dingtalk.webhookUrl}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            dingtalk: {
                              ...draft.dingtalk,
                              webhookUrl: e.target.value,
                            },
                          })
                        }
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={10}>
                    <Form.Item label="安全校验方式" style={{ marginBottom: 12 }}>
                      <Select
                        value={draft.dingtalk.securityMode}
                        onChange={(val) =>
                          setDraft({
                            ...draft,
                            dingtalk: { ...draft.dingtalk, securityMode: val },
                          })
                        }
                        options={[
                          { label: "加签（Secret，推荐）", value: "secret" },
                          { label: "自定义关键词", value: "keyword" },
                          { label: "IP 白名单（无需额外字段）", value: "none" },
                        ]}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={14}>
                    {draft.dingtalk.securityMode === "secret" && (
                      <Form.Item
                        label="加签 Secret（SEC 开头）"
                        style={{ marginBottom: 12 }}
                      >
                        <Input.Password
                          placeholder="SECxxxxxxxxxxxxxxxx"
                          value={draft.dingtalk.secret}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              dingtalk: {
                                ...draft.dingtalk,
                                secret: e.target.value,
                              },
                            })
                          }
                        />
                      </Form.Item>
                    )}
                    {draft.dingtalk.securityMode === "keyword" && (
                      <Form.Item label="自定义关键词" style={{ marginBottom: 12 }}>
                        <Input
                          placeholder="例如：GitLab"
                          value={draft.dingtalk.keyword}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              dingtalk: {
                                ...draft.dingtalk,
                                keyword: e.target.value,
                              },
                            })
                          }
                        />
                      </Form.Item>
                    )}
                  </Col>
                  <Col xs={24} md={16}>
                    <Form.Item
                      label="@提醒手机号（可选，多个用逗号分隔）"
                      style={{ marginBottom: 4 }}
                    >
                      <Input
                        placeholder="例如：13800138000"
                        value={atMobilesText}
                        onChange={(e) => setAtMobilesText(e.target.value)}
                      />
                    </Form.Item>
                  </Col>
                  <Col
                    xs={24}
                    md={8}
                    style={{ display: "flex", alignItems: "center" }}
                  >
                    <Checkbox
                      style={{ marginTop: 18 }}
                      checked={draft.dingtalk.isAtAll}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          dingtalk: {
                            ...draft.dingtalk,
                            isAtAll: e.target.checked,
                          },
                        })
                      }
                    >
                      同时 @所有人
                    </Checkbox>
                  </Col>
                </Row>
              </Form>
            </Card>
          </Space>
        )}

        {/* SECTION 2: RULES & DEDUP */}
        {section === "rules" && (
          <Card
            style={{ borderRadius: 10 }}
            title={
              <Space size={8}>
                <span style={cardTitleStyle}>双通道监听与降噪规则</span>
                <Popover
                  title="双通道监听说明"
                  content={rulesHelpContent}
                  trigger={["hover", "click"]}
                >
                  <QuestionCircleOutlined style={helpIconStyle} />
                </Popover>
              </Space>
            }
          >
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              {/* Channel 1: Todos */}
              <div
                style={{
                  padding: 14,
                  background: "var(--app-surface-subtle)",
                  borderRadius: 8,
                  border: "1px solid var(--app-border)",
                }}
              >
                <Flex
                  justify="space-between"
                  align="center"
                  style={{ marginBottom: 10 }}
                >
                  <div>
                    <Text strong>通道一：@我 与指派（Todos 全站精准监听）</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        全站任意项目中有人 @你 或将 Issue 指派给你，一次请求精准捕获
                      </Text>
                    </div>
                  </div>
                  <Switch
                    checked={draft.rules.todosEnabled}
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        rules: { ...draft.rules, todosEnabled: checked },
                      })
                    }
                  />
                </Flex>
                <Space wrap size={[16, 8]}>
                  <Checkbox
                    disabled={!draft.rules.todosEnabled}
                    checked={draft.rules.todoMentions}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rules: { ...draft.rules, todoMentions: e.target.checked },
                      })
                    }
                  >
                    有人在描述或评论中 @我（最高优先级）
                  </Checkbox>
                  <Checkbox
                    disabled={!draft.rules.todosEnabled}
                    checked={draft.rules.todoAssigned}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rules: { ...draft.rules, todoAssigned: e.target.checked },
                      })
                    }
                  >
                    有人将 Issue 新指派给我
                  </Checkbox>
                </Space>
              </div>

              {/* Channel 2: My Issues */}
              <div
                style={{
                  padding: 14,
                  background: "var(--app-surface-subtle)",
                  borderRadius: 8,
                  border: "1px solid var(--app-border)",
                }}
              >
                <Flex
                  justify="space-between"
                  align="center"
                  style={{ marginBottom: 10 }}
                >
                  <div>
                    <Text strong>通道二：我参与的 Issue 变动（防他人改动不知情）</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        即使未 @你，也能捕获他人对以下范围内 Issue 的状态、标签、指派与评论变动
                      </Text>
                    </div>
                  </div>
                  <Switch
                    checked={draft.rules.myIssuesEnabled}
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        rules: { ...draft.rules, myIssuesEnabled: checked },
                      })
                    }
                  />
                </Flex>

                <Space direction="vertical" size={10} style={{ width: "100%" }}>
                  <div>
                    <Text
                      type="secondary"
                      style={{ fontSize: 12, display: "block", marginBottom: 6 }}
                    >
                      监听范围（关注哪些 Issue）
                    </Text>
                    <Space wrap size={[16, 6]}>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchAssignedToMe}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchAssignedToMe: e.target.checked,
                            },
                          })
                        }
                      >
                        指派给我的
                      </Checkbox>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchCreatedByMe}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchCreatedByMe: e.target.checked,
                            },
                          })
                        }
                      >
                        我创建的
                      </Checkbox>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchParticipated ?? true}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchParticipated: e.target.checked,
                            },
                          })
                        }
                      >
                        我参与过的（曾被 @ 或评论过）
                      </Checkbox>
                    </Space>
                  </div>

                  <div>
                    <Text
                      type="secondary"
                      style={{ fontSize: 12, display: "block", marginBottom: 6 }}
                    >
                      变动类型（关注哪些操作）
                    </Text>
                    <Space wrap size={[16, 6]}>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchStateChange}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchStateChange: e.target.checked,
                            },
                          })
                        }
                      >
                        状态变更（关闭/重开）
                      </Checkbox>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchLabelChange}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchLabelChange: e.target.checked,
                            },
                          })
                        }
                      >
                        标签变更
                      </Checkbox>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchAssigneeChange}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchAssigneeChange: e.target.checked,
                            },
                          })
                        }
                      >
                        其他指派人变动
                      </Checkbox>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchComments}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchComments: e.target.checked,
                            },
                          })
                        }
                      >
                        新增评论（过滤系统日志）
                      </Checkbox>
                      <Checkbox
                        disabled={!draft.rules.myIssuesEnabled}
                        checked={draft.rules.watchContentChange ?? true}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            rules: {
                              ...draft.rules,
                              watchContentChange: e.target.checked,
                            },
                          })
                        }
                      >
                        标题 / 描述编辑
                      </Checkbox>
                    </Space>
                    {draft.rules.myIssuesEnabled &&
                      draft.rules.watchAssigneeChange &&
                      draft.rules.todosEnabled &&
                      draft.rules.todoAssigned &&
                      draft.rules.dedupSameNote && (
                        <div style={{ marginTop: 6 }}>
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            说明：新指派给你的通知由通道一精准推送，此处仅负责取消指派或指派给他人等变动，不会重复推送。
                          </Text>
                        </div>
                      )}
                  </div>
                </Space>
              </div>

              {/* Noise Reduction & Self-Action Policy */}
              <div
                style={{
                  padding: 14,
                  background: "var(--app-surface-subtle)",
                  borderRadius: 8,
                  border: "1px solid var(--app-border)",
                }}
              >
                <Text strong style={{ display: "block", marginBottom: 10 }}>
                  降噪与防打扰规则
                </Text>
                <Space direction="vertical" size={8} style={{ width: "100%" }}>
                  <div>
                    <Checkbox
                      checked={draft.rules.ignoreSelf}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          rules: { ...draft.rules, ignoreSelf: e.target.checked },
                        })
                      }
                    >
                      忽略我自己执行的操作与评论（自己关闭 / 改标签 / 改指派 / 评论均不通知）
                    </Checkbox>
                    {draft.rules.ignoreSelf && (
                      <div style={{ marginLeft: 24, marginTop: 6 }}>
                        <Checkbox
                          checked={draft.rules.allowSelfMention ?? true}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              rules: {
                                ...draft.rules,
                                allowSelfMention: e.target.checked,
                              },
                            })
                          }
                        >
                          但主动 @自己 时仍然通知（@ 通知优先级最高）
                        </Checkbox>
                      </div>
                    )}
                  </div>
                  <Checkbox
                    checked={draft.rules.dedupSameNote}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rules: {
                          ...draft.rules,
                          dedupSameNote: e.target.checked,
                        },
                      })
                    }
                  >
                    同一评论或指派命中双通道时自动合并去重（绝不连发两条）
                  </Checkbox>
                  <Checkbox
                    checked={draft.rules.silentFirstSync}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rules: {
                          ...draft.rules,
                          silentFirstSync: e.target.checked,
                        },
                      })
                    }
                  >
                    首次启动静默建基线（仅监听之后的新变动，不刷屏历史记录）
                  </Checkbox>
                </Space>
              </div>

              {/* Live Plain-Chinese Effective Rules Summary */}
              <div style={previewBoxStyle}>
                <div>
                  <Text strong style={{ fontSize: 12 }}>
                    当前生效规则预览：
                  </Text>
                </div>
                <div>
                  •{" "}
                  {draft.rules.ignoreSelf
                    ? draft.rules.allowSelfMention ?? true
                      ? "你本人关闭、改标签、改指派或评论均不打扰；但主动 @自己 仍会通知。"
                      : "你本人的所有操作（含 @自己）均静默不通知，仅接收他人的变动提醒。"
                    : "包含你本人在内的所有命中变动都会触发通知。"}
                </div>
                <div>
                  •{" "}
                  {draft.rules.myIssuesEnabled && (draft.rules.watchParticipated ?? true)
                    ? "你作为参与者（被 @ 过或评论过）的 Issue 有新评论/楼中楼回复/改动时，除操作者本人外全员都会收到通知。"
                    : "仅监听指派给你或你创建的 Issue（未开启「我参与过的」）。"}
                </div>
                <div>
                  •{" "}
                  {draft.rules.dedupSameNote
                    ? "同一条 @评论 或新指派同时命中双通道时，仅合并推送 1 条。"
                    : "未开启双通道去重，同一操作可能分别在 Todos 与我的 Issue 中各推 1 条。"}
                </div>
              </div>
            </Space>
          </Card>
        )}

        {/* SECTION 3: NOTIFICATION SCHEDULE (DND) */}
        {section === "schedule" && (
          <Card
            style={{ borderRadius: 10 }}
            title={
              <span style={cardTitleStyle}>
                通知时段控制（非工作时间自动免打扰）
              </span>
            }
            extra={
              <Switch
                checked={draft.dnd.enabled}
                onChange={(checked) =>
                  setDraft({
                    ...draft,
                    dnd: {
                      ...draft.dnd,
                      mode: "allow_window",
                      enabled: checked,
                    },
                  })
                }
              />
            }
          >
            <Text type="secondary" style={{ fontSize: 12, display: "block", marginBottom: 14 }}>
              仅在下方勾选的日期与时段内正常推送；其余时间（含未勾选的日期全天）自动免打扰
            </Text>

            <Row gutter={16}>
              <Col xs={12} md={6}>
                <div style={{ fontSize: 12, marginBottom: 4 }}>每日开始通知</div>
                <TimePicker
                  format="HH:mm"
                  style={{ width: "100%" }}
                  disabled={!draft.dnd.enabled}
                  value={dayjs(draft.dnd.startTime || "09:00", "HH:mm")}
                  onChange={(v) =>
                    setDraft({
                      ...draft,
                      dnd: {
                        ...draft.dnd,
                        mode: "allow_window",
                        startTime: v ? v.format("HH:mm") : "09:00",
                      },
                    })
                  }
                />
              </Col>
              <Col xs={12} md={6}>
                <div style={{ fontSize: 12, marginBottom: 4 }}>每日结束通知</div>
                <TimePicker
                  format="HH:mm"
                  style={{ width: "100%" }}
                  disabled={!draft.dnd.enabled}
                  value={dayjs(draft.dnd.endTime || "20:00", "HH:mm")}
                  onChange={(v) =>
                    setDraft({
                      ...draft,
                      dnd: {
                        ...draft.dnd,
                        mode: "allow_window",
                        endTime: v ? v.format("HH:mm") : "20:00",
                      },
                    })
                  }
                />
              </Col>
              <Col xs={24} md={12}>
                <div style={{ fontSize: 12, marginBottom: 4 }}>
                  非通知时段（免打扰）策略
                </div>
                <Select
                  style={{ width: "100%" }}
                  disabled={!draft.dnd.enabled}
                  value={draft.dnd.policy}
                  onChange={(val) =>
                    setDraft({
                      ...draft,
                      dnd: { ...draft.dnd, mode: "allow_window", policy: val },
                    })
                  }
                  options={[
                    { label: "静默记录，不推送钉钉", value: "mute_all" },
                    {
                      label: "仅 @我 提及仍推送，其余静默",
                      value: "allow_mentions",
                    },
                    { label: "恢复通知后汇总补发一条", value: "digest_after" },
                  ]}
                />
              </Col>
            </Row>

            <div style={{ marginTop: 14 }}>
              <Flex
                justify="space-between"
                align="center"
                wrap="wrap"
                gap={8}
                style={{ marginBottom: 6 }}
              >
                <Text style={{ fontSize: 12 }}>
                  允许通知的日期（未勾选的日期
                  <Text strong style={{ fontSize: 12 }}>
                    全天免打扰
                  </Text>
                  ）
                </Text>
                <Space size={6}>
                  <Button
                    type="link"
                    style={{ padding: 0, height: "auto", fontSize: 13 }}
                    disabled={!draft.dnd.enabled}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        dnd: {
                          ...draft.dnd,
                          mode: "allow_window",
                          days: [1, 2, 3, 4, 5],
                        },
                      })
                    }
                  >
                    仅工作日
                  </Button>
                  <Divider type="vertical" style={{ margin: 0 }} />
                  <Button
                    type="link"
                    style={{ padding: 0, height: "auto", fontSize: 13 }}
                    disabled={!draft.dnd.enabled}
                    onClick={() =>
                      setDraft({
                        ...draft,
                        dnd: {
                          ...draft.dnd,
                          mode: "allow_window",
                          days: [1, 2, 3, 4, 5, 6, 7],
                        },
                      })
                    }
                  >
                    每天
                  </Button>
                </Space>
              </Flex>
              <Checkbox.Group
                disabled={!draft.dnd.enabled}
                options={WEEKDAYS}
                value={draft.dnd.days}
                onChange={(vals) =>
                  setDraft({
                    ...draft,
                    dnd: {
                      ...draft.dnd,
                      mode: "allow_window",
                      days: vals as number[],
                    },
                  })
                }
              />
            </div>

            <div style={previewBoxStyle}>
              {!draft.dnd.enabled ? (
                <div>
                  🟢 当前已关闭时段控制，将 <Text strong>7×24 小时</Text>{" "}
                  正常推送通知。
                </div>
              ) : draft.dnd.days.length === 0 ? (
                <div>
                  🌙 当前未勾选任何允许通知的日期，将{" "}
                  <Text strong>全天处于免打扰状态</Text>。
                </div>
              ) : (
                (() => {
                  const sorted = [...draft.dnd.days].sort((a, b) => a - b);
                  const unchecked = WEEKDAYS.filter(
                    (d) => !sorted.includes(d.value)
                  ).map((d) => d.label);
                  const allowDaysText =
                    sorted.length === 7
                      ? "每天"
                      : sorted.join(",") === "1,2,3,4,5"
                      ? "周一至周五"
                      : sorted
                          .map((v) => WEEKDAYS.find((d) => d.value === v)?.label)
                          .filter(Boolean)
                          .join("、");
                  const start = draft.dnd.startTime || "09:00";
                  const end = draft.dnd.endTime || "20:00";
                  return (
                    <>
                      <div>
                        🟢 <Text strong>正常推送：</Text>
                        {allowDaysText} <Text code>{`${start} - ${end}`}</Text>
                      </div>
                      <div>
                        🌙 <Text strong>自动免打扰：</Text>
                        每日 <Text code>{`${end} - 次日 ${start}`}</Text>
                        {unchecked.length > 0 && (
                          <>
                            ，以及{" "}
                            <Text strong>{unchecked.join("、")}全天</Text>
                          </>
                        )}
                      </div>
                    </>
                  );
                })()
              )}
            </div>
          </Card>
        )}

        {/* SECTION 4: DESKTOP & SYSTEM */}
        {section === "desktop" && (
          <Card
            style={{ borderRadius: 10 }}
            title={<span style={cardTitleStyle}>桌面端与系统集成</span>}
          >
            <Space direction="vertical" size={14} style={{ width: "100%" }}>
              <Flex justify="space-between" align="center" gap={16}>
                <div>
                  <Text strong>开机自动启动</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      登录 Windows / macOS / Linux 后自动拉起后台监听服务
                    </Text>
                  </div>
                </div>
                <Switch
                  checked={draft.desktop.autostart}
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      desktop: { ...draft.desktop, autostart: checked },
                    })
                  }
                />
              </Flex>

              <Divider style={{ margin: 0 }} />

              <Flex justify="space-between" align="center" gap={16}>
                <div>
                  <Text strong>启动时最小化到系统托盘</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      开机自启时静默驻留托盘 / 菜单栏，不弹出主窗口
                    </Text>
                  </div>
                </div>
                <Switch
                  checked={draft.desktop.startMinimized}
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      desktop: { ...draft.desktop, startMinimized: checked },
                    })
                  }
                />
              </Flex>

              <Divider style={{ margin: 0 }} />

              <Flex justify="space-between" align="center" gap={16}>
                <div>
                  <Text strong>关闭窗口时最小化到托盘</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      点击右上角关闭按钮后继续后台轮询，需从托盘菜单退出程序
                    </Text>
                  </div>
                </div>
                <Switch
                  checked={draft.desktop.minimizeToTrayOnClose}
                  onChange={(checked) =>
                    setDraft({
                      ...draft,
                      desktop: {
                        ...draft.desktop,
                        minimizeToTrayOnClose: checked,
                      },
                    })
                  }
                />
              </Flex>

              <Divider style={{ margin: 0 }} />

              <Flex justify="space-between" align="center" gap={16}>
                <div>
                  <Text strong>同时发送系统原生桌面通知</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      监听到新变动时在 Windows 通知中心 / Linux 桌面弹窗 / macOS 横幅同步提醒
                    </Text>
                  </div>
                </div>
                <Space>
                  <Button
                    icon={<SendOutlined />}
                    loading={testingSysNotify}
                    onClick={() => void handleTestSystemNotification()}
                  >
                    测试系统通知
                  </Button>
                  <Switch
                    checked={draft.desktop.systemNotification}
                    onChange={(checked) =>
                      setDraft({
                        ...draft,
                        desktop: {
                          ...draft.desktop,
                          systemNotification: checked,
                        },
                      })
                    }
                  />
                </Space>
              </Flex>
            </Space>
          </Card>
        )}

        {/* SECTION 5: ABOUT & IMMERSIVE AUTO-UPDATER */}
        {section === "about" && (
          <Card
            style={{ borderRadius: 10 }}
            title={<span style={cardTitleStyle}>软件更新与关于</span>}
            extra={
              <Button
                icon={<ReloadOutlined />}
                loading={updateState === "checking"}
                disabled={
                  updateState === "downloading" || updateState === "installing"
                }
                onClick={() => void handleCheckUpdate()}
              >
                检查更新
              </Button>
            }
          >
            <Space direction="vertical" size={16} style={{ width: "100%" }}>
              <Flex justify="space-between" align="center" wrap="wrap" gap={12}>
                <div>
                  <Space size={8} align="center">
                    <Text strong style={{ fontSize: 15 }}>
                      GitLab Issue 助手
                    </Text>
                    <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                      当前版本 v{appVersion}
                    </Tag>
                    {updateState === "up-to-date" && (
                      <Tag color="success" style={{ marginInlineEnd: 0 }}>
                        已是最新
                      </Tag>
                    )}
                  </Space>
                  <div style={{ marginTop: 4 }}>
                    <Text type="secondary" style={{ fontSize: 13 }}>
                      支持从 GitHub Releases 自动下载签名安装包并静默安装重启（Windows / macOS / Linux）
                    </Text>
                  </div>
                </div>
                <Button
                  icon={<ExportOutlined />}
                  onClick={() =>
                    void api.openExternalUrl(
                      "https://github.com/Crush0924/gitlab-issue-assistant/releases"
                    )
                  }
                >
                  查看发布记录
                </Button>
              </Flex>

              {updateError && (
                <Alert
                  type="error"
                  showIcon
                  message="更新过程出现异常"
                  description={updateError}
                />
              )}

              {availableUpdate && (
                <div
                  style={{
                    padding: 16,
                    borderRadius: 10,
                    background: "var(--app-preview-bg)",
                    border: "1px solid var(--app-preview-border)",
                  }}
                >
                  <Flex
                    justify="space-between"
                    align="center"
                    wrap="wrap"
                    gap={12}
                  >
                    <div>
                      <Space size={8}>
                        <Tag color="processing" style={{ marginInlineEnd: 0 }}>
                          新版本
                        </Tag>
                        <Text strong style={{ fontSize: 15 }}>
                          v{availableUpdate.version}
                        </Text>
                        {availableUpdate.date && (
                          <Text type="secondary" style={{ fontSize: 12 }}>
                            {dayjs(availableUpdate.date).format("YYYY-MM-DD HH:mm")}
                          </Text>
                        )}
                      </Space>
                      {availableUpdate.body && (
                        <div
                          style={{
                            marginTop: 8,
                            fontSize: 13,
                            color: "var(--app-text-secondary)",
                            whiteSpace: "pre-wrap",
                          }}
                        >
                          {availableUpdate.body}
                        </div>
                      )}
                    </div>

                    <div>
                      {updateState === "available" && (
                        <Button
                          type="primary"
                          icon={<CloudDownloadOutlined />}
                          onClick={() => void handleDownloadUpdate()}
                        >
                          立即下载更新
                        </Button>
                      )}
                      {updateState === "downloading" && (
                        <Space size={8}>
                          <Button
                            icon={<ReloadOutlined />}
                            onClick={() => void updater.retryDownload()}
                          >
                            重新下载
                          </Button>
                          <Button
                            danger
                            icon={<CloseCircleOutlined />}
                            onClick={() => updater.cancelDownload()}
                          >
                            取消下载
                          </Button>
                        </Space>
                      )}
                      {updateState === "ready" && (
                        <Button
                          type="primary"
                          icon={<RocketOutlined />}
                          onClick={() => void handleInstallAndRelaunch()}
                        >
                          立即安装并重启
                        </Button>
                      )}
                      {updateState === "installing" && (
                        <Button type="primary" loading>
                          正在安装并重启...
                        </Button>
                      )}
                    </div>
                  </Flex>

                  {(updateState === "downloading" || updateState === "ready") && (
                    <div style={{ marginTop: 14 }}>
                      <Progress
                        percent={downloadPercent}
                        status={updateState === "ready" ? "success" : "active"}
                      />
                      <Flex
                        justify="space-between"
                        align="center"
                        wrap="wrap"
                        gap={8}
                      >
                        <Text type="secondary" style={{ fontSize: 12 }}>
                          {updateState === "ready"
                            ? "安装包已下载完成并通过签名校验，点击「立即安装并重启」即可自动升级。"
                            : totalBytes > 0
                            ? `正在下载更新包：${(downloadedBytes / 1024 / 1024).toFixed(2)} MB / ${(totalBytes / 1024 / 1024).toFixed(2)} MB${formatSpeed(speedBytesPerSec)}`
                            : "正在连接下载更新包..."}
                        </Text>
                        {updateState === "downloading" && isStalled && (
                          <Text type="warning" style={{ fontSize: 12 }}>
                            连接较慢或已卡住？开启代理后可点「重新下载」刷新连接
                          </Text>
                        )}
                      </Flex>
                    </div>
                  )}
                </div>
              )}
            </Space>
          </Card>
        )}
        </div>
      </div>
    </Modal>
  );
};
