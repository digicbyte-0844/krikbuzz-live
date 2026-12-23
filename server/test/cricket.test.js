import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ballLabel,
  bucketForRuns,
  buildScorecard,
  formatOvers,
  isOverOpen,
  nextOpenOver,
  pointsFor,
  runRate,
} from '../../shared/cricket.js';

test('bucketForRuns maps runs to the three buckets', () => {
  assert.equal(bucketForRuns(0), '0-5');
  assert.equal(bucketForRuns(5), '0-5');
  assert.equal(bucketForRuns(6), '6-10');
  assert.equal(bucketForRuns(10), '6-10');
  assert.equal(bucketForRuns(11), '11+');
  assert.equal(bucketForRuns(36), '11+');
});

test('pointsFor: 10 exact, 3 adjacent, 0 otherwise', () => {
  assert.equal(pointsFor('6-10', 8), 10);
  assert.equal(pointsFor('0-5', 8), 3);
  assert.equal(pointsFor('11+', 8), 3);
  assert.equal(pointsFor('11+', 2), 0);
  assert.equal(pointsFor('0-5', 14), 0);
  assert.equal(pointsFor('bogus', 4), 0);
});

test('overs count legal balls only, run rate per 6 legal balls', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(23), '3.5');
  assert.equal(runRate(0, 0), 0);
  assert.equal(runRate(45, 30), 9);
  assert.equal(runRate(10, 7), 8.57);
});

test('nextOpenOver and isOverOpen lock an over once its first ball is bowled', () => {
  const overs = 5;
  assert.deepEqual(nextOpenOver(null, overs), { innings: 1, over: 1 });
  assert.equal(isOverOpen(null, 1, 1, overs), true);

  const midOver2 = { innings: 1, over: 2, event: null };
  assert.equal(isOverOpen(midOver2, 1, 2, overs), false, 'over in progress is locked');
  assert.equal(isOverOpen(midOver2, 1, 1, overs), false, 'past over is locked');
  assert.equal(isOverOpen(midOver2, 1, 3, overs), true);
  assert.equal(isOverOpen(midOver2, 2, 1, overs), true, 'second innings of same game is open');
  assert.equal(isOverOpen(midOver2, 3, 1, overs), false, 'two innings ahead is not open');
  assert.equal(isOverOpen(midOver2, 1, 6, overs), false, 'beyond the innings');
  assert.deepEqual(nextOpenOver(midOver2, overs), { innings: 1, over: 3 });

  const overEnd = { innings: 1, over: 2, event: 'over_end' };
  assert.deepEqual(nextOpenOver(overEnd, overs), { innings: 1, over: 3 });

  const inningsEnd = { innings: 1, over: 4, event: 'innings_end' };
  assert.equal(isOverOpen(inningsEnd, 1, 5, overs), false, 'finished innings is locked');
  assert.equal(isOverOpen(inningsEnd, 2, 1, overs), true);
  assert.deepEqual(nextOpenOver(inningsEnd, overs), { innings: 2, over: 1 });

  // During the last over of a chase, the next over to predict is the next game's first.
  const lastOverOfChase = { innings: 2, over: 5, event: null };
  assert.deepEqual(nextOpenOver(lastOverOfChase, overs), { innings: 3, over: 1 });
  assert.equal(isOverOpen(lastOverOfChase, 3, 1, overs), true, 'whatever nextOpenOver returns is open');
});

test('nextOpenOver is always open, for every ball of a long simulated match', async () => {
  const { initialState, nextDelivery, seededRng } = await import('../src/simulator/engine.js');
  const rng = seededRng(99);
  let state = initialState(3);
  for (let i = 0; i < 1500; i += 1) {
    const { delivery, state: next } = nextDelivery(state, rng);
    const open = nextOpenOver(delivery, 3);
    assert.equal(isOverOpen(delivery, open.innings, open.over, 3), true);
    state = next;
  }
});

const ball = (o) => ({
  innings: 1,
  over: 1,
  ballInOver: 1,
  battingTeam: 'A',
  bowlingTeam: 'B',
  batter: 'X',
  nonStriker: 'Y',
  bowler: 'Z',
  batRuns: 0,
  extras: 0,
  extraType: null,
  isLegal: true,
  isWicket: false,
  ...o,
});

test('buildScorecard: wides do not count as balls, no-balls count as faced', () => {
  const balls = [
    ball({ batRuns: 4, ballInOver: 1 }),
    ball({ extras: 1, extraType: 'wide', isLegal: false, ballInOver: 1 }),
    ball({ extras: 1, extraType: 'noball', isLegal: false, batRuns: 6, ballInOver: 1 }),
    ball({ isWicket: true, wicketKind: 'bowled', dismissed: 'X', ballInOver: 2 }),
  ];
  const [inn] = buildScorecard(balls);
  assert.equal(inn.runs, 12);
  assert.equal(inn.wickets, 1);
  assert.equal(inn.legalBalls, 2);
  assert.equal(inn.overs, '0.2');
  assert.equal(inn.extras.total, 2);
  const x = inn.batters.find((b) => b.name === 'X');
  assert.equal(x.runs, 10);
  assert.equal(x.balls, 3, 'legal + no-ball, not the wide');
  assert.equal(x.out, true);
  const z = inn.bowlers[0];
  assert.equal(z.runs, 12);
  assert.equal(z.wickets, 1);
  assert.equal(z.overs, '0.2');
});

test('ballLabel uses the next ball number for extras', () => {
  assert.equal(ballLabel(ball({ over: 4, ballInOver: 3 })), '3.3');
  assert.equal(ballLabel(ball({ over: 4, ballInOver: 3, isLegal: false })), '3.4');
});

test('resolveInnings maps in-game innings 1/2 to the global counter', async () => {
  const { resolveInnings } = await import('../src/services/predictions.js');
  // Game 1: identity.
  assert.equal(resolveInnings({ innings: 1, over: 2, event: null }, 2), 2);
  // Game 3 (innings 5 and 6): 1 -> 5, 2 -> 6; global numbers pass through.
  assert.equal(resolveInnings({ innings: 5, over: 2, event: null }, 1), 5);
  assert.equal(resolveInnings({ innings: 6, over: 1, event: null }, 2), 6);
  assert.equal(resolveInnings({ innings: 6, over: 1, event: null }, 6), 6);
  // Last ball ended game 3: the current innings is game 4's first (7).
  assert.equal(resolveInnings({ innings: 6, over: 5, event: 'game_end' }, 1), 7);
  assert.equal(resolveInnings(null, 1), 1);
});
