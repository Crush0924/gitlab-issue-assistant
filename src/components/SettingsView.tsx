import React, { useEffect, useState } from "react";
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  Divider,
  Form,
  Input,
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
  CheckCircleOutlined,
  QuestionCircleOutlined,
  SaveOutlined,
  SendOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import type { AppConfig } from "../types";
import { api } from "../services/api";

const { Text, Title } = Typography;

const WEEKDAYS = [
  { label: "周一", value: 1 },
  { label: "周二", value: 2 },
  { label: "周三", value: 3 },
  { label: "周四", value: 4 },
  { label: "周五", value: 5 },
  { label: "周六", value: 6 },
  { label: "周日", value: 7 },
];

interface Props {
  config: AppConfig;
  onSave: (next: AppConfig) => Promise<void>;
}

const guideBoxStyle: React.CSSProperties = {
  marginTop: 12,
  padding: "10px 12px",
  background: "#f6f9ff",
  border: "1px solid #d6e4ff",
  borderRadius: 8,
  fontSize: 12,
  lineHeight: 1.7,
  color: "#434343",
};

export const SettingsView: React.FC<Props> = ({ config, onSave }) => {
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

  useEffect(() => {
    setDraft(config);
    setAtMobilesText(config.dingtalk.atMobiles.join(", "));
  }, [config]);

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

  const buildPayload = (): AppConfig => {
    const mobiles = atMobilesText
      .split(/[,，\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return {
      ...draft,
      dingtalk: {
        ...draft.dingtalk,
        atMobiles: mobiles,
      },
    };
  };

  const handleTestDingTalk = async () => {
    setTestingDingTalk(true);
    try {
      const payload = buildPayload();
      await api.sendDingTalkTest(payload.dingtalk);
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

  const handleSave = async () => {
    setSaving(true);
    try {
      const payload = buildPayload();
      await onSave(payload);
      message.success("配置已保存并热更新至后台引擎");
    } catch (err) {
      message.error(`保存失败：${err}`);
    } finally {
      setSaving(false);
    }
  };

  const rulesSummaryTag =
    draft.rules.todosEnabled && draft.rules.myIssuesEnabled
      ? "双通道开启"
      : draft.rules.todosEnabled
      ? "仅 Todos"
      : draft.rules.myIssuesEnabled
      ? "仅我的 Issue"
      : "已全部关闭";

  const collapseItems = [
    {
      key: "gitlab",
      label: (
        <Space size={8}>
          <Text strong>1. GitLab 连接配置</Text>
          {draft.gitlab.username ? (
            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
              @{draft.gitlab.username}
            </Tag>
          ) : (
            <Tag style={{ marginInlineEnd: 0 }}>未验证</Tag>
          )}
        </Space>
      ),
      extra: (
        <Button
          size="small"
          icon={<ApiOutlined />}
          loading={testingGitlab}
          onClick={(e) => {
            e.stopPropagation();
            void handleTestGitLab();
          }}
        >
          测试连接
        </Button>
      ),
      children: (
        <div>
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
                      gitlab: { ...draft.gitlab, insecureTls: e.target.checked },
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
              style={{ marginTop: 10 }}
              type={gitlabTestMsg.ok ? "success" : "error"}
              showIcon
              icon={gitlabTestMsg.ok ? <CheckCircleOutlined /> : undefined}
              message={gitlabTestMsg.text}
            />
          )}

          <div style={guideBoxStyle}>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>
              <QuestionCircleOutlined style={{ marginRight: 6, color: "#1677ff" }} />
              Token 获取教程
            </div>
            <div>
              1. 登录 GitLab → 点击个人头像 → <Text strong>偏好设置 (Edit profile)</Text> → 左侧{" "}
              <Text strong>访问令牌 (Access tokens)</Text>。
            </div>
            <div>
              2. 新建令牌，权限仅勾选 <Text code>read_api</Text>，生成后立即复制{" "}
              <Text code>glpat-</Text> 开头密钥粘贴至上方。
            </div>
            <div>
              3. 直达路径：<Text code>{`/-/user_settings/personal_access_tokens`}</Text>（旧版为{" "}
              <Text code>{`/-/profile/personal_access_tokens`}</Text>）。
            </div>
          </div>
        </div>
      ),
    },
    {
      key: "rules",
      label: (
        <Space size={8}>
          <Text strong>2. 双通道监听规则</Text>
          <Tag
            color={
              draft.rules.todosEnabled || draft.rules.myIssuesEnabled
                ? "processing"
                : "default"
            }
            style={{ marginInlineEnd: 0 }}
          >
            {rulesSummaryTag}
          </Tag>
        </Space>
      ),
      children: (
        <div>
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <div
              style={{
                padding: 12,
                background: "#fafafa",
                borderRadius: 8,
                border: "1px solid #f0f0f0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <div>
                  <Text strong>通道一：Todos 全站提及（推荐）</Text>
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
              </div>
              <Space wrap>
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
                  Issue 描述或评论中 @我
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
                  新指派给我的 Issue
                </Checkbox>
              </Space>
            </div>

            <div
              style={{
                padding: 12,
                background: "#fafafa",
                borderRadius: 8,
                border: "1px solid #f0f0f0",
              }}
            >
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 8,
                }}
              >
                <div>
                  <Text strong>通道二：与我相关 Issue 变更</Text>
                  <div>
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      即使评论里没有 @你，也能捕获状态、标签、指派人与普通新评论变化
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
              </div>
              <Space direction="vertical" size={6}>
                <Space wrap>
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
                </Space>
                <Space wrap>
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
                    状态变更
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
                    指派人变更
                  </Checkbox>
                  <Checkbox
                    disabled={!draft.rules.myIssuesEnabled}
                    checked={draft.rules.watchComments}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        rules: { ...draft.rules, watchComments: e.target.checked },
                      })
                    }
                  >
                    新增评论（自动过滤系统日志）
                  </Checkbox>
                </Space>
              </Space>
            </div>

            <Space wrap size="large">
              <Checkbox
                checked={draft.rules.ignoreSelf}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    rules: { ...draft.rules, ignoreSelf: e.target.checked },
                  })
                }
              >
                忽略我自己触发的操作/评论
              </Checkbox>
              <Checkbox
                checked={draft.rules.dedupSameNote}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    rules: { ...draft.rules, dedupSameNote: e.target.checked },
                  })
                }
              >
                同一评论双通道自动合并去重
              </Checkbox>
              <Checkbox
                checked={draft.rules.silentFirstSync}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    rules: { ...draft.rules, silentFirstSync: e.target.checked },
                  })
                }
              >
                首次启动静默建基线（不刷屏历史）
              </Checkbox>
            </Space>
          </Space>

          <div style={guideBoxStyle}>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>
              <QuestionCircleOutlined style={{ marginRight: 6, color: "#1677ff" }} />
              双通道说明
            </div>
            <div>
              • <Text strong>无需手动配置项目 ID</Text>：两个通道均通过 GitLab 全局接口拉取，自动覆盖你有权限的所有项目。
            </div>
            <div>
              • 若别人评论了指派给你的 Issue 并同时 <Text code>@你</Text>，开启合并去重后仅推送一条通知。
            </div>
          </div>
        </div>
      ),
    },
    {
      key: "dingtalk",
      label: (
        <Space size={8}>
          <Text strong>3. 钉钉自定义机器人</Text>
          <Tag
            color={draft.dingtalk.enabled ? "success" : "default"}
            style={{ marginInlineEnd: 0 }}
          >
            {draft.dingtalk.enabled ? "已启用" : "未启用"}
          </Tag>
        </Space>
      ),
      extra: (
        <Space onClick={(e) => e.stopPropagation()}>
          <Button
            size="small"
            icon={<SendOutlined />}
            loading={testingDingTalk}
            onClick={() => void handleTestDingTalk()}
          >
            发送测试消息
          </Button>
          <Switch
            size="small"
            checked={draft.dingtalk.enabled}
            onChange={(checked) =>
              setDraft({
                ...draft,
                dingtalk: { ...draft.dingtalk, enabled: checked },
              })
            }
          />
        </Space>
      ),
      children: (
        <div>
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
              <Col xs={24} md={8} style={{ display: "flex", alignItems: "center" }}>
                <Checkbox
                  style={{ marginTop: 18 }}
                  checked={draft.dingtalk.isAtAll}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      dingtalk: { ...draft.dingtalk, isAtAll: e.target.checked },
                    })
                  }
                >
                  同时 @所有人
                </Checkbox>
              </Col>
            </Row>
          </Form>

          <div style={guideBoxStyle}>
            <div style={{ fontWeight: 600, marginBottom: 2 }}>
              <QuestionCircleOutlined style={{ marginRight: 6, color: "#1677ff" }} />
              钉钉机器人参数获取教程
            </div>
            <div>
              1. 打开接收通知的钉钉群 → 右上角 <Text strong>群设置</Text> →{" "}
              <Text strong>机器人</Text> → <Text strong>添加机器人</Text> → 选择{" "}
              <Text strong>自定义（Webhook）</Text>。
            </div>
            <div>
              2. 安全设置勾选 <Text strong>加签</Text>，复制 <Text code>SEC</Text>{" "}
              开头密钥填入「加签 Secret」；完成后复制 <Text strong>Webhook 地址</Text> 填入上方。
            </div>
            <div>
              3. 如需强提醒，在「@提醒手机号」填入自己钉钉绑定的手机号，最后点「发送测试消息」验证。
            </div>
          </div>
        </div>
      ),
    },
  ];

  return (
    <Space
      direction="vertical"
      size="middle"
      style={{ width: "100%", paddingBottom: 24 }}
    >
      <div>
        <Title level={5} style={{ margin: 0 }}>
          系统设置
        </Title>
        <Text type="secondary" style={{ fontSize: 12 }}>
          保存后立即热更新到 Rust 后台轮询服务，无需重启应用
        </Text>
      </div>

      {/* 1-3 Collapsible Panels */}
      <Collapse
        defaultActiveKey={["gitlab"]}
        items={collapseItems}
        style={{ background: "#fff" }}
      />

      {/* 4. DND & Desktop */}
      <Card size="small" title="4. 免打扰时段与桌面端设置">
        <div
          style={{
            padding: 12,
            background: "#fafafa",
            borderRadius: 8,
            border: "1px solid #f0f0f0",
            marginBottom: 16,
          }}
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              marginBottom: 12,
            }}
          >
            <div>
              <Text strong>免打扰时段（Do Not Disturb）</Text>
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  支持跨午夜时段（如 22:00 至次日 09:00），期间事件照常入库
                </Text>
              </div>
            </div>
            <Switch
              checked={draft.dnd.enabled}
              onChange={(checked) =>
                setDraft({
                  ...draft,
                  dnd: { ...draft.dnd, enabled: checked },
                })
              }
            />
          </div>

          <Row gutter={16}>
            <Col xs={12} md={6}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>开始时间</div>
              <TimePicker
                format="HH:mm"
                style={{ width: "100%" }}
                disabled={!draft.dnd.enabled}
                value={dayjs(draft.dnd.startTime || "22:00", "HH:mm")}
                onChange={(v) =>
                  setDraft({
                    ...draft,
                    dnd: {
                      ...draft.dnd,
                      startTime: v ? v.format("HH:mm") : "22:00",
                    },
                  })
                }
              />
            </Col>
            <Col xs={12} md={6}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>结束时间</div>
              <TimePicker
                format="HH:mm"
                style={{ width: "100%" }}
                disabled={!draft.dnd.enabled}
                value={dayjs(draft.dnd.endTime || "09:00", "HH:mm")}
                onChange={(v) =>
                  setDraft({
                    ...draft,
                    dnd: {
                      ...draft.dnd,
                      endTime: v ? v.format("HH:mm") : "09:00",
                    },
                  })
                }
              />
            </Col>
            <Col xs={24} md={12}>
              <div style={{ fontSize: 12, marginBottom: 4 }}>免打扰期间策略</div>
              <Select
                style={{ width: "100%" }}
                disabled={!draft.dnd.enabled}
                value={draft.dnd.policy}
                onChange={(val) =>
                  setDraft({
                    ...draft,
                    dnd: { ...draft.dnd, policy: val },
                  })
                }
                options={[
                  { label: "静默记录，不推送钉钉", value: "mute_all" },
                  {
                    label: "仅 @我 提及仍推送，其余静默",
                    value: "allow_mentions",
                  },
                  { label: "免打扰结束后汇总补发一条", value: "digest_after" },
                ]}
              />
            </Col>
          </Row>

          <div style={{ marginTop: 12 }}>
            <div style={{ fontSize: 12, marginBottom: 6 }}>生效日期</div>
            <Checkbox.Group
              disabled={!draft.dnd.enabled}
              options={WEEKDAYS}
              value={draft.dnd.days}
              onChange={(vals) =>
                setDraft({
                  ...draft,
                  dnd: { ...draft.dnd, days: vals as number[] },
                })
              }
            />
          </div>
        </div>

        <Space direction="vertical" size={12} style={{ width: "100%" }}>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <Text strong>开机自动启动</Text>
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  登录 Windows / macOS 后自动启动后台监听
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
          </div>

          <Divider style={{ margin: "4px 0" }} />

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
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
          </div>

          <Divider style={{ margin: "4px 0" }} />

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
            <div>
              <Text strong>关闭窗口时最小化到托盘</Text>
              <div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  点击关闭按钮后继续在后台运行，需从托盘菜单退出程序
                </Text>
              </div>
            </div>
            <Switch
              checked={draft.desktop.minimizeToTrayOnClose}
              onChange={(checked) =>
                setDraft({
                  ...draft,
                  desktop: { ...draft.desktop, minimizeToTrayOnClose: checked },
                })
              }
            />
          </div>

          <Divider style={{ margin: "4px 0" }} />

          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
            }}
          >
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
                size="small"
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
                    desktop: { ...draft.desktop, systemNotification: checked },
                  })
                }
              />
            </Space>
          </div>
        </Space>
      </Card>

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
        <Button onClick={() => setDraft(config)}>放弃修改</Button>
        <Button
          type="primary"
          icon={<SaveOutlined />}
          loading={saving}
          onClick={handleSave}
        >
          保存配置并生效
        </Button>
      </div>
    </Space>
  );
};
