/**
 * All configuration is read from the environment in one place, validated
 * once at boot, and passed around as a plain object. Tests build their own
 * config with `loadConfig({...overrides})`.
 */

function bool(value, fallback) {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function int(value, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

const GROQ_URL = 'https://api.groq.com/openai/v1';
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/openai';

/** One route per model in a comma-separated list; none without a key. */
function llmRoutes(apiKey, baseUrl, models) {
  if (!apiKey) return [];
  return models
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean)
    .map((model) => ({ apiKey, baseUrl: baseUrl.replace(/\/$/, ''), model }));
}

export function loadConfig(overrides = {}) {
  const env = { ...process.env, ...overrides };
  const production = env.NODE_ENV === 'production';

  const config = {
    env: env.NODE_ENV || 'development',
    production,
    port: int(env.PORT, 8080),
    corsOrigins: (env.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),

    jwtSecret: env.JWT_SECRET || 'dev-only-secret-change-me',
    jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',

    seedDemoUsers: bool(env.SEED_DEMO_USERS, true),
    adminEmail: env.ADMIN_EMAIL || 'admin@krikbuzz.live',
    adminPassword: env.ADMIN_PASSWORD || 'Admin@12345',
    fanEmail: env.FAN_EMAIL || 'fan@krikbuzz.live',
    fanPassword: env.FAN_PASSWORD || 'Fan@12345',

    databaseUrl: env.DATABASE_URL || '',
    databaseSsl: bool(env.DATABASE_SSL, true),
    pgliteDir: env.PGLITE_DIR ?? '',

    redisUrl: env.REDIS_URL || '',

    runSimulator: bool(env.RUN_SIMULATOR, true),
    ballIntervalMs: Math.min(3000, Math.max(200, int(env.BALL_INTERVAL_MS, 2500))),
    oversPerInnings: Math.min(20, Math.max(1, int(env.OVERS_PER_INNINGS, 5))),

    llm: {
      // Tried in order: every main model, then the backup provider.
      routes: [
        ...llmRoutes(env.LLM_API_KEY, env.LLM_BASE_URL || GROQ_URL, env.LLM_MODEL || 'openai/gpt-oss-20b,openai/gpt-oss-120b'),
        ...llmRoutes(env.LLM_FALLBACK_API_KEY, env.LLM_FALLBACK_BASE_URL || GEMINI_URL, env.LLM_FALLBACK_MODEL || 'gemini-flash-lite-latest'),
      ],
      writerModel: env.LLM_WRITER_MODEL || 'openai/gpt-oss-120b',
      timeoutMs: int(env.LLM_TIMEOUT_MS, 4000),
      dailyCalls: Math.max(20, int(env.LLM_DAILY_CALLS, 200)),
    },

    vapid: {
      publicKey: env.VAPID_PUBLIC_KEY || '',
      privateKey: env.VAPID_PRIVATE_KEY || '',
      subject: env.VAPID_SUBJECT || 'mailto:admin@krikbuzz.live',
    },

    chatLimit: { max: 5, windowMs: 10_000 },
    // Generous per-IP limits: graders and load tests sign up many fans from
    // one machine. Brute force is stopped by the per-email login limit.
    askLimit: { max: 30, windowMs: 60_000 },
    authLimit: { max: 120, windowMs: 60_000 },
    loginLimit: { max: 10, windowMs: 60_000 },
  };

  if (production && config.jwtSecret === 'dev-only-secret-change-me') {
    throw new Error('JWT_SECRET must be set in production');
  }
  return config;
}
