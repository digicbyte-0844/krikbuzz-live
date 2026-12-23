/**
 * One line of commentary for every ball, never blocking the live feed.
 *
 * Flow: the simulator commits a ball and publishes it to fans FIRST, then
 * calls enqueue(ball). A single background worker generates the line and
 * publishes a separate { type: "commentary", seq, text } event that the
 * client attaches to the ball it already shows.
 *
 * Where the line comes from, best first:
 * 1. Wickets, while fans are watching: a fresh line from the model, which sees
 *    ONLY this ball's data. checkGrounded() discards a line with an unknown
 *    number. Limited by a daily cap (see llm.js).
 * 2. Every other ball: an AI-written line from the bank, with the names filled
 *    in from the ball (see lineBank.js).
 * 3. A template, when there is no AI line.
 * - If the queue backs up (slow or rate-limited LLM), older balls get an
 *   instant template line so commentary never falls behind the play.
 */
import { ballLabel } from '../../../shared/cricket.js';
import { checkGrounded } from './grounding.js';
import { log } from '../logger.js';

const MAX_BACKLOG = 2;

const SYSTEM_PROMPT = `You are a lively T20 cricket commentator.
Write ONE line of commentary (max 22 words) for the single delivery described in the JSON.
Rules:
- Use only the facts in the JSON. Do not invent fielders, shot details you cannot infer, or any other numbers.
- Every number you write must appear in the JSON.
- No hashtags, no emojis, no quotation marks.`;

const pickBy = (seq, list) => list[seq % list.length];

/** Deterministic, varied fallback commentary built from the ball alone. */
export function templateCommentary(ball) {
  const { batter, bowler, seq } = ball;
  const score = `${ball.score.runs}/${ball.score.wickets}`;
  if (ball.isWicket) {
    const how = {
      bowled: `${bowler} knocks back the stumps! ${batter} is bowled.`,
      caught: `${batter} goes big and is caught! ${bowler} strikes.`,
      lbw: `Plumb in front! ${batter} is lbw to ${bowler}.`,
      'run out': `Mix-up in the middle and ${batter} is run out!`,
      stumped: `Down the track, beaten, stumped! ${batter} has to go.`,
    }[ball.wicketKind] ?? `${batter} is out! ${bowler} celebrates.`;
    return `${how} ${ball.battingTeam} ${score}.`;
  }
  if (ball.extraType === 'wide') return pickBy(seq, [`Wide from ${bowler}, straying down leg.`, `${bowler} drifts too wide. Extra run.`]);
  if (ball.extraType === 'noball') {
    return ball.batRuns
      ? `No-ball from ${bowler} and ${batter} cashes in for ${ball.batRuns}!`
      : `No-ball called on ${bowler}. Free hit coming up.`;
  }
  switch (ball.batRuns) {
    case 6:
      return pickBy(seq, [`SIX! ${batter} launches ${bowler} into the stands!`, `Massive! ${batter} clears the rope off ${bowler}.`]);
    case 4:
      return pickBy(seq, [`FOUR! ${batter} pierces the gap off ${bowler}.`, `Cracking shot, ${batter} finds the boundary.`]);
    case 0:
      return pickBy(seq, [`Dot ball. ${bowler} beats ${batter}.`, `Solid defence from ${batter}, no run.`, `${bowler} keeps it tight. Dot.`]);
    case 1:
      return pickBy(seq, [`${batter} nudges ${bowler} for a single.`, `Quick single taken by ${batter}.`]);
    default:
      return `${batter} works it away and they come back for ${ball.batRuns}.`;
  }
}

/** The ONLY data the model sees for a ball. */
function ballFacts(ball) {
  return {
    delivery: ballLabel(ball),
    batter: ball.batter,
    bowler: ball.bowler,
    battingTeam: ball.battingTeam,
    runsOffBat: ball.batRuns,
    extraType: ball.extraType,
    extraRuns: ball.extras,
    wicket: ball.isWicket ? { kind: ball.wicketKind, batterOut: ball.dismissed } : null,
    scoreAfterBall: `${ball.score.runs}/${ball.score.wickets}`,
    oversAfterBall: ball.score.overs,
    target: ball.target,
  };
}

export async function generateCommentary(llm, ball) {
  const facts = ballFacts(ball);
  const text = await llm.complete({ purpose: 'commentary', system: SYSTEM_PROMPT, user: JSON.stringify(facts), maxTokens: 60, temperature: 0.8 });
  if (text) {
    const line = text.replace(/["“”]/g, '').split('\n')[0].trim();
    if (line && line.length <= 200 && checkGrounded(line, facts).ok) return { text: line, source: 'ai' };
  }
  return { text: templateCommentary(ball), source: 'template' };
}

export function createCommentator({ llm, balls, bus, lineBank }) {
  const queue = [];
  let working = false;

  async function finish(ball, result) {
    await balls.setCommentary(ball.matchId, ball.seq, result.text, result.source);
    await bus.publish(ball.matchId, {
      type: 'commentary',
      matchId: ball.matchId,
      seq: ball.seq,
      text: result.text,
      source: result.source,
    });
  }

  async function lineFor(ball) {
    const watched = llm.enabled && (await bus.isWatched(ball.matchId));
    lineBank.maybeRefresh(watched); // in the background, never awaited
    if (watched && ball.isWicket) {
      const live = await generateCommentary(llm, ball);
      if (live.source === 'ai') return live;
    }
    const text = await lineBank.lineFor(ball);
    return text ? { text, source: 'ai' } : { text: templateCommentary(ball), source: 'template' };
  }

  async function work() {
    if (working) return;
    working = true;
    try {
      while (queue.length) {
        // Backlog: give stale balls a template line immediately.
        while (queue.length > MAX_BACKLOG) {
          const stale = queue.shift();
          await finish(stale, { text: templateCommentary(stale), source: 'template' });
        }
        const ball = queue.shift();
        const result = await lineFor(ball);
        await finish(ball, result);
      }
    } catch (err) {
      log.error('commentary worker error', { err: err.message });
    } finally {
      working = false;
    }
  }

  return {
    enqueue(ball) {
      queue.push(ball);
      work();
    },
    get backlog() {
      return queue.length;
    },
  };
}
