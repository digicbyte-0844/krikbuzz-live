/**
 * Event bus between "something happened" (a ball, a chat message, a scored
 * over) and "tell every connected fan".
 *
 * Producers never write to sockets directly. They publish to the bus; every
 * instance subscribes and fans out to ITS OWN sockets. With one instance the
 * bus is an in-process EventEmitter. With REDIS_URL set it is Redis pub/sub,
 * so a ball bowled on instance A reaches fans connected to instance B (G1).
 *
 * Two channels:
 *   events  - { matchId, msg } to broadcast to fans of a match
 *   control - admin commands for whichever instance runs the simulator
 *
 * It also answers "is anyone watching?" across all instances (markWatched /
 * isWatched), so AI calls are not spent on an empty stadium.
 */
import { EventEmitter } from 'node:events';
import { log } from '../logger.js';

const EVENTS = 'krikbuzz:events';
const CONTROL = 'krikbuzz:control';
const WATCHED_SECONDS = 30;
const watchedKey = (matchId) => `krikbuzz:watched:${matchId}`;

export function createLocalBus() {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  const watched = new Map(); // matchId -> last time a fan was connected
  return {
    kind: 'local',
    async markWatched(matchId) {
      watched.set(matchId, Date.now());
    },
    async isWatched(matchId) {
      return Date.now() - (watched.get(matchId) ?? 0) < WATCHED_SECONDS * 1000;
    },
    async publish(matchId, msg) {
      emitter.emit(EVENTS, { matchId, msg });
    },
    async publishControl(cmd) {
      emitter.emit(CONTROL, cmd);
    },
    onEvent: (fn) => emitter.on(EVENTS, fn),
    onControl: (fn) => emitter.on(CONTROL, fn),
    async close() {
      emitter.removeAllListeners();
    },
  };
}

export async function createRedisBus(redisUrl) {
  const { default: Redis } = await import('ioredis');
  // A connection in subscribe mode cannot publish, hence two connections.
  const pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const sub = new Redis(redisUrl, { maxRetriesPerRequest: null });
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  for (const c of [pub, sub]) c.on('error', (err) => log.warn('redis error', { err: err.message }));
  await sub.subscribe(EVENTS, CONTROL);
  sub.on('message', (channel, raw) => {
    try {
      emitter.emit(channel, JSON.parse(raw));
    } catch (err) {
      log.warn('bad bus message', { err: err.message });
    }
  });

  return {
    kind: 'redis',
    redis: pub,
    markWatched: (matchId) => pub.set(watchedKey(matchId), '1', 'EX', WATCHED_SECONDS),
    isWatched: async (matchId) => (await pub.exists(watchedKey(matchId))) === 1,
    publish: (matchId, msg) => pub.publish(EVENTS, JSON.stringify({ matchId, msg })),
    publishControl: (cmd) => pub.publish(CONTROL, JSON.stringify(cmd)),
    onEvent: (fn) => emitter.on(EVENTS, fn),
    onControl: (fn) => emitter.on(CONTROL, fn),
    async close() {
      emitter.removeAllListeners();
      await Promise.allSettled([pub.quit(), sub.quit()]);
    },
  };
}
