/**
 * Shared cricket domain logic.
 *
 * Pure functions only: no I/O, no framework. The server uses them to lock
 * predictions and ground AI answers; the browser uses the same functions to
 * render the scorecard. One implementation means the UI and the API can never
 * disagree about a score.
 *
 * Conventions
 * - `innings` is a global, ever-increasing counter for a match (1, 2, 3, ...).
 *   The demo match loops forever, so game N is made of innings 2N-1 and 2N.
 * - `over` is 1-based: the first over of an innings is over 1.
 * - Overs are counted in LEGAL balls only. Wides and no-balls add runs but do
 *   not advance the over.
 */

export const BUCKETS = Object.freeze(['0-5', '6-10', '11+']);

/** Which prediction bucket a number of runs in an over falls into. */
export function bucketForRuns(runs) {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

/**
 * Points for a prediction: 10 for the exact bucket, 3 for the neighbouring
 * bucket ("the next one" either side), 0 otherwise.
 */
export function pointsFor(predictedBucket, actualRuns) {
  const actual = BUCKETS.indexOf(bucketForRuns(actualRuns));
  const predicted = BUCKETS.indexOf(predictedBucket);
  if (predicted === -1) return 0;
  if (predicted === actual) return 10;
  if (Math.abs(predicted - actual) === 1) return 3;
  return 0;
}

/** 23 legal balls -> "3.5" */
export function formatOvers(legalBalls) {
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

/**
 * Conventional delivery label, e.g. "3.4" = over 4, legal ball 4.
 * An extra is labelled with the ball still to come ("3.5" for a wide after 3.4).
 */
export function ballLabel(ball) {
  const n = ball.isLegal ? ball.ballInOver : ball.ballInOver + 1;
  return `${ball.over - 1}.${n}`;
}

/** Short outcome token used in "this over" chips: "4", "W", "1wd", "nb+4", "•". */
export function ballToken(ball) {
  if (ball.isWicket) return 'W';
  if (ball.extraType === 'wide') return `${ball.extras > 1 ? ball.extras : ''}wd`;
  if (ball.extraType === 'noball') return ball.batRuns ? `nb+${ball.batRuns}` : 'nb';
  return ball.batRuns === 0 ? '•' : String(ball.batRuns);
}

/** Runs per 6 legal balls, two decimals. 0 balls -> 0. */
export function runRate(runs, legalBalls) {
  if (!legalBalls) return 0;
  return Math.round((runs * 600) / legalBalls) / 100;
}

/** Game number an innings belongs to (innings 1,2 -> game 1; 3,4 -> game 2). */
export function gameOfInnings(innings) {
  return Math.ceil(innings / 2);
}

/** True when the innings is the first innings of its game. */
export function isFirstInningsOfGame(innings) {
  return innings % 2 === 1;
}

/** True when a ball record closes its innings. */
export function endsInnings(ball) {
  return ball?.event === 'innings_end' || ball?.event === 'game_end';
}

/**
 * The next over that has not started yet, i.e. the one fans should predict.
 * @param {object|null} lastBall most recent ball of the match (or null)
 * @param {number} oversPerInnings
 */
export function nextOpenOver(lastBall, oversPerInnings) {
  if (!lastBall) return { innings: 1, over: 1 };
  if (endsInnings(lastBall)) return { innings: lastBall.innings + 1, over: 1 };
  if (lastBall.over < oversPerInnings) return { innings: lastBall.innings, over: lastBall.over + 1 };
  return { innings: lastBall.innings + 1, over: 1 };
}

/**
 * Can fans still predict (innings, over)?
 *
 * An over is open when no ball of it has been bowled yet, it belongs to the
 * innings in progress or the next innings, and it is a real over number.
 * Everything else is locked. (If the next innings starts early because of an
 * all-out or a chase, its predictions simply stay valid for that innings.) The server runs this check inside a
 * transaction that holds a share lock on the match row, so the simulator
 * cannot bowl the first ball of the over between the check and the insert.
 */
export function isOverOpen(lastBall, innings, over, oversPerInnings) {
  if (!Number.isInteger(innings) || !Number.isInteger(over)) return false;
  if (over < 1 || over > oversPerInnings || innings < 1) return false;

  let currentInnings;
  let lastStartedOver;
  if (!lastBall) {
    currentInnings = 1;
    lastStartedOver = 0;
  } else if (endsInnings(lastBall)) {
    currentInnings = lastBall.innings + 1;
    lastStartedOver = 0;
  } else {
    currentInnings = lastBall.innings;
    lastStartedOver = lastBall.over;
  }

  if (innings === currentInnings) return over > lastStartedOver;
  return innings === currentInnings + 1;
}

function emptyInnings(ball) {
  return {
    innings: ball.innings,
    battingTeam: ball.battingTeam,
    bowlingTeam: ball.bowlingTeam,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    overs: '0.0',
    runRate: 0,
    target: ball.target ?? null,
    extras: { wides: 0, noBalls: 0, total: 0 },
    fours: 0,
    sixes: 0,
    complete: false,
    batters: [],
    bowlers: [],
    fallOfWickets: [],
    overRuns: {},
  };
}

function getBatter(inn, name, index) {
  let b = index.get(name);
  if (!b) {
    b = { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, dismissal: null, strikeRate: 0 };
    index.set(name, b);
    inn.batters.push(b);
  }
  return b;
}

function getBowler(inn, name, index) {
  let b = index.get(name);
  if (!b) {
    b = { name, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 };
    index.set(name, b);
    inn.bowlers.push(b);
  }
  return b;
}

/**
 * Build a full scorecard from the balls of ONE game, in seq order.
 * Totals are recomputed from deliveries, so they are correct to the ball.
 */
export function buildScorecard(balls) {
  const inningsList = [];
  let inn = null;
  let batIndex;
  let bowlIndex;

  for (const ball of balls) {
    if (!inn || inn.innings !== ball.innings) {
      inn = emptyInnings(ball);
      batIndex = new Map();
      bowlIndex = new Map();
      inningsList.push(inn);
    }

    const total = ball.batRuns + ball.extras;
    inn.runs += total;
    if (ball.isLegal) inn.legalBalls += 1;
    if (ball.extraType === 'wide') inn.extras.wides += ball.extras;
    if (ball.extraType === 'noball') inn.extras.noBalls += ball.extras;
    inn.extras.total += ball.extras;
    if (ball.batRuns === 4) inn.fours += 1;
    if (ball.batRuns === 6) inn.sixes += 1;
    inn.overRuns[ball.over] = (inn.overRuns[ball.over] ?? 0) + total;

    // Make sure both batters appear in batting order even before facing.
    const striker = getBatter(inn, ball.batter, batIndex);
    getBatter(inn, ball.nonStriker, batIndex);
    striker.runs += ball.batRuns;
    if (ball.extraType !== 'wide') striker.balls += 1; // a no-ball counts as faced, a wide does not
    if (ball.batRuns === 4) striker.fours += 1;
    if (ball.batRuns === 6) striker.sixes += 1;

    const bowler = getBowler(inn, ball.bowler, bowlIndex);
    if (ball.isLegal) bowler.legalBalls += 1;
    bowler.runs += total;

    if (ball.isWicket) {
      inn.wickets += 1;
      const out = getBatter(inn, ball.dismissed ?? ball.batter, batIndex);
      out.out = true;
      out.dismissal = ball.wicketKind === 'run out' ? 'run out' : `${ball.wicketKind} b ${ball.bowler}`;
      if (ball.wicketKind !== 'run out') bowler.wickets += 1;
      inn.fallOfWickets.push({
        wicket: inn.wickets,
        runs: inn.runs,
        overs: formatOvers(inn.legalBalls),
        batter: out.name,
      });
    }

    if (endsInnings(ball)) inn.complete = true;
  }

  for (const i of inningsList) {
    i.overs = formatOvers(i.legalBalls);
    i.runRate = runRate(i.runs, i.legalBalls);
    for (const b of i.batters) b.strikeRate = b.balls ? Math.round((b.runs * 10000) / b.balls) / 100 : 0;
    for (const b of i.bowlers) {
      b.overs = formatOvers(b.legalBalls);
      b.economy = runRate(b.runs, b.legalBalls);
    }
  }

  return inningsList;
}

/**
 * The live situation after the last ball: who is batting and bowling, and what
 * the chasing side still needs.
 */
export function liveSituation(lastBall, oversPerInnings) {
  if (!lastBall) return null;
  const maxBalls = oversPerInnings * 6;
  const situation = {
    innings: lastBall.innings,
    game: lastBall.game,
    striker: lastBall.nextStriker ?? null,
    nonStriker: lastBall.nextNonStriker ?? null,
    bowler: lastBall.bowler,
    inningsComplete: endsInnings(lastBall),
    gameComplete: lastBall.event === 'game_end',
    result: lastBall.result ?? null,
    target: lastBall.target ?? null,
    requiredRuns: null,
    ballsRemaining: maxBalls - lastBall.score.legalBalls,
    requiredRate: null,
  };
  if (lastBall.target && !situation.inningsComplete) {
    situation.requiredRuns = Math.max(0, lastBall.target - lastBall.score.runs);
    situation.requiredRate = situation.ballsRemaining
      ? Math.round((situation.requiredRuns * 600) / situation.ballsRemaining) / 100
      : null;
  }
  return situation;
}
