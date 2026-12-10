import crypto from 'node:crypto';

const COOKIE_NAME = 'rdc_admin_session';
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7 days

function parseCookies(header = '') {
  const out = Object.create(null);
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(data));
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
  });
  res.end(html);
}

async function readJson(req, maxBytes = 16 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const c of req) {
    total += c.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(c);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

function renderDashboardHtml(publicUrl) {
  const mcpUrl = `${publicUrl}/mcp`;
  const macInstall = `curl -fsS ${publicUrl}/install/macos.sh -o install-rdc.sh`;
  const winInstall = `Invoke-WebRequest ${publicUrl}/install/windows.ps1 -OutFile install-rdc.ps1`;

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Remote Desktop MCP 看板</title>
  <style>
    :root { --bg:#0b1120; --card:#131c31; --border:#24324d; --text:#e2e8f0; --muted:#94a3b8; --accent:#3b82f6; --green:#22c55e; --red:#ef4444; }
    * { box-sizing: border-box; }
    body { margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif; background:var(--bg); color:var(--text); }
    .wrap { max-width:1120px; margin:0 auto; padding:24px 18px 60px; }
    header { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:22px; flex-wrap:wrap; }
    h1 { font-size:21px; margin:0; display:flex; align-items:center; gap:10px; }
    .dot { width:10px; height:10px; border-radius:50%; background:var(--green); display:inline-block; box-shadow:0 0 8px var(--green); }
    .dot.off { background:#64748b; box-shadow:none; }
    .btn { flex-shrink:0; white-space:nowrap; background:#1e293b; color:var(--text); border:1px solid var(--border); padding:7px 13px; border-radius:8px; cursor:pointer; font-size:13px; }
    .btn:hover { background:#273549; }
    .btn.primary { background:var(--accent); border-color:var(--accent); color:#fff; font-weight:600; }
    .btn.danger { background:#7f1d1d; border-color:#991b1b; color:#fecaca; padding:4px 10px; font-size:12px; }
    .grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:14px; margin-bottom:20px; }
    .card { background:var(--card); border:1px solid var(--border); border-radius:12px; padding:16px 18px; margin-bottom:18px; }
    .stat-label { font-size:12px; color:var(--muted); margin-bottom:6px; }
    .stat-val { font-size:26px; font-weight:700; }
    .stat-sub { font-size:12px; color:var(--muted); margin-top:4px; }
    h2 { font-size:15px; margin:0 0 12px; display:flex; align-items:center; justify-content:space-between; }
    table { width:100%; border-collapse:collapse; font-size:13px; }
    th, td { text-align:left; padding:9px 10px; border-bottom:1px solid #1e293b; }
    th { color:var(--muted); font-weight:500; font-size:12px; }
    code { background:#0b1120; border:1px solid #1e293b; padding:2px 6px; border-radius:5px; font-size:12px; color:#93c5fd; }
    .cmd-box { display:flex; align-items:center; justify-content:space-between; gap:10px; background:#0b1120; border:1px solid #1e293b; border-radius:8px; padding:10px 12px; margin-bottom:10px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; overflow-x:auto; }
    .cmd-box span { min-width:0; overflow-wrap:anywhere; }
    .badge { display:inline-block; padding:2px 8px; border-radius:999px; font-size:11px; font-weight:600; }
    .badge.ok { background:#052e16; color:#4ade80; }
    .badge.error { background:#450a0a; color:#fca5a5; }
    .login-box { max-width:380px; margin:12vh auto; background:var(--card); border:1px solid var(--border); border-radius:14px; padding:28px; }
    input[type=password] { width:100%; padding:10px 12px; border-radius:8px; border:1px solid #334155; background:#0b1120; color:#fff; font-size:14px; margin:10px 0 14px; }
    .err { color:#fca5a5; font-size:13px; margin-bottom:10px; }
    .muted { color:var(--muted); font-size:12px; }
    .two-col { display:grid; grid-template-columns:repeat(auto-fit,minmax(min(100%, 320px),1fr)); gap:16px; }
    a { color:#93c5fd; }
    .hidden { display:none !important; }
  </style>
</head>
<body>
  <div id="loginView" class="login-box hidden">
    <h1 style="margin-bottom:8px;">Remote Desktop MCP 看板</h1>
    <p class="muted" style="margin:0 0 14px;">输入管理员密码（ADMIN_PASSWORD）查看在线设备与 AI 调用统计。</p>
    <div id="loginErr" class="err hidden"></div>
    <form id="loginForm">
      <input id="pwInput" type="password" placeholder="管理员密码" autocomplete="current-password" required autofocus>
      <button class="btn primary" style="width:100%;padding:10px;" type="submit">登录看板</button>
    </form>
  </div>

  <div id="appView" class="wrap hidden">
    <header>
      <h1><span class="dot" id="hubDot"></span> Remote Desktop MCP 看板</h1>
      <div style="display:flex;gap:8px;align-items:center;">
        <span class="muted" id="lastRefresh"></span>
        <button class="btn" onclick="loadData()">刷新</button>
        <button class="btn" onclick="logout()">退出</button>
      </div>
    </header>

    <div class="grid">
      <div class="card" style="margin:0;">
        <div class="stat-label">当前在线设备</div>
        <div class="stat-val" id="sOnline">0</div>
        <div class="stat-sub">Mac / Windows 实时 WSS</div>
      </div>
      <div class="card" style="margin:0;">
        <div class="stat-label">累计 MCP 会话</div>
        <div class="stat-val" id="sSessions">0</div>
        <div class="stat-sub">按客户端连接统计</div>
      </div>
      <div class="card" style="margin:0;">
        <div class="stat-label">累计工具调用</div>
        <div class="stat-val" id="sCalls">0</div>
        <div class="stat-sub" id="sErrors">错误 0 次</div>
      </div>
      <div class="card" style="margin:0;">
        <div class="stat-label">估算 Token 消耗</div>
        <div class="stat-val" id="sTokens">0</div>
        <div class="stat-sub" id="sTokenSplit">入 0 / 出 0（按工具负载估算）</div>
      </div>
    </div>

    <div class="card">
      <h2>当前在线设备 <span class="muted">终端运行 rdc 即可上线，关掉终端自动离线</span></h2>
      <table>
        <thead><tr><th>设备名</th><th>系统</th><th>主机名</th><th>工具数</th><th>上线时间</th><th>操作</th></tr></thead>
        <tbody id="devicesBody"><tr><td colspan="6" class="muted">加载中...</td></tr></tbody>
      </table>
    </div>

    <div class="two-col">
      <div class="card">
        <h2>客户端统计</h2>
        <table>
          <thead><tr><th>AI 客户端</th><th>对话数</th><th>调用数</th><th>估算 Token</th><th>最近活跃</th></tr></thead>
          <tbody id="clientsBody"><tr><td colspan="5" class="muted">暂无数据</td></tr></tbody>
        </table>
      </div>
      <div class="card">
        <h2>连接设备与 MCP</h2>
        <div class="muted" style="margin-bottom:6px;">支持远程 MCP 与 OAuth 的客户端使用此地址</div>
        <div class="cmd-box"><span>${mcpUrl}</span><button class="btn" onclick="copyText('${mcpUrl}', this)">复制</button></div>
        <div class="muted" style="margin-bottom:6px;"><a href="/install/macos.sh" download="install-rdc.sh">下载 macOS 脚本</a>，查阅后运行 <code>bash install-rdc.sh</code></div>
        <div class="cmd-box"><span>${macInstall}</span><button class="btn" onclick="copyText('${macInstall}', this)">复制</button></div>
        <div class="muted" style="margin-bottom:6px;"><a href="/install/windows.ps1" download="install-rdc.ps1">下载 Windows 脚本</a>，查阅后运行 <code>.\\install-rdc.ps1</code></div>
        <div class="cmd-box"><span>${winInstall}</span><button class="btn" onclick="copyText('${winInstall}', this)">复制</button></div>
        <div class="muted">运行 <code>rdc</code> 连接设备，按 <code>Ctrl+C</code> 断开。<a href="https://github.com/luoyif/remote-desktop-mcp#readme">中英双语部署指南</a></div>
      </div>
    </div>

    <div class="card">
      <h2>最近工具调用记录 <span class="muted">最多保留最近 50 条</span></h2>
      <table>
        <thead><tr><th>时间</th><th>AI 前端</th><th>设备</th><th>工具</th><th>耗时</th><th>估算 Token</th><th>状态</th></tr></thead>
        <tbody id="callsBody"><tr><td colspan="7" class="muted">暂无调用记录</td></tr></tbody>
      </table>
    </div>
  </div>

<script>
const $ = (id) => document.getElementById(id);
const fmtTime = (iso) => iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false }) : '-';
const fmtNum = (n) => Number(n || 0).toLocaleString('zh-CN');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function copyText(text, btn) {
  navigator.clipboard.writeText(text).then(() => {
    const old = btn.textContent;
    btn.textContent = '已复制';
    setTimeout(() => btn.textContent = old, 1200);
  });
}

async function loadData() {
  const res = await fetch('/api/dashboard');
  if (res.status === 401) {
    $('appView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
    return;
  }
  const data = await res.json();
  $('loginView').classList.add('hidden');
  $('appView').classList.remove('hidden');
  $('lastRefresh').textContent = '更新于 ' + new Date().toLocaleTimeString('zh-CN', { hour12: false });

  const devs = data.onlineDevices || [];
  $('sOnline').textContent = fmtNum(devs.length);
  $('hubDot').className = devs.length > 0 ? 'dot' : 'dot off';

  const t = data.stats?.totals || {};
  $('sSessions').textContent = fmtNum(t.sessions);
  $('sCalls').textContent = fmtNum(t.toolCalls);
  $('sErrors').textContent = '错误 ' + fmtNum(t.toolErrors) + ' 次';
  $('sTokens').textContent = fmtNum(t.estimatedTotalTokens);
  $('sTokenSplit').textContent = '入 ' + fmtNum(t.estimatedInputTokens) + ' / 出 ' + fmtNum(t.estimatedOutputTokens) + '（按负载估算）';

  $('devicesBody').innerHTML = devs.length
    ? devs.map((d) => \`<tr>
        <td><strong>\${esc(d.device)}</strong></td>
        <td>\${esc(d.platform)}</td>
        <td><code>\${esc(d.hostname)}</code></td>
        <td>\${fmtNum(d.toolsCount)}</td>
        <td>\${fmtTime(d.connectedAt)}</td>
        <td><button class="btn danger" data-kick="\${esc(d.device)}">踢下线</button></td>
      </tr>\`).join('')
    : '<tr><td colspan="6" class="muted">当前没有在线设备，请在 Mac 或 Windows 终端运行 <code>rdc</code> 上线。</td></tr>';

  const clients = data.stats?.byClient || [];
  $('clientsBody').innerHTML = clients.length
    ? clients.map((c) => \`<tr>
        <td><strong>\${esc(c.clientName)}</strong></td>
        <td>\${fmtNum(c.sessions)}</td>
        <td>\${fmtNum(c.toolCalls)}</td>
        <td>\${fmtNum((c.estimatedInputTokens||0)+(c.estimatedOutputTokens||0))}</td>
        <td class="muted">\${fmtTime(c.lastSeenAt)}</td>
      </tr>\`).join('')
    : '<tr><td colspan="5" class="muted">暂无 AI 调用统计</td></tr>';

  const calls = data.stats?.recentCalls || [];
  $('callsBody').innerHTML = calls.length
    ? calls.map((r) => \`<tr>
        <td class="muted">\${fmtTime(r.time)}</td>
        <td>\${esc(r.client)}</td>
        <td><code>\${esc(r.device)}</code></td>
        <td><code>\${esc(r.tool)}</code></td>
        <td>\${fmtNum(r.durationMs)} ms</td>
        <td>\${fmtNum((r.inputTokens||0)+(r.outputTokens||0))}</td>
        <td><span class="badge \${r.status === 'ok' ? 'ok' : 'error'}">\${esc(r.status)}</span></td>
      </tr>\`).join('')
    : '<tr><td colspan="7" class="muted">暂无工具调用记录</td></tr>';
}

async function kickDevice(name) {
  if (!confirm('确认断开设备 "' + name + '" ？')) return;
  await fetch('/api/devices/' + encodeURIComponent(name) + '/kick', { method: 'POST' });
  loadData();
}

$('devicesBody').addEventListener('click', (e) => {
  const button = e.target.closest('button[data-kick]');
  if (button) kickDevice(button.dataset.kick);
});

async function logout() {
  await fetch('/api/logout', { method: 'POST' });
  loadData();
}

$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('loginErr').classList.add('hidden');
  const res = await fetch('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: $('pwInput').value }),
  });
  if (!res.ok) {
    $('loginErr').textContent = res.status === 429 ? '尝试次数过多，请稍后再试。' : '登录失败，请检查密码后重试。';
    $('loginErr').classList.remove('hidden');
    return;
  }
  $('pwInput').value = '';
  loadData();
});

loadData();
setInterval(() => { if (!$('appView').classList.contains('hidden')) loadData(); }, 10000);
</script>
</body>
</html>`;
}

export function createDashboardHandler({ publicUrl, checkAdminPassword, getOnlineDeviceList, kickDevice, stats }) {
  const sessions = new Map(); // token -> expiresAt
  const isHttps = publicUrl.startsWith('https://');

  function isAuthenticated(req) {
    const cookies = parseCookies(req.headers.cookie || '');
    const token = cookies[COOKIE_NAME];
    if (!token) return false;
    const exp = sessions.get(token);
    if (!exp || exp < Date.now()) {
      sessions.delete(token);
      return false;
    }
    return true;
  }

  async function handleRequest(req, res, url) {
    const { pathname } = url;

    if (req.method === 'POST' && pathname.startsWith('/api/') &&
      req.headers.origin && req.headers.origin !== publicUrl) {
      sendJson(res, 403, { error: 'invalid_origin' });
      return true;
    }

    if (req.method === 'GET' && pathname === '/') {
      sendHtml(res, 200, renderDashboardHtml(publicUrl));
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/login') {
      let body;
      try {
        body = await readJson(req);
      } catch {
        sendJson(res, 400, { error: 'invalid_json' });
        return true;
      }
      const status = checkAdminPassword(body?.password);
      if (status !== 200) {
        sendJson(res, status, { error: status === 429 ? 'too_many_attempts' : 'invalid_password' });
        return true;
      }
      for (const [key, expiresAt] of sessions) {
        if (expiresAt <= Date.now()) sessions.delete(key);
      }
      const token = crypto.randomBytes(24).toString('base64url');
      sessions.set(token, Date.now() + SESSION_TTL_MS);
      const cookie = `${COOKIE_NAME}=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${isHttps ? '; Secure' : ''}`;
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/logout') {
      const cookies = parseCookies(req.headers.cookie || '');
      if (cookies[COOKIE_NAME]) sessions.delete(cookies[COOKIE_NAME]);
      sendJson(res, 200, { ok: true }, { 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; Path=/; Max-Age=0` });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/dashboard') {
      if (!isAuthenticated(req)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return true;
      }
      sendJson(res, 200, {
        publicUrl,
        onlineDevices: getOnlineDeviceList(),
        stats: stats.getSnapshot(),
      });
      return true;
    }

    const kickMatch = pathname.match(/^\/api\/devices\/([^/]+)\/kick$/);
    if (req.method === 'POST' && kickMatch) {
      if (!isAuthenticated(req)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return true;
      }
      const deviceName = decodeURIComponent(kickMatch[1]);
      const kicked = kickDevice(deviceName);
      sendJson(res, 200, { ok: true, kicked });
      return true;
    }

    return false;
  }

  return { handleRequest };
}
