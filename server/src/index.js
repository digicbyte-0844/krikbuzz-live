/** Process entry point: load config, start the server, shut down cleanly. */
import { loadConfig } from './config.js';
import { createServer } from './app.js';
import { log } from './logger.js';

const config = loadConfig();
const kb = await createServer(config);
await kb.listen(config.port);

let stopping = false;
async function shutdown(signal) {
  if (stopping) return;
  stopping = true;
  log.info('shutting down', { signal });
  const force = setTimeout(() => process.exit(1), 10_000);
  force.unref();
  try {
    await kb.close();
    process.exit(0);
  } catch (err) {
    log.error('shutdown error', err);
    process.exit(1);
  }
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => log.error('unhandled rejection', { err: err?.message, stack: err?.stack }));
