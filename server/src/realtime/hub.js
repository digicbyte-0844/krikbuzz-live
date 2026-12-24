/**
 * WebSocket hub: /ws?matchId=<id>&since=<seq>
 *
 * Fan-out: one JSON.stringify per event, then the same string is written to
 * every socket in the match's room. 50 or 5,000 fans cost one serialisation.
 *
 * Reconnect replay without gaps or duplicates (the walkthrough question):
 *
 *   1. JOIN the room first, in "buffering" mode: live events are queued, not sent.
 *   2. REPLAY from the database: every ball with seq > since, in order, paged.
 *      (since=0 is a new fan, not a reconnect: they get the latest balls.)
 *   3. DRAIN the queue, skipping any ball whose seq was already sent in step 2.
 *   4. Switch to live mode.
 *
 * Joining before querying closes the race where a ball is bowled between
 * "read missed balls" and "start listening". Because seq is gap-free and
 * strictly increasing, "skip seq <= lastSent" removes the overlap exactly.
 * Steps 3 and 4 run without an await in between, so no event can slip past.
 */
import { WebSocketServer } from 'ws';
import { log } from '../logger.js';
import { RECENT_BALLS } from '../services/balls.js';

const REPLAY_PAGE = 1000;
const MAX_QUEUE = 10_000;
const MAX_BUFFERED_BYTES = 2 * 1024 * 1024;
const REPLAY_DRAIN_BYTES = 512 * 1024;
const HEARTBEAT_MS = 30_000;

function parseSince(value) {
  if (value === null || value === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

export function createHub({ server, balls, matches }) {
  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 4096 });
  const rooms = new Map(); // matchId -> Set<WebSocket>
  const knownMatches = new Set();

  function sendRaw(ws, data) {
    if (ws.readyState !== ws.OPEN) return;
    // A fan who cannot keep up is disconnected instead of growing server memory.
    // Their client reconnects with `since` and gets everything it missed.
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      ws.terminate();
      return;
    }
    ws.send(data);
  }

  /** Send one event, dropping balls this socket already has. */
  function deliver(ws, msg, data) {
    if (msg.type === 'ball') {
      if (ws.lastBallSeq !== null && msg.seq <= ws.lastBallSeq) return;
      ws.lastBallSeq = msg.seq;
    }
    sendRaw(ws, data ?? JSON.stringify(msg));
  }

  function join(ws, matchId) {
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId).add(ws);
  }

  function leave(ws) {
    const room = rooms.get(ws.matchId);
    if (!room) return;
    room.delete(ws);
    if (!room.size) rooms.delete(ws.matchId);
  }

  async function replay(ws, since) {
    const newest = (await balls.last(ws.matchId))?.seq ?? 0;
    // A `since` we never sent (the client is ahead of us) must not hide live balls.
    if (since > newest) ws.lastBallSeq = newest;
    let cursor = since === 0 ? Math.max(0, newest - RECENT_BALLS) : ws.lastBallSeq;
    for (;;) {
      if (ws.readyState !== ws.OPEN) return;
      const page = await balls.since(ws.matchId, cursor, REPLAY_PAGE);
      for (const ball of page) deliver(ws, ball);
      if (page.length < REPLAY_PAGE) break;
      // Long replays (a fan reconnecting with since=0): let the socket drain
      // between pages instead of tripping the slow-consumer guard.
      while (ws.readyState === ws.OPEN && ws.bufferedAmount > REPLAY_DRAIN_BYTES) {
        await new Promise((r) => setTimeout(r, 25));
      }
      cursor = page[page.length - 1].seq;
    }
    // Drain events that arrived while we were reading the database. No await
    // from here to `queue = null`, so nothing can interleave.
    const queued = ws.queue;
    ws.queue = null;
    for (const msg of queued) deliver(ws, msg);
    sendRaw(ws, JSON.stringify({ type: 'replay_complete', lastSeq: ws.lastBallSeq ?? since }));
  }

  async function onConnection(ws, matchId, since) {
    ws.matchId = matchId;
    ws.isAlive = true;
    ws.watching = true; // until the client says its tab is hidden
    ws.lastBallSeq = since; // null = live only, no replay
    ws.queue = since === null ? null : [];

    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg?.type === 'visibility') ws.watching = msg.visible !== false;
        if (msg?.type === 'ping') sendRaw(ws, JSON.stringify({ type: 'pong', t: Date.now() }));
      } catch {
        /* ignore malformed client messages */
      }
    });
    ws.on('close', () => leave(ws));
    ws.on('error', () => leave(ws));

    join(ws, matchId); // step 1: join BEFORE reading missed balls
    sendRaw(ws, JSON.stringify({ type: 'hello', matchId, since, serverTime: new Date().toISOString() }));

    if (since !== null) {
      try {
        await replay(ws, since);
      } catch (err) {
        log.error('replay failed', { matchId, since, err: err.message });
        ws.close(1011, 'replay failed');
      }
    }
  }

  server.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/ws') return socket.destroy();
      const matchId = url.searchParams.get('matchId') || 'demo';
      if (!matchId || !(knownMatches.has(matchId) || (await matches.exists(matchId)))) {
        socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return socket.destroy();
      }
      knownMatches.add(matchId);
      const since = parseSince(url.searchParams.get('since'));
      wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, matchId, since));
    } catch (err) {
      log.error('upgrade failed', { err: err.message });
      socket.destroy();
    }
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);
  heartbeat.unref();

  return {
    /** Fan one event out to every local socket watching the match. */
    broadcast(matchId, msg) {
      const room = rooms.get(matchId);
      if (!room) return;
      const data = JSON.stringify(msg);
      for (const ws of room) {
        if (ws.queue) {
          if (ws.queue.length >= MAX_QUEUE) ws.terminate();
          else ws.queue.push(msg);
        } else {
          deliver(ws, msg, data);
        }
      }
    },

    /** Matches that somebody is really looking at, not just a forgotten tab. */
    watchedMatches() {
      return [...rooms].filter(([, room]) => [...room].some((ws) => ws.watching)).map(([id]) => id);
    },

    stats() {
      let total = 0;
      const perMatch = {};
      for (const [id, room] of rooms) {
        perMatch[id] = room.size;
        total += room.size;
      }
      return { connections: total, perMatch };
    },

    async close() {
      clearInterval(heartbeat);
      for (const ws of wss.clients) ws.terminate();
      await new Promise((resolve) => wss.close(resolve));
    },
  };
}
