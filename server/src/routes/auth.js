import { Router } from 'express';
import { z } from 'zod';
import { parseBody } from '../http/validate.js';
import { enforceLimit } from '../http/rateLimit.js';
import { requireAuth } from '../auth/middleware.js';
import { signToken } from '../auth/tokens.js';
import { forbidden, notFound } from '../http/errors.js';

const email = z.string().trim().toLowerCase().email('Enter a valid email').max(254);

const signupSchema = z.object({
  email,
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(40),
});

const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required').max(128),
});

export function authRoutes({ config, users, limiter }) {
  const r = Router();

  // Flood protection per IP on both endpoints (login also has a per-email limit).
  const limitAuth = (req) => enforceLimit(limiter, `auth:${req.ip}`, config.authLimit, 'Too many attempts. Wait a minute.');

  r.post('/signup', async (req, res) => {
    await limitAuth(req);
    const body = parseBody(signupSchema, req.body);
    const user = await users.signup(body);
    res.status(201).json({ token: signToken(user, config), user });
  });

  r.post('/login', async (req, res) => {
    await limitAuth(req);
    const body = parseBody(loginSchema, req.body);
    // Per-account limit: stops password guessing against one email.
    await enforceLimit(limiter, `login:${body.email}`, config.loginLimit, 'Too many attempts for this account. Wait a minute.');
    const user = await users.login(body);
    res.json({ token: signToken(user, config), user });
  });

  r.get('/me', requireAuth, async (req, res) => {
    const user = await users.byId(req.user.id);
    if (!user) throw notFound('User no longer exists');
    res.json({ user });
  });

  r.delete('/me', requireAuth, async (req, res) => {
    const user = await users.byId(req.user.id);
    if (!user) throw notFound('User no longer exists');
    // The demo logins are shared by everyone who tries the app.
    if ([config.adminEmail, config.fanEmail].includes(user.email)) throw forbidden('Demo accounts cannot be deleted');
    await users.remove(user.id);
    res.json({ ok: true });
  });

  return r;
}
