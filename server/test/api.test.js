/**
 * Contract tests: the exact endpoints and shapes from the Round 2 brief,
 * against a real server on a random port.
 */
import { after, before, describe, test } from 'node:test';
import { existsSync } from 'node:fs';
import { RECENT_BALLS } from '../src/services/balls.js';
import assert from 'node:assert/strict';
import { startTestServer } from './helpers.js';
import { buildScorecard, nextOpenOver } from '../../shared/cricket.js';

let t;
before(async () => {
  t = await startTestServer();
});
after(async () => {
  await t.close();
});

describe('health and auth (M1)', () => {
  test('GET /api/health -> { status: "ok" }', async () => {
    const res = await t.api('GET', '/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  test('signup returns token + user, always as a fan', async () => {
    const res = await t.api('POST', '/api/auth/signup', {
      body: { email: 'Riya@Example.com', password: 'password123', name: 'Riya', role: 'admin' },
    });
    assert.equal(res.status, 201);
    assert.ok(res.body.token);
    assert.equal(res.body.user.email, 'riya@example.com');
    assert.equal(res.body.user.role, 'fan', 'role in the body is ignored');
    assert.equal(res.body.user.password_hash, undefined);
  });

  test('duplicate email -> 409, bad input -> 400', async () => {
    const dup = await t.api('POST', '/api/auth/signup', { body: { email: 'riya@example.com', password: 'password123', name: 'R2' } });
    assert.equal(dup.status, 409);
    const bad = await t.api('POST', '/api/auth/signup', { body: { email: 'nope', password: 'short', name: '' } });
    assert.equal(bad.status, 400);
    assert.ok(bad.body.error.details.length >= 2);
  });

  test('login works with the right password and 401s otherwise', async () => {
    const ok = await t.api('POST', '/api/auth/login', { body: { email: 'riya@example.com', password: 'password123' } });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.token);
    assert.equal(ok.body.user.name, 'Riya');
    const wrong = await t.api('POST', '/api/auth/login', { body: { email: 'riya@example.com', password: 'wrong-pass' } });
    assert.equal(wrong.status, 401);
    const me = await t.api('GET', '/api/auth/me', { token: ok.body.token });
    assert.equal(me.body.user.email, 'riya@example.com');
  });

  test('a fan can delete their account and everything in it; demo accounts are protected', async () => {
    const { token, user } = await t.signup('Leaving');
    const { nextPrediction } = (await t.api('GET', '/api/matches/demo')).body;
    await t.api('POST', '/api/matches/demo/chat', { body: { text: 'goodbye all' }, token });
    await t.api('POST', '/api/matches/demo/predictions', { body: { ...nextPrediction, bucket: '0-5' }, token });
    assert.equal((await t.api('DELETE', '/api/auth/me')).status, 401);
    assert.equal((await t.api('DELETE', '/api/auth/me', { token })).status, 200);
    const { messages } = (await t.api('GET', '/api/matches/demo/chat')).body;
    assert.ok(!messages.some((m) => m.userId === user.id));
    assert.equal((await t.api('POST', '/api/auth/login', { body: { email: user.email, password: 'password123' } })).status, 401);
    // The old token is still signed correctly, but it must not work or crash.
    assert.equal((await t.api('POST', '/api/matches/demo/chat', { body: { text: 'still here' }, token })).status, 401);
    assert.equal((await t.api('DELETE', '/api/auth/me', { token: await t.adminToken() })).status, 403);
  });

  test('a tampered token is rejected', async () => {
    const { token } = await t.signup();
    const forged = `${token.slice(0, -3)}abc`;
    const res = await t.api('GET', '/api/auth/me', { token: forged });
    assert.equal(res.status, 401);
  });

  test('simulate is admin only: 401 without token, 403 for fans, 200 for admin', async () => {
    assert.equal((await t.api('POST', '/api/matches/demo/simulate', { body: {} })).status, 401);
    const { token } = await t.signup();
    assert.equal((await t.api('POST', '/api/matches/demo/simulate', { body: {}, token })).status, 403);
    const admin = await t.adminToken();
    const before = (await t.api('GET', '/api/matches')).body.matches[0].lastSeq;
    const res = await t.api('POST', '/api/matches/demo/simulate', { body: { action: 'step' }, token: admin });
    assert.equal(res.status, 200);
    const afterSeq = (await t.api('GET', '/api/matches')).body.matches[0].lastSeq;
    assert.equal(afterSeq, before + 1);
  });
});

