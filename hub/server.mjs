import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createDashboardHandler } from './dashboard.mjs';
import { createOAuthProvider, safeEqual } from './oauth.mjs';
import { createStatsTracker } from './stats.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const DESKTOP_COMMANDER_VERSION = '0.3.5';
const MCP_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const ADMIN_ATTEMPT_WINDOW_MS = 60_000;
const MCP_SESSION_TTL_MS = 24 * 3600 * 1000;

function validatePublicUrl(value) {
  const url = new URL(value);
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
    url.pathname !== '/' || url.username || url.password || url.search || url.hash ||
    !/^[a-z0-9.:[\]-]+$/i.test(url.hostname)) {
    throw new Error('PUBLIC_URL must be a bare HTTPS origin, or an HTTP loopback origin for local tests');
  }
  return url.origin;
}

function loadDotEnv(filePath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
    if (!(key in process.env)) process.env[key] = val;
  }
}

function sendJson(res, status, data, extraHeaders = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(data));
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(text);
}

async function readJsonBody(req, maxBytes = 4 * 1024 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Request body too large');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : null;
}

function renderMacInstaller(publicUrl) {
  const wsUrl = publicUrl.replace(/^http/, 'ws') + '/agent';
  return `#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$HOME/.remote-desktop-mcp/app"
BIN_DIR="$HOME/.local/bin"
PUBLIC_URL="${publicUrl}"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 Node.js >= 20（https://nodejs.org 或 brew install node）后重试。"
  exit 1
fi

echo "==> 安装 Remote Desktop MCP 客户端 (rdc)..."
mkdir -p "$APP_DIR" "$BIN_DIR"
curl -fsSL "$PUBLIC_URL/install/package.json" -o "$APP_DIR/package.json"
curl -fsSL "$PUBLIC_URL/install/agent.mjs" -o "$APP_DIR/agent.mjs"
(cd "$APP_DIR" && PUPPETEER_SKIP_DOWNLOAD=true npm install --omit=dev --no-audit --no-fund)

cat > "$BIN_DIR/rdc" <<'EOF'
#!/usr/bin/env bash
export DEFAULT_HUB_URL="${wsUrl}"
exec node "$HOME/.remote-desktop-mcp/app/agent.mjs" "$@"
EOF
chmod +x "$BIN_DIR/rdc"

echo '安装完成。运行 ~/.local/bin/rdc，或先执行 export PATH="$HOME/.local/bin:$PATH" 再运行 rdc。'
`;
}

function renderWindowsInstaller(publicUrl) {
  const wsUrl = publicUrl.replace(/^http/, 'ws') + '/agent';
  return `$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AppDir = Join-Path $env:USERPROFILE ".remote-desktop-mcp\\app"
$BinDir = Join-Path $env:USERPROFILE ".remote-desktop-mcp\\bin"
$PublicUrl = "${publicUrl}"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "未检测到 Node.js，请先安装 Node.js >= 20 (https://nodejs.org) 后重新运行。" -ForegroundColor Red
  exit 1
}

Write-Host "==> 安装 Remote Desktop MCP 客户端 (rdc)..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $AppDir | Out-Null
New-Item -ItemType Directory -Force -Path $BinDir | Out-Null

Invoke-WebRequest -UseBasicParsing "$PublicUrl/install/package.json" -OutFile (Join-Path $AppDir "package.json")
Invoke-WebRequest -UseBasicParsing "$PublicUrl/install/agent.mjs" -OutFile (Join-Path $AppDir "agent.mjs")

Push-Location $AppDir
$PreviousSkipDownload = $env:PUPPETEER_SKIP_DOWNLOAD
try {
  $env:PUPPETEER_SKIP_DOWNLOAD = "true"
  npm.cmd install --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "npm install failed ($LASTEXITCODE)" }
} finally {
  $env:PUPPETEER_SKIP_DOWNLOAD = $PreviousSkipDownload
  Pop-Location
}

$CmdContent = "@echo off\`r\`nset DEFAULT_HUB_URL=${wsUrl}\`r\`nnode ""$AppDir\\agent.mjs"" %*\`r\`n"
Set-Content -Path (Join-Path $BinDir "rdc.cmd") -Value $CmdContent -Encoding ASCII

$UserPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not $UserPath) { $UserPath = "" }
if ($UserPath -notlike "*$BinDir*") {
  $NewPath = if ($UserPath) { "$UserPath;$BinDir" } else { $BinDir }
  [Environment]::SetEnvironmentVariable("Path", $NewPath, "User")
  $env:Path = "$env:Path;$BinDir"
}

Write-Host ""
Write-Host "安装完成！请新开一个 PowerShell 或 CMD 窗口，在任意目录输入：" -ForegroundColor Green
Write-Host "  rdc" -ForegroundColor Yellow
Write-Host "首次运行会引导输入密钥和设备名并自动保存，不想运行时直接关闭窗口或按 Ctrl+C 即可。"
`;
}

