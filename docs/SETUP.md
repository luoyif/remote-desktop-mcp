# 部署与使用 · Deploy and use

[返回 / Home](../README.md) · [部署提示词 / Deployment prompts](DEPLOY-PROMPTS.md)

## 1. 云端：任选一种部署方式 · Cloud: choose a host

### A. 独立 Linux 云服务器 · Dedicated Linux VPS

1. 在服务器装好 Docker Engine 和 Docker Compose 插件。把一个新域名（如 `rdc.example.com`）的 DNS 记录指向服务器，开放入站 TCP 80 和 443。公网上只暴露 Caddy 的端口。<br>
   Install Docker Engine and the Compose plugin. Point a fresh hostname such as `rdc.example.com` at the server and allow inbound TCP 80 and 443. Only Caddy's ports are published.
2. 克隆此仓库。以下命令会生成两份独立随机密钥，先把变量中的域名换成自己的。在私密终端或密码管理器中保存密钥。<br>
   Clone this repo. Replace the example hostname below. The commands generate separate random secrets. Save them from a private terminal to your password manager.

   ```bash
   git clone https://github.com/luoyif/remote-desktop-mcp.git
   cd remote-desktop-mcp
   umask 077
   rdc_domain=rdc.example.com
   printf 'HUB_DOMAIN=%s\nADMIN_PASSWORD=%s\nAGENT_SECRET=%s\n' \
     "$rdc_domain" "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
   docker compose config --quiet
   docker compose up --build -d
   docker compose ps
   curl -f "https://$rdc_domain/health"
   ```

3. 打开 `https://<你的域名>/`，用 `ADMIN_PASSWORD` 登录。首次签发 TLS 证书可能需要等待 DNS 生效。<br>
   Open `https://<your-domain>/` and sign in with `ADMIN_PASSWORD`. Initial TLS issuance may need time for DNS to resolve.

已经通过反向代理提供服务的 VPS，可以单独跑一个 Hub 容器，将其 HTTP 端口绑定到本机地址，再为新子域名配置 HTTPS 和 WebSocket 转发。<br>
If a VPS already has a reverse proxy, run the Hub container with its HTTP port bound to loopback and add HTTPS and WebSocket routing for a new subdomain.

### B. 托管容器 · Managed container

从 GitHub 导入本仓库，选择使用根目录 `Dockerfile` 构建，容器监听 `0.0.0.0:8787`。保留一个常驻实例，关闭休眠，挂载持久卷到 `/app/data`。如平台为卷设置了权限，确保容器的用户可写。生成平台域名或绑定自有域名，再设置 `PUBLIC_URL` 为最终 HTTPS 源地址（如 `https://rdc.example.com`）。将 `ADMIN_PASSWORD` 和 `AGENT_SECRET` 分别生成并填到平台的机密设置。健康检查路径为 `/health`。

Import this repository from GitHub and build from the root `Dockerfile`. The container listens on `0.0.0.0:8787`. Keep one instance always on and mount a writable persistent volume at `/app/data`. Set `PUBLIC_URL` to the final HTTPS origin after generating a service domain or attaching your own. Generate `ADMIN_PASSWORD` and `AGENT_SECRET` separately and enter them in the provider's secrets settings. Use `/health` for the health check.

