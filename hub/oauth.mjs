import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ACCESS_TOKEN_TTL_SEC = 3600;
const REFRESH_TOKEN_TTL_SEC = 90 * 24 * 3600; // 90 days
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes
const MAX_CLIENTS = 1000;
const PKCE_CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
const PKCE_VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;
const CLIENT_AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic'];

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(str = '') {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sha256Base64Url(input) {
  return crypto.createHash('sha256').update(input).digest('base64url');
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendHtml(res, status, html) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
  });
  res.end(html);
}

async function readBody(req, maxBytes = 64 * 1024) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function parseRequestParams(req) {
  const raw = await readBody(req);
  const ct = (req.headers['content-type'] || '').toLowerCase();
  if (ct.includes('application/json')) {
    const params = raw ? JSON.parse(raw) : {};
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new Error('Expected an object');
    }
    return params;
  }
  return Object.fromEntries(new URLSearchParams(raw).entries());
}

function isValidRedirectUri(value) {
  if (typeof value !== 'string' || value.length > 2048 || value.includes('#')) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password) return false;
    return url.protocol === 'https:' || (
      url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export function createOAuthProvider({ publicUrl, checkAdminPassword, dataDir }) {
  const issuer = publicUrl.replace(/\/+$/, '');
  const resource = `${issuer}/mcp`;
  const storePath = path.join(dataDir, 'oauth-store.json');

  // shortcut: file-backed JSON store is fine for single-admin self-hosting; move to SQLite/Redis if multi-tenant
  const store = {
    clients: Object.create(null),
    tokens: Object.create(null),
    refreshTokens: Object.create(null),
  };
  const authCodes = new Map(); // code -> { client_id, redirect_uri, code_challenge, code_challenge_method, scope, resource, expires_at }

  function loadStore() {
    try {
      if (!fs.existsSync(storePath)) return;
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      Object.assign(store.clients, parsed.clients || {});
      Object.assign(store.tokens, parsed.tokens || {});
      Object.assign(store.refreshTokens, parsed.refreshTokens || {});
    } catch (err) {
      console.error('[oauth] failed to load store:', err.message);
    }
  }

  function saveStore() {
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const now = Date.now();
    for (const [k, v] of Object.entries(store.tokens)) {
      if (v.expires_at < now) delete store.tokens[k];
    }
    for (const [k, v] of Object.entries(store.refreshTokens)) {
      if (v.expires_at < now) delete store.refreshTokens[k];
    }
    const tmp = `${storePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, storePath);
  }

  loadStore();

  function verifyAccessToken(authHeader) {
    if (!/^Bearer /i.test(authHeader)) return null;
    const token = authHeader.slice(7).trim();
    const record = store.tokens[token];
    if (!record || record.resource !== resource || record.scope !== 'mcp:tools') return null;
    if (record.expires_at < Date.now()) {
      delete store.tokens[token];
      saveStore();
      return null;
    }
    const client = store.clients[record.client_id];
    if (!client) return null;
    return {
      ...record,
      client_name: client?.client_name || record.client_id || 'Unknown AI Client',
    };
  }

  function validateAuthorization(params) {
    const client = store.clients[params.client_id];
    if (!client || !isValidRedirectUri(params.redirect_uri) || !client.redirect_uris.includes(params.redirect_uri)) {
      return 'Invalid client or redirect URI';
    }
    if (params.response_type !== 'code') return 'Unsupported response_type';
    if (params.code_challenge_method !== 'S256' || typeof params.code_challenge !== 'string' ||
      !PKCE_CHALLENGE.test(params.code_challenge)) return 'PKCE S256 is required';
    if (params.resource && params.resource !== resource) return 'Invalid resource';
    if (params.scope && params.scope !== 'mcp:tools') return 'Invalid scope';
    return '';
  }

  function renderAuthorizePage(params, errorMsg = '') {
    const client = store.clients[params.client_id];
    const clientName = client?.client_name || params.client_id || 'AI Client';
    const hiddenFields = [
      'client_id',
      'redirect_uri',
      'response_type',
      'scope',
      'state',
      'code_challenge',
      'code_challenge_method',
      'resource',
    ]
      .filter((k) => params[k] !== undefined && params[k] !== '')
      .map((k) => `<input type="hidden" name="${escapeHtml(k)}" value="${escapeHtml(params[k])}">`)
      .join('\n');

    return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>授权连接 Remote Desktop MCP</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f172a; color: #e2e8f0; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 16px; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 14px; padding: 28px; max-width: 420px; width: 100%; box-shadow: 0 20px 50px rgba(0,0,0,.4); }
    h1 { font-size: 20px; margin: 0 0 8px; }
    .meta { font-size: 13px; color: #94a3b8; margin-bottom: 18px; line-height: 1.5; word-break: break-all; }
    .err { background: #7f1d1d; color: #fecaca; padding: 10px 12px; border-radius: 8px; font-size: 13px; margin-bottom: 14px; }
    label { display: block; font-size: 13px; margin-bottom: 6px; color: #cbd5e1; }
    input[type=password] { width: 100%; box-sizing: border-box; padding: 10px 12px; border-radius: 8px; border: 1px solid #475569; background: #0f172a; color: #f8fafc; font-size: 15px; margin-bottom: 16px; }
    button { width: 100%; padding: 11px; border: 0; border-radius: 8px; background: #3b82f6; color: #fff; font-size: 15px; font-weight: 600; cursor: pointer; }
    button:hover { background: #2563eb; }
  </style>
</head>
<body>
  <div class="card">
    <h1>授权连接你的远程电脑</h1>
    <div class="meta">
      应用：<strong>${escapeHtml(clientName)}</strong><br>
      回调：<code>${escapeHtml(params.redirect_uri || '')}</code><br>
      授权后，该客户端可以调用已上线设备公开的工具。工具权限由设备端设置。
    </div>
    ${errorMsg ? `<div class="err">${escapeHtml(errorMsg)}</div>` : ''}
    <form method="POST" action="/oauth/authorize">
      ${hiddenFields}
      <label for="password">管理员授权密码（ADMIN_PASSWORD）</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
      <button type="submit">允许连接</button>
    </form>
  </div>
</body>
</html>`;
  }

  async function handleRequest(req, res, url) {
    const { pathname } = url;

    // RFC 9728 Protected Resource Metadata
    if (
      req.method === 'GET' &&
      (pathname === '/.well-known/oauth-protected-resource' ||
        pathname === '/.well-known/oauth-protected-resource/mcp')
    ) {
      sendJson(res, 200, {
        resource,
        authorization_servers: [issuer],
        scopes_supported: ['mcp:tools'],
        bearer_methods_supported: ['header'],
      });
      return true;
    }

    // RFC 8414 Authorization Server Metadata
    if (
      req.method === 'GET' &&
      (pathname === '/.well-known/oauth-authorization-server' ||
        pathname === '/.well-known/openid-configuration')
    ) {
      sendJson(res, 200, {
        issuer,
        authorization_endpoint: `${issuer}/oauth/authorize`,
        token_endpoint: `${issuer}/oauth/token`,
        registration_endpoint: `${issuer}/oauth/register`,
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: CLIENT_AUTH_METHODS,
        scopes_supported: ['mcp:tools'],
      });
      return true;
    }

    // RFC 7591 Dynamic Client Registration
    if (req.method === 'POST' && pathname === '/oauth/register') {
      let body;
      try {
        body = await parseRequestParams(req);
      } catch {
        sendJson(res, 400, { error: 'invalid_client_metadata', error_description: 'Invalid JSON' });
        return true;
      }

      const redirectUris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
      if (redirectUris.length === 0 || redirectUris.length > 10 || !redirectUris.every(isValidRedirectUri)) {
        sendJson(res, 400, {
          error: 'invalid_redirect_uri',
          error_description: 'Provide 1–10 HTTPS or HTTP loopback callback URLs without fragments or credentials',
        });
        return true;
      }

      const authMethod = body.token_endpoint_auth_method || 'none';
      if (!CLIENT_AUTH_METHODS.includes(authMethod)) {
        sendJson(res, 400, { error: 'invalid_client_metadata', error_description: 'Unsupported token endpoint authentication method' });
        return true;
      }
      if (Object.keys(store.clients).length >= MAX_CLIENTS) {
        sendJson(res, 429, { error: 'registration_limit_reached' });
        return true;
      }
      const clientId = `mcp_${randomToken(12)}`;
      const clientSecret = authMethod === 'none' ? undefined : randomToken(24);
      const record = {
        client_id: clientId,
        ...(clientSecret ? { client_secret: clientSecret } : {}),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: typeof body.client_name === 'string' ? body.client_name.trim().slice(0, 128) || 'MCP Client' : 'MCP Client',
        redirect_uris: redirectUris,
        grant_types: body.grant_types || ['authorization_code', 'refresh_token'],
        response_types: body.response_types || ['code'],
        token_endpoint_auth_method: authMethod,
      };
      store.clients[clientId] = record;
      saveStore();
      sendJson(res, 201, record);
      return true;
    }

    // OAuth 2.1 Authorization Endpoint (GET form)
    if (req.method === 'GET' && pathname === '/oauth/authorize') {
      const params = Object.fromEntries(url.searchParams.entries());
      const error = validateAuthorization(params);
      if (error) {
        sendHtml(res, 400, `<h1>${escapeHtml(error)}</h1>`);
        return true;
      }
      sendHtml(res, 200, renderAuthorizePage(params));
      return true;
    }

    // OAuth 2.1 Authorization Endpoint (POST approval)
    if (req.method === 'POST' && pathname === '/oauth/authorize') {
      let params;
      try {
        params = await parseRequestParams(req);
      } catch {
        sendJson(res, 400, { error: 'invalid_request' });
        return true;
      }
      const error = validateAuthorization(params);
      if (error) {
        sendHtml(res, 400, `<h1>${escapeHtml(error)}</h1>`);
        return true;
      }

      const status = checkAdminPassword(params.password);
      if (status !== 200) {
        sendHtml(res, status, renderAuthorizePage(params, status === 429 ? '尝试次数过多，请稍后再试。' : '密码错误，请重新输入。'));
        return true;
      }

      const code = randomToken(24);
      for (const [key, record] of authCodes) {
        if (record.expires_at <= Date.now()) authCodes.delete(key);
      }
      authCodes.set(code, {
        client_id: params.client_id,
        redirect_uri: params.redirect_uri,
        code_challenge: params.code_challenge,
        scope: 'mcp:tools',
        resource,
        expires_at: Date.now() + AUTH_CODE_TTL_MS,
      });

      const redirect = new URL(params.redirect_uri);
      redirect.searchParams.set('code', code);
      if (params.state) redirect.searchParams.set('state', params.state);
      res.writeHead(302, { Location: redirect.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      res.end();
      return true;
    }

    // OAuth 2.1 Token Endpoint
    if (req.method === 'POST' && pathname === '/oauth/token') {
      let params;
      try {
        params = await parseRequestParams(req);
      } catch {
        sendJson(res, 400, { error: 'invalid_request' });
        return true;
      }
      if (params.resource && params.resource !== resource) {
        sendJson(res, 400, { error: 'invalid_target' });
        return true;
      }

      // Extract client credentials from Basic header or form body
      let clientId = params.client_id;
      let clientSecret = params.client_secret;
      const authHeader = req.headers.authorization || '';
      const usesBasic = /^Basic /i.test(authHeader);
      if (usesBasic) {
        const decoded = Buffer.from(authHeader.slice(6), 'base64').toString('utf8');
        const idx = decoded.indexOf(':');
        try {
          if (idx < 0) throw new Error('Malformed Basic authentication');
          clientId = decodeURIComponent(decoded.slice(0, idx).replaceAll('+', ' '));
          clientSecret = decodeURIComponent(decoded.slice(idx + 1).replaceAll('+', ' '));
        } catch {
          sendJson(res, 401, { error: 'invalid_client' });
          return true;
        }
      }

      const client = store.clients[clientId];
      if (!client) {
        sendJson(res, 401, { error: 'invalid_client', error_description: 'Unknown client_id' });
        return true;
      }
      const authMethod = usesBasic ? 'client_secret_basic' : clientSecret ? 'client_secret_post' : 'none';
      if (authMethod !== client.token_endpoint_auth_method ||
        (client.client_secret && !safeEqual(clientSecret, client.client_secret))) {
        sendJson(res, 401, { error: 'invalid_client', error_description: 'Invalid client_secret' });
        return true;
      }

      if (params.grant_type === 'authorization_code') {
        const record = authCodes.get(params.code);
        authCodes.delete(params.code);
        if (!record || record.expires_at < Date.now() || record.client_id !== clientId) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid or expired code' });
          return true;
        }
        if (params.redirect_uri !== record.redirect_uri) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'redirect_uri mismatch' });
          return true;
        }
        // Verify PKCE S256
        if (typeof params.code_verifier !== 'string' || !PKCE_VERIFIER.test(params.code_verifier) ||
          !safeEqual(sha256Base64Url(params.code_verifier), record.code_challenge)) {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'PKCE verification failed' });
          return true;
        }

        const accessToken = randomToken(32);
        const refreshToken = randomToken(32);
        const now = Date.now();
        store.tokens[accessToken] = {
          client_id: clientId,
          scope: record.scope,
          resource: record.resource,
          expires_at: now + ACCESS_TOKEN_TTL_SEC * 1000,
        };
        store.refreshTokens[refreshToken] = {
          client_id: clientId,
          scope: record.scope,
          resource: record.resource,
          expires_at: now + REFRESH_TOKEN_TTL_SEC * 1000,
        };
        saveStore();

        sendJson(res, 200, {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: ACCESS_TOKEN_TTL_SEC,
          refresh_token: refreshToken,
          scope: record.scope,
        });
        return true;
      }

      if (params.grant_type === 'refresh_token') {
        const record = store.refreshTokens[params.refresh_token];
        if (!record || record.expires_at < Date.now() || record.client_id !== clientId ||
          record.resource !== resource || record.scope !== 'mcp:tools') {
          sendJson(res, 400, { error: 'invalid_grant', error_description: 'Invalid refresh_token' });
          return true;
        }
        const accessToken = randomToken(32);
        const nextRefreshToken = randomToken(32);
        delete store.refreshTokens[params.refresh_token];
        store.refreshTokens[nextRefreshToken] = { ...record };
        store.tokens[accessToken] = {
          client_id: clientId,
          scope: record.scope,
          resource: record.resource,
          expires_at: Date.now() + ACCESS_TOKEN_TTL_SEC * 1000,
        };
        saveStore();
        sendJson(res, 200, {
          access_token: accessToken,
          token_type: 'Bearer',
          expires_in: ACCESS_TOKEN_TTL_SEC,
          refresh_token: nextRefreshToken,
          scope: record.scope,
        });
        return true;
      }

      sendJson(res, 400, { error: 'unsupported_grant_type' });
      return true;
    }

    return false;
  }

  return { handleRequest, verifyAccessToken };
}
