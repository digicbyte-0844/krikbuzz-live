#!/usr/bin/env node
/**
 * WebSocket load test: N fans on one match, measure how fast every ball
 * reaches every fan, then check reconnect replay.
 *
 *   node scripts/ws-load-test.js                         # 50 clients, localhost:8080, 30 s
 *   node scripts/ws-load-test.js https://your-app.up.railway.app 200 60
 *
 * Latency is measured from the ball's server timestamp (createdAt) to arrival.
 * On a remote host that includes clock skew, so the "spread" (first fan to
 * last fan for the same ball) is also reported: it does not depend on clocks.
 */
import WebSocket from 'ws';

const target = process.argv[2] || 'http://localhost:8080';
const clients = Number(process.argv[3] || 50);
const seconds = Number(process.argv[4] || 30);
const matchId = 'demo';

const wsBase = target.replace(/^http/, 'ws').replace(/\/$/, '');
const httpBase = target.replace(/\/$/, '');

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
};

function connect(since) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBase}/ws?matchId=${matchId}&since=${since}`);
    const client = { ws, balls: [] };
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'ball') client.balls.push({ seq: msg.seq, createdAt: Date.parse(msg.createdAt), at: Date.now() });
    });
    ws.once('open', () => resolve(client));
    ws.once('error', reject);
  });
}

async function main() {
  const health = await fetch(`${httpBase}/api/health`).then((r) => r.json());
  if (health.status !== 'ok') throw new Error('health check failed');
  const { matches } = await fetch(`${httpBase}/api/matches`).then((r) => r.json());
  const startSeq = matches.find((m) => m.id === matchId).lastSeq;

  console.log(`Connecting ${clients} clients to ${wsBase} (since=${startSeq}) for ${seconds}s...`);
  const pool = await Promise.all(Array.from({ length: clients }, () => connect(startSeq)));
  await new Promise((r) => setTimeout(r, seconds * 1000));

  // Per ball: arrival time at every client.
  const bySeq = new Map();
  for (const c of pool) for (const b of c.balls) {
    if (!bySeq.has(b.seq)) bySeq.set(b.seq, { createdAt: b.createdAt, arrivals: [] });
    bySeq.get(b.seq).arrivals.push(b.at);
  }
  const latencies = [];
  const spreads = [];
  let incomplete = 0;
  for (const { createdAt, arrivals } of bySeq.values()) {
    if (arrivals.length < clients) incomplete += 1;
    for (const at of arrivals) latencies.push(at - createdAt);
    spreads.push(Math.max(...arrivals) - Math.min(...arrivals));
  }
  const ordered = pool.every((c) => c.balls.every((b, i) => i === 0 || b.seq === c.balls[i - 1].seq + 1));

  console.log('\nFan-out');
  console.log(`  balls observed        ${bySeq.size}`);
  console.log(`  balls missed by a fan ${incomplete}`);
  console.log(`  in order, no gaps     ${ordered}`);
  console.log(`  latency p50/p95/max   ${pct(latencies, 50)} / ${pct(latencies, 95)} / ${Math.max(0, ...latencies)} ms (includes clock skew if remote)`);
  console.log(`  spread  p50/p95/max   ${pct(spreads, 50)} / ${pct(spreads, 95)} / ${Math.max(0, ...spreads)} ms`);

  // Reconnect: drop one client, wait, come back with its last seq.
  const probe = pool[0];
  const lastSeq = probe.balls.at(-1)?.seq ?? startSeq;
  probe.ws.terminate();
  await new Promise((r) => setTimeout(r, 7000));
  const back = await connect(lastSeq);
  await new Promise((r) => setTimeout(r, 2000));
  const seqs = back.balls.map((b) => b.seq);
  const contiguous = seqs.every((s, i) => s === lastSeq + 1 + i);
  console.log('\nReconnect replay');
  console.log(`  last seq before drop  ${lastSeq}`);
  console.log(`  replayed + live       ${seqs.length} balls (${seqs[0]}..${seqs.at(-1)})`);
  console.log(`  contiguous, in order  ${contiguous}`);

  for (const c of [...pool, back]) c.ws.terminate();
  const pass = incomplete === 0 && ordered && contiguous && pct(spreads, 100) < 1000;
  console.log(`\n${pass ? 'PASS' : 'FAIL'}`);
  process.exit(pass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
