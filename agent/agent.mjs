import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import WebSocket from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_DIR = path.resolve(process.env.RDC_CONFIG_DIR ?? path.join(os.homedir(), '.remote-desktop-mcp'));
const CONFIG_PATH = path.join(CONFIG_DIR, 'config.json');
const DESKTOP_COMMANDER_PACKAGE = '@wonderwhy-er/desktop-commander@0.3.5';
const READ_ONLY_TOOLS = new Set(['read_file', 'read_multiple_files', 'list_directory', 'get_file_info']);

function resolveBundledDesktopCommander() {
  const pkgPath = path.join(__dirname, 'node_modules', '@wonderwhy-er', 'desktop-commander', 'package.json');
  try {
    if (!fs.existsSync(pkgPath)) return null;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const binRel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.['desktop-commander'];
    if (!binRel) return null;
    const entry = path.resolve(path.dirname(pkgPath), binRel);
    return fs.existsSync(entry) ? entry : null;
  } catch {
    return null;
  }
}

function loadSavedConfig() {
  try {
    if (!fs.existsSync(CONFIG_PATH)) return {};
    return JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const temp = path.join(CONFIG_DIR, `config-${process.pid}.tmp`);
  fs.writeFileSync(temp, JSON.stringify(cfg, null, 2), { mode: 0o600, flag: 'wx' });
  fs.renameSync(temp, CONFIG_PATH);
}

function askQuestion(rl, prompt, defaultVal = '') {
  const suffix = defaultVal ? ` [${defaultVal}]` : '';
  return new Promise((resolve) => {
    rl.question(`${prompt}${suffix}: `, (answer) => {
      resolve(answer.trim() || defaultVal);
    });
  });
}

function validateHubUrl(value) {
  const url = new URL(value);
  if (url.pathname !== '/agent' || url.username || url.password || url.search || url.hash ||
    (url.protocol !== 'wss:' && !(url.protocol === 'ws:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))) {
    throw new Error('HUB_URL must be a wss:// host ending with /agent (ws:// is allowed for loopback tests)');
  }
  return url.href;
}

async function runInteractiveConfig(existing = {}) {
  if (!process.stdin.isTTY) throw new Error('Set HUB_URL and AGENT_SECRET, or run rdc config in a terminal');
  let hideInput = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!hideInput) process.stdout.write(chunk);
      callback();
    },
  });
  const rl = readline.createInterface({ input: process.stdin, output, terminal: true });
  try {
    console.log('\n=== Remote Desktop MCP (rdc) 初次配置 ===');
    const defaultHub = process.env.HUB_URL || existing.hubUrl || process.env.DEFAULT_HUB_URL || '';
    const defaultName = existing.deviceName || os.hostname().replace(/\.local$/i, '');

    const hubUrl = validateHubUrl(await askQuestion(rl, '云端 Hub WSS 地址', defaultHub));
    const deviceName = await askQuestion(rl, '本机设备名称（如 macbook / win1 / win2）', defaultName);
    process.stdout.write(`连接密钥（AGENT_SECRET${existing.agentSecret ? '，回车沿用' : ''}）: `);
    hideInput = true;
    const agentSecret = await askQuestion(rl, '', existing.agentSecret || '');
    hideInput = false;
    process.stdout.write('\n');

    if (!agentSecret) {
      throw new Error('AGENT_SECRET 不能为空，请重新运行 rdc config 填写。');
    }

    const next = { hubUrl, deviceName, agentSecret };
    saveConfig(next);
    console.log(`配置已保存到 ${CONFIG_PATH}\n`);
    return next;
  } finally {
    rl.close();
  }
}

class StdioMcpBridge {
  constructor({ command, args, env }) {
    this.command = command;
    this.args = args;
    this.env = env;
    this.child = null;
    this.nextId = 1;
    this.pending = new Map();
    this.tools = [];
  }

  async start() {
    const useShell = process.platform === 'win32' && !path.isAbsolute(this.command) && this.command !== process.execPath;
    this.stderrTail = [];
    const env = { ...process.env, ...(this.env || {}) };
    delete env.AGENT_SECRET;
    this.child = spawn(this.command, this.args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: useShell,
      env,
    });

