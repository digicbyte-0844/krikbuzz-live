import { test } from 'node:test';
import assert from 'node:assert/strict';
import { initialState, nextDelivery, seededRng } from '../src/simulator/engine.js';
import { buildScorecard } from '../../shared/cricket.js';

function simulate(n, seed = 42, overs = 5) {
  const rng = seededRng(seed);
  let state = initialState(overs);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const { delivery, state: next } = nextDelivery(state, rng);
    out.push({ ...delivery, seq: i + 1 });
    state = next;
  }
  return out;
}

test('every over has exactly 6 legal balls unless the innings ends', () => {
  const balls = simulate(2000);
  const perOver = new Map();
  for (const b of balls) {
    const key = `${b.innings}:${b.over}`;
    perOver.set(key, (perOver.get(key) ?? 0) + (b.isLegal ? 1 : 0));
    if (b.event === 'over_end') assert.equal(perOver.get(key), 6, `over ${key} ended after 6 legal balls`);
    assert.ok(perOver.get(key) <= 6);
  }
});

test('the running score on each ball matches the scorecard rebuilt from deliveries', () => {
  const balls = simulate(1500, 7);
  const byInnings = Object.groupBy(balls, (b) => b.innings);
  for (const list of Object.values(byInnings)) {
    for (let i = 1; i <= list.length; i += 1) {
      const [inn] = buildScorecard(list.slice(0, i));
      const s = list[i - 1].score;
      assert.equal(inn.runs, s.runs);
      assert.equal(inn.wickets, s.wickets);
      assert.equal(inn.legalBalls, s.legalBalls);
    }
  }
});

test('innings end on overs, all out or a successful chase; games alternate', () => {
  const overs = 5;
  const balls = simulate(3000, 3, overs);
  const ends = balls.filter((b) => b.event === 'innings_end' || b.event === 'game_end');
  assert.ok(ends.length >= 4);
  for (const b of ends) {
    const chased = b.target !== null && b.score.runs >= b.target;
    assert.ok(b.score.legalBalls === overs * 6 || b.score.wickets === 10 || chased, `innings ${b.innings} ended for a reason`);
    if (b.innings % 2 === 1) assert.equal(b.event, 'innings_end');
    else {
      assert.equal(b.event, 'game_end');
      assert.ok(b.result);
    }
  }
  // Second innings chases first innings + 1.
  const first = ends.find((b) => b.innings === 1);
  const secondBall = balls.find((b) => b.innings === 2);
  assert.equal(secondBall.target, first.score.runs + 1);
  // Innings numbers keep increasing, game = ceil(innings / 2).
  for (const b of balls) assert.equal(b.game, Math.ceil(b.innings / 2));
});

test('no bowler bowls two consecutive overs', () => {
  const balls = simulate(2000, 11);
  let prev = null;
  for (const b of balls) {
    if (b.event === 'over_end') {
      if (prev && prev.innings === b.innings) assert.notEqual(prev.bowler, b.bowler);
      prev = b;
    }
    if (b.event === 'innings_end' || b.event === 'game_end') prev = null;
  }
});
