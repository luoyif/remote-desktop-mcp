# Remote Desktop MCP

用一个自托管的 MCP 地址连接自己的 Mac 和 Windows。AI 客户端通过云端 Hub 列出设备、读取文件，以及在你主动启用完整权限后编辑文件或运行终端工具。本机 Agent 主动向 Hub 发起 WSS 连接，家里或办公室的电脑无需公网 IP 或端口转发。

Connect your own Macs and Windows PCs through one self-hosted MCP URL. An AI client can list machines and read files through the Hub. File edits and terminal tools require explicit opt-in on each device. Agents connect outbound over WSS, so home and office devices need no public IP or port forwarding.

```text
AI client  ── HTTPS + OAuth ──>  Cloud Hub  <── outbound WSS ──  Mac / Windows Agent
                               /    Dashboard                          ↕ stdio
                               /mcp MCP endpoint                Desktop Commander
```

## 实际界面 · Screenshots

![管理看板显示一台 Mac 在线和真实工具调用 / Dashboard with a Mac online and tool calls](docs/screenshots/dashboard.png)

看板可查看在线设备与调用记录、复制 MCP 地址、下载安装脚本和断开指定设备。截图来自本地隔离演示中的真实 Mac Agent 与 Desktop Commander，主机名已遮盖。

The dashboard lists devices and calls, copies the MCP URL, provides installer downloads, and can disconnect a device. Captured from an isolated local run with a real Mac agent and Desktop Commander. The hostname is masked.

[查看 OAuth 授权截图 / View the OAuth consent screen](docs/screenshots/oauth-consent.png) · [查看已读取演示文件的截图 / View the test file read](docs/screenshots/read-result.png)

## 快速上手 · Quick start

| 位置 / Where | 要做什么 / What to do |
| --- | --- |
| **云端 / Cloud** | 部署一个 Hub，设置公网 HTTPS 域名、持久化目录和两份独立密钥。 Deploy one Hub with public HTTPS, persistent storage, and two independent secrets. |
| **本机 / Device** | 打开 Hub 看板下载 macOS 或 Windows 安装脚本。运行 `rdc`，输入该 Hub 的设备密钥并命名。 Download the macOS or Windows installer from the Hub. Start `rdc`, enter the agent key, and name the device. |
| **AI 客户端 / AI client** | 添加 `https://<your-hub>/mcp`，用管理员密码完成浏览器授权。先调用 `list_devices`，再读取一个演示文件。 Add `https://<your-hub>/mcp` and approve OAuth in the browser with the admin password. Call `list_devices`, then read a demo file. |

- [逐步部署指南 / Step-by-step setup](docs/SETUP.md)
- [复制给 Codex 或 WorkBuddy 的部署提示词 / Copy a deployment prompt for Codex or WorkBuddy](docs/DEPLOY-PROMPTS.md)
- [架构与已验证范围 / Architecture and verification](docs/ARCHITECTURE.md)

云端可选 **Docker Compose + Caddy**，也可用支持 HTTPS、WebSocket 和持久卷的容器托管。一套服务同时提供看板、Agent 安装脚本与 MCP 入口。托管费用由所选服务决定。

Use **Docker Compose + Caddy** or a managed container service that supports HTTPS, WebSocket upgrades, and a persistent writable volume. The same Hub serves the dashboard, installers, and MCP endpoint. Hosting charges depend on the provider.

## 本地自测 · Local smoke test

需要 Node.js 24 LTS。Node.js 20 是代码声明的最低版本。<br>
Use Node.js 24 LTS. The declared minimum is Node.js 20.

```bash
npm ci
npm test
```

本项目面向单人自托管。授权的 AI 客户端会收到所调用工具返回的文件内容。默认只提供文件读取工具，读取范围由本机 Desktop Commander 配置和操作系统权限决定。仅连接你有权限管理的设备。

This is a single-admin setup. Authorized AI clients receive tool results, including file contents. The default profile exposes file-reading tools, subject to Desktop Commander settings and OS permissions. Connect only devices you are authorized to manage.
