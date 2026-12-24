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
const STALL_NO_PROGRESS_MS = 8 * 1000; // 8s without progress chunks => stalled hint

export interface AppUpdaterController {
  appVersion: string;
  availableUpdate: Update | null;
  phase: UpdatePhase;
  error: string | null;
  downloadPercent: number;
  downloadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  isStalled: boolean;
  checkForUpdate: (manual?: boolean) => Promise<void>;
  startDownload: () => Promise<void>;
  cancelDownload: () => void;
  retryDownload: () => Promise<void>;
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
  const [speedBytesPerSec, setSpeedBytesPerSec] = useState<number>(0);
  const [isStalled, setIsStalled] = useState<boolean>(false);

  const phaseRef = useRef<UpdatePhase>(phase);
  phaseRef.current = phase;

  const availableUpdateRef = useRef<Update | null>(availableUpdate);
  availableUpdateRef.current = availableUpdate;

  const lastCheckAtRef = useRef<number>(0);
  // Monotonic token to invalidate any cancelled/abandoned in-flight download callbacks
  const downloadSessionRef = useRef<number>(0);
  const lastProgressAtRef = useRef<number>(0);
  const stallTimerRef = useRef<number | null>(null);

  const clearStallWatcher = useCallback(() => {
    if (stallTimerRef.current !== null) {
      window.clearInterval(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    getVersion()
      .then((v) => setAppVersion(v))
      .catch(() => {});
    return () => {
      clearStallWatcher();
      const pending = availableUpdateRef.current;
      if (pending && phaseRef.current !== "installing") {
        void pending.close().catch(() => {});
      }
    };
  }, [clearStallWatcher]);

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
      const prev = availableUpdateRef.current;
      if (update) {
        if (prev && prev.rid !== update.rid) {
          void prev.close().catch(() => {});
        }
        setAvailableUpdate(update);
        setPhase("available");
        if (manual) {
          message.info(`发现新版本 v${update.version}`);
        }
      } else {
        if (prev) {
          void prev.close().catch(() => {});
        }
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
    const target = availableUpdateRef.current;
    if (!target) return;
    await installUpdateObject(target);
  }, [installUpdateObject]);

  const runDownloadForTarget = useCallback(
    async (target: Update) => {
      const sessionId = ++downloadSessionRef.current;
      clearStallWatcher();

      setPhase("downloading");
      setError(null);
      setDownloadPercent(0);
      setDownloadedBytes(0);
      setTotalBytes(0);
      setSpeedBytesPerSec(0);
      setIsStalled(false);

      let total = 0;
      let received = 0;
      let windowBytes = 0;
      let windowStartAt = Date.now();
      lastProgressAtRef.current = Date.now();

      stallTimerRef.current = window.setInterval(() => {
        if (downloadSessionRef.current !== sessionId) return;
        const idleMs = Date.now() - lastProgressAtRef.current;
        if (idleMs >= STALL_NO_PROGRESS_MS) {
          setSpeedBytesPerSec(0);
          setIsStalled(true);
        }
      }, 1500);

      try {
        await target.download((event) => {
          // Ignore any late events from a cancelled or superseded download session
          if (downloadSessionRef.current !== sessionId) return;

          const now = Date.now();
          if (event.event === "Started") {
            total = event.data.contentLength || 0;
            setTotalBytes(total);
            lastProgressAtRef.current = now;
          } else if (event.event === "Progress") {
            received += event.data.chunkLength;
            windowBytes += event.data.chunkLength;
            lastProgressAtRef.current = now;
            setDownloadedBytes(received);
            setIsStalled(false);

            const elapsedMs = now - windowStartAt;
            if (elapsedMs >= 600) {
              setSpeedBytesPerSec(Math.round((windowBytes * 1000) / elapsedMs));
              windowBytes = 0;
              windowStartAt = now;
            }

            if (total > 0) {
              setDownloadPercent(Math.min(99, Math.round((received / total) * 100)));
            }
          } else if (event.event === "Finished") {
            setDownloadPercent(100);
            setIsStalled(false);
          }
        });

        if (downloadSessionRef.current !== sessionId) return;
        clearStallWatcher();
        setSpeedBytesPerSec(0);
        setIsStalled(false);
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
        if (downloadSessionRef.current !== sessionId) return;
        clearStallWatcher();
        setSpeedBytesPerSec(0);
        setIsStalled(false);
        setPhase("available");
        setError(String(err));
        message.error(`下载更新失败：${err}`);
      }
    },
    [clearStallWatcher, installUpdateObject]
  );

  const startDownload = useCallback(async () => {
    const target = availableUpdateRef.current;
    if (!target) return;
    if (phaseRef.current === "downloading" || phaseRef.current === "installing") {
      return;
    }
    await runDownloadForTarget(target);
  }, [runDownloadForTarget]);

  const cancelDownload = useCallback(() => {
    if (phaseRef.current !== "downloading") return;
    downloadSessionRef.current += 1;
    clearStallWatcher();
    setPhase("available");
    setDownloadPercent(0);
    setDownloadedBytes(0);
    setTotalBytes(0);
    setSpeedBytesPerSec(0);
    setIsStalled(false);
    setError(null);
    message.info("已取消下载，开启代理或切换网络后可重新下载");
  }, [clearStallWatcher]);

  const retryDownload = useCallback(async () => {
    if (phaseRef.current === "installing") return;

    // Invalidate current stalled session first so old callbacks are dropped immediately
    const retrySession = ++downloadSessionRef.current;
    clearStallWatcher();
    setPhase("downloading");
    setError(null);
    setDownloadPercent(0);
    setDownloadedBytes(0);
    setTotalBytes(0);
    setSpeedBytesPerSec(0);
    setIsStalled(false);

    const oldTarget = availableUpdateRef.current;
    if (oldTarget) {
      void oldTarget.close().catch(() => {});
    }

    message.info("正在建立新连接重新下载...");

    try {
      // Re-fetch Update handle so newly enabled Clash / system proxy is picked up immediately
      const freshUpdate = await check();
      if (downloadSessionRef.current !== retrySession) return;

      if (!freshUpdate) {
        setAvailableUpdate(null);
        setPhase("up-to-date");
        message.success("当前已是最新版本");
        return;
      }

      setAvailableUpdate(freshUpdate);
      await runDownloadForTarget(freshUpdate);
    } catch (err) {
      if (downloadSessionRef.current !== retrySession) return;
      setPhase(oldTarget ? "available" : "idle");
      setError(String(err));
      message.error(`重新连接更新服务失败：${err}`);
    }
  }, [clearStallWatcher, runDownloadForTarget]);

  const triggerPrimaryAction = useCallback(async () => {
    const target = availableUpdateRef.current;
    if (!target) {
      await checkForUpdate(true);
      return;
    }
    if (phaseRef.current === "ready") {
      await installUpdateObject(target);
      return;
    }
    if (phaseRef.current === "available") {
      await startDownload();
    }
  }, [checkForUpdate, installUpdateObject, startDownload]);

  return {
    appVersion,
    availableUpdate,
    phase,
    error,
    downloadPercent,
    downloadedBytes,
    totalBytes,
    speedBytesPerSec,
    isStalled,
    checkForUpdate,
    startDownload,
    cancelDownload,
    retryDownload,
    installAndRelaunch,
    triggerPrimaryAction,
  };
}