    this.child.stderr.on('data', (chunk) => {
      const text = chunk.toString('utf8').trim();
      if (!text) return;
      this.stderrTail.push(text);
      if (this.stderrTail.length > 20) this.stderrTail.shift();
      if (process.env.RDC_VERBOSE) console.error(`[mcp-local] ${text}`);
    });

    const rejectPending = (error) => {
      for (const pending of this.pending.values()) pending.reject(error);
      this.pending.clear();
    };
    this.child.on('error', rejectPending);
    this.child.stdin.on('error', rejectPending);
    this.child.on('exit', (code, signal) => {
      const detail = this.stderrTail.length ? `\n${this.stderrTail.join('\n')}` : '';
      rejectPending(new Error(`Local MCP exited (code=${code}, signal=${signal})${detail}`));
    });

    const rl = readline.createInterface({ input: this.child.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }
      if (msg.id === undefined || msg.id === null) return;
      const pending = this.pending.get(msg.id);
      if (!pending) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        pending.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      } else {
        pending.resolve(msg.result);
      }
    });

    await this.request('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'remote-desktop-agent', version: '1.1.0' },
    });
    this.notify('notifications/initialized', {});

    const listRes = await this.request('tools/list', {});
    this.tools = Array.isArray(listRes?.tools) ? listRes.tools : [];
    return this.tools;
  }

  notify(method, params) {
    if (!this.child || this.child.killed) return;
    this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`);
  }

  request(method, params, timeoutMs = 115_000) {
    if (!this.child || this.child.killed || this.child.exitCode !== null) {
      return Promise.reject(new Error('Local MCP process is not running'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Local MCP request "${method}" timed out`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  }

  stop() {
    if (this.child && !this.child.killed) {
      this.child.kill();
    }
  }
}

