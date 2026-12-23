# GitLab Issue Assistant

**English** | [简体中文](./README.zh-CN.md)

A lightweight, cross-platform desktop app built with **Tauri v2 + Rust + React + TypeScript + Ant Design** that monitors GitLab issues relevant to you in real time and sends instant alerts via **DingTalk Custom Bot** and **native OS desktop notifications**.

---

## Features

- **Dual-Channel Global Monitoring (Zero Project ID Configuration)**
  - **Channel 1 (Todos)**: Automatically captures any `@mention` or new issue assignment across all GitLab projects you have access to in a single API call.
  - **Channel 2 (My Issues)**: Tracks issues assigned to you or created by you — catching state changes, label updates, assignee changes, and new human comments even when you aren't `@mentioned`.
  - **Smart Noise Reduction**: Filters out GitLab system notes, ignores your own actions, deduplicates comments captured by both channels, and silently builds a baseline on first launch without flooding history.
- **Clean DingTalk Markdown Cards**
  - Clear, action-first headlines ("who did what"), supporting **HMAC-SHA256 Signing (Secret)**, **Custom Keyword**, **IP Whitelist**, and `@mobile` mentions.
  - Automatically replaces broken intranet Markdown images with `[图片]` and suppresses duplicate titles on assignment todos.
- **Do Not Disturb (Quiet Hours)**
  - Supports overnight windows (e.g., `20:00 - 09:00`), weekday selection, and one-click temporary 1-hour DND.
  - Three configurable policies: **Mute all**, **Allow `@mentions` only**, or **Send a single digest after DND ends**.
- **Native Desktop Experience**
  - Runs on **Windows / macOS / Linux** with **Launch at Login**, **System Tray background mode**, and **native OS notifications** (Windows Notification Center, Linux desktop popups, macOS banners).
  - Built-in **Notification Feed** and **My Issues Board** (grouped by project path, hide-closed toggle, card/list layout switch, and live search).

---

## Installation & Setup

### 1. Download Installer
Download the installer for your platform from the [Releases](https://github.com/Crush0924/gitlab-issue-assistant/releases) page:
- **Windows**: `.exe` (NSIS installer, recommended) or `.msi`
- **macOS**: `.dmg` (Apple Silicon `aarch64` or Intel `x86_64`)
- **Linux**: `.deb` / `.AppImage` / `.rpm`

### 2. Quick Configuration
Open the app and navigate to **Settings**:
1. **GitLab Connection**
   - Enter your GitLab URL (supports self-hosted instances and `gitlab.com`; check *Allow self-signed / internal HTTPS certificates* if needed).
   - Create a Personal Access Token in GitLab (**Edit profile → Access tokens**) with only the **`read_api`** scope, paste it in, and click **Test Connection**.
2. **DingTalk Custom Bot**
   - In your DingTalk group: **Group Settings → Bots → Add Bot → Custom (Webhook)**.
   - Choose **Additional Signature (Secret)** (recommended), copy the `SEC...` secret and Webhook URL into Settings, and click **Send Test Message**.
3. **Quiet Hours & Desktop Preferences**
   - Configure DND schedule, launch on startup, tray behavior, and native desktop notifications, then click **Save**.

### 3. Local Config File Paths (Migration)
All settings are stored locally on your machine and are never uploaded anywhere:
- **Windows**: `%APPDATA%\com.assistant.gitlab-issue-notifier\config.json`
- **macOS**: `~/Library/Application Support/com.assistant.gitlab-issue-notifier/config.json`
- **Linux**: `~/.local/share/com.assistant.gitlab-issue-notifier/config.json`

---

## Local Development & Building

### Prerequisites
- Node.js 20+ & pnpm 10+
- Rust 1.91+ (`cargo`)
- On Linux: `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`

### Commands
```bash
# Install frontend dependencies
pnpm install

# Start desktop app in dev mode (with hot reload)
pnpm tauri dev

# Build installer for the current platform
pnpm tauri build
```

Development happens on the `dev` branch. Merging `dev` into `main` automatically bumps the version, creates a new tag, builds installers for Windows / macOS / Linux, and publishes a public GitHub Release via `.github/workflows/release.yml`.
