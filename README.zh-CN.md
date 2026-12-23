# GitLab Issue 助手

[English](./README.md) | **简体中文**

一款基于 **Tauri v2 + Rust + React + TypeScript + Ant Design** 开发的跨平台桌面端小工具，用于实时监听 GitLab 中与你相关的 Issue 变动，并通过 **钉钉自定义机器人** 与 **系统原生桌面通知** 及时提醒你。

---

## 核心特性

- **双通道全站监听（无需配置项目 ID）**
  - **通道一（Todos）**：全站任意项目中只要有人 `@你` 或将 Issue 指派给你，一次请求精准捕获。
  - **通道二（我的 Issue）**：监听「指派给我」和「我创建的」Issue，即使未 `@你`，状态变更、标签变更、指派人变更及新评论也能及时感知。
  - **智能降噪**：自动过滤系统日志、忽略自己触发的操作、同一评论双通道合并去重、首次启动静默建基线不刷屏。
- **清爽的钉钉 Markdown 通知卡片**
  - 第一行直接呈现「谁干了什么」，支持加签（HMAC-SHA256）、自定义关键词、IP 白名单及 `@指定手机号`。
  - 自动清洗内网无法加载的图片占位，自动去重重复标题。
- **免打扰时段（Do Not Disturb）**
  - 支持跨午夜时段（如 `20:00 - 09:00`）、按星期生效、快捷临时免打扰 1 小时。
  - 支持三种策略：**全部静默** / **仅 `@我` 放行** / **免打扰结束后汇总补发一条**。
- **桌面端轻量常驻**
  - 支持 Windows / macOS / Linux，支持**开机自启**、**系统托盘后台常驻**以及**系统原生通知**（Windows 通知中心 / Linux 桌面弹窗 / macOS 横幅）。
  - 内置 **通知看板** 与 **我的 Issue 看板**（按项目路径分组筛选、隐藏已关闭、支持卡片/列表切换）。

---

## 安装与使用

### 1. 下载安装包
前往本仓库 [Releases](https://github.com/Crush0924/gitlab-issue-assistant/releases) 页面下载对应平台的安装包：
- **Windows**：`.exe`（NSIS 安装包，推荐）或 `.msi`
- **macOS**：`.dmg`（区分 Apple Silicon `aarch64` 与 Intel `x86_64`）
- **Linux**：`.deb` / `.AppImage` / `.rpm`

### 2. 快速配置
打开软件进入 **「系统设置」**：
1. **GitLab 连接配置**
   - 填写 GitLab 地址（支持自建 GitLab 与 `gitlab.com`；自建内网 HTTPS 证书可勾选「允许自签名 / 内网 HTTPS 证书」）。
   - 在 GitLab 个人设置 → `Access tokens` 新建令牌，权限仅勾选 **`read_api`** 即可，粘贴后点「测试连接」。
2. **钉钉自定义机器人**
   - 在钉钉群 → 群设置 → 机器人 → 添加 **自定义（Webhook）** 机器人。
   - 安全设置推荐选择 **加签**，将 `SEC` 开头密钥与 Webhook URL 填入设置并点击「发送测试消息」验证。
3. **免打扰与开机自启**
   - 按需开启免打扰时段、开机自启、托盘常驻与系统原生桌面通知，点击底部 **「保存配置并生效」** 即可。

### 3. 本地配置文件路径（多机迁移）
所有配置均仅保存在本机，不会上传到任何第三方服务器：
- **Windows**：`%APPDATA%\com.assistant.gitlab-issue-notifier\config.json`
- **macOS**：`~/Library/Application Support/com.assistant.gitlab-issue-notifier/config.json`
- **Linux**：`~/.local/share/com.assistant.gitlab-issue-notifier/config.json`

---

## 本地开发与构建

### 环境要求
- Node.js 20+ & pnpm 10+
- Rust 1.91+（`cargo`）
- Linux 构建额外需要：`libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf`

### 常用命令
```bash
# 安装前端依赖
pnpm install

# 启动桌面端开发模式（热重载）
pnpm tauri dev

# 构建当前平台安装包
pnpm tauri build
```

日常开发在 `dev` 分支进行；将 `dev` 合并到 `main` 后会自动触发 GitHub Actions（`.github/workflows/release.yml`）递增版本号、打 tag 并公开发布 Windows / macOS / Linux 三端安装包。
