import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { createDeviceAgent } from '../agent/agent.mjs';
import { createHubServer } from '../hub/server.mjs';

// Minimal stdio MCP mock server script for fast, offline e2e testing
const MOCK_MCP_CODE = `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id,
      result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'mock-mcp', version: '1.0.0' } }
    }) + '\\n');
  } else if (msg.method === 'tools/list') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id,
      result: {
        tools: [{
          name: 'read_note',
          description: 'Read a test note from this device',
          inputSchema: { type: 'object', properties: { file: { type: 'string' } }, required: ['file'] }
        }]
      }
    }) + '\\n');
  } else if (msg.method === 'tools/call') {
    process.stdout.write(JSON.stringify({
      jsonrpc: '2.0', id: msg.id,
      result: { content: [{ type: 'text', text: process.env.MOCK_TAG + ':' + msg.params.arguments.file }] }
    }) + '\\n');
  }
});
`;

test('OAuth 2.1 handshake + multi-device WSS routing + MCP tools/call', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-mcp-test-'));
  const mockScript = path.join(tmpDir, 'mock-mcp.mjs');
  fs.writeFileSync(mockScript, MOCK_MCP_CODE);

  const hub = createHubServer({
    port: 0,
    host: '127.0.0.1',
    publicUrl: 'http://127.0.0.1:0',
    adminPassword: 'test-admin-password',
    agentSecret: 'test-agent-secret',
    dataDir: path.join(tmpDir, 'data'),
  });

  const addr = await hub.start();
  t.after(async () => {
    await hub.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  // 1. Unauthenticated /mcp must return 401 with RFC 9728 WWW-Authenticate header
  const unauthRes = await fetch(`${baseUrl}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
  });
  assert.equal(unauthRes.status, 401);
  assert.match(unauthRes.headers.get('www-authenticate') || '', /oauth-protected-resource/);
  const unknownToken = await fetch(`${baseUrl}/mcp`, { headers: { Authorization: 'Bearer constructor' } });
  assert.equal(unknownToken.status, 401);
  const crossOrigin = await fetch(`${baseUrl}/mcp`, { headers: { Origin: 'https://elsewhere.example' } });
  assert.equal(crossOrigin.status, 403);

  // 2. OAuth metadata discovery & Dynamic Client Registration (RFC 7591)
  const metaRes = await fetch(`${baseUrl}/.well-known/oauth-authorization-server`);
  assert.equal(metaRes.status, 200);
  const meta = await metaRes.json();
  assert.ok(meta.registration_endpoint.endsWith('/oauth/register'));

  const regRes = await fetch(`${baseUrl}/oauth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      client_name: 'Gemini Test Client',
      redirect_uris: ['https://oauth-redirect.googleusercontent.com/callback'],
      token_endpoint_auth_method: 'none',
    }),
  });
  assert.equal(regRes.status, 201);
  const client = await regRes.json();
  assert.ok(client.client_id);

  // 3. OAuth Authorize with PKCE S256
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  const redirectUri = 'https://oauth-redirect.googleusercontent.com/callback';
  const authorizeParams = new URLSearchParams({ client_id: client.client_id, redirect_uri: redirectUri, response_type: 'code' });
  assert.equal((await fetch(`${baseUrl}/oauth/authorize?${authorizeParams}`)).status, 400);

  // Wrong password should fail
  const badAuth = await fetch(`${baseUrl}/oauth/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      password: 'wrong-password',
    }),
    redirect: 'manual',
  });
  assert.equal(badAuth.status, 401);

  // Correct password returns 302 with code
  const okAuth = await fetch(`${baseUrl}/oauth/authorize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: client.client_id,
      redirect_uri: redirectUri,
      response_type: 'code',
      state: 'xyz123',
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
      password: 'test-admin-password',
    }),
    redirect: 'manual',
  });
  assert.equal(okAuth.status, 302);
  const loc = new URL(okAuth.headers.get('location'));
  const code = loc.searchParams.get('code');
  assert.equal(loc.searchParams.get('state'), 'xyz123');
  assert.ok(code);

  // 4. Exchange code for access_token with PKCE verifier
  const tokenRes = await fetch(`${baseUrl}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: client.client_id,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }),
  });
  assert.equal(tokenRes.status, 200);
  const tokens = await tokenRes.json();
  assert.ok(tokens.access_token);
  assert.ok(tokens.refresh_token);

  // 5. Connect 2 local device agents (macbook & win1) over WS using AGENT_SECRET
  process.env.MOCK_TAG = 'MAC';
  const macAgent = createDeviceAgent({
    hubUrl: `ws://127.0.0.1:${addr.port}/agent`,
    agentSecret: 'test-agent-secret',
    deviceName: 'macbook',
    mcpCommand: process.execPath,
    mcpArgs: [mockScript],
    toolProfile: 'full',
  });
  await macAgent.start();
  t.after(() => macAgent.stop());

  process.env.MOCK_TAG = 'WIN1';
  const winAgent = createDeviceAgent({
    hubUrl: `ws://127.0.0.1:${addr.port}/agent`,
    agentSecret: 'test-agent-secret',
    deviceName: 'win1',
    mcpCommand: process.execPath,
    mcpArgs: [mockScript],
    toolProfile: 'full',
  });
  await winAgent.start();
  t.after(() => winAgent.stop());

  try {
    let sessionId;
    const mcpCall = async (body) => {
      const r = await fetch(`${baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tokens.access_token}`,
          ...(sessionId ? { 'MCP-Session-Id': sessionId } : {}),
        },
        body: JSON.stringify(body),
      });
      assert.equal(r.status, 200);
      sessionId = r.headers.get('mcp-session-id');
      return r.json();
    };

    // 6. MCP initialize & tools/list
    const init = await mcpCall({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    assert.equal(init.result.serverInfo.name, 'remote-desktop-mcp-hub');
    assert.ok(sessionId);

    const list = await mcpCall({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
    const toolNames = list.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes('list_devices'));
    assert.ok(toolNames.includes('read_note'));

    // 7. list_devices & cross-device routing
    const devs = await mcpCall({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'list_devices', arguments: {} },
    });
    const parsedDevs = JSON.parse(devs.result.content[0].text);
    assert.equal(parsedDevs.onlineCount, 2);
    const health = await (await fetch(`${baseUrl}/health`)).json();
    assert.deepEqual(health, { status: 'ok', service: 'remote-desktop-mcp-hub' });

    const macRes = await mcpCall({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'read_note', arguments: { device: 'macbook', file: 'todo.md' } },
    });
    assert.equal(macRes.result.content[0].text, 'MAC:todo.md');

    const winRes = await mcpCall({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'read_note', arguments: { device: 'win1', file: 'report.docx' } },
    });
    assert.equal(winRes.result.content[0].text, 'WIN1:report.docx');

    // 8. Verify Dashboard auth, stats tracking, installer endpoints, and kick
    const dashUnauth = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(dashUnauth.status, 401);

    const loginRes = await fetch(`${baseUrl}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'test-admin-password' }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = (loginRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie.startsWith('rdc_admin_session='));

    const dashRes = await fetch(`${baseUrl}/api/dashboard`, { headers: { Cookie: cookie } });
    assert.equal(dashRes.status, 200);
    const dash = await dashRes.json();
    assert.equal(dash.onlineDevices.length, 2);
    assert.equal(dash.stats.totals.toolCalls, 3);
    assert.ok(dash.stats.totals.estimatedTotalTokens > 0);
    assert.equal(dash.stats.byClient[0].clientName, 'Gemini Test Client');
    assert.equal(dash.stats.recentCalls.length, 3);

    // Verify self-hosted installer endpoints
    const macSh = await (await fetch(`${baseUrl}/install/macos.sh`)).text();
    assert.match(macSh, /rdc/);
    const winPs1 = await (await fetch(`${baseUrl}/install/windows.ps1`)).text();
    assert.match(winPs1, /rdc\.cmd/);
    assert.ok(macSh.includes('agent.mjs" "$@"'));

    const ended = await fetch(`${baseUrl}/mcp`, {
      method: 'DELETE', headers: { Authorization: `Bearer ${tokens.access_token}`, 'MCP-Session-Id': sessionId },
    });
    assert.equal(ended.status, 204);
    const oldSession = await fetch(`${baseUrl}/mcp`, {
      headers: { Authorization: `Bearer ${tokens.access_token}`, 'MCP-Session-Id': sessionId },
    });
    assert.equal(oldSession.status, 404);

    const refresh = () => fetch(`${baseUrl}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', client_id: client.client_id, refresh_token: tokens.refresh_token }),
    });
    const refreshResponse = await refresh();
    assert.equal(refreshResponse.status, 200);
    assert.notEqual((await refreshResponse.json()).refresh_token, tokens.refresh_token);
    assert.equal((await refresh()).status, 400);
  } finally {
    macAgent.stop();
    winAgent.stop();
  }
});

