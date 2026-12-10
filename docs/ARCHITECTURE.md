# 架构与验证 · Architecture and verification

## 部署拓扑 · Topology

- **公网 Hub / Public Hub** serves the dashboard at `/`, MCP Streamable HTTP at `/mcp`, and WebSocket agents at `/agent`. Both use the same public HTTPS origin. Behind a proxy, HTTP is internal and the proxy handles TLS and WSS upgrades.
- **本地 Agent / Local agent** starts Desktop Commander over stdio, announces its available tools, and forwards calls to the requested device. Agents initiate all network connections. With multiple online devices, explicitly send the `device` argument.
- **权限 / Authorization** uses separate credentials. The MCP client registers a callback and receives scoped OAuth access and refresh tokens after admin approval and S256 PKCE. A device authenticates with the agent key and registers its own device name. The dashboard uses an admin login cookie.
- **状态 / State** stores OAuth registrations, tokens, tool descriptions, and dashboard statistics in `DATA_DIR`. It keeps active sockets, in-flight calls, authorization codes, and sessions in memory. Run a single Hub instance. Restarting the Hub disconnects sockets, and agents reconnect. MCP and dashboard sessions are re-established as needed.
- **可见范围 / Visibility** exposes a minimal public health response. The dashboard requires authentication to display device names and tool-call metadata. The Hub relays tool results to the authorized MCP client. It persists counts, labels and estimated payload size, excluding raw tool arguments and results from dashboard history.

## 公开版修复 · Public release changes

| 范围 / Area | 行为 / Behavior |
| --- | --- |
| OAuth | 强制 S256 PKCE，校验回调和资源，刷新令牌轮转，登录和授权共用失败限速。 Require S256 PKCE, validate callbacks and resources, rotate refresh tokens, and rate-limit failed password checks across login and consent. |
| MCP | 返回协商后的协议版本，验证已提供的会话，支持关闭会话。 Negotiate the MCP version, validate supplied sessions, and support session deletion. |
| Agent | 修正安装器的参数转发和 Desktop Commander 入口。断线或同名设备重连后，及时完成旧连接上的等待调用。 Repair installer argument forwarding and Desktop Commander executable selection. Resolve in-flight calls if a device or its previous socket disconnects. |
| 本机权限 / Local access | 默认只公布文件读取工具，完整权限按设备显式启用。 Read-only file tools are the default, with explicit per-device opt-in for full access. |
| 公开发布 / Public release | 使用新仓库和示例域名，补齐容器配置、安装流程、截图和验收命令。 Includes independent container config, setup, screenshots, and verification commands with example domains. |

## 验证范围 · Verification

- `npm test` 覆盖 OAuth 注册与 PKCE、会话、看板、WS 多设备路由、安装脚本响应和同名设备重连。多设备路由使用模拟 stdio 工具。 / Automated tests cover OAuth registration and PKCE, sessions, dashboard, multi-device WS routing, installer responses, and replacement connections. The multi-device test uses mock stdio tools.
- 仓库截图来自一次隔离的 macOS 实测。真实 Agent 通过环回地址连接 Hub，用真正的 Desktop Commander 读取一个新建演示文件。 / Screenshots show an isolated macOS run over loopback. A real agent and Desktop Commander read a newly created demo file.
- 托管平台具体流程和 AI 客户端工作区接入以部署后的实测为准。Windows CI 验证 Node.js 端到端路径，真实 Windows 安装和上线仍需在自己的设备上验收。 / Treat managed hosting and AI workspace integration as deployment-specific checks. Windows CI covers the Node.js end-to-end path. Confirm the Windows installer and an actual device on your own PC.
