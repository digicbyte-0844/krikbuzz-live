/**
 * G2: AI innings summary with 3 highlights, generated when an innings ends.
 *
 * The three highlights are CHOSEN deterministically from the data (top
 * scorer, best bowler, most expensive over), so they are always correct. The
 * LLM is only allowed to reword them more vividly, and its rewrite is kept
 * only if it passes the same number-grounding check as everything else.
 */
import { buildScorecard } from '../../../shared/cricket.js';
import { checkGrounded } from './grounding.js';
import { log } from '../logger.js';

const SYSTEM_PROMPT = `You are a cricket writer. Rewrite the innings summary JSON you are given into a punchy headline and exactly 3 highlights.
Rules: keep every fact, use only numbers that appear in the input, no new facts, each highlight under 20 words.
Reply with JSON only: {"headline": "...", "highlights": ["...", "...", "..."]}`;

export function deterministicSummary(innBalls) {
  const [inn] = buildScorecard(innBalls);
  if (!inn) return null;
  const last = innBalls[innBalls.length - 1];
  const label = inn.innings % 2 === 1 ? '1st innings' : '2nd innings';

  const topBat = [...inn.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0];
  const topBowl = [...inn.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];
  const [costlyOver, costlyRuns] = Object.entries(inn.overRuns).sort((a, b) => b[1] - a[1])[0] ?? [null, 0];

  const highlights = [
    topBat
      ? `${topBat.name} top-scored with ${topBat.runs} off ${topBat.balls} balls (${topBat.fours} four${topBat.fours === 1 ? '' : 's'}, ${topBat.sixes} six${topBat.sixes === 1 ? '' : 'es'}).`
      : 'No batter got going.',
    topBowl
      ? `${topBowl.name} led the attack with ${topBowl.wickets}/${topBowl.runs} in ${topBowl.overs} overs.`
      : 'The bowlers shared the work.',
    costlyOver ? `Over ${costlyOver} was the biggest of the innings, going for ${costlyRuns} runs.` : 'A tight, even innings.',
  ];
  let headline = `${inn.battingTeam} finish on ${inn.runs}/${inn.wickets} in ${inn.overs} overs`;
  if (last.result) headline = `${last.result}: ${inn.battingTeam} ${inn.runs}/${inn.wickets} in ${inn.overs} overs`;
  else if (label === '1st innings') headline += `, setting a target of ${inn.runs + 1}`;

  return {
    inningsOfGame: label,
    battingTeam: inn.battingTeam,
    score: `${inn.runs}/${inn.wickets}`,
    overs: inn.overs,
    result: last.result ?? null,
    headline,
    highlights,
  };
}

export function createSummarizer({ db, llm, balls, bus }) {
  return {
    async generate(matchId, innings) {
      try {
        const innBalls = await balls.ofInnings(matchId, innings);
        const base = deterministicSummary(innBalls);
        if (!base) return null;

        let summary = { ...base, source: 'template' };
        // Spend an AI call only when somebody is there to read the summary.
        const raw = (await bus.isWatched(matchId))
          ? await llm.complete({ purpose: 'summary', system: SYSTEM_PROMPT, user: JSON.stringify(base), maxTokens: 220, temperature: 0.6, json: true })
          : null;
        if (raw) {
          try {
            const ai = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1));
            const text = [ai.headline, ...(ai.highlights ?? [])].join(' ');
            if (ai.headline && ai.highlights?.length === 3 && checkGrounded(text, base).ok) {
              summary = { ...base, headline: String(ai.headline), highlights: ai.highlights.map(String), source: 'ai' };
            }
          } catch {
            /* keep the deterministic summary */
          }
        }

        await db.query(
          `INSERT INTO innings_summaries (match_id, innings, summary) VALUES ($1, $2, $3)
           ON CONFLICT (match_id, innings) DO UPDATE SET summary = EXCLUDED.summary`,
          [matchId, innings, JSON.stringify(summary)],
        );
        await bus.publish(matchId, { type: 'innings_summary', matchId, innings, ...summary });
        return summary;
      } catch (err) {
        log.error('innings summary failed', { matchId, innings, err: err.message });
        return null;
      }
    },
  };
}
