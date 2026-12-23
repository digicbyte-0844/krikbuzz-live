/**
 * Ball simulator engine: a pure state machine.
 *
 *   nextDelivery(state, rng) -> { delivery, state }
 *
 * It knows nothing about the database or sockets, so it can be unit tested
 * with a seeded RNG. The runner (runner.js) persists each delivery and
 * publishes it. Its state is saved with every ball, so a restarted server
 * resumes the same match instead of starting over.
 */

export const DEMO_TEAMS = Object.freeze({
  A: {
    key: 'A',
    name: 'Mumbai Mavericks',
    short: 'MUM',
    players: [
      'Arjun Mehta', 'Rohan Kulkarni', 'Vikram Desai', 'Sahil Rane', 'Kabir Shetty', 'Aditya Patil',
      'Nikhil Joshi', 'Pranav Naik', 'Omkar Pawar', 'Yash Gokhale', 'Tanmay Bhide',
    ],
  },
  B: {
    key: 'B',
    name: 'Chennai Chargers',
    short: 'CHE',
    players: [
      'Karthik Raman', 'Surya Iyer', 'Arvind Subramaniam', 'Dinesh Kumar', 'Pradeep Natarajan',
      'Harish Venkat', 'Gautham Rao', 'Bala Murugan', 'Sanjay Sekar', 'Senthil Prakash', 'Manoj Krishnan',
    ],
  },
});

/** The last five players of each side bowl. */
const BOWLER_SLOTS = [6, 7, 8, 9, 10];

/**
 * Outcome weights per delivery (roughly a T20 profile, ~8 an over).
 * A wicket only happens on a legal ball in this simulator.
 */
const OUTCOMES = [
  { kind: 'dot', weight: 33 },
  { kind: 'run', runs: 1, weight: 29 },
  { kind: 'run', runs: 2, weight: 9 },
  { kind: 'run', runs: 3, weight: 1.5 },
  { kind: 'run', runs: 4, weight: 11 },
  { kind: 'run', runs: 6, weight: 5 },
  { kind: 'wicket', weight: 5.5 },
  { kind: 'wide', weight: 3.5 },
  { kind: 'noball', weight: 1.5 },
];
const TOTAL_WEIGHT = OUTCOMES.reduce((s, o) => s + o.weight, 0);
const WICKET_KINDS = ['bowled', 'caught', 'caught', 'caught', 'lbw', 'run out', 'stumped'];
const NOBALL_BAT_RUNS = [0, 0, 1, 1, 2, 4, 6];

/** Small seeded PRNG (mulberry32) for reproducible tests. */
export function seededRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick(rng, list) {
  return list[Math.floor(rng() * list.length)];
}

function sampleOutcome(rng) {
  let r = rng() * TOTAL_WEIGHT;
  for (const o of OUTCOMES) {
    r -= o.weight;
    if (r <= 0) return o;
  }
  return OUTCOMES[0];
}

/** State for the start of an innings. */
function inningsState({ game, innings, battingKey, target, oversPerInnings }) {
  const bowlingKey = battingKey === 'A' ? 'B' : 'A';
  const bat = DEMO_TEAMS[battingKey].players;
  return {
    game,
    innings,
    oversPerInnings,
    battingKey,
    bowlingKey,
    target,
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    over: 1,
    ballInOver: 0,
    overStarted: false,
    striker: bat[0],
    nonStriker: bat[1],
    nextBatter: 2,
    bowler: null,
    prevBowler: null,
    bowlerCursor: 0,
  };
}

/** Fresh state for game 1 (or any game number). Odd games: team A bats first. */
export function initialState(oversPerInnings = 5, game = 1) {
  return inningsState({
    game,
    innings: game * 2 - 1,
    battingKey: game % 2 === 1 ? 'A' : 'B',
    target: null,
    oversPerInnings,
  });
}

function chooseBowler(state) {
  const squad = DEMO_TEAMS[state.bowlingKey].players;
  let cursor = state.bowlerCursor;
  let name = squad[BOWLER_SLOTS[cursor % BOWLER_SLOTS.length]];
  // Nobody bowls two overs in a row.
  if (name === state.prevBowler) {
    cursor += 1;
    name = squad[BOWLER_SLOTS[cursor % BOWLER_SLOTS.length]];
  }
  return { name, cursor: cursor + 1 };
}

