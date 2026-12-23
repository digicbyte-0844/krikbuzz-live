/**
 * Database adapter.
 *
 * The rest of the code only uses:
 *   db.query(sql, params)         -> { rows }
 *   db.tx(async (q) => { ... })   -> runs q.query(...) calls in ONE transaction
 *   db.close()
 *
 * Production uses real Postgres (node-postgres pool). Local development and
 * tests use PGlite, the real Postgres engine compiled to WASM, so the same SQL
 * (row locks, unique constraints, JSONB) runs everywhere without Docker.
 */
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { log } from '../logger.js';

const SCHEMA_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'schema.sql');

async function createPostgres(config) {
  const { default: pg } = await import('pg');
  const pool = new pg.Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
  pool.on('error', (err) => log.error('postgres pool error', err));

  return {
    kind: 'postgres',
    query: (sql, params) => pool.query(sql, params),
    exec: (sql) => pool.query(sql),
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn({ query: (sql, params) => client.query(sql, params) });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function createPglite(config) {
  const { PGlite } = await import('@electric-sql/pglite');
  let pg;
  if (config.pgliteDir) {
    mkdirSync(config.pgliteDir, { recursive: true });
    pg = new PGlite(config.pgliteDir);
  } else {
    pg = new PGlite(); // in-memory
  }
  await pg.waitReady;

  return {
    kind: 'pglite',
    query: (sql, params) => pg.query(sql, params),
    exec: (sql) => pg.exec(sql),
    tx: (fn) => pg.transaction((tx) => fn({ query: (sql, params) => tx.query(sql, params) })),
    close: () => pg.close(),
  };
}

export async function createDb(config) {
  const db = config.databaseUrl ? await createPostgres(config) : await createPglite(config);
  await db.exec(await readFile(SCHEMA_PATH, 'utf8'));
  log.info('database ready', { kind: db.kind });
  return db;
}

/** Postgres unique-violation error code. */
export const UNIQUE_VIOLATION = '23505';