describe('live feed and scorecard (M2)', () => {
  test('GET /balls?since returns every later ball in order', async () => {
    await t.bowl(12);
    const all = (await t.api('GET', '/api/matches/demo/balls?since=0')).body.balls;
    assert.ok(all.length >= 12);
    all.forEach((b, i) => {
      assert.equal(b.type, 'ball');
      assert.equal(b.seq, i + 1, 'seq is gap-free from 1');
    });
    const since = all[4].seq;
    const later = (await t.api('GET', `/api/matches/demo/balls?since=${since}`)).body.balls;
    assert.deepEqual(later.map((b) => b.seq), all.slice(5).map((b) => b.seq));
  });

  test('scoreboard is correct to the ball: rebuilt totals equal the stored running score', async () => {
    const summary = (await t.api('GET', '/api/matches/demo')).body;
    const last = summary.balls[summary.balls.length - 1];
    const innings = buildScorecard(summary.balls);
    const current = innings[innings.length - 1];
    assert.equal(current.runs, last.score.runs);
    assert.equal(current.wickets, last.score.wickets);
    assert.equal(current.legalBalls, last.score.legalBalls);
    const legal = summary.balls.filter((b) => b.innings === last.innings && b.isLegal).length;
    assert.equal(last.score.legalBalls, legal, 'overs count legal balls only');
  });

  test('odd input is a 400, never a server error', async () => {
    const { token } = await t.signup();
    const nul = String.fromCharCode(0);
    for (const res of [
      await t.api('GET', '/api/matches/demo/balls?since=99999999999'),
      await t.api('GET', '/api/matches/%E0%A4%A'),
      await t.api('POST', '/api/matches/demo/chat', { body: { text: `hello${nul}there` }, token }),
      await t.api('POST', '/api/auth/signup', { body: { email: `nul${Date.now()}@test.dev`, password: 'password123', name: `a${nul}b` } }),
    ]) assert.equal(res.status, 400, JSON.stringify(res.body));
  });

  test('pages: known ones are 200, others 404, also for HEAD (link checkers)', async (ctx) => {
    if (!existsSync(new URL('../../web/dist/index.html', import.meta.url))) return ctx.skip('web app not built');
    for (const [path, status] of [['/', 200], ['/privacy', 200], ['/terms/', 200], ['/no-such-page', 404]])
      assert.equal((await fetch(t.base + path, { method: 'HEAD' })).status, status, path);
  });

  test('unknown match -> 404, bad since -> 400', async () => {
    assert.equal((await t.api('GET', '/api/matches/nope/balls?since=0')).status, 404);
    assert.equal((await t.api('GET', '/api/matches/demo/balls?since=-3')).status, 400);
  });
});

describe('predictions and leaderboard (M4)', () => {
  test('requires auth and a valid bucket', async () => {
    assert.equal((await t.api('POST', '/api/matches/demo/predictions', { body: { innings: 1, over: 2, bucket: '0-5' } })).status, 401);
    const { token } = await t.signup();
    const bad = await t.api('POST', '/api/matches/demo/predictions', { body: { innings: 1, over: 2, bucket: '7-9' }, token });
    assert.equal(bad.status, 400);
  });

  test('one prediction per fan per over, even with concurrent requests', async () => {
    const { token } = await t.signup();
    const summary = (await t.api('GET', '/api/matches/demo')).body;
    const { innings, over } = summary.nextPrediction;
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        t.api('POST', '/api/matches/demo/predictions', { body: { innings, over, bucket: '6-10' }, token }),
      ),
    );
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 409, 409, 409, 409, 409]);
    assert.ok(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_PREDICTED'));
  });

  test('an over is locked as soon as its first ball is bowled', async () => {
    const { token } = await t.signup();
    // Bowl until the predicted over has started. An innings can end before it
    // does (all out, or a successful chase); then follow the next open over.
    let nextPrediction;
    for (let started = false; !started; ) {
      ({ nextPrediction } = (await t.api('GET', '/api/matches/demo')).body);
      // Skip a ball that also ends the innings: in game 1, innings 2 would then mean the next game.
      const isTarget = (b) =>
        b.innings === nextPrediction.innings && b.over === nextPrediction.over && !['innings_end', 'game_end'].includes(b.event);
      started = isTarget(await t.bowlUntil((b) => isTarget(b) || b.innings > nextPrediction.innings));
    }
    const res = await t.api('POST', '/api/matches/demo/predictions', { body: { ...nextPrediction, bucket: '0-5' }, token });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, 'PREDICTION_LOCKED');
    assert.ok(res.body.error.details.nextOpen);
  });

  test('predictions are scored after the over (10 exact, 3 adjacent) and the leaderboard updates', async () => {
    const fans = await Promise.all(['0-5', '6-10', '11+'].map((b) => t.signup(`Bucket ${b}`)));
    const buckets = ['0-5', '6-10', '11+'];
    // An innings can end before the predicted over is bowled (all out, or a
    // successful chase); those predictions are void, so predict the next one.
    let target;
    for (let attempt = 0, finished = null; !finished; attempt += 1) {
      assert.ok(attempt < 10, 'some predicted over gets bowled');
      target = (await t.api('GET', '/api/matches/demo')).body.nextPrediction;
      for (let i = 0; i < 3; i += 1) {
        const r = await t.api('POST', '/api/matches/demo/predictions', { body: { ...target, bucket: buckets[i] }, token: fans[i].token });
        assert.equal(r.status, 201);
      }
      const isTarget = (b) => b.innings === target.innings && b.over === target.over;
      const last = await t.bowlUntil((b) => (isTarget(b) && b.event !== null) || b.innings > target.innings);
      if (isTarget(last)) finished = last;
    }
    const points = [];
    for (const f of fans) {
      const mine = (await t.api('GET', '/api/matches/demo/predictions/me', { token: f.token })).body.predictions;
      const p = mine.find((x) => x.innings === target.innings && x.over === target.over);
      assert.equal(p.status, 'scored');
      points.push(p.points);
    }
    assert.equal(points.filter((p) => p === 10).length, 1, 'exactly one bucket is right');
    assert.ok(points.filter((p) => p === 3).length >= 1, 'a neighbour gets 3');

    const lb = (await t.api('GET', '/api/matches/demo/leaderboard')).body.leaderboard;
    const winner = fans[points.indexOf(10)].user;
    const row = lb.find((r) => r.userId === winner.id);
    assert.ok(row.points >= 10);
    for (let i = 1; i < lb.length; i += 1) assert.ok(lb[i - 1].points >= lb[i].points, 'sorted by points');
  });
});

