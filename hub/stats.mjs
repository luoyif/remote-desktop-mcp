import fs from 'node:fs';
import path from 'node:path';

const MAX_RECENT_CALLS = 100;
const MAX_TRACKED_SESSIONS = 1000;

// Rough token estimate (~3.5 chars/token across mixed English/Chinese/JSON)
export function estimateTokens(value) {
  if (value === undefined || value === null) return 0;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return Math.max(1, Math.ceil(text.length / 3.5));
}

export function createStatsTracker({ dataDir }) {
  const statsPath = path.join(dataDir, 'stats.json');

  const state = {
    startedAt: new Date().toISOString(),
    totals: {
      sessions: 0,
      toolCalls: 0,
      toolErrors: 0,
      estimatedInputTokens: 0,
      estimatedOutputTokens: 0,
    },
    byClient: Object.create(null),
    byDevice: Object.create(null),
    recentCalls: [], // newest first, capped at MAX_RECENT_CALLS
  };

  const seenSessions = new Set();

  function load() {
    try {
      if (!fs.existsSync(statsPath)) return;
      const saved = JSON.parse(fs.readFileSync(statsPath, 'utf8'));
      if (saved.totals) Object.assign(state.totals, saved.totals);
      if (saved.byClient) Object.assign(state.byClient, saved.byClient);
      if (saved.byDevice) Object.assign(state.byDevice, saved.byDevice);
      if (Array.isArray(saved.recentCalls)) {
        state.recentCalls = saved.recentCalls.slice(0, MAX_RECENT_CALLS);
      }
    } catch (err) {
      console.error('[stats] failed to load:', err.message);
    }
  }

  let saveTimer = null;
  function scheduleSave() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveNow();
    }, 500);
    saveTimer.unref();
  }

  function saveNow() {
    try {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const tmp = `${statsPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
      fs.renameSync(tmp, statsPath);
    } catch (err) {
      console.error('[stats] failed to save:', err.message);
    }
  }

  function ensureClient(clientName) {
    const key = (clientName || 'Unknown AI Client').trim().slice(0, 128);
    if (!state.byClient[key]) {
      state.byClient[key] = {
        clientName: key,
        sessions: 0,
        toolCalls: 0,
        toolErrors: 0,
        estimatedInputTokens: 0,
        estimatedOutputTokens: 0,
        lastSeenAt: new Date().toISOString(),
      };
    }
    return state.byClient[key];
  }

  function ensureDevice(deviceName) {
    const key = (deviceName || 'hub').trim().slice(0, 128);
    if (!state.byDevice[key]) {
      state.byDevice[key] = {
        deviceName: key,
        toolCalls: 0,
        toolErrors: 0,
        estimatedTokens: 0,
        lastSeenAt: new Date().toISOString(),
      };
    }
    return state.byDevice[key];
  }

  function recordSession(sessionId, clientName) {
    if (!sessionId || seenSessions.has(sessionId)) return;
    if (seenSessions.size >= MAX_TRACKED_SESSIONS) {
      const first = seenSessions.values().next().value;
      seenSessions.delete(first);
    }
    seenSessions.add(sessionId);
    const now = new Date().toISOString();
    state.totals.sessions += 1;
    const c = ensureClient(clientName);
    c.sessions += 1;
    c.lastSeenAt = now;
    scheduleSave();
  }

  function recordToolCall({ sessionId, clientName, deviceName, toolName, args, result, durationMs, isError }) {
    const now = new Date().toISOString();
    if (sessionId) recordSession(sessionId, clientName);

    const inputTokens = estimateTokens(args);
    const outputTokens = estimateTokens(result);
    const totalTokens = inputTokens + outputTokens;

    state.totals.toolCalls += 1;
    if (isError) state.totals.toolErrors += 1;
    state.totals.estimatedInputTokens += inputTokens;
    state.totals.estimatedOutputTokens += outputTokens;

    const c = ensureClient(clientName);
    c.toolCalls += 1;
    if (isError) c.toolErrors += 1;
    c.estimatedInputTokens += inputTokens;
    c.estimatedOutputTokens += outputTokens;
    c.lastSeenAt = now;

    const d = ensureDevice(deviceName);
    d.toolCalls += 1;
    if (isError) d.toolErrors += 1;
    d.estimatedTokens += totalTokens;
    d.lastSeenAt = now;

    state.recentCalls.unshift({
      time: now,
      client: c.clientName,
      device: d.deviceName,
      tool: toolName,
      durationMs: Math.round(durationMs),
      status: isError ? 'error' : 'ok',
      inputTokens,
      outputTokens,
    });
    if (state.recentCalls.length > MAX_RECENT_CALLS) {
      state.recentCalls.length = MAX_RECENT_CALLS;
    }

    scheduleSave();
  }

  function getSnapshot() {
    return {
      startedAt: state.startedAt,
      totals: {
        ...state.totals,
        estimatedTotalTokens: state.totals.estimatedInputTokens + state.totals.estimatedOutputTokens,
      },
      byClient: Object.values(state.byClient).sort((a, b) => b.toolCalls - a.toolCalls),
      byDevice: Object.values(state.byDevice).sort((a, b) => b.toolCalls - a.toolCalls),
      recentCalls: state.recentCalls.slice(0, 50),
    };
  }

  load();
  return { recordSession, recordToolCall, getSnapshot, saveNow };
}
