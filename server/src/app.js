/**
 * Composition root: builds every service once and wires them together.
 * Nothing else creates services, which keeps dependencies explicit and lets
 * tests start a full server (in-memory DB, no network) with one call.
 *
 *   const kb = await createServer(config);
 *   await kb.listen(0);
 *   ...
 *   await kb.close();
 */
import http from 'node:http';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';

import { log } from './logger.js';
import { createDb } from './db/index.js';
import { errorHandler, notFound } from './http/errors.js';
import { createMemoryLimiter, createRedisLimiter } from './http/rateLimit.js';
import { authenticate } from './auth/middleware.js';
import { createUserService } from './services/users.js';
import { createBallService } from './services/balls.js';
import { createMatchService, DEMO_MATCH_ID } from './services/matches.js';
import { createPredictionService } from './services/predictions.js';
import { createChatService } from './services/chat.js';
import { createLocalBus, createRedisBus } from './realtime/bus.js';
import { createHub } from './realtime/hub.js';
import { createLlm } from './ai/llm.js';
import { createLineBank } from './ai/lineBank.js';
import { createCommentator } from './ai/commentary.js';
import { createModerator } from './ai/moderation.js';
import { createAsk } from './ai/ask.js';
import { createSummarizer } from './ai/summary.js';
import { createPush } from './push/webpush.js';
import { createSimulator } from './simulator/runner.js';
import { authRoutes } from './routes/auth.js';
import { matchRoutes } from './routes/matches.js';
import { pushRoutes } from './routes/push.js';

// Pages the web app knows (web/src/main.jsx). Anything else is a real 404.
const PAGES = new Set(['/', '/privacy', '/terms']);
const WEB_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../web/dist');

export async function createServer(config) {
  // ---- infrastructure ----
  const db = await createDb(config);
  const bus = config.redisUrl ? await createRedisBus(config.redisUrl) : createLocalBus();
  const limiter = bus.redis ? createRedisLimiter(bus.redis) : createMemoryLimiter();
  const llm = createLlm(config.llm, limiter);

  // ---- domain services ----
  const users = createUserService(db);
  const balls = createBallService(db);
  const matches = createMatchService(db, balls);
  const predictions = createPredictionService(db, balls);
  const chat = createChatService(db);
  const push = createPush({ config, db });

  // ---- AI ----
  const lineBank = createLineBank({ db, llm });
  const commentator = createCommentator({ llm, balls, bus, lineBank });
  const moderator = createModerator(llm);
  const ask = createAsk({ llm, matches, balls });
  const summarizer = createSummarizer({ db, llm, balls, bus });

  // ---- seed ----
  await matches.ensureDemo(config.oversPerInnings);
  if (config.seedDemoUsers) {
    await users.upsertSeed({ email: config.adminEmail, password: config.adminPassword, name: 'Match Admin', role: 'admin' });
    await users.upsertSeed({ email: config.fanEmail, password: config.fanPassword, name: 'Demo Fan', role: 'fan' });
  }

  // ---- simulator (one instance only) ----
  const simulators = new Map();
  if (config.runSimulator) {
    simulators.set(
      DEMO_MATCH_ID,
      createSimulator({ db, matchId: DEMO_MATCH_ID, config, balls, predictions, bus, commentator, summarizer, push }),
    );
  }
  const getSimulator = (id) => simulators.get(id) ?? null;
  bus.onControl((cmd) => getSimulator(cmd.matchId)?.control(cmd).catch((err) => log.warn('control failed', { err: err.message })));

  // ---- HTTP ----
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'connect-src': ["'self'", 'ws:', 'wss:'],
          'img-src': ["'self'", 'data:'],
        },
      },
    }),
  );
  if (config.corsOrigins.length) app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: '16kb' }));
  app.use(authenticate(config));

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  app.get('/api/metrics', (_req, res) =>
    res.json({
      instance: process.env.INSTANCE_ID ?? process.pid,
      uptimeSeconds: Math.round(process.uptime()),
      ws: hub.stats(),
      bus: bus.kind,
      db: db.kind,
      llm: { enabled: llm.enabled, models: llm.models, ...llm.stats },
      commentaryBacklog: commentator.backlog,
      simulator: getSimulator(DEMO_MATCH_ID)?.status() ?? { runningHere: false },
    }),
  );

  const ctx = { config, users, matches, balls, predictions, chat, ask, moderator, limiter, bus, push, getSimulator };
  app.use('/api/auth', authRoutes(ctx));
  app.use('/api/matches', matchRoutes(ctx));
  app.use('/api/push', pushRoutes(ctx));
  app.use('/api', (_req, _res, next) => next(notFound('No such API endpoint')));

  // Serve the built web app (single deploy: API + WebSocket + UI on one origin).
  if (existsSync(WEB_DIST)) {
    app.use(
      express.static(WEB_DIST, {
        index: false,
        maxAge: '1h',
        // Built files have a hash in their name, so they never change.
        setHeaders: (res, file) => {
          if (file.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
        },
      }),
    );
    app.use((req, res, next) => {
      if (!['GET', 'HEAD'].includes(req.method) || req.path.startsWith('/api') || req.path === '/ws') return next();
      const known = PAGES.has(req.path.replace(/(.)\/$/, '$1'));
      res.status(known ? 200 : 404).set('Cache-Control', 'no-cache').sendFile(path.join(WEB_DIST, 'index.html'));
    });
  }
  app.use(errorHandler(log));

  const server = http.createServer(app);
  // Caddy keeps idle connections for 2 minutes. If we closed them first, a
  // request sent at that moment would fail, so we wait longer than it does.
  server.keepAliveTimeout = 130_000;
  const hub = createHub({ server, balls, matches });

  // Every event (from this instance or, via Redis, from others) reaches local fans.
  bus.onEvent(({ matchId, msg }) => {
    if (msg.type === 'ball' || msg.type === 'commentary' || msg.type === 'innings_summary') matches.invalidate(matchId);
    hub.broadcast(matchId, msg);
  });

  // Tell every instance that this one has fans, so AI calls are worth making.
  const presence = setInterval(() => {
    for (const matchId of hub.watchedMatches()) bus.markWatched(matchId).catch(() => {});
  }, 5_000);
  presence.unref();

  return {
    app,
    server,
    ctx: { ...ctx, db, hub, llm, commentator, summarizer, simulators },
    async listen(port = config.port, { startSimulator = true } = {}) {
      await new Promise((resolve) => server.listen(port, resolve));
      if (startSimulator) for (const sim of simulators.values()) sim.start();
      const actual = server.address().port;
      log.info('krikbuzz live listening', { port: actual, db: db.kind, bus: bus.kind, llm: llm.enabled, simulator: simulators.size > 0 });
      return actual;
    },
    async close() {
      clearInterval(presence);
      for (const sim of simulators.values()) await sim.stop();
      await hub.close();
      await new Promise((resolve) => server.close(resolve));
      server.closeAllConnections?.();
      limiter.close();
      await bus.close();
      await db.close();
    },
  };
}