function resultText(state, batTeam, bowlTeam) {
  if (state.runs >= state.target) {
    const margin = 10 - state.wickets;
    return `${batTeam.name} won by ${margin} wicket${margin === 1 ? '' : 's'}`;
  }
  if (state.runs === state.target - 1) return 'Match tied';
  const margin = state.target - 1 - state.runs;
  return `${bowlTeam.name} won by ${margin} run${margin === 1 ? '' : 's'}`;
}

/**
 * Bowl one delivery.
 * @returns {{ delivery: object, state: object }} the delivery (without seq) and the next state
 */
export function nextDelivery(prev, rng = Math.random) {
  const s = { ...prev };
  const batTeam = DEMO_TEAMS[s.battingKey];
  const bowlTeam = DEMO_TEAMS[s.bowlingKey];

  if (!s.overStarted) {
    const { name, cursor } = chooseBowler(s);
    s.bowler = name;
    s.bowlerCursor = cursor;
    s.overStarted = true;
  }

  const outcome = sampleOutcome(rng);
  const delivery = {
    game: s.game,
    innings: s.innings,
    over: s.over,
    battingTeam: batTeam.name,
    bowlingTeam: bowlTeam.name,
    batter: s.striker,
    nonStriker: s.nonStriker,
    bowler: s.bowler,
    batRuns: 0,
    extras: 0,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketKind: null,
    dismissed: null,
    target: s.target,
    event: null,
    result: null,
  };

  switch (outcome.kind) {
    case 'run':
      delivery.batRuns = outcome.runs;
      break;
    case 'wide':
      delivery.extras = 1;
      delivery.extraType = 'wide';
      delivery.isLegal = false;
      break;
    case 'noball':
      delivery.extras = 1;
      delivery.extraType = 'noball';
      delivery.isLegal = false;
      delivery.batRuns = pick(rng, NOBALL_BAT_RUNS);
      break;
    case 'wicket':
      delivery.isWicket = true;
      delivery.wicketKind = pick(rng, WICKET_KINDS);
      delivery.dismissed = s.striker;
      break;
    default:
      break; // dot ball
  }

  s.runs += delivery.batRuns + delivery.extras;
  if (delivery.isLegal) {
    s.legalBalls += 1;
    s.ballInOver += 1;
  }
  delivery.ballInOver = s.ballInOver;

  if (delivery.isWicket) {
    s.wickets += 1;
    if (s.wickets < 10) {
      s.striker = batTeam.players[s.nextBatter];
      s.nextBatter += 1;
    }
  }
  // Odd runs off the bat swap the strike.
  if (delivery.batRuns % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker];

  delivery.score = { runs: s.runs, wickets: s.wickets, legalBalls: s.legalBalls };

  const maxBalls = s.oversPerInnings * 6;
  const chased = s.target !== null && s.runs >= s.target;
  const inningsOver = chased || s.wickets >= 10 || s.legalBalls >= maxBalls;

  if (inningsOver) {
    const firstInnings = s.innings % 2 === 1;
    delivery.event = firstInnings ? 'innings_end' : 'game_end';
    delivery.nextStriker = null;
    delivery.nextNonStriker = null;
    if (firstInnings) {
      const next = inningsState({
        game: s.game,
        innings: s.innings + 1,
        battingKey: s.bowlingKey,
        target: s.runs + 1,
        oversPerInnings: s.oversPerInnings,
      });
      return { delivery, state: next };
    }
    delivery.result = resultText(s, batTeam, bowlTeam);
    return { delivery, state: initialState(s.oversPerInnings, s.game + 1) };
  }

  if (s.ballInOver >= 6) {
    delivery.event = 'over_end';
    [s.striker, s.nonStriker] = [s.nonStriker, s.striker];
    s.prevBowler = s.bowler;
    s.over += 1;
    s.ballInOver = 0;
    s.overStarted = false;
  }

  delivery.nextStriker = s.striker;
  delivery.nextNonStriker = s.nonStriker;
  return { delivery, state: s };
}