- **Codex → Railway**：从 GitHub 创建服务，设置公网域名、端口与卷。Railway 文档说明卷默认以 root 权限挂载。使用原版镜像时，按该平台文档设置 `RAILWAY_RUN_UID=0`，或使用能给容器用户写权限的部署方案。 / Create a GitHub-based service, add a public domain, and configure the port and volume. Railway documents root-mounted volumes. With this image, use its documented `RAILWAY_RUN_UID=0` setting or a setup that grants the container user write access. [HTTPS 与 WebSocket / HTTPS and WebSocket](https://docs.railway.com/networking/public-networking/specs-and-limits) · [持久卷 / Volumes](https://docs.railway.com/volumes)
- **WorkBuddy → 腾讯云 CloudBase Run**：使用容器型云托管，公网访问，持久卷用 CFS，应用配置为 1 个常驻实例、1 个活跃版本。先确认当前环境支持 CFS 和卷写权限。 / Choose container-based CloudBase Run with public access, CFS, one always-on instance, and one active revision. Verify CFS availability and writable permissions for your environment. [WorkBuddy 配置 / WorkBuddy setup](https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/ide-setup/workbuddy) · [WebSocket](https://docs.cloudbase.net/run/develop/access/websocket) · [CFS](https://docs.cloudbase.net/run/deploy/configuring/storage/cfs)

[ChatGPT Sites](https://openai.com/academy/chatgpt-sites/) 可以托管公开介绍页。如果把网站与 Hub 分开，MCP 和 Agent 都填写 Hub 的域名。

[ChatGPT Sites](https://openai.com/academy/chatgpt-sites/) can host a separate landing page. In that setup, use the Hub origin for both the MCP client and the agent.

### 云端检查 · Check the Hub

在一台装了 Node.js、克隆了仓库的电脑上运行。它会验证健康检查、OAuth 元数据、WSS 入口拒绝无凭据请求。后面还须用真实 Agent 完成一次带凭据的连接。

Run from a machine with Node.js and a checkout. This checks health, OAuth discovery, and WSS rejection without credentials. Complete the following steps with a real authenticated agent.

```bash
npm ci
npm run check:hub -- https://rdc.example.com
```

## 2. 本地端：安装并连接 · Device: install and connect

在要连接的 Mac 或 Windows 安装 Node.js 24。用浏览器打开 Hub 根地址并登录，从「连接设备与 MCP」下载对应脚本。脚本仅需普通用户权限。先阅读下载的脚本，再运行。

Install Node.js 24 on the Mac or Windows PC you want to connect. Sign in to the Hub dashboard and download the installer under the device and MCP section. The installer runs as your regular user. Review the downloaded script before running it.

**macOS**

```bash
curl -fsS https://rdc.example.com/install/macos.sh -o install-rdc.sh
bash install-rdc.sh
~/.local/bin/rdc
```

如需直接运行 `rdc`，自行把 `$HOME/.local/bin` 加入 PATH。 / Add `$HOME/.local/bin` to your PATH to run `rdc` by name.

**Windows PowerShell**

```powershell
Invoke-WebRequest https://rdc.example.com/install/windows.ps1 -OutFile install-rdc.ps1
Unblock-File .\install-rdc.ps1
.\install-rdc.ps1
rdc
```

若你的组织限制 PowerShell 脚本，保留现有策略，在仓库目录用 `npm.cmd ci` 后运行 `npm.cmd run agent`。从源码启动同样会在第一次连接时提示配置。 / If your organization restricts PowerShell scripts, keep its policy and use `npm.cmd ci` followed by `npm.cmd run agent` from the repo. A first run from source also prompts for configuration.

1. 确认 Hub 地址为 `wss://rdc.example.com/agent`。输入独立的设备名称，再输入 `AGENT_SECRET`。 / Confirm the WSS URL, choose a unique device name, and enter `AGENT_SECRET`.
2. 看到「已上线」后回到看板确认设备名。保持终端运行。按 `Ctrl+C` 或在看板断开设备可停止连接。 / Confirm the device in the dashboard and leave the terminal running. Press `Ctrl+C` or disconnect it from the dashboard to stop the connection.
3. 改地址或密钥可运行 `rdc config`（源码版为 `npm run agent -- config`）。独立测试可把 `RDC_CONFIG_DIR` 指向一个新目录，避免复用现有配置。 / Run `rdc config` (from source, `npm run agent -- config`) to edit the URL or key. Set `RDC_CONFIG_DIR` to a fresh directory for a separate test configuration.

**设备权限 / Device permissions**<br>
默认 `RDC_TOOL_PROFILE=read-only`。连接 AI 前，建议在设备的 Desktop Commander 配置中把 `allowedDirectories` 设为一个专用测试目录，并用普通系统账号运行。上游的文件目录限制不覆盖终端命令。如需写文件或用终端，确认客户端权限后，在该设备启动前把 `RDC_TOOL_PROFILE` 设为 `full`。<br>
The default is `RDC_TOOL_PROFILE=read-only`. Before connecting an AI client, set Desktop Commander's `allowedDirectories` to a dedicated test folder and run under a regular OS account. The upstream directory setting applies to file tools and does not restrict terminal commands. When you want writes or terminal access, set `RDC_TOOL_PROFILE=full` on that device before starting it. [Desktop Commander 配置 / Desktop Commander configuration](https://github.com/wonderwhy-er/DesktopCommanderMCP#configuration)

## 3. AI 客户端：添加 MCP · AI client: connect to MCP

1. 在支持远程 Streamable HTTP 和 OAuth 动态客户端注册的客户端内，创建自定义 MCP，并填入 `https://rdc.example.com/mcp`。在 ChatGPT 中，菜单和权限取决于账号与工作区设置。 / Add a custom MCP in a client supporting remote Streamable HTTP and OAuth dynamic client registration. Enter `https://rdc.example.com/mcp`. ChatGPT's menus and availability depend on your plan and workspace. [ChatGPT 接入说明 / ChatGPT connection guide](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
2. 浏览器跳到 Hub 的 OAuth 授权页。核对 Hub 域名、客户端和回调地址，用 `ADMIN_PASSWORD` 完成授权。 / On the Hub's OAuth page, confirm the Hub hostname, client, and callback. Approve with `ADMIN_PASSWORD`.
3. 在设备的测试目录准备一个已知内容的 `hello.txt`。先调用 `list_devices`，然后请客户端用 `read_file` 读取该测试文件的绝对路径。多台设备在线时带上参数 `device`。 / Put a `hello.txt` with known text in the device's test folder. Call `list_devices`, then use `read_file` on its absolute path. Include the `device` argument when more than one machine is online.

> 请调用 `list_devices` 找到 `demo-mac`，再用 `read_file` 读取我指定的测试文件。只读取并返回第一行，后续操作等我确认。<br>
> Call `list_devices` to find `demo-mac`, then use `read_file` on the test file I specify. Read and return its first line, then wait.

## 常见故障 · Troubleshooting

| 表现 / Symptom | 检查 / Check |
| --- | --- |
| 看板打不开 / Dashboard unreachable | 确认 DNS、TLS、反代或托管端口，以及 `/health`。 Check DNS, TLS, proxy or platform port, and `/health`. |
| Agent 收到 401 / Agent receives 401 | 确认 URL 指向 `/agent` 和设备密钥 `AGENT_SECRET`。 Confirm the `/agent` path and device key. |
| `/mcp` 返回 401 | 无 OAuth 令牌时属于预期结果。若客户端已授权，检查 OAuth 元数据中的域名并重新连接。 Expected without a token. If the client was authorized, check the discovery origin and reconnect. |
| AI 只看到 `list_devices` | 先让设备上线，再让 AI 客户端刷新或重新连接以获取工具清单。 Start the agent, then refresh tools or reconnect the AI client. |
| 重启后 OAuth 授权丢失 / OAuth lost after restart | 检查持久卷是否挂载且可写。看板会话和 MCP 会话在重启后需重建。 Check the persistent volume and permissions. Dashboard and MCP sessions are recreated after restart. |

更新 VPS 版本时，先备份持久卷，再更新仓库和重新运行 `docker compose up --build -d`。保留数据卷可维持同域名下的 OAuth 客户端和令牌。如需全量撤销 OAuth，停止 Hub，备份并移出持久卷中的 `oauth-store.json`，再启动服务并重新授权可信客户端。

For VPS updates, back up the persistent volume, pull the desired source revision, and run `docker compose up --build -d`. Keep the volume to preserve OAuth clients and tokens on the same origin. To revoke all OAuth grants, stop the Hub, back up and move `oauth-store.json` out of the volume, then start the Hub and reconnect trusted clients.
