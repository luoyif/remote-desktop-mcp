# 一条消息开始部署 · Start deployment with one message

任选下面一段，复制给你自己的 Codex 或腾讯 WorkBuddy。你需要有自己的托管账号，或一台专用 Linux 云服务器。有费用的资源、平台登录和 DNS 变更由你确认。在平台的机密设置里填密码，聊天消息里只用变量名。

Copy either prompt into your own Codex or Tencent WorkBuddy. Use your own hosting account or dedicated Linux VPS. The assistant will ask you to authorize paid resources and DNS changes, and to handle any platform login. Enter secret values in your host's secret settings and use only variable names in the conversation.

## Codex

```text
把 https://github.com/luoyif/remote-desktop-mcp 部署成我自己的 Remote Desktop MCP，一站式提供看板、设备安装和 AI 接入。请实际执行可做的步骤，并记录你验证过的结果。

1. 克隆到一个新目录，读 README.md、docs/SETUP.md、Dockerfile 和 compose.yaml，执行 npm ci、npm test。保留其他项目、已有域名、部署和数据。所有云资源都用新项目或新服务。
2. 默认选 Railway，或用我指定的支持长驻容器的托管平台。如果我提供的是一台专用 Linux VPS，就用 Docker Compose + Caddy。克隆与自测先执行，创建付费资源、登录或修改 DNS 前，把需要我确认的一步准确说明。
3. 在同一个 HTTPS 域名提供 /、/health、/mcp、/agent、/install/* 和 /.well-known/*。容器监听 8787，保持单实例常驻并挂载可写持久卷 /app/data。让 PUBLIC_URL 等于实际 HTTPS 源地址。生成两份不同的随机密钥，引导我分别在机密设置中填 ADMIN_PASSWORD 和 AGENT_SECRET，聊天和提交记录里只出现变量名。
4. 部署后执行 npm run check:hub -- https://实际域名，验证 HTTPS、健康检查、OAuth 元数据和无密钥的 WSS 拒绝。再引导我在要连接的 Mac 或 Windows 下载并检查脚本、运行 rdc、用 AGENT_SECRET 上线。确认看板出现我的设备。我需要亲自操作时，把那一步说清楚，收到结果后继续验收。
5. 给我看板地址、以 /mcp 结尾的连接器地址和对应系统的安装步骤。引导我在 AI 客户端通过 ADMIN_PASSWORD 完成 OAuth，再调用 list_devices 和 read_file 读取我提供的演示文件。只读取该文件。分别标记云端、设备、AI 三段哪些已通过，哪些仍缺实际验证。
6. 如果我还要分享说明网站，可以发布轻量页面，内容链接到 GitHub 和 Hub。MCP 和 Agent 使用第 3 步运行容器的 HTTPS 域名。
```

**English**

```text
Deploy https://github.com/luoyif/remote-desktop-mcp as my own one-stop Remote Desktop MCP Hub. Execute the steps you are authorized to perform and report actual verification.

Clone into a fresh directory. Read README.md, docs/SETUP.md, Dockerfile and compose.yaml, then run npm ci and npm test. Use a fresh Railway service (or the persistent container host I choose). If I supply a dedicated Linux VPS, use Docker Compose and Caddy. Use new resources throughout. Ask me before incurring charges, signing in, or changing DNS.

Serve /, /health, /mcp, /agent, /install/* and /.well-known/* under a single HTTPS origin. Run one always-on container on port 8787, mount a writable persistent volume at /app/data, and set PUBLIC_URL to the actual origin. Generate independent ADMIN_PASSWORD and AGENT_SECRET values through the host's secret workflow. Keep secret values out of chat, logs and commits.

Run npm run check:hub -- https://the-new-origin. Show me how to download and inspect the device installer and start rdc on my Mac or Windows machine with AGENT_SECRET. Confirm the machine appears on the dashboard. Give me the dashboard and MCP URLs, explain the OAuth step with ADMIN_PASSWORD, then use list_devices and read_file on the demo file I specify. State what passed across the cloud, agent, and AI client. If I request a separate landing page, keep its links pointed at the deployed Hub and repo.
```

## 腾讯 WorkBuddy · Tencent WorkBuddy

```text
帮我把 https://github.com/luoyif/remote-desktop-mcp 部署到一个全新的腾讯云 CloudBase Run 容器型云托管服务。云端一个网站提供看板、Agent 安装和远程 MCP。

1. 新建本地目录克隆公开仓库，阅读 docs/SETUP.md 和 Dockerfile，先执行 npm ci 和 npm test。保留所有现有云环境、线上服务、域名和数据。
2. 查阅 WorkBuddy 的 CloudBase 配置指南 https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/ide-setup/workbuddy。用我授权的平台连接或 CLI，按 https://docs.cloudbase.net/run/quick-start/introduce 使用 Git 仓库或 Dockerfile 部署。需要我登录、授权、购买或修改 DNS 时，先准确说明并等待我操作。
3. 使用公网 HTTPS，容器端口 8787。只留一个活跃版本和一个常驻实例。开通可写的 CFS 持久卷并挂载到 /app/data。拿到域名后把 PUBLIC_URL 设为该 HTTPS 源地址，单独通过机密设置填两个随机值 ADMIN_PASSWORD 和 AGENT_SECRET。先检查当前账号能否满足这些条件。若不满足，用我明确授权的独立 VPS + Docker Compose，或者把缺项告诉我。
4. 执行 npm run check:hub -- https://实际域名，确认 HTTPS、/health、/mcp OAuth 元数据及 /agent 的 WSS Upgrade 与鉴权。给我新的看板和 MCP 地址。指导我按对应系统下载并检查脚本、运行 rdc 并用 AGENT_SECRET 上线，确认看板识别真实设备。
5. 指导我在 AI 客户端添加 /mcp 并用 ADMIN_PASSWORD 授权，先调用 list_devices，再读我指定的演示文件做验证。输出云端、设备、AI 每一段的实测状态。静态网站如需另外分享，给它添加指向真实 Hub 和 GitHub 的链接。
```

**English**

```text
Deploy https://github.com/luoyif/remote-desktop-mcp to a new Tencent CloudBase Run container service. Clone in a fresh folder, read docs/SETUP.md and Dockerfile, and run npm ci and npm test. Keep existing environments, domains, services and data intact.

Follow https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/ide-setup/workbuddy and https://docs.cloudbase.net/run/quick-start/introduce. Use the container deployment, public HTTPS and port 8787. Keep one active revision with one always-on instance and mount writable CFS at /app/data. Set PUBLIC_URL to the actual HTTPS origin, and set independent ADMIN_PASSWORD and AGENT_SECRET values through the platform's secret settings. Ask me before login, charges or DNS changes. If this account can't satisfy those requirements, use a dedicated Compose VPS only if I authorize one.

Run npm run check:hub -- https://the-new-origin. Give me the dashboard and MCP URLs. Walk me through installing rdc and connecting a real Mac or Windows device with AGENT_SECRET. Then help me approve the MCP client with ADMIN_PASSWORD, call list_devices, and read only the demo file I specify. Report which steps you verified on the cloud, device and AI client.
```