describe('fan chat (M5)', () => {
  test('posting needs auth; clean messages are stored and listed', async () => {
    assert.equal((await t.api('POST', '/api/matches/demo/chat', { body: { text: 'hi' } })).status, 401);
    const { token } = await t.signup('Chatty');
    const res = await t.api('POST', '/api/matches/demo/chat', { body: { text: 'What a match!' }, token });
    assert.equal(res.status, 201);
    assert.equal(res.body.message.userName, 'Chatty');
    const list = (await t.api('GET', '/api/matches/demo/chat')).body.messages;
    assert.ok(list.some((m) => m.text === 'What a match!'));
  });

  test('abuse is blocked with 422 and never stored', async () => {
    const { token } = await t.signup();
    const res = await t.api('POST', '/api/matches/demo/chat', { body: { text: 'umpire you idiot' }, token });
    assert.equal(res.status, 422);
    assert.equal(res.body.error.code, 'MESSAGE_BLOCKED');
    const list = (await t.api('GET', '/api/matches/demo/chat')).body.messages;
    assert.ok(!list.some((m) => m.text.includes('idiot')));
  });

  test('rate limit: the 6th message within 10 seconds gets 429', async () => {
    const { token } = await t.signup();
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await t.api('POST', '/api/matches/demo/chat', { body: { text: `msg ${i}` }, token })).status);
    }
    assert.deepEqual(statuses, [201, 201, 201, 201, 201, 429]);
  });
});

describe('ask the match (M6b)', () => {
  test('answers the top scorer from stored data', async () => {
    const res = await t.api('POST', '/api/matches/demo/ask', { body: { question: 'Who is the top scorer?' } });
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.answer, 'string');
    const summary = (await t.api('GET', '/api/matches/demo')).body;
    const batters = buildScorecard(summary.balls).flatMap((i) => i.batters);
    const best = Math.max(...batters.map((b) => b.runs));
    const leaders = batters.filter((b) => b.runs === best).map((b) => b.name);
    assert.ok(leaders.some((n) => res.body.answer.includes(n)), res.body.answer);
    assert.ok(res.body.answer.includes(String(best)));
  });

  test('refuses what the data cannot answer', async () => {
    for (const question of ['Will it rain tomorrow?', 'Who will win this match?', 'What is the capital of France?']) {
      const res = await t.api('POST', '/api/matches/demo/ask', { body: { question } });
      assert.equal(res.body.source, 'refusal', question);
    }
  });
});

