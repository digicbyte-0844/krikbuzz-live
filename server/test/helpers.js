/**
 * Test harness: a complete server (in-memory Postgres via PGlite, local bus,
 * no LLM) on a random port. The simulator is NOT started on a timer; tests
 * bowl balls explicitly with `bowl(n)` so every assertion is deterministic.
 */
import WebSocket from 'ws';
import { loadConfig } from '../src/config.js';
import { createServer } from '../src/app.js';

process.env.NODE_ENV = 'test';

export async function startTestServer(overrides = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    PGLITE_DIR: '',
    DATABASE_URL: '',
    REDIS_URL: '',
    LLM_API_KEY: '',
    LLM_FALLBACK_API_KEY: '',
    VAPID_PUBLIC_KEY: '',
    VAPID_PRIVATE_KEY: '',
    RUN_SIMULATOR: 'true',
    OVERS_PER_INNINGS: '2',
    JWT_SECRET: 'test-secret',
    ...overrides,
  });
  const kb = await createServer(config);
  const port = await kb.listen(0, { startSimulator: false });
  const base = `http://127.0.0.1:${port}`;
  const sim = kb.ctx.simulators.get('demo');

  async function api(method, path, { body, token } = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null, headers: res.headers };
  }

  let userCounter = 0;
  async function signup(name = 'Fan') {
    userCounter += 1;
    const email = `fan${userCounter}-${Date.now()}@test.dev`;
    const res = await api('POST', '/api/auth/signup', { body: { email, password: 'password123', name } });
    return { token: res.body.token, user: res.body.user };
  }

  async function adminToken() {
    const res = await api('POST', '/api/auth/login', {
      body: { email: config.adminEmail, password: config.adminPassword },
    });
    return res.body.token;
  }

  async function bowl(n = 1) {
    const out = [];
    for (let i = 0; i < n; i += 1) out.push(await sim.bowl());
    return out;
  }

  /** Bowl until a ball with the given event appears (or the limit is hit). */
  async function bowlUntil(predicate, limit = 500) {
    for (let i = 0; i < limit; i += 1) {
      const ball = await sim.bowl();
      if (predicate(ball)) return ball;
    }
    throw new Error('bowlUntil: condition never met');
  }

  function connect(query) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
    const messages = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      msg.receivedAt = Date.now();
      messages.push(msg);
      for (const w of [...waiters]) if (w.check()) waiters.splice(waiters.indexOf(w), 1);
    });
    const opened = new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
      ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    });
    /** Resolve when `predicate(messages)` is true. */
    function waitFor(predicate, timeoutMs = 3000) {
      return new Promise((resolve, reject) => {
        const w = {
          check: () => {
            if (!predicate(messages)) return false;
            clearTimeout(w.timer);
            resolve(messages);
            return true;
          },
        };
        w.timer = setTimeout(() => reject(new Error('waitFor timed out')), timeoutMs);
        if (!w.check()) waiters.push(w);
      });
    }
    return { ws, messages, opened, waitFor, balls: () => messages.filter((m) => m.type === 'ball') };
  }

  return { kb, config, base, port, api, signup, adminToken, bowl, bowlUntil, connect, close: () => kb.close() };
}
