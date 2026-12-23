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
 *    only who is out, to whom and how. It gets no numbers; the server adds the
 *    score. isSafeLine() discards a line that claims anything more, such as a
 *    catcher or a shot. Limited by a daily cap (see llm.js).
 * 2. Every other ball: an AI-written line from the bank, with the names filled
 *    in from the ball (see lineBank.js).
 * 3. A template, when there is no AI line.
 * - If the queue backs up (slow or rate-limited LLM), older balls get an
 *   instant template line so commentary never falls behind the play.
 */
import { checkGrounded } from './grounding.js';
import { endSentence, isSafeLine, kindOf } from './lineBank.js';
import { log } from '../logger.js';

const MAX_BACKLOG = 2;

const SYSTEM_PROMPT = `You are a lively TV commentator on a T20 cricket match. A wicket has just fallen.
Write ONE natural sentence, or two very short ones, 6 to 18 words, about it.
Rules:
- Name the batter and say how they got out (bowled, caught, lbw, run out or stumped). Use only what the JSON says. No numbers and no score: the app adds the score.
- Never add how it happened: no shots, direction, edges, fielders or fielding positions.
- Sound like live TV and vary the opening. For example: "Up goes the finger! Kumar traps Singh lbw." or "In the air, and taken! Singh is caught and Kumar has his man."
- No hashtags, no emojis, no quotation marks.`;

/** What the model is told about each way of getting out, so it does not guess. */
const HOW_OUT = {
  bowled: 'bowled: the ball hit the stumps',
  caught: 'caught. The bowler gets the wicket. Nobody knows who took the catch, so never write "caught by"',
  lbw: 'lbw: the umpire gave the batter out. The ball did not hit the stumps',
  'run out': 'run out. This is not the bowler\'s wicket, so do not mention the bowler',
  stumped: 'stumped. The bowler gets the wicket. The wicketkeeper did it, so never write that the bowler stumps anyone',
};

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

/** The ONLY data the model sees: no numbers, so it has none to get wrong. */
function wicketFacts(ball) {
  return {
    batterOut: ball.dismissed || ball.batter,
    bowler: ball.wicketKind === 'run out' ? undefined : ball.bowler,
    battingTeam: ball.battingTeam,
    howOut: HOW_OUT[ball.wicketKind] ?? ball.wicketKind,
  };
}

/** Swap names for placeholders, so a live line passes the same check as a reusable one. */
function withPlaceholders(line, ball) {
  let text = line;
  for (const [name, slot] of [
    [ball.dismissed || ball.batter, '{batter}'],
    [ball.bowler, '{bowler}'],
  ]) {
    text = text.replaceAll(name, slot).replaceAll(name.split(' ').at(-1), slot);
  }
  return text;
}

/** A fresh AI line for a wicket; the score is added from the ball, never by the model. */
export async function generateCommentary(llm, ball) {
  const facts = wicketFacts(ball);
  const text = await llm.complete({
    purpose: 'commentary',
    writer: true,
    system: SYSTEM_PROMPT,
    user: JSON.stringify(facts),
    maxTokens: 60,
    temperature: 0.9,
  });
  const line = text?.replace(/["“”]/g, '').split('\n')[0].trim();
  if (line && checkGrounded(line, facts).ok && isSafeLine(kindOf(ball), withPlaceholders(line, ball))) {
    return { text: `${endSentence(line)} ${ball.battingTeam} ${ball.score.runs}/${ball.score.wickets}.`, source: 'ai' };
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
    if (watched && ball.isWicket && kindOf(ball)) {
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