describe('realtime (M3)', () => {
  test('a client with since=0 gets every ball in order, then live balls', async () => {
    const client = t.connect('matchId=demo&since=0');
    await client.opened;
    await client.waitFor((m) => m.some((x) => x.type === 'replay_complete'));
    const replayed = client.balls().length;
    const [live] = await t.bowl(1);
    await client.waitFor(() => client.balls().some((b) => b.seq === live.seq));
    const seqs = client.balls().map((b) => b.seq);
    assert.deepEqual(seqs, Array.from({ length: seqs.length }, (_, i) => i + 1));
    assert.equal(seqs.length, replayed + 1);
    client.ws.close();
  });

  test('a reconnecting client gets every missed ball exactly once while balls keep coming', async () => {
    const lastSeen = (await t.api('GET', '/api/matches')).body.matches[0].lastSeq;
    await t.bowl(5); // missed while "offline"
    const client = t.connect(`matchId=demo&since=${lastSeen}`);
    const bowling = t.bowl(5); // live balls arrive DURING the replay
    await client.opened;
    const done = await bowling;
    const finalSeq = done[done.length - 1].seq;
    await client.waitFor(() => client.balls().some((b) => b.seq === finalSeq));
    const seqs = client.balls().map((b) => b.seq);
    const expected = Array.from({ length: finalSeq - lastSeen }, (_, i) => lastSeen + 1 + i);
    assert.deepEqual(seqs, expected, 'no gaps, no duplicates, in order');
    client.ws.close();
  });

  test('50 clients all receive a new ball within 1 second', async () => {
    const lastSeq = (await t.api('GET', '/api/matches')).body.matches[0].lastSeq;
    const clients = Array.from({ length: 50 }, () => t.connect(`matchId=demo&since=${lastSeq}`));
    await Promise.all(clients.map((c) => c.opened));
    await Promise.all(clients.map((c) => c.waitFor((m) => m.some((x) => x.type === 'replay_complete'))));
    const sentAt = Date.now();
    const [ball] = await t.bowl(1);
    await Promise.all(clients.map((c) => c.waitFor(() => c.balls().some((b) => b.seq === ball.seq))));
    const worst = Math.max(...clients.map((c) => c.balls().find((b) => b.seq === ball.seq).receivedAt - sentAt));
    assert.ok(worst < 1000, `slowest client got the ball after ${worst}ms`);
    for (const c of clients) c.ws.close();
  });

  test('chat messages are broadcast to fans of the match', async () => {
    const client = t.connect('matchId=demo');
    await client.opened;
    const { token } = await t.signup('Broadcaster');
    await t.api('POST', '/api/matches/demo/chat', { body: { text: 'live hello' }, token });
    await client.waitFor((m) => m.some((x) => x.type === 'chat' && x.message.text === 'live hello'));
    client.ws.close();
  });

  test('a hidden tab does not count as watching, so it costs no AI calls', async () => {
    const client = t.connect('matchId=demo');
    await client.opened;
    const { hub } = t.kb.ctx;
    const pong = (n) => client.waitFor((m) => m.filter((x) => x.type === 'pong').length === n);
    const say = (msg) => client.ws.send(JSON.stringify(msg));
    say({ type: 'ping' });
    await pong(1);
    assert.deepEqual(hub.watchedMatches(), ['demo']);
    say({ type: 'visibility', visible: false });
    say({ type: 'ping' });
    await pong(2);
    assert.deepEqual(hub.watchedMatches(), []);
    say({ type: 'visibility', visible: true });
    say({ type: 'ping' });
    await pong(3);
    assert.deepEqual(hub.watchedMatches(), ['demo']);
    client.ws.close();
  });

  test('unknown match is refused at the WebSocket handshake', async () => {
    const client = t.connect('matchId=nope');
    await assert.rejects(client.opened);
  });

  test('a new fan (since=0) gets the latest balls, up to now, once the history is long', async () => {
    let last = (await t.api('GET', '/api/matches')).body.matches[0].lastSeq;
    while (last <= RECENT_BALLS) last = (await t.bowl(1))[0].seq;
    const expected = Array.from({ length: RECENT_BALLS }, (_, i) => last - RECENT_BALLS + 1 + i);
    const rest = (await t.api('GET', '/api/matches/demo/balls?since=0')).body;
    assert.deepEqual(rest.balls.map((b) => b.seq), expected);
    assert.equal(rest.hasMore, false);
    const client = t.connect('matchId=demo&since=0');
    await client.waitFor((m) => m.some((x) => x.type === 'replay_complete'));
    assert.deepEqual(client.balls().map((b) => b.seq), expected);
    client.ws.close();
    // The full history is still there: any other `since`, or paging with `limit`.
    assert.equal((await t.api('GET', '/api/matches/demo/balls?since=1')).body.balls[0].seq, 2);
    assert.equal((await t.api('GET', '/api/matches/demo/balls?since=0&limit=5')).body.balls[0].seq, 1);
  });

  test('a since from the future still gets live balls', async () => {
    const client = t.connect('matchId=demo&since=900000');
    await client.waitFor((m) => m.some((x) => x.type === 'replay_complete'));
    const [live] = await t.bowl(1);
    await client.waitFor(() => client.balls().some((b) => b.seq === live.seq));
    client.ws.close();
  });

  test('next open over matches the shared helper', async () => {
    const summary = (await t.api('GET', '/api/matches/demo')).body;
    const last = summary.balls[summary.balls.length - 1];
    assert.deepEqual(summary.nextPrediction, nextOpenOver(last, summary.match.oversPerInnings));
  });
});
