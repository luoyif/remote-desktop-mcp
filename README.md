# Remote Desktop MCP

<a name="deployment-prompts"></a>

## 一句话部署 · One-prompt deployment

用一个 MCP 地址连接自己的 Mac 或 Windows。选一个平台，把下面的提示词整段复制进去，让 AI 助手拉取仓库、部署云端 Hub 并交付看板和 MCP 地址。最后在自己的电脑上运行安装脚本。

Connect your own Mac or Windows PC through a single MCP URL. Copy one prompt into your preferred assistant to clone the repo, deploy the cloud Hub, and get the dashboard and MCP URLs. Then run the installer on your device.

### Codex（AI 执行 + 内置 ChatGPT Sites 云托管）

把下面这段发给 Codex。ChatGPT Sites 支持网页托管、WebSocket 和站点 MCP。本项目的 Hub 还需要运行 Node.js 服务并持久化 OAuth 数据，直接托管在 Sites 上需要单独验证。 [ChatGPT Sites 托管能力](https://learn.chatgpt.com/docs/sites#understand-limits-and-unsupported-uses) · [Sites 托管 MCP](https://help.openai.com/en/articles/20001547-hosting-a-plugin-with-chatgpt-sites)

```text
请用 Codex 和你内置的 ChatGPT Sites 云托管，部署 https://github.com/luoyif/remote-desktop-mcp。
先克隆并按 README 自测，再用 Sites 预览验证 Hub 的公网 HTTPS、带鉴权的 /agent WebSocket 长连接、/mcp OAuth 与重启后的授权数据。验证通过后发布。
如果原版 Hub 需要单独的容器，经我确认后用 Railway 或我指定的容器平台跑 Hub，同时用 Sites 托管项目入口页并链接到真实 Hub。
只用新资源，涉及登录、费用或 DNS 时先问我，密钥进平台机密设置。
最后给我入口页、看板和 /mcp 地址，带我在 Mac 或 Windows 上运行 rdc，并用 list_devices 和 read_file 读取我指定的演示文件完成验收。
```

**English · Codex + built-in ChatGPT Sites hosting**

```text
Use Codex and its built-in ChatGPT Sites hosting to deploy https://github.com/luoyif/remote-desktop-mcp.
Clone it and follow the README checks. In a Sites preview, verify public HTTPS, authenticated persistent /agent WebSockets, /mcp OAuth, and authorization data across restarts. Publish on Sites if those checks pass.
If the Hub needs a separate container, ask me to approve Railway or another container host and use Sites to host the landing page linked to the real Hub.
Use fresh resources, ask before sign-in, charges, or DNS changes, and keep credentials in platform secrets.
Give me the landing page, dashboard, and /mcp URLs. Walk me through starting rdc and testing list_devices and read_file on a demo file I provide.
```

### 腾讯 WorkBuddy（AI 执行 + 内置 CloudBase 连接器调用腾讯云托管）

在 WorkBuddy 中启用 CloudBase 连接器后，发送下面这段。腾讯云 CloudBase Run 运行整个 Hub，同一个 HTTPS 地址提供看板、安装脚本、MCP 和设备 WebSocket。 [WorkBuddy 内置连接器](https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/ide-setup/workbuddy) · [CloudBase 云托管](https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/plugins/cloudrun)

```text
请用腾讯 WorkBuddy 内置的 CloudBase 连接器，把 https://github.com/luoyif/remote-desktop-mcp 部署到一个新的腾讯云 CloudBase Run 容器服务。
先克隆并按 README 自测，再用仓库 Dockerfile 启用公网 HTTPS 和 8787 端口，固定一个常驻实例和一个活跃版本，挂载可写 CFS 到 /app/data，并把 PUBLIC_URL 设为最终 HTTPS 地址。
通过平台机密设置分别配置 ADMIN_PASSWORD 和 AGENT_SECRET。如果账号无法提供可写持久卷或长连接，说明缺项，并让我选择其他容器平台。涉及登录、费用或 DNS 时先问我。
最后验证 /health、/mcp OAuth 和 /agent WebSocket，给我看板及 /mcp 地址，带我运行 rdc，再用 list_devices 和 read_file 读取我指定的演示文件。
```

**English · WorkBuddy + integrated Tencent CloudBase hosting**

```text
Use WorkBuddy's built-in CloudBase connector to deploy https://github.com/luoyif/remote-desktop-mcp to a new Tencent CloudBase Run container service.
Clone it and run the README checks. Deploy from the Dockerfile with public HTTPS and port 8787, one always-on instance and one active revision, and writable CFS at /app/data.
Set PUBLIC_URL to the final HTTPS origin and put independent ADMIN_PASSWORD and AGENT_SECRET values in platform secrets. If the account lacks writable storage or WebSocket support, explain what is missing and ask me to choose another host. Ask before login, charges, or DNS changes.
Verify /health, /mcp OAuth and /agent WebSocket, give me the dashboard and /mcp URLs, and walk me through rdc, list_devices and read_file on a demo file I provide.
```

## 项目与实拍 · What it does

用一个自托管的 MCP 地址连接自己的 Mac 和 Windows。AI 客户端可通过云端 Hub 列出设备并读取文件。启用完整权限后，还可使用编辑文件和终端工具。本机 Agent 主动发起 WSS 连接，家里或办公室的电脑无需公网 IP 或端口转发。

Connect your own Macs and Windows PCs through one self-hosted MCP URL. AI clients can list devices and read files. File edits and terminal tools require explicit opt-in on each device. Agents initiate outbound WSS connections, so local devices need no public IP or port forwarding.

```text
AI client  ── HTTPS + OAuth ──>  Cloud Hub  <── outbound WSS ──  Mac / Windows Agent
                               /    Dashboard                          ↕ stdio
                               /mcp MCP endpoint                Desktop Commander
```

![真实看板显示 Mac 在线与文件调用记录 / Live dashboard showing a connected Mac and file calls](docs/screenshots/dashboard.png)

隔离演示中的真实 Mac Agent 已上线。下方分别是 OAuth 授权页与读取测试文件的返回结果。<br>
An actual Mac agent was connected in an isolated demo. The screenshots below show OAuth consent and the response from reading a test file.

<p>
  <img src="docs/screenshots/oauth-consent.png" width="390" alt="OAuth 浏览器授权页 / Browser OAuth consent">
  <img src="docs/screenshots/read-result.png" width="390" alt="通过 MCP 从真实 Mac 读取演示文件 / MCP read from a real Mac">
</p>

<a name="step-by-step"></a>

## 1. 云端部署 · Deploy the Hub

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

从 GitHub 导入本仓库，选择使用根目录 `Dockerfile` 构建，容器监听 `0.0.0.0:8787`。将实例数固定为 1，关闭休眠，挂载持久卷到 `/app/data`。如平台为卷设置了权限，确保容器的用户可写。生成平台域名或绑定自有域名，再设置 `PUBLIC_URL` 为最终 HTTPS 源地址（如 `https://rdc.example.com`）。将 `ADMIN_PASSWORD` 和 `AGENT_SECRET` 分别生成并填到平台的机密设置。健康检查路径为 `/health`。

Import this repository from GitHub and build from the root `Dockerfile`. The container listens on `0.0.0.0:8787`. Set the instance count to exactly one, disable sleep, and mount a writable persistent volume at `/app/data`. Set `PUBLIC_URL` to the final HTTPS origin after generating a service domain or attaching your own. Generate `ADMIN_PASSWORD` and `AGENT_SECRET` separately and enter them in the provider's secrets settings. Use `/health` for the health check.

- **Railway（容器备选 / Container fallback）**：从 GitHub 创建服务，设置公网域名、端口与卷。Railway 文档说明卷默认以 root 权限挂载。使用原版镜像时，按该平台文档设置 `RAILWAY_RUN_UID=0`，或使用能给容器用户写权限的部署方案。 / Create a GitHub-based service, add a public domain, and configure the port and volume. Railway documents root-mounted volumes. With this image, use its documented `RAILWAY_RUN_UID=0` setting or a setup that grants the container user write access. [HTTPS 与 WebSocket / HTTPS and WebSocket](https://docs.railway.com/networking/public-networking/specs-and-limits) · [持久卷 / Volumes](https://docs.railway.com/volumes)
- **WorkBuddy → 腾讯云 CloudBase Run**：使用容器型云托管，公网访问，持久卷用 CFS，最小和最大实例数都设为 1，并保持 1 个活跃版本。先确认当前环境支持 CFS 和卷写权限。 / Choose container-based CloudBase Run with public access, CFS, minimum and maximum instance counts both set to one, and one active revision. Verify CFS availability and writable permissions for your environment. [WorkBuddy 配置 / WorkBuddy setup](https://docs.cloudbase.net/ai/cloudbase-ai-toolkit/ide-setup/workbuddy) · [WebSocket](https://docs.cloudbase.net/run/develop/access/websocket) · [CFS](https://docs.cloudbase.net/run/deploy/configuring/storage/cfs)

### 云端检查 · Check the Hub

在一台装了 Node.js、克隆了仓库的电脑上运行。它会验证健康检查、OAuth 元数据、WSS 入口拒绝无凭据请求。后面还须用真实 Agent 完成一次带凭据的连接。

Run from a machine with Node.js and a checkout. This checks health, OAuth discovery, and WSS rejection without credentials. Complete the following steps with a real authenticated agent.

```bash
npm ci
npm run check:hub -- https://rdc.example.com
```

## 2. 本机安装 · Install on your device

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

## 3. AI 接入 · Connect an MCP client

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

<a name="architecture-and-verification"></a>

## 架构与验证 · Architecture and verification

- **云端 Hub / Cloud Hub**：`/` 提供看板，`/mcp` 提供 OAuth 与 Streamable HTTP 接入，`/agent` 接收设备 WSS。看板需登录才显示设备与调用记录。 / The Hub serves the signed-in dashboard at `/`, Streamable HTTP and OAuth at `/mcp`, and agent WebSocket connections at `/agent`.
- **本机 Agent / Local agent**：通过 stdio 调用 Desktop Commander。多台设备上线时，用 `device` 参数指定目标。 / The agent calls Desktop Commander over stdio. Use the `device` argument when several devices are online.
- **状态与权限 / State and permissions**：OAuth 客户端、令牌、工具清单缓存和统计保存在持久卷，活跃连接与会话在内存中。看板只记录统计与调用元数据。工具结果返回授权的 MCP 客户端。 / OAuth clients, tokens, cached tools, and statistics are stored on the persistent volume. Active connections and sessions live in memory. The dashboard stores call metadata and counts, and tool results go to the authorized MCP client.
- **已验证 / Verified**：macOS 真机通过安装、OAuth、设备上线、读取演示文件和看板断开。自动化覆盖 OAuth PKCE、MCP 会话、多设备路由、重连和安装脚本响应。 / A real Mac completed setup, OAuth, registration, file retrieval, and disconnection. Automated tests cover OAuth PKCE, MCP sessions, multi-device routing, reconnects, and installer responses.
- **部署后验证 / Verify after deployment**：用你的托管账号、真实 Windows 设备和 AI 客户端完成各自的接入检查。 / Complete the remaining end-to-end checks on your hosting account, actual Windows device, and AI client.

公开版强制 OAuth S256 PKCE，校验回调和资源并轮转刷新令牌。它也验证 MCP 会话，修正了安装器转发参数和同名设备重连时的调用处理。

The public version requires OAuth S256 PKCE, validates callbacks and resources, rotates refresh tokens, validates MCP sessions, fixes installer argument forwarding, and resolves in-flight calls when a device reconnects under the same name.

本地自测使用 Node.js 24 LTS。 / Use Node.js 24 LTS for local tests.

```bash
npm ci
npm test
```
