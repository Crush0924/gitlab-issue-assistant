import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { message } from "antd";
import type {
  AppConfig,
  DingTalkConfig,
  GitLabUserInfo,
  MyIssuesBundle,
  NotificationEvent,
  RuntimeStatus,
} from "../types";

export const api = {
  getConfig: () => invoke<AppConfig>("get_config"),
  saveConfig: (config: AppConfig) => invoke<AppConfig>("save_config", { config }),
  getEvents: () => invoke<NotificationEvent[]>("get_events"),
  clearEvents: () => invoke<void>("clear_events"),
  retryEvent: (eventId: string) =>
    invoke<NotificationEvent>("retry_event", { eventId }),
  getStatus: () => invoke<RuntimeStatus>("get_status"),
  triggerPoll: () => invoke<number>("trigger_poll"),
  setPolling: (enabled: boolean) =>
    invoke<RuntimeStatus>("set_polling", { enabled }),
  setManualDnd: (minutes: number | null) =>
    invoke<RuntimeStatus>("set_manual_dnd", { minutes }),
  testGitLabConnection: (
    baseUrl: string,
    token: string,
    insecureTls: boolean
  ) =>
    invoke<GitLabUserInfo>("test_gitlab_connection", {
      baseUrl,
      token,
      insecureTls,
    }),
  sendDingTalkTest: (config: DingTalkConfig) =>
    invoke<void>("send_dingtalk_test", { config }),
  sendSystemNotificationTest: () =>
    invoke<void>("send_system_notification_test"),
  fetchMyIssues: (options?: {
    includeClosed?: boolean;
    createdAfter?: string | null;
  }) =>
    invoke<MyIssuesBundle>("fetch_my_issues", {
      includeClosed: options?.includeClosed ?? false,
      createdAfter: options?.createdAfter ?? null,
    }),
  openExternalUrl: async (url: string) => {
    try {
      await invoke<void>("open_external_url", { url });
      return;
    } catch {
      // Fallback to plugin-opener
    }
    try {
      await openUrl(url);
    } catch (err) {
      message.error(`无法自动打开浏览器，请手动复制链接：${err}`);
    }
  },
};