export function createDeviceAgent(config = {}) {
  const saved = loadSavedConfig();
  const hubUrlValue = process.env.HUB_URL || config.hubUrl || saved.hubUrl || process.env.DEFAULT_HUB_URL;
  const agentSecret = process.env.AGENT_SECRET || config.agentSecret || saved.agentSecret;
  const deviceName = process.env.DEVICE_NAME || config.deviceName || saved.deviceName || os.hostname();
  const toolProfile = config.toolProfile ?? process.env.RDC_TOOL_PROFILE ?? 'read-only';
  const bundledEntry = resolveBundledDesktopCommander();
  const mcpCommand =
    config.mcpCommand ??
    process.env.MCP_COMMAND ??
    (bundledEntry ? process.execPath : process.platform === 'win32' ? 'npx.cmd' : 'npx');
  const mcpArgs =
    config.mcpArgs ??
    (process.env.MCP_ARGS
      ? process.env.MCP_ARGS.split(' ').filter(Boolean)
      : bundledEntry
        ? [bundledEntry]
        : ['-y', '--package', DESKTOP_COMMANDER_PACKAGE, 'desktop-commander']);

  if (!hubUrlValue) throw new Error('HUB_URL is required (run "rdc config" first)');
  const hubUrl = validateHubUrl(hubUrlValue);
  if (!agentSecret) throw new Error('AGENT_SECRET is required (run "rdc config" first)');
  if (toolProfile !== 'read-only' && toolProfile !== 'full') throw new Error('RDC_TOOL_PROFILE must be read-only or full');

  const bridge = new StdioMcpBridge({ command: mcpCommand, args: mcpArgs });
  let ws = null;
  let stopped = false;
  let reconnectDelayMs = 2000;
  let reconnectTimer = null;
  let tools = [];

  function connect(onRegistered, onRejected) {
    if (stopped) return;
    const socket = new WebSocket(hubUrl, {
      headers: { Authorization: `Bearer ${agentSecret}` },
      handshakeTimeout: 10_000,
    });
    ws = socket;

    socket.on('open', () => {
      socket.send(
        JSON.stringify({
          type: 'register',
          deviceName,
          platform: process.platform,
          hostname: os.hostname(),
          tools,
        }),
      );
    });

    socket.on('message', async (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString('utf8'));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'registered') {
        reconnectDelayMs = 2000;
        const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        console.log(`[${ts}] ✅ 已上线：设备 "${msg.deviceName}" (${msg.toolsCount} 个工具) -> ${hubUrl}`);
        console.log(`           关闭此终端窗口或按 Ctrl+C 即可随时安全断开。`);
        if (onRegistered) {
          onRegistered(msg);
          onRegistered = null;
        }
        return;
      }

      if (msg.type === 'tool_call' && msg.callId) {
        const t0 = Date.now();
        const ts = new Date().toLocaleTimeString('zh-CN', { hour12: false });
        console.log(`[${ts}] ▶ 执行工具: ${msg.name}`);
        let reply;
        try {
          if (!tools.some((tool) => tool.name === msg.name)) throw new Error('Tool is not available in this profile');
          const result = await bridge.request('tools/call', {
            name: msg.name,
            arguments: msg.arguments || {},
          });
          console.log(`[${ts}] ✓ 完成: ${msg.name} (${Date.now() - t0}ms)`);
          reply = { result };
        } catch (err) {
          console.error(`[${ts}] ✗ 失败: ${msg.name} - ${err.message}`);
          reply = { error: err.message };
        }
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'tool_result', callId: msg.callId, ...reply }));
        }
      }
    });

    socket.on('close', (code) => {
      if (stopped) return;
      if (code === 4001) {
        console.warn('[rdc] 已被管理员在看板主动踢下线，客户端已退出。');
        stopped = true;
        bridge.stop();
        return;
      }
      if (code === 1008) {
        stopped = true;
        bridge.stop();
        onRejected(new Error('Hub rejected the device registration. Check DEVICE_NAME.'));
        return;
      }
      console.warn(`[rdc] 连接断开 (code=${code})，${reconnectDelayMs / 1000}s 后自动重连...`);
      reconnectTimer = setTimeout(() => connect(onRegistered, onRejected), reconnectDelayMs);
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, 30_000);
    });

    socket.on('unexpected-response', (_req, response) => {
      response.resume();
      if (response.statusCode === 401) {
        stopped = true;
        bridge.stop();
        const error = new Error('Hub rejected AGENT_SECRET (401)');
        if (onRegistered) onRejected(error);
        else console.error(`[rdc] ${error.message}`);
      }
      socket.terminate();
    });

    socket.on('error', (err) => {
      console.error(`[rdc] WebSocket 错误: ${err.message}`);
    });
  }

  return {
    async start() {
      console.log(`[rdc] 正在启动本地 Desktop Commander (${deviceName})...`);
      try {
        const localTools = await bridge.start();
        tools = localTools.filter((tool) => typeof tool?.name === 'string' && (toolProfile === 'full' || READ_ONLY_TOOLS.has(tool.name)));
      } catch (error) {
        bridge.stop();
        throw error;
      }
      console.log(`[rdc] 本地工具就绪（共 ${tools.length} 个），正在连接云端 Hub...`);
      await new Promise((resolve, reject) => connect(resolve, reject));
    },
    stop() {
      stopped = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
      bridge.stop();
    },
  };
}

async function main() {
  const cmd = process.argv[2] || 'start';

  if (cmd === '-h' || cmd === '--help' || cmd === 'help') {
    console.log(`Remote Desktop MCP 客户端 (rdc)

用法:
  rdc           前台启动并连接到云端 Hub（关闭终端或 Ctrl+C 即断开）
  rdc config    修改 Hub 地址、设备名称或连接密钥
  rdc --help    查看帮助

配置文件路径: ${CONFIG_PATH}`);
    return;
  }

  let cfg = loadSavedConfig();
  if (cmd === 'config') {
    await runInteractiveConfig(cfg);
    return;
  }

  if (!process.env.AGENT_SECRET && !cfg.agentSecret) {
    cfg = await runInteractiveConfig(cfg);
  }

  const agent = createDeviceAgent(cfg);
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      console.log('\n[rdc] 正在安全断开...');
      agent.stop();
      process.exit(0);
    });
  }
  await agent.start();
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    console.error('[rdc] 启动失败:', err.message);
    process.exit(1);
  });
}
