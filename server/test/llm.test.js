import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { loadConfig } from '../src/config.js';
import { createDb } from '../src/db/index.js';
import { createMemoryLimiter } from '../src/http/rateLimit.js';
import { createLlm } from '../src/ai/llm.js';
import { createLineBank, isSafeLine, kindOf } from '../src/ai/lineBank.js';

process.env.NODE_ENV = 'test';

// A stand-in AI provider: `reply(model)` decides status and text per call.
let provider;
let baseUrl;
let calls = [];
let reply = () => ({ status: 200, text: 'ok' });
before(async () => {
  provider = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw);
      calls.push({ ...body, auth: req.headers.authorization });
      const { status, text } = reply(body.model);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
    });
  });
  await new Promise((r) => provider.listen(0, r));
  baseUrl = `http://127.0.0.1:${provider.address().port}`;
});
after(() => provider.close());
beforeEach(() => {
  calls = [];
});

const routes = () => [
  { apiKey: 'k1', baseUrl, model: 'main' },
  { apiKey: 'k2', baseUrl, model: 'backup' },
];
const ask = (llm, purpose = 'ask') => llm.complete({ purpose, system: 's', user: 'u' });

test('llm: a used-up model is skipped and the next route answers', async () => {
  reply = (model) => (model === 'main' ? { status: 429 } : { status: 200, text: 'from backup' });
  const llm = createLlm({ routes: routes() });
  assert.equal(await ask(llm), 'from backup');
  assert.equal(await ask(llm), 'from backup');
  assert.deepEqual(calls.map((c) => c.model), ['main', 'backup', 'backup'], 'main is not retried while its breaker is open');
  assert.equal(calls[1].auth, 'Bearer k2', 'each route uses its own key');
});

test('llm: writing tasks try the writer model first, others keep the order', async () => {
  reply = () => ({ status: 200, text: 'ok' });
  const llm = createLlm({ routes: routes(), writerModel: 'backup' });
  await ask(llm);
  await llm.complete({ purpose: 'commentary', system: 's', user: 'u', writer: true });
  assert.deepEqual(calls.map((c) => c.model), ['main', 'backup']);
});

test('llm: the daily cap of one purpose does not use up another', async () => {
  reply = () => ({ status: 200, text: 'ok' });
  const limiter = createMemoryLimiter();
  const llm = createLlm({ routes: routes(), dailyCalls: 20 }, limiter); // moderation 6, ask 7
  const moderation = [];
  for (let i = 0; i < 9; i += 1) moderation.push(await ask(llm, 'moderation'));
  assert.equal(moderation.filter(Boolean).length, 6);
  assert.equal(await ask(llm, 'ask'), 'ok');
  limiter.close();
});

test('llm: calls the match triggers itself are spread over the hours', async () => {
  reply = () => ({ status: 200, text: 'ok' });
  const llm = createLlm({ routes: routes(), dailyCalls: 100 }, createMemoryLimiter());
  const used = { summary: 0, ask: 0 };
  for (const purpose of Object.keys(used)) for (let i = 0; i < 20; i += 1) if (await ask(llm, purpose)) used[purpose] += 1;
  assert.deepEqual(used, { summary: 3, ask: 20 }); // 15 summaries a day, a fifth of them per hour
});

test('config: main models first, then the backup provider; no key means no AI', () => {
  const none = { LLM_API_KEY: '', LLM_FALLBACK_API_KEY: '' };
  assert.deepEqual(loadConfig(none).llm.routes, []);
  const { routes: r } = loadConfig({ LLM_API_KEY: 'a', LLM_MODEL: 'x, y', LLM_FALLBACK_API_KEY: 'b', LLM_FALLBACK_MODEL: 'z' }).llm;
  assert.deepEqual(r.map((x) => [x.apiKey, x.model]), [['a', 'x'], ['a', 'y'], ['b', 'z']]);
});

