import assert from 'node:assert/strict';
import WebSocket from 'ws';

const url = new URL(process.argv[2] ?? '');
assert.equal(url.href, url.origin + '/', 'Pass the Hub origin without a path');
const health = await fetch(new URL('/health', url), { signal: AbortSignal.timeout(10_000) });
assert.equal(health.status, 200);
assert.equal((await health.json()).status, 'ok');
console.log('OK /health');

const mcp = await fetch(new URL('/mcp', url), {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
  signal: AbortSignal.timeout(10_000),
});
assert.equal(mcp.status, 401);
const discovery = mcp.headers.get('www-authenticate')?.match(/resource_metadata="([^"]+)"/)?.[1];
assert.ok(discovery, 'Missing protected resource metadata');
assert.equal(new URL(discovery).origin, url.origin);
const metadata = await fetch(discovery, { signal: AbortSignal.timeout(10_000) });
assert.equal(metadata.status, 200);
const resource = await metadata.json();
assert.equal(resource.resource, new URL('/mcp', url).href);
assert.ok(resource.authorization_servers.includes(url.origin));
const issuerResponse = await fetch(new URL('/.well-known/oauth-authorization-server', url), { signal: AbortSignal.timeout(10_000) });
assert.equal(issuerResponse.status, 200);
const issuer = await issuerResponse.json();
assert.equal(issuer.issuer, url.origin);
assert.ok(issuer.code_challenge_methods_supported.includes('S256'));
console.log('OK /mcp requires OAuth and advertises the correct HTTPS origin and PKCE');

const agent = new URL('/agent', url);
agent.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
await new Promise((resolve, reject) => {
  const socket = new WebSocket(agent, { handshakeTimeout: 10_000 });
  socket.on('error', reject);
  socket.on('unexpected-response', (_request, response) => {
    response.resume();
    if (response.statusCode === 401) resolve();
    else reject(new Error(`Expected agent endpoint to return 401, got ${response.statusCode}`));
  });
  socket.on('open', () => {
    socket.close();
    reject(new Error('Agent endpoint accepted an unauthenticated connection'));
  });
});
console.log('OK /agent rejects requests without an agent key');
