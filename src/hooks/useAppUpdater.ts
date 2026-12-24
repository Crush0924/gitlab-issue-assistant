import { useCallback, useEffect, useRef, useState } from "react";
import { Modal, message } from "antd";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";

export type UpdatePhase =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "downloading"
  | "ready"
  | "installing";

const AUTO_CHECK_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const FOCUS_THROTTLE_MS = 30 * 1000; // 30 seconds debounce on foreground resume

export interface AppUpdaterController {
  appVersion: string;
  availableUpdate: Update | null;
  phase: UpdatePhase;
  error: string | null;
  downloadPercent: number;
  downloadedBytes: number;
  totalBytes: number;
  checkForUpdate: (manual?: boolean) => Promise<void>;
  startDownload: () => Promise<void>;
  installAndRelaunch: () => Promise<void>;
  triggerPrimaryAction: () => Promise<void>;
}

export function useAppUpdater(): AppUpdaterController {
  const [appVersion, setAppVersion] = useState<string>("0.1.3");
  const [availableUpdate, setAvailableUpdate] = useState<Update | null>(null);
  const [phase, setPhase] = useState<UpdatePhase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [downloadPercent, setDownloadPercent] = useState<number>(0);
  const [downloadedBytes, setDownloadedBytes] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);

  const phaseRef = useRef<UpdatePhase>(phase);
  phaseRef.current = phase;

  const lastCheckAtRef = useRef<number>(0);

  useEffect(() => {
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
  }, []);

  const checkForUpdate = useCallback(async (manual = false) => {
    // Don't interrupt active download/install
    if (
      phaseRef.current === "downloading" ||
      phaseRef.current === "installing" ||
      phaseRef.current === "ready"
    ) {
      return;
    }

    lastCheckAtRef.current = Date.now();
    if (manual) {
      setPhase("checking");
      setError(null);
    }

    try {
      const update = await check();
      if (update) {
        setAvailableUpdate(update);
        setPhase("available");
        if (manual) {
          message.info(`发现新版本 v${update.version}`);
        }
      } else {
        setAvailableUpdate(null);
        setPhase(manual ? "up-to-date" : "idle");
        if (manual) {
          message.success("当前已是最新版本");
        }
      }
    } catch (err) {
      if (manual) {
        setPhase("idle");
        setError(String(err));
        message.error(`检查更新失败：${err}`);
      }
    }
  }, []);

  // 1) Startup check (5s), 2) Periodic 2-hour background check, 3) Foreground resume check
  useEffect(() => {
    const startupTimer = window.setTimeout(() => {
      void checkForUpdate(false);
    }, 5000);

    const intervalId = window.setInterval(() => {
      void checkForUpdate(false);
    }, AUTO_CHECK_INTERVAL_MS);

    const handleForegroundResume = () => {
      if (document.visibilityState === "hidden") return;
      if (Date.now() - lastCheckAtRef.current >= FOCUS_THROTTLE_MS) {
        void checkForUpdate(false);
      }
    };

    window.addEventListener("focus", handleForegroundResume);
    document.addEventListener("visibilitychange", handleForegroundResume);
    return () => {
      window.clearTimeout(startupTimer);
      window.clearInterval(intervalId);
      window.removeEventListener("focus", handleForegroundResume);
      document.removeEventListener("visibilitychange", handleForegroundResume);
    };
  }, [checkForUpdate]);

  const installUpdateObject = useCallback(async (target: Update) => {
    setPhase("installing");
    setError(null);
    try {
      await target.install();
      await relaunch();
    } catch (err) {
      setPhase("ready");
      setError(String(err));
      message.error(`安装更新失败：${err}`);
    }
  }, []);

  const installAndRelaunch = useCallback(async () => {
    if (!availableUpdate) return;
    await installUpdateObject(availableUpdate);
  }, [availableUpdate, installUpdateObject]);

  const startDownload = useCallback(async () => {
    if (!availableUpdate) return;
    if (phaseRef.current === "downloading" || phaseRef.current === "installing") {
      return;
    }

    const target = availableUpdate;
    setPhase("downloading");
    setError(null);
    setDownloadPercent(0);
    setDownloadedBytes(0);
    setTotalBytes(0);

    let total = 0;
    let received = 0;

    try {
      await target.download((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength || 0;
          setTotalBytes(total);
        } else if (event.event === "Progress") {
          received += event.data.chunkLength;
          setDownloadedBytes(received);
          if (total > 0) {
            setDownloadPercent(Math.min(99, Math.round((received / total) * 100)));
          }
        } else if (event.event === "Finished") {
          setDownloadPercent(100);
        }
      });

      setPhase("ready");
      Modal.confirm({
        centered: true,
        title: `新版本 v${target.version} 已下载完成`,
        content: "点击「立即安装并重启」后，软件将自动静默完成安装并重新启动。",
        okText: "立即安装并重启",
        cancelText: "稍后手动安装",
        onOk: async () => {
          await installUpdateObject(target);
        },
      });
    } catch (err) {
      setPhase("available");
      setError(String(err));
      message.error(`下载更新失败：${err}`);
    }
  }, [availableUpdate, installUpdateObject]);

  const triggerPrimaryAction = useCallback(async () => {
    if (!availableUpdate) {
      await checkForUpdate(true);
      return;
    }
    if (phaseRef.current === "ready") {
      await installUpdateObject(availableUpdate);
      return;
    }
    if (phaseRef.current === "available") {
      await startDownload();
    }
  }, [availableUpdate, checkForUpdate, installUpdateObject, startDownload]);

  return {
    appVersion,
    availableUpdate,
    phase,
    error,
    downloadPercent,
    downloadedBytes,
    totalBytes,
    checkForUpdate,
    startDownload,
    installAndRelaunch,
    triggerPrimaryAction,
  };
}