export function createHubServer(config = {}) {
  const port = Number(config.port ?? process.env.PORT ?? 8787);
  const host = config.host ?? process.env.HOST ?? '127.0.0.1';
  const publicUrl = validatePublicUrl(config.publicUrl ?? process.env.PUBLIC_URL ?? `http://127.0.0.1:${port}`);
  const adminPassword = config.adminPassword ?? process.env.ADMIN_PASSWORD;
  const agentSecret = config.agentSecret ?? process.env.AGENT_SECRET;
  const dataDir = path.resolve(config.dataDir ?? process.env.DATA_DIR ?? './data');
  const callTimeoutMs = Number(config.callTimeoutMs ?? process.env.CALL_TIMEOUT_MS ?? 120_000);

  if (!adminPassword) throw new Error('ADMIN_PASSWORD is required');
  if (!agentSecret) throw new Error('AGENT_SECRET is required');
  if (publicUrl.startsWith('https:') &&
    (adminPassword.length < 24 || agentSecret.length < 32 || safeEqual(adminPassword, agentSecret))) {
    throw new Error('HTTPS requires distinct ADMIN_PASSWORD (24+ characters) and AGENT_SECRET (32+ characters)');
  }

  let adminFailures = [];
  function checkAdminPassword(password) {
    const now = Date.now();
    adminFailures = adminFailures.filter((time) => now - time < ADMIN_ATTEMPT_WINDOW_MS);
    if (adminFailures.length >= 12) return 429;
    if (safeEqual(password, adminPassword)) return 200;
    adminFailures.push(now);
    return 401;
  }

  const oauth = createOAuthProvider({ publicUrl, checkAdminPassword, dataDir });
  const stats = createStatsTracker({ dataDir });
  const toolsCachePath = path.join(dataDir, 'tools-cache.json');

  // Connected local devices: deviceName(lowercase) -> deviceState
  const devices = new Map();
  // Pending calls are tied to the exact socket, even when a device reconnects under the same name.
  const pendingCalls = new Map();
  const mcpSessions = new Map();
  let cachedTools = [];

  try {
    if (fs.existsSync(toolsCachePath)) {
      cachedTools = JSON.parse(fs.readFileSync(toolsCachePath, 'utf8'));
    }
  } catch {
    cachedTools = [];
  }

  function persistToolsCache(tools) {
    if (!tools.length) return;
    cachedTools = tools;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(toolsCachePath, JSON.stringify(tools, null, 2));
    } catch (err) {
      console.error('[hub] failed to save tools cache:', err.message);
    }
  }

  function getOnlineDeviceList() {
    return [...devices.values()].map((d) => ({
      device: d.deviceName,
      platform: d.platform,
      hostname: d.hostname,
      toolsCount: d.tools.length,
      connectedAt: d.connectedAt,
    }));
  }

  function kickDevice(deviceName) {
    const key = String(deviceName || '').trim().toLowerCase();
    const target = devices.get(key);
    if (!target) return false;
    target.ws.close(4001, 'Kicked by admin');
    return true;
  }

  const dashboard = createDashboardHandler({
    publicUrl,
    checkAdminPassword,
    getOnlineDeviceList,
    kickDevice,
    stats,
  });

  function buildAggregatedTools() {
    const onlineNames = [...devices.values()].map((d) => d.deviceName);
    const deviceHint = onlineNames.length
      ? `Target device name. Online devices: ${onlineNames.join(', ')}. Optional when only one device is online.`
      : 'Target device name (e.g., macbook, win1, win2). Call list_devices first to see online machines.';

    const listDevicesTool = {
      name: 'list_devices',
      description: 'List all online remote computers (Mac/Windows) currently connected to your self-hosted Hub.',
      inputSchema: { type: 'object', properties: {} },
    };

    const rawByName = new Map();
    const sourceLists = devices.size > 0 ? [...devices.values()].map((d) => d.tools) : [cachedTools];
    for (const toolList of sourceLists) {
      for (const tool of toolList || []) {
        if (!tool?.name || tool.name === 'list_devices' || rawByName.has(tool.name)) continue;
        rawByName.set(tool.name, tool);
      }
    }

    const wrapped = [...rawByName.values()].map((tool) => {
      const schema = tool.inputSchema && typeof tool.inputSchema === 'object'
        ? structuredClone(tool.inputSchema)
        : { type: 'object', properties: {} };
      schema.type = schema.type || 'object';
      schema.properties = {
        ...(schema.properties || {}),
        device: { type: 'string', description: deviceHint },
      };
      return { ...tool, inputSchema: schema };
    });

    return [listDevicesTool, ...wrapped];
  }

  async function dispatchToolCall(toolName, rawArgs = {}, ctx = {}) {
    const startMs = Date.now();
    const record = (deviceName, result) => {
      stats.recordToolCall({
        sessionId: ctx.sessionId,
        clientName: ctx.clientName,
        deviceName,
        toolName,
        args: rawArgs,
        result,
        durationMs: Date.now() - startMs,
        isError: Boolean(result?.isError),
      });
      return result;
    };

    if (toolName === 'list_devices') {
      const list = getOnlineDeviceList();
      return record('hub', {
        content: [{ type: 'text', text: JSON.stringify({ onlineCount: list.length, devices: list }, null, 2) }],
      });
    }

    const args = { ...(rawArgs || {}) };
    const requestedDevice = typeof args.device === 'string' ? args.device.trim() : '';
    delete args.device;

    let target = null;
    if (requestedDevice) {
      target = devices.get(requestedDevice.toLowerCase());
      if (!target) {
        const online = [...devices.values()].map((d) => d.deviceName).join(', ') || '(none)';
        return record(requestedDevice, {
          isError: true,
          content: [{ type: 'text', text: `Device "${requestedDevice}" is offline. Online devices: ${online}` }],
        });
      }
    } else if (devices.size === 1) {
      target = [...devices.values()][0];
    } else if (devices.size === 0) {
      return record('none', {
        isError: true,
        content: [{ type: 'text', text: 'No remote computers are currently online. Run "rdc" on your Mac or Windows machine first.' }],
      });
    } else {
      const online = [...devices.values()].map((d) => d.deviceName).join(', ');
      return record('unspecified', {
        isError: true,
        content: [{ type: 'text', text: `Multiple devices are online (${online}). Please specify the "device" parameter.` }],
      });
    }

    if (!target.tools.some((tool) => tool?.name === toolName)) {
      return record(target.deviceName, {
        isError: true,
        content: [{ type: 'text', text: `Tool "${toolName}" is unavailable on device "${target.deviceName}".` }],
      });
    }

    if (target.ws.readyState !== 1) {
      return record(target.deviceName, {
        isError: true,
        content: [{ type: 'text', text: `Device "${target.deviceName}" connection is not open.` }],
      });
    }

    const callId = crypto.randomUUID();
    const result = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingCalls.delete(callId);
        resolve({
          isError: true,
          content: [{ type: 'text', text: `Tool call "${toolName}" on "${target.deviceName}" timed out after ${callTimeoutMs / 1000}s.` }],
        });
      }, callTimeoutMs);

      pendingCalls.set(callId, { resolve, timer, socket: target.ws });
      target.ws.send(JSON.stringify({
        type: 'tool_call',
        callId,
        name: toolName,
        arguments: args,
      }), (error) => {
        if (!error || !pendingCalls.delete(callId)) return;
        clearTimeout(timer);
        resolve({ isError: true, content: [{ type: 'text', text: 'Could not send the call to the device.' }] });
      });
    });

    return record(target.deviceName, result);
  }

  async function handleJsonRpcMessage(msg, ctx) {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
    }
    const { id, method, params } = msg;
    const isNotification = id === undefined || id === null;

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null;
    }

    if (method === 'initialize') {
      stats.recordSession(ctx.sessionId, ctx.clientName);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: MCP_PROTOCOL_VERSIONS.includes(params?.protocolVersion)
            ? params.protocolVersion : MCP_PROTOCOL_VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: 'remote-desktop-mcp-hub', version: '1.1.0' },
        },
      };
    }

    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: buildAggregatedTools() } };
    }

    if (method === 'tools/call') {
      const name = params?.name;
      const args = params?.arguments;
      if (typeof name !== 'string' || !name || (args !== undefined && (!args || typeof args !== 'object' || Array.isArray(args)))) {
        return { jsonrpc: '2.0', id, error: { code: -32602, message: 'Expected a tool name and an arguments object' } };
      }
      const result = await dispatchToolCall(name, params?.arguments || {}, ctx);
      return { jsonrpc: '2.0', id, result };
    }

    if (isNotification) return null;
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, publicUrl);

      if (req.method === 'GET' && url.pathname === '/health') {
        sendJson(res, 200, {
          status: 'ok',
          service: 'remote-desktop-mcp-hub',
        });
        return;
      }

      // Self-hosted one-line installer endpoints (no GitHub dependency)
      if (req.method === 'GET' && url.pathname === '/install/macos.sh') {
        sendText(res, 200, renderMacInstaller(publicUrl), 'text/x-shellscript; charset=utf-8');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/install/windows.ps1') {
        sendText(res, 200, renderWindowsInstaller(publicUrl), 'text/plain; charset=utf-8');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/install/agent.mjs') {
        const agentCode = fs.readFileSync(path.join(PROJECT_ROOT, 'agent/agent.mjs'), 'utf8');
        sendText(res, 200, agentCode, 'application/javascript; charset=utf-8');
        return;
      }
      if (req.method === 'GET' && url.pathname === '/install/package.json') {
        sendJson(res, 200, {
          name: 'remote-desktop-mcp-agent',
          version: '1.2.0',
          type: 'module',
          dependencies: {
            ws: '^8.18.0',
            '@wonderwhy-er/desktop-commander': DESKTOP_COMMANDER_VERSION,
          },
        });
        return;
      }

      if (await dashboard.handleRequest(req, res, url)) return;
      if (url.pathname === '/oauth/authorize' && req.method === 'POST' &&
        req.headers.origin && req.headers.origin !== publicUrl) {
        sendJson(res, 403, { error: 'invalid_origin' });
        return;
      }
      if (await oauth.handleRequest(req, res, url)) return;

      if (url.pathname === '/mcp') {
        if (req.headers.origin && req.headers.origin !== publicUrl) {
          sendJson(res, 403, { error: 'invalid_origin' });
          return;
        }
        const auth = oauth.verifyAccessToken(req.headers.authorization || '');
        if (!auth) {
          sendJson(
            res,
            401,
            { error: 'unauthorized', error_description: 'Valid Bearer token required' },
            {
              'WWW-Authenticate': `Bearer resource_metadata="${publicUrl}/.well-known/oauth-protected-resource/mcp", scope="mcp:tools"`,
            },
          );
          return;
        }

        const sessionId = req.headers['mcp-session-id'];
        const session = sessionId ? mcpSessions.get(sessionId) : null;
        const now = Date.now();
        if (sessionId && (!session || session.clientId !== auth.client_id || session.expiresAt <= now)) {
          sendJson(res, 404, { error: 'unknown_session' });
          return;
        }
        if (session) session.expiresAt = now + MCP_SESSION_TTL_MS;
        const version = req.headers['mcp-protocol-version'];
        if (version && !MCP_PROTOCOL_VERSIONS.includes(version)) {
          sendJson(res, 400, { error: 'unsupported_protocol_version' });
          return;
        }

        if (req.method === 'GET') {
          res.writeHead(405, { Allow: 'POST, DELETE' });
          res.end();
          return;
        }

        if (req.method === 'DELETE') {
          mcpSessions.delete(sessionId);
          res.writeHead(204);
          res.end();
          return;
        }

        if (req.method === 'POST') {
          let payload;
          try {
            payload = await readJsonBody(req);
          } catch {
            sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
            return;
          }

          const isInitialize = payload?.method === 'initialize' && payload.jsonrpc === '2.0' && payload.id != null;
          let activeId = sessionId;
          if (isInitialize && !activeId) {
            for (const [id, entry] of mcpSessions) {
              if (entry.expiresAt <= now) mcpSessions.delete(id);
            }
            if (mcpSessions.size >= 1000) {
              sendJson(res, 503, { error: 'session_limit_reached' });
              return;
            }
            activeId = crypto.randomUUID();
            mcpSessions.set(activeId, { clientId: auth.client_id, expiresAt: now + MCP_SESSION_TTL_MS });
          }
          const headers = activeId ? { 'MCP-Session-Id': activeId } : {};
          const ctx = { sessionId: activeId, clientName: auth.client_name };

          if (Array.isArray(payload)) {
            const responses = (await Promise.all(payload.map((m) => handleJsonRpcMessage(m, ctx)))).filter(Boolean);
            if (responses.length === 0) {
              res.writeHead(202, headers);
              res.end();
              return;
            }
            sendJson(res, 200, responses, headers);
            return;
          }

          const response = await handleJsonRpcMessage(payload, ctx);
          if (!response) {
            res.writeHead(202, headers);
            res.end();
            return;
          }
          sendJson(res, 200, response, headers);
          return;
        }
      }

      sendJson(res, 404, { error: 'not_found' });
    } catch (err) {
      console.error('[hub] request error:', err);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal_error' });
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/agent') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n');
      socket.destroy();
      return;
    }

    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!safeEqual(token, agentSecret)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  });

  wss.on('connection', (ws) => {
    let deviceKey = null;
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('error', (error) => console.warn('[hub] device socket error:', error.message));

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'register') {
        if (deviceKey) return;
        const deviceName = typeof msg.deviceName === 'string' ? msg.deviceName.trim() : '';
        if (!deviceName || deviceName.length > 128 || /[\x00-\x1f\x7f]/.test(deviceName)) {
          ws.close(1008, 'Invalid device name');
          return;
        }
        const key = deviceName.toLowerCase();
        const existing = devices.get(key);
        if (existing && existing.ws !== ws) existing.ws.terminate();
        deviceKey = key;
        const tools = Array.isArray(msg.tools) ? msg.tools.filter((tool) => typeof tool?.name === 'string' && tool.name) : [];
        devices.set(key, {
          key,
          deviceName,
          platform: typeof msg.platform === 'string' ? msg.platform.slice(0, 32) : 'unknown',
          hostname: typeof msg.hostname === 'string' ? msg.hostname.slice(0, 128) : deviceName,
          tools,
          connectedAt: new Date().toISOString(),
          ws,
        });
        persistToolsCache(tools);
        ws.send(JSON.stringify({ type: 'registered', deviceName, toolsCount: tools.length }));
        console.log(`[hub] device online: ${deviceName} (${msg.platform}, ${tools.length} tools)`);
        return;
      }

      if (msg.type === 'tool_result' && msg.callId) {
        const pending = pendingCalls.get(msg.callId);
        if (!pending || pending.socket !== ws) return;
        clearTimeout(pending.timer);
        pendingCalls.delete(msg.callId);
        if (msg.error || !msg.result || typeof msg.result !== 'object') {
          pending.resolve({ isError: true, content: [{ type: 'text', text: String(msg.error || 'Invalid tool result') }] });
        } else {
          pending.resolve(msg.result);
        }
      }
    });

    ws.on('close', () => {
      if (!deviceKey) return;
      const current = devices.get(deviceKey);
      if (current && current.ws === ws) {
        devices.delete(deviceKey);
        console.log(`[hub] device offline: ${current.deviceName}`);
      }
      for (const [callId, pending] of pendingCalls.entries()) {
        if (pending.socket !== ws) continue;
        clearTimeout(pending.timer);
        pendingCalls.delete(callId);
        pending.resolve({
          isError: true,
          content: [{ type: 'text', text: 'The device disconnected during tool execution.' }],
        });
      }
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 25_000);
  heartbeat.unref();

  return {
    server,
    wss,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          const addr = server.address();
          console.log(`[hub] listening on http://${host}:${addr.port} (public: ${publicUrl})`);
          resolve(addr);
        });
      });
    },
    stop() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      return new Promise((resolve) => server.close(() => {
        stats.saveNow();
        resolve();
      }));
    },
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  loadDotEnv();
  const hub = createHubServer();
  await hub.start();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, async () => { await hub.stop(); });
  }
}
