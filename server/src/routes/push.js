import { Router } from 'express';
import { z } from 'zod';
import { parseBody } from '../http/validate.js';
import { HttpError } from '../http/errors.js';

const subscribeSchema = z.object({
  matchId: z.string().min(1).max(64),
  subscription: z.object({
    endpoint: z.string().url().max(1000),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
  }),
});

export function pushRoutes({ push, matches }) {
  const r = Router();

  r.get('/public-key', (_req, res) => {
    res.json({ enabled: push.enabled, publicKey: push.publicKey });
  });

  r.post('/subscribe', async (req, res) => {
    if (!push.enabled) throw new HttpError(503, 'PUSH_DISABLED', 'Push notifications are not configured on this server');
    const { matchId, subscription } = parseBody(subscribeSchema, req.body);
    await matches.get(matchId);
    await push.subscribe(matchId, req.user?.id, subscription);
    res.status(201).json({ ok: true });
  });

  r.post('/unsubscribe', async (req, res) => {
    const endpoint = String(req.body?.endpoint ?? '');
    if (endpoint) await push.unsubscribe(endpoint);
    res.json({ ok: true });
  });

  return r;
}
