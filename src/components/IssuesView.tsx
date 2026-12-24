import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Collapse,
  Divider,
  Empty,
  Flex,
  Input,
  Segmented,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  AppstoreOutlined,
  BarsOutlined,
  ExportOutlined,
  FolderOutlined,
  ReloadOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { listen } from "@tauri-apps/api/event";
import dayjs from "dayjs";
import type {
  AppConfig,
  IssueSummaryItem,
  LabelDetail,
  MyIssuesBundle,
} from "../types";
import { api } from "../services/api";

const { Text } = Typography;
const { CheckableTag } = Tag;

const HIDE_CLOSED_STORAGE_KEY = "gitlab_assistant_hide_closed_issues";
const LAYOUT_STORAGE_KEY = "gitlab_assistant_issues_layout";
const TIME_RANGE_STORAGE_KEY = "gitlab_assistant_issues_time_range";

type SyncTimeRange = "all" | "1y" | "6m";

function computeCreatedAfter(range: SyncTimeRange): string | null {
  if (range === "1y") return dayjs().subtract(1, "year").toISOString();
  if (range === "6m") return dayjs().subtract(6, "month").toISOString();
  return null;
}

const FALLBACK_PALETTE = [
  "#1677ff", // blue
  "#eb2f96", // magenta
  "#722ed1", // purple
  "#13c2c2", // cyan
  "#52c41a", // green
  "#fa8c16", // orange
  "#f5222d", // red
  "#2f54eb", // geekblue
  "#faad14", // gold
  "#08979c", // teal
  "#a0d911", // lime
  "#d4380d", // volcano
];

interface Props {
  config: AppConfig;
  isDark?: boolean;
  onGoSettings: () => void;
}

function getProjectGroup(project: string): string {
  const cleaned = project.trim();
  if (!cleaned) return "未分类";
  const firstSeg = cleaned.split("/")[0];
  return firstSeg || cleaned;
}

function hashLabelColor(label: string): string {
  const s = label.toLowerCase();
  if (s.includes("bug") || s.includes("修复") || s.includes("缺陷")) {
    return "#f5222d";
  }
  if (s.includes("需求") || s.includes("feature")) {
    return "#1677ff";
  }
  if (s.includes("验证") || s.includes("测试") || s.includes("验收")) {
    return "#fa8c16";
  }
  if (s.includes("前端") || s.includes("ui") || s.includes("风格")) {
    return "#722ed1";
  }
  if (s.includes("后台") || s.includes("后端") || s.includes("服务端")) {
    return "#13c2c2";
  }
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}