test('replace a device connection without leaving an in-flight call waiting', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'remote-mcp-replace-'));
  const token = crypto.randomBytes(32).toString('base64url');
  const publicUrl = 'https://rdc.example.com';
  const agentSecret = 'test-device-secret-at-least-32-characters';
  fs.writeFileSync(path.join(tmpDir, 'oauth-store.json'), JSON.stringify({
    clients: { client: { client_id: 'client' } },
    tokens: { [token]: { client_id: 'client', resource: publicUrl + '/mcp', scope: 'mcp:tools', expires_at: Date.now() + 60_000 } },
  }));
  const hub = createHubServer({ port: 0, publicUrl, adminPassword: 'test-admin-password-at-least-24', agentSecret, dataDir: tmpDir });
  const { port } = await hub.start();
  t.after(async () => {
    await hub.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  async function connect() {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/agent`, { headers: { Authorization: `Bearer ${agentSecret}` } });
    await new Promise((resolve, reject) => {
      socket.once('error', reject);
      socket.once('open', () => socket.send(JSON.stringify({ type: 'register', deviceName: 'demo', tools: [{ name: 'read_file' }] })));
      socket.once('message', resolve);
    });
    return socket;
  }

  const old = await connect();
  const delivered = new Promise((resolve) => old.once('message', resolve));
  const pending = fetch(`http://127.0.0.1:${port}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'read_file' } }),
    signal: AbortSignal.timeout(3000),
  });
  await delivered;
  await connect();
  const response = await (await pending).json();
  assert.equal(response.result.isError, true);
  assert.match(response.result.content[0].text, /disconnected/);
});
