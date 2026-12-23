/**
 * Tiny structured logger: one JSON line per event in production (easy to
 * search on Railway/Render), readable lines in development. Silent in tests.
 */
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
function write(level, msg, fields = {}) {
  // Read env on each call so tests can silence logs after modules are loaded.
  const threshold = LEVELS[process.env.LOG_LEVEL] ?? (process.env.NODE_ENV === 'test' ? 50 : LEVELS.info);
  const json = process.env.NODE_ENV === 'production';
  if (LEVELS[level] < threshold) return;
  if (fields instanceof Error) fields = { err: fields.message, stack: fields.stack };
  const line = json
    ? JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields })
    : `${new Date().toISOString().slice(11, 23)} ${level.toUpperCase().padEnd(5)} ${msg}${
        Object.keys(fields).length ? ` ${JSON.stringify(fields)}` : ''
      }`;
  (level === 'error' || level === 'warn' ? console.error : console.log)(line);
}

export const log = {
  debug: (m, f) => write('debug', m, f),
  info: (m, f) => write('info', m, f),
  warn: (m, f) => write('warn', m, f),
  error: (m, f) => write('error', m, f),
};