function normalizeHex(color?: string | null): string | null {
  if (!color) return null;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function hexToRgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function resolveLabels(issue: IssueSummaryItem): Array<{ name: string; color: string }> {
  const details: LabelDetail[] =
    issue.labelDetails && issue.labelDetails.length > 0
      ? issue.labelDetails
      : issue.labels.map((name) => ({ name, color: null }));

  return details.map((d) => ({
    name: d.name,
    color: normalizeHex(d.color) || hashLabelColor(d.name),
  }));
}

function buildCardGradient(colors: string[], isDark: boolean): string {
  const mid = isDark ? "rgba(27, 30, 36, 0.94)" : "rgba(255, 255, 255, 0.92)";
  const midSolid = isDark ? "#1b1e24" : "#ffffff";
  const aStrong = isDark ? 0.22 : 0.17;
  const aSoft = isDark ? 0.1 : 0.06;

  if (colors.length === 0) {
    return isDark
      ? "linear-gradient(125deg, rgba(22, 119, 255, 0.12) 0%, #1b1e24 55%, rgba(114, 46, 209, 0.1) 100%)"
      : "linear-gradient(125deg, rgba(22, 119, 255, 0.07) 0%, #ffffff 55%, rgba(114, 46, 209, 0.06) 100%)";
  }
  const first = colors[0];
  const last = colors[colors.length - 1];
  if (colors.length === 1) {
    return `linear-gradient(125deg, ${hexToRgba(first, aStrong)} 0%, ${midSolid} 58%, ${hexToRgba(first, aSoft)} 100%)`;
  }
  return `linear-gradient(125deg, ${hexToRgba(first, aStrong)} 0%, ${mid} 50%, ${hexToRgba(last, aStrong)} 100%)`;
}

export const IssuesView: React.FC<Props> = ({
  config,
  isDark = false,
  onGoSettings,
}) => {
  const [subTab, setSubTab] = useState<"assigned" | "todos" | "created">("assigned");
  const [selectedProject, setSelectedProject] = useState<string>("ALL");
  const [search, setSearch] = useState<string>("");
  const [hideClosed, setHideClosed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDE_CLOSED_STORAGE_KEY) !== "false";
    } catch {
      return true;
    }
  });
  const [layoutMode, setLayoutMode] = useState<"grid" | "list">(() => {
    try {
      return localStorage.getItem(LAYOUT_STORAGE_KEY) === "list" ? "list" : "grid";
    } catch {
      return "grid";
    }
  });
  const [timeRange, setTimeRange] = useState<SyncTimeRange>(() => {
    try {
      const saved = localStorage.getItem(TIME_RANGE_STORAGE_KEY);
      if (saved === "1y" || saved === "6m") return saved;
      return "all";
    } catch {
      return "all";
    }
  });
  const [loading, setLoading] = useState(false);
  const [loadedCount, setLoadedCount] = useState(0);
  const [slowPromptVisible, setSlowPromptVisible] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bundle, setBundle] = useState<MyIssuesBundle>({
    todos: [],
    assigned: [],
    created: [],
  });

  const fetchSeqRef = useRef(0);
  const slowTimerRef = useRef<number | null>(null);

  const isConfigured = Boolean(
    config.gitlab.baseUrl.trim() && config.gitlab.token.trim()
  );

  const clearSlowTimer = useCallback(() => {
    if (slowTimerRef.current !== null) {
      window.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
  }, []);

  const handleToggleHideClosed = (checked: boolean) => {
    setHideClosed(checked);
    try {
      localStorage.setItem(HIDE_CLOSED_STORAGE_KEY, String(checked));
    } catch {
      // Ignore storage errors
    }
  };

  const handleChangeLayout = (mode: "grid" | "list") => {
    setLayoutMode(mode);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, mode);
    } catch {
      // Ignore storage errors
    }
  };

  const handleChangeTimeRange = (range: SyncTimeRange) => {
    setTimeRange(range);
    setSlowPromptVisible(false);
    try {
      localStorage.setItem(TIME_RANGE_STORAGE_KEY, range);
    } catch {
      // Ignore storage errors
    }
  };

  const loadIssues = useCallback(
    async (overrideIncludeClosed?: boolean, overrideRange?: SyncTimeRange) => {
      if (!isConfigured) return;
      const seq = ++fetchSeqRef.current;
      const effectiveIncludeClosed =
        typeof overrideIncludeClosed === "boolean"
          ? overrideIncludeClosed
          : !hideClosed;
      const effectiveRange = overrideRange ?? timeRange;

      clearSlowTimer();
      setLoading(true);
      setLoadedCount(0);
      setSlowPromptVisible(false);
      setError(null);

      // If full sync takes > 6 seconds while timeRange === "all", offer user-confirmed 1-year shortcut
      if (effectiveRange === "all") {
        slowTimerRef.current = window.setTimeout(() => {
          if (fetchSeqRef.current === seq) {
            setSlowPromptVisible(true);
          }
        }, 6000);
      }

      try {
        const data = await api.fetchMyIssues({
          includeClosed: effectiveIncludeClosed,
          createdAfter: computeCreatedAfter(effectiveRange),
        });
        if (fetchSeqRef.current !== seq) return;
        setBundle(data);
      } catch (err) {
        if (fetchSeqRef.current !== seq) return;
        setError(String(err));
      } finally {
        if (fetchSeqRef.current === seq) {
          clearSlowTimer();
          setLoading(false);
          setSlowPromptVisible(false);
        }
      }
    },
    [clearSlowTimer, hideClosed, isConfigured, timeRange]
  );

  useEffect(() => {
    let disposed = false;
    let unlistenProgress: (() => void) | undefined;

    void listen<number>("issues-fetch-progress", (e) => {
      if (!disposed) {
        setLoadedCount(e.payload);
      }
    })
      .then((u) => {
        if (disposed) {
          u();
        } else {
          unlistenProgress = u;
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      clearSlowTimer();
      unlistenProgress?.();
    };
  }, [clearSlowTimer]);

  useEffect(() => {
    void loadIssues();
  }, [config.gitlab.baseUrl, config.gitlab.token, hideClosed, timeRange, loadIssues]);

  const closedFilteredBundle = useMemo(() => {
    if (!hideClosed) return bundle;
    const isNotClosed = (item: IssueSummaryItem) =>
      item.state.toLowerCase() !== "closed";
    return {
      todos: bundle.todos.filter(isNotClosed),
      assigned: bundle.assigned.filter(isNotClosed),
      created: bundle.created.filter(isNotClosed),
    };
  }, [bundle, hideClosed]);

  const searchedList = useMemo(() => {
    const base = closedFilteredBundle[subTab] || [];
    const q = search.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.project.toLowerCase().includes(q) ||
        `#${item.iid}`.includes(q) ||
        item.labels.some((l) => l.toLowerCase().includes(q))
    );
  }, [closedFilteredBundle, subTab, search]);

  const projectGroups = useMemo(() => {
    const map = new Map<string, IssueSummaryItem[]>();
    for (const item of searchedList) {
      const group = getProjectGroup(item.project);
      const list = map.get(group);
      if (list) {
        list.push(item);
      } else {
        map.set(group, [item]);
      }
    }
    return Array.from(map.entries());
  }, [searchedList]);

  useEffect(() => {
    if (
      selectedProject !== "ALL" &&
      !projectGroups.some(([grp]) => grp === selectedProject)
    ) {
      setSelectedProject("ALL");
    }
  }, [projectGroups, selectedProject]);

  const visibleGroups = useMemo(() => {
    if (selectedProject === "ALL") return projectGroups;
    return projectGroups.filter(([grp]) => grp === selectedProject);
  }, [projectGroups, selectedProject]);

  const renderIssueCards = (items: IssueSummaryItem[], noTopPad = false) => (
    <div
      className={layoutMode === "grid" ? "issue-grid" : "issue-list"}
      style={noTopPad ? { paddingTop: 0 } : undefined}
    >
      {items.map((issue) => {
        const isOpen = issue.state.toLowerCase() === "opened";
        const isMention = issue.badge.includes("@我");
        const resolvedLabels = resolveLabels(issue);
        const gradientBg = buildCardGradient(
          resolvedLabels.map((l) => l.color),
          isDark
        );

        return (
          <Card
            key={`${issue.id}-${issue.iid}-${issue.url}`}
            size="small"
            hoverable
            className={`issue-antd-card ${isOpen ? "" : "closed"}`}
            style={{ backgroundImage: gradientBg }}
            styles={{
              body: {
                padding: "14px 16px",
                display: "flex",
                flexDirection: "column",
                justifyContent: "space-between",
                gap: 10,
                height: "100%",
              },
            }}
            onClick={() => void api.openExternalUrl(issue.url)}
          >
            {/* Top Meta Row */}
            <Flex justify="space-between" align="center" gap={8}>
              <Space size={6} style={{ minWidth: 0 }}>
                <Tooltip
                  title={
                    isOpen ? "状态：opened（进行中）" : "状态：closed（已关闭）"
                  }
                >
                  <Badge status={isOpen ? "success" : "default"} />
                </Tooltip>
                <Text
                  type="secondary"
                  style={{
                    fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                    fontSize: 12,
                  }}
                >
                  #{issue.iid}
                </Text>
                <Tag
                  color={isMention ? "blue" : "default"}
                  style={{ marginInlineEnd: 0, fontSize: 12 }}
                >
                  {issue.badge}
                </Tag>
                {!isOpen && (
                  <Text type="secondary" style={{ fontSize: 12 }}>
                    已关闭
                  </Text>
                )}
              </Space>

              <span className="issue-card-open-hint">
                GitLab <ExportOutlined style={{ fontSize: 11 }} />
              </span>
            </Flex>

            {/* Hero: Issue Title */}
            <div className="issue-card-title" title={issue.title}>
              {issue.title}
            </div>

            {/* Bottom: Colored Ant Design Tags + Updated Time */}
            <Flex
              justify="space-between"
              align="center"
              gap={8}
              style={{
                paddingTop: 8,
                borderTop: "1px solid var(--app-quote-divider)",
              }}
            >
              <Flex wrap="wrap" gap={6} style={{ minWidth: 0 }}>
                {resolvedLabels.length > 0 ? (
                  resolvedLabels.map((lbl) => (
                    <Tag
                      key={lbl.name}
                      style={{
                        marginInlineEnd: 0,
                        borderRadius: 9999,
                        paddingInline: 9,
                        fontSize: 12,
                        fontWeight: 500,
                        color: lbl.color,
                        backgroundColor: hexToRgba(lbl.color, 0.12),
                        borderColor: hexToRgba(lbl.color, 0.3),
                      }}
                    >
                      {lbl.name}
                    </Tag>
                  ))
                ) : (
                  <Text type="secondary" style={{ fontSize: 12, opacity: 0.7 }}>
                    无标签
                  </Text>
                )}
              </Flex>

              <Text
                type="secondary"
                style={{
                  fontSize: 12,
                  flexShrink: 0,
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {dayjs(issue.updatedAt).format("MM-DD HH:mm")}
              </Text>
            </Flex>
          </Card>
        );
      })}
    </div>
  );

  return (
    <div style={{ width: "100%", paddingBottom: 20 }}>
      {/* Sticky Unified Filter Card (Ant Design Card) */}
      <div
        style={{
          position: "sticky",
          top: -20,
          zIndex: 10,
          background: "var(--app-bg)",
          margin: "-20px -20px 14px -20px",
          padding: "20px 20px 10px 20px",
        }}
      >
        <Card
          size="small"
          styles={{ body: { padding: "10px 14px" } }}
          style={{
            borderRadius: 10,
            boxShadow: "0 2px 6px rgba(0, 0, 0, 0.03)",
          }}
        >
          {/* Row 1 */}
          <Flex justify="space-between" align="center" wrap="wrap" gap={10}>
            <Segmented
              value={subTab}
              onChange={(val) => {
                setSubTab(val as "assigned" | "todos" | "created");
                setSelectedProject("ALL");
              }}
              options={[
                {
                  label: `指派给我 (${closedFilteredBundle.assigned.length})`,
                  value: "assigned",
                },
                {
                  label: `待办 Todos (${closedFilteredBundle.todos.length})`,
                  value: "todos",
                },
                {
                  label: `我创建的 (${closedFilteredBundle.created.length})`,
                  value: "created",
                },
              ]}
            />

            <Space size={8} wrap>
              <Input
                allowClear
                prefix={<SearchOutlined style={{ color: "#8c8c8c" }} />}
                placeholder="搜索标题、#编号或标签..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                style={{ width: 200 }}
              />

              <Space
                size={6}
                style={{ cursor: "pointer", userSelect: "none", padding: "0 4px" }}
                onClick={() => handleToggleHideClosed(!hideClosed)}
              >
                <Switch
                  checked={hideClosed}
                  onChange={(checked, e) => {
                    e.stopPropagation();
                    handleToggleHideClosed(checked);
                  }}
                />
                <Text type="secondary" style={{ fontSize: 13 }}>
                  隐藏已关闭
                </Text>
              </Space>

              <Segmented
                value={layoutMode}
                onChange={(val) => handleChangeLayout(val as "grid" | "list")}
                options={[
                  {
                    value: "grid",
                    icon: (
                      <Tooltip title="双列卡片视图">
                        <AppstoreOutlined />
                      </Tooltip>
                    ),
                  },
                  {
                    value: "list",
                    icon: (
                      <Tooltip title="单列列表视图">
                        <BarsOutlined />
                      </Tooltip>
                    ),
                  },
                ]}
              />

              <Select
                value={timeRange}
                onChange={(val) => handleChangeTimeRange(val as SyncTimeRange)}
                style={{ width: 112 }}
                options={[
                  { label: "全部时间", value: "all" },
                  { label: "近 1 年", value: "1y" },
                  { label: "近 6 个月", value: "6m" },
                ]}
              />

              <Tooltip title="刷新 Issue 列表">
                <Button
                  icon={<ReloadOutlined />}
                  loading={loading}
                  onClick={() => void loadIssues()}
                  disabled={!isConfigured}
                />
              </Tooltip>
            </Space>
          </Flex>

          {/* Row 2: Project Path Filter using Ant Design Tag.CheckableTag */}
          {projectGroups.length > 0 && (
            <>
              <Divider style={{ margin: "10px 0" }} />
              <Flex align="center" gap={8} wrap="wrap">
                <Text type="secondary" style={{ fontSize: 12 }}>
                  项目：
                </Text>
                <CheckableTag
                  className="project-checkable-tag"
                  checked={selectedProject === "ALL"}
                  onChange={() => setSelectedProject("ALL")}
                >
                  全部 {searchedList.length}
                </CheckableTag>
                {projectGroups.map(([grp, items]) => (
                  <CheckableTag
                    key={grp}
                    className="project-checkable-tag"
                    checked={selectedProject === grp}
                    onChange={() => setSelectedProject(grp)}
                  >
                    {grp} ({items.length})
                  </CheckableTag>
                ))}
              </Flex>
            </>
          )}
        </Card>
      </div>

      <Space direction="vertical" size={14} style={{ width: "100%" }}>
        {!isConfigured && (
          <Alert
            type="info"
            showIcon
            message="请先配置 GitLab 地址与 Token"
            action={
              <Button type="primary" onClick={onGoSettings}>
                去配置
              </Button>
            }
          />
        )}

        {error && <Alert type="error" showIcon message={error} />}

        {loading && slowPromptVisible && (
          <Alert
            type="warning"
            showIcon
            message={`历史 Issue 较多，全量同步耗时较长（已拉取 ${loadedCount} 条）`}
            description="你可以选择仅同步近 1 年的 Issue 以加快加载速度，或继续等待本次全量同步完成。"
            action={
              <Space>
                <Button
                  type="primary"
                  onClick={() => handleChangeTimeRange("1y")}
                >
                  仅同步近 1 年
                </Button>
                <Button onClick={() => setSlowPromptVisible(false)}>
                  继续等待全量
                </Button>
              </Space>
            }
          />
        )}

        {/* Issues Area */}
        <Spin
          spinning={loading}
          tip={
            loadedCount > 0
              ? `正在全量拉取${hideClosed ? "未关闭" : "全部"} Issue… 已获取 ${loadedCount} 条`
              : `正在拉取${hideClosed ? "未关闭" : "全部"} Issue…`
          }
        >
          {visibleGroups.length === 0 ? (
            <Card style={{ borderRadius: 10 }}>
              <div style={{ padding: "36px 0" }}>
                <Empty
                  description={
                    hideClosed &&
                    (bundle[subTab]?.length || 0) > 0 &&
                    !search.trim()
                      ? "当前分组下均为已关闭 Issue（关闭上方「隐藏已关闭」可查看）"
                      : "当前筛选条件下没有 Issue"
                  }
                />
              </div>
            </Card>
          ) : selectedProject !== "ALL" ? (
            /* Single selected project: show all cards directly */
            renderIssueCards(visibleGroups[0]?.[1] || [], true)
          ) : (
            /* All projects: Ant Design Collapse grouped by project path */
            <Collapse
              ghost
              className="issue-group-collapse"
              defaultActiveKey={visibleGroups.map(([grp]) => grp)}
              items={visibleGroups.map(([grp, items]) => ({
                key: grp,
                label: (
                  <Space size={8}>
                    <FolderOutlined style={{ color: "#1677ff", fontSize: 15 }} />
                    <Text strong style={{ fontSize: 14 }}>
                      {grp}
                    </Text>
                    <Text
                      type="secondary"
                      style={{
                        fontSize: 12,
                        fontFamily:
                          "ui-monospace, SFMono-Regular, Menlo, monospace",
                      }}
                    >
                      {items[0]?.project}
                    </Text>
                  </Space>
                ),
                extra: (
                  <Tag style={{ marginInlineEnd: 0, borderRadius: 9999 }}>
                    {items.length} 条
                  </Tag>
                ),
                children: renderIssueCards(items),
              }))}
            />
          )}
        </Spin>
      </Space>
    </div>
  );
};
