/**
 * Match routes. Paths and response shapes follow the Round 2 contract exactly:
 *
 *   GET  /api/matches
 *   GET  /api/matches/:id                      (summary used to load the app)
 *   GET  /api/matches/:id/balls?since=<seq>    -> { balls: [...] }
 *   POST /api/matches/:id/predictions          {innings, over, bucket}   fan
 *   GET  /api/matches/:id/predictions/me                                 fan
 *   GET  /api/matches/:id/leaderboard
 *   GET  /api/matches/:id/chat
 *   POST /api/matches/:id/chat                 {text}                    fan
 *   POST /api/matches/:id/ask                  {question} -> { answer }
 *   POST /api/matches/:id/simulate                                       admin
 */
import { Router } from 'express';
import { z } from 'zod';
import { BUCKETS } from '../../../shared/cricket.js';
import { parseBody } from '../http/validate.js';
import { badRequest, HttpError } from '../http/errors.js';
import { enforceLimit } from '../http/rateLimit.js';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { MAX_BALLS_PAGE } from '../services/balls.js';

const predictionSchema = z.object({
  innings: z.coerce.number().int().min(1),
  over: z.coerce.number().int().min(1),
  bucket: z.enum(BUCKETS, { message: `bucket must be one of ${BUCKETS.join(', ')}` }),
});

const chatSchema = z.object({
  text: z.string().trim().min(1, 'Message cannot be empty').max(280, 'Keep it under 280 characters'),
});

const askSchema = z.object({
  question: z.string().trim().min(3, 'Ask a question').max(300, 'Keep questions under 300 characters'),
});

const simulateSchema = z.object({
  action: z.enum(['step', 'pause', 'resume', 'speed']).default('step'),
  intervalMs: z.coerce.number().int().min(300).max(3000).optional(),
});

export function matchRoutes(ctx) {
  const { config, matches, balls, predictions, chat, ask, moderator, limiter, bus, getSimulator } = ctx;
  const r = Router();

  // 404 early for unknown matches on every :id route.
  r.param('id', async (req, _res, next, id) => {
    try {
      await matches.get(id);
      next();
    } catch (err) {
      next(err);
    }
  });

  r.get('/', async (_req, res) => {
    res.json({ matches: await matches.list() });
  });

  r.get('/:id', async (req, res) => {
    res.json(await matches.summary(req.params.id));
  });

  r.get('/:id/balls', async (req, res) => {
    const since = req.query.since === undefined ? 0 : Number(req.query.since);
    if (!Number.isInteger(since) || since < 0) throw badRequest('since must be a non-negative integer');
    const limit = req.query.limit === undefined ? MAX_BALLS_PAGE : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1) throw badRequest('limit must be a positive integer');
    // since=0 means "I have seen nothing": send the latest balls, up to now.
    // An explicit `limit` pages through the full history from the start.
    const fresh = since === 0 && req.query.limit === undefined;
    const list = fresh ? await balls.recent(req.params.id) : await balls.since(req.params.id, since, limit);
    res.json({
      balls: list,
      nextSince: list.length ? list[list.length - 1].seq : since,
      hasMore: !fresh && list.length === Math.min(limit, MAX_BALLS_PAGE),
    });
  });

  r.post('/:id/predictions', requireAuth, async (req, res) => {
    const body = parseBody(predictionSchema, req.body);
    const prediction = await predictions.create({ matchId: req.params.id, userId: req.user.id, ...body });
    res.status(201).json({ prediction });
  });

  r.get('/:id/predictions/me', requireAuth, async (req, res) => {
    res.json({ predictions: await predictions.mine(req.params.id, req.user.id) });
  });

  r.get('/:id/leaderboard', async (req, res) => {
    res.json({ matchId: req.params.id, leaderboard: await predictions.leaderboard(req.params.id) });
  });

  r.get('/:id/chat', async (req, res) => {
    res.json({ messages: await chat.recent(req.params.id) });
  });

  r.post('/:id/chat', requireAuth, async (req, res) => {
    // Order matters: validate, then rate limit (so blocked spam still counts), then moderate.
    const { text } = parseBody(chatSchema, req.body);
    await enforceLimit(limiter, `chat:${req.user.id}`, config.chatLimit, 'Slow down: max 5 messages per 10 seconds.');
    const verdict = await moderator.check(text);
    if (!verdict.allowed) {
      throw new HttpError(422, 'MESSAGE_BLOCKED', `Message blocked by moderation: ${verdict.reason}`, {
        reason: verdict.reason,
        source: verdict.source,
      });
    }
    const message = await chat.add({ matchId: req.params.id, user: req.user, text });
    await bus.publish(req.params.id, { type: 'chat', message });
    res.status(201).json({ message });
  });

  r.post('/:id/ask', async (req, res) => {
    const { question } = parseBody(askSchema, req.body);
    const key = req.user ? `ask:u${req.user.id}` : `ask:ip${req.ip}`;
    await enforceLimit(limiter, key, config.askLimit, 'Too many questions. Try again in a minute.');
    res.json(await ask.answer(req.params.id, question));
  });

  r.post('/:id/simulate', requireAuth, requireRole('admin'), async (req, res) => {
    const cmd = parseBody(simulateSchema, req.body);
    if (cmd.action === 'speed' && !cmd.intervalMs) throw badRequest('intervalMs is required for speed');
    const sim = getSimulator(req.params.id);
    if (sim) return res.json({ ok: true, simulator: await sim.control(cmd) });
    // The simulator runs on another instance: hand the command over via the bus.
    await bus.publishControl({ matchId: req.params.id, ...cmd });
    res.status(202).json({ ok: true, forwarded: true });
  });

  return r;
}
