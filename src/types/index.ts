export interface GitLabConfig {
  baseUrl: string;
  token: string;
  pollIntervalSecs: number;
  username: string;
  displayName: string;
  insecureTls: boolean;
}

export interface RulesConfig {
  todosEnabled: boolean;
  todoMentions: boolean;
  todoAssigned: boolean;
  myIssuesEnabled: boolean;
  watchAssignedToMe: boolean;
  watchCreatedByMe: boolean;
  watchParticipated: boolean;
  watchStateChange: boolean;
  watchLabelChange: boolean;
  watchAssigneeChange: boolean;
  watchComments: boolean;
  watchContentChange: boolean;
  ignoreSelf: boolean;
  allowSelfMention: boolean;
  dedupSameNote: boolean;
  silentFirstSync: boolean;
}

export interface DingTalkConfig {
  enabled: boolean;
  webhookUrl: string;
  securityMode: "secret" | "keyword" | "none" | string;
  secret: string;
  keyword: string;
  atMobiles: string[];
  isAtAll: boolean;
}

export interface DndConfig {
  enabled: boolean;
  mode?: string;
  startTime: string;
  endTime: string;
  days: number[];
  policy: "mute_all" | "allow_mentions" | "digest_after" | string;
}

export interface DesktopConfig {
  autostart: boolean;
  startMinimized: boolean;
  minimizeToTrayOnClose: boolean;
  systemNotification: boolean;
}

export interface AppConfig {
  gitlab: GitLabConfig;
  rules: RulesConfig;
  dingtalk: DingTalkConfig;
  dnd: DndConfig;
  desktop: DesktopConfig;
}

export interface NotificationEvent {
  id: string;
  eventType: "mention" | "assign" | "state" | "label" | "assignee" | "comment" | string;
  typeLabel: string;
  channel: string;
  project: string;
  iid: number;
  title: string;
  actor: string;
  summary: string;
  url: string;
  createdAt: string;
  dingStatus: "sent" | "muted" | "disabled" | "failed" | "pending_digest" | string;
  errorMsg?: string | null;
  markdownPreview: string;
}

export interface GitLabUserInfo {
  id: number;
  username: string;
  name: string;
  avatarUrl?: string | null;
}

export interface RuntimeStatus {
  polling: boolean;
  inDnd: boolean;
  manualDndUntil?: string | null;
  lastSyncAt?: string | null;
  lastError?: string | null;
  connectedUser?: GitLabUserInfo | null;
  pollIntervalSecs: number;
}

export interface LabelDetail {
  name: string;
  color?: string | null;
}

export interface IssueSummaryItem {
  id: number;
  iid: number;
  project: string;
  title: string;
  state: string;
  badge: string;
  labels: string[];
  labelDetails?: LabelDetail[];
  updatedAt: string;
  url: string;
}

export interface MyIssuesBundle {
  todos: IssueSummaryItem[];
  assigned: IssueSummaryItem[];
  created: IssueSummaryItem[];
}
