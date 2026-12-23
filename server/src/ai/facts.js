/**
 * Facts: the complete, pre-computed truth about the current game, built with
 * the same shared scorecard code the UI uses. The AI only ever sees this
 * object; anything not in it is, by definition, unanswerable.
 */
import { buildScorecard, liveSituation } from '../../../shared/cricket.js';

const ordinal = (n) => (n === 1 ? '1st innings' : '2nd innings');

/** Everyone who shares the highest value, so a tie is never cut to one name. */
export function maxBy(list, key) {
  const best = Math.max(0, ...list.map((x) => x[key]));
  return best > 0 ? list.filter((x) => x[key] === best) : [];
}

/** Everyone who shares the lowest economy, among bowlers with a legal ball. */
export function mostEconomical(bowling) {
  const bowled = bowling.filter((b) => b.overs !== '0.0');
  const best = Math.min(...bowled.map((b) => b.economy));
  return bowled.filter((b) => b.economy === best);
}

export function buildFacts(match, gameBalls) {
  const innings = buildScorecard(gameBalls);
  const last = gameBalls[gameBalls.length - 1] ?? null;
  const situation = liveSituation(last, match.oversPerInnings);

  const batting = [];
  const bowling = [];
  const inningsFacts = innings.map((inn) => {
    const label = ordinal(inn.innings % 2 === 1 ? 1 : 2);
    for (const b of inn.batters) {
      batting.push({
        player: b.name,
        team: inn.battingTeam,
        innings: label,
        runs: b.runs,
        balls: b.balls,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.strikeRate,
        status: b.out ? `out (${b.dismissal})` : 'not out',
      });
    }
    for (const b of inn.bowlers) {
      bowling.push({
        player: b.name,
        team: inn.bowlingTeam,
        innings: label,
        overs: b.overs,
        runs: b.runs,
        wickets: b.wickets,
        economy: b.economy,
      });
    }
    const overEntries = Object.entries(inn.overRuns).map(([over, runs]) => ({ over: Number(over), runs }));
    return {
      innings: label,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      score: `${inn.runs}/${inn.wickets}`,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: inn.overs,
      runRate: inn.runRate,
      extras: inn.extras.total,
      wides: inn.extras.wides,
      noBalls: inn.extras.noBalls,
      fours: inn.fours,
      sixes: inn.sixes,
      target: inn.target,
      complete: inn.complete,
      fallOfWickets: inn.fallOfWickets,
      mostExpensiveOvers: maxBy(overEntries, 'runs'),
    };
  });

  const current = innings[innings.length - 1];
  const strikerCard = current?.batters.find((b) => b.name === situation?.striker);
  const nonStrikerCard = current?.batters.find((b) => b.name === situation?.nonStriker);
  const bowlerCard = current?.bowlers.find((b) => b.name === situation?.bowler);

  const allWickets = innings.flatMap((inn) => inn.fallOfWickets.map((f) => ({ ...f, team: inn.battingTeam })));

  return {
    match: match.title,
    teams: [match.teams.a, match.teams.b],
    format: `${match.oversPerInnings} overs per side`,
    game: last?.game ?? 1,
    status: situation?.gameComplete ? 'completed' : last ? 'in progress' : 'not started',
    result: situation?.result ?? null,
    innings: inningsFacts,
    batting,
    bowling,
    topScorers: maxBy(batting, 'runs').map(({ player, team, runs, balls }) => ({ player, team, runs, balls })),
    bestBowlers: maxBy(bowling, 'wickets').map(({ player, team, wickets, runs, overs }) => ({ player, team, wickets, runs, overs })),
    mostSixes: maxBy(batting, 'sixes').map(({ player, sixes }) => ({ player, sixes })),
    mostFours: maxBy(batting, 'fours').map(({ player, fours }) => ({ player, fours })),
    highestStrikeRate: maxBy(batting, 'strikeRate').map(({ player, strikeRate, runs, balls }) => ({ player, strikeRate, runs, balls })),
    mostEconomicalBowlers: mostEconomical(bowling).map(({ player, team, economy, runs, overs }) => ({ player, team, economy, runs, overs })),
    mostExpensiveBowlers: maxBy(bowling, 'economy').map(({ player, team, economy, runs, overs }) => ({ player, team, economy, runs, overs })),
    lastWicket: allWickets[allWickets.length - 1] ?? null,
    current:
      situation && !situation.gameComplete
        ? {
            battingTeam: current?.battingTeam,
            striker: strikerCard ? { name: strikerCard.name, runs: strikerCard.runs, balls: strikerCard.balls } : null,
            nonStriker: nonStrikerCard ? { name: nonStrikerCard.name, runs: nonStrikerCard.runs, balls: nonStrikerCard.balls } : null,
            bowler: bowlerCard ? { name: bowlerCard.name, overs: bowlerCard.overs, runs: bowlerCard.runs, wickets: bowlerCard.wickets } : null,
            target: situation.target,
            requiredRuns: situation.requiredRuns,
            ballsRemaining: situation.inningsComplete ? null : situation.ballsRemaining,
            requiredRate: situation.requiredRate,
          }
        : null,
    asOfBall: last ? { seq: last.seq, delivery: `${last.score.overs} overs` } : null,
  };
}