test('isSafeLine rejects anything one ball cannot prove', () => {
  assert.equal(isSafeLine('six', '{batter} launches {bowler} into the crowd for six!'), true);
  assert.equal(isSafeLine('stumped', '{batter} is lured down the track by {bowler} and stumped!'), true);
  assert.equal(isSafeLine('dot', 'Tidy from {bowler}, nothing on offer there.'), true);
  for (const [kind, line] of [
    ['six', '{batter} hits 6 off {bowler}, what a strike!'],
    ['four', '{batter} smashes {bowler} for six!'],
    ['six', 'Back-to-back boundaries for {batter} off {bowler}!'],
    ['four', '{batter} brings up a fifty in style!'],
    ['caught', '{batter} is caught at deep mid-wicket off {bowler}.'],
    ['one', 'Rohan nudges {bowler} away for a run.'.replace('{bowler}', '{player}')],
    ['dot', 'Nothing doing on that delivery at all.'],
    ['bowled', '{bowler} strikes with his first ball of the match!'],
    ['lbw', '{batter} is lbw, the ball hits the stumps!'],
    ['caught', '{batter} is caught by {bowler}, what a moment!'],
    ['caught', '{bowler} pulls off a catch and {batter} exits!'],
    ['stumped', '{batter} is stumped, a smart catch there.'],
    ['one', '{batter} glances {bowler} away and takes a single.'],
    ['dot', '{bowler} bowls a dead ball to {batter}.'],
    ['four', '{batter} clears the ropes with a confident hit.'],
    ['stumped', '{batter} steps out and {bowler} removes the bails swiftly.'],
    ['bowled', '{bowler} whacks it cleanly and the bails tumble for {batter}.'],
    ['two', '{batter} snatches two and the pressure builds.'],
    ['run_out', '{bowler} celebrates as {batter} is run out!'],
  ]) assert.equal(isSafeLine(kind, line), false, line);
});

const ball = (over = {}) => ({
  seq: 1, matchId: 'demo', batter: 'Rohan Kulkarni', bowler: 'Bala Murugan', batRuns: 0, extraType: null,
  isWicket: false, wicketKind: null, dismissed: null, battingTeam: 'Mumbai Mavericks', score: { runs: 14, wickets: 1 }, ...over,
});

test('kindOf maps balls to line kinds and leaves odd ones to the template', () => {
  assert.equal(kindOf(ball()), 'dot');
  assert.equal(kindOf(ball({ batRuns: 6 })), 'six');
  assert.equal(kindOf(ball({ extraType: 'wide' })), 'wide');
  assert.equal(kindOf(ball({ isWicket: true, wicketKind: 'run out' })), 'run_out');
  assert.equal(kindOf(ball({ batRuns: 3 })), null);
  assert.equal(kindOf(ball({ extraType: 'noball', batRuns: 4 })), null);
});

test('line bank: two calls cover many balls, unsafe lines are dropped, a restart costs nothing', async () => {
  const db = await createDb(loadConfig({ NODE_ENV: 'test', DATABASE_URL: '', PGLITE_DIR: '' }));
  try {
    const text = JSON.stringify({
      // Models sometimes nest the list once too often.
      dot: [['{bowler} keeps {batter} quiet there.', 'Good length, {batter} defends well.', '{bowler} on the spot, no run.', '{batter} misses out for the 3rd time.']],
      caught: ['{batter} holes out! {bowler} strikes!', 'In the air and taken! {batter} departs.', '{bowler} tempts {batter} and gets the wicket!'],
      six: ['Only a single good line here for {batter}.'],
    });
    reply = () => ({ status: 200, text });
    const llm = createLlm({ routes: routes().slice(0, 1) });
    const bank = createLineBank({ db, llm });
    assert.equal(await bank.lineFor(ball()), null, 'empty bank: the caller uses its template');

    await bank.maybeRefresh(false);
    const dots = [];
    for (let i = 0; i < 6; i += 1) dots.push(await bank.lineFor(ball()));
    assert.equal(new Set(dots).size, 3, 'three safe lines rotate');
    assert.ok(dots.every((l) => !/[{}\d]/.test(l)));
    const out = await bank.lineFor(ball({ isWicket: true, wicketKind: 'caught', dismissed: 'Rohan Kulkarni' }));
    assert.match(out, /Mumbai Mavericks 14\/1\.$/, 'the score comes from the ball');
    assert.equal(await bank.lineFor(ball({ batRuns: 6 })), null, 'too few safe lines for a six');

    await bank.maybeRefresh(true);
    assert.equal(calls.length, 2, 'fresh lines are not requested again');

    const restarted = createLineBank({ db, llm });
    await restarted.maybeRefresh(true); // the commentator asks for this before the first line
    assert.ok(await restarted.lineFor(ball()));
    assert.equal(calls.length, 2, 'lines are loaded from the database');
  } finally {
    await db.close();
  }
});

test('line bank: a failed refresh backs off instead of burning calls', async () => {
  const db = await createDb(loadConfig({ NODE_ENV: 'test', DATABASE_URL: '', PGLITE_DIR: '' }));
  try {
    reply = () => ({ status: 200, text: 'not json' });
    const bank = createLineBank({ db, llm: createLlm({ routes: routes().slice(0, 1) }) });
    for (let i = 0; i < 5; i += 1) await bank.maybeRefresh(true);
    assert.equal(calls.length, 1);
  } finally {
    await db.close();
  }
});
