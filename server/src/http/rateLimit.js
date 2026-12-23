/**
 * Sliding-window rate limiter.
 *
 * `hit(key, max, windowMs)` records one attempt and says whether it is allowed.
 * A sliding window (not a fixed one) means a fan can never burst 10 messages
 * across a window boundary: at any moment, at most `max` attempts exist in
 * the last `windowMs`.
 *
 * Two backends with the same interface:
 * - memory: one Map per process (fine for a single instance).
 * - redis:  a sorted set per key, so the limit holds across instances (G1).
 */
import { HttpError } from './errors.js';

export function createMemoryLimiter() {
  const hits = new Map(); // key -> { list: timestamps[], windowMs }

  // Drop idle keys so memory does not grow forever.
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [key, { list, windowMs }] of hits) if (!list.length || now - list[list.length - 1] > windowMs) hits.delete(key);
  }, 60_000);
  sweep.unref();

  return {
    async hit(key, max, windowMs) {
      const now = Date.now();
      const list = (hits.get(key)?.list ?? []).filter((t) => now - t < windowMs);
      if (list.length >= max) {
        hits.set(key, { list, windowMs });
        return { allowed: false, retryAfterMs: windowMs - (now - list[0]) };
      }
      list.push(now);
      hits.set(key, { list, windowMs });
      return { allowed: true, remaining: max - list.length };
    },
    close() {
      clearInterval(sweep);
    },
  };
}

// Check-and-add runs as ONE atomic Lua script, so two requests racing on two
// different instances cannot both take the last slot.
const SLIDING_WINDOW_LUA = `
local key, now, window, max, member = KEYS[1], tonumber(ARGV[1]), tonumber(ARGV[2]), tonumber(ARGV[3]), ARGV[4]
redis.call('ZREMRANGEBYSCORE', key, 0, now - window)
local count = redis.call('ZCARD', key)
if count >= max then
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  return {0, window - (now - tonumber(oldest[2]))}
end
redis.call('ZADD', key, now, member)
redis.call('PEXPIRE', key, window)
return {1, max - count - 1}
`;

export function createRedisLimiter(redis) {
  return {
    async hit(key, max, windowMs) {
      const now = Date.now();
      const member = `${now}-${Math.random().toString(36).slice(2, 10)}`;
      const [allowed, value] = await redis.eval(SLIDING_WINDOW_LUA, 1, `rl:${key}`, now, windowMs, max, member);
      return allowed === 1 ? { allowed: true, remaining: value } : { allowed: false, retryAfterMs: value };
    },
    close() {},
  };
}

/** Throw a 429 with Retry-After when the limit is hit. */
export async function enforceLimit(limiter, key, { max, windowMs }, message) {
  const r = await limiter.hit(key, max, windowMs);
  if (!r.allowed) {
    const seconds = Math.max(1, Math.ceil(r.retryAfterMs / 1000));
    const err = new HttpError(429, 'RATE_LIMITED', message ?? `Too many requests. Try again in ${seconds}s.`, {
      retryAfterSeconds: seconds,
    });
    err.headers = { 'Retry-After': String(seconds) };
    throw err;
  }
}
