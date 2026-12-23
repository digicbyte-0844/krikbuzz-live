import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkGrounded } from '../src/ai/grounding.js';
import { keywordCheck, createModerator } from '../src/ai/moderation.js';
import { answerFromRules, REFUSAL } from '../src/ai/ask.js';
import { buildFacts } from '../src/ai/facts.js';
import { generateCommentary, templateCommentary } from '../src/ai/commentary.js';
import { deterministicSummary } from '../src/ai/summary.js';
import { initialState, nextDelivery, seededRng } from '../src/simulator/engine.js';

const match = { title: 'A vs B', teams: { a: 'Mumbai Mavericks', b: 'Chennai Chargers' }, oversPerInnings: 5 };

function gameBalls(n = 40, seed = 5) {
  const rng = seededRng(seed);
  let state = initialState(5);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const { delivery, state: next } = nextDelivery(state, rng);
    out.push({ ...delivery, seq: i + 1, matchId: 'demo' });
    state = next;
  }
  return out;
}

/** An LLM stub that returns a fixed reply. */
const fakeLlm = (reply) => ({ enabled: true, complete: async () => reply });

test('grounding rejects numbers that are not in the facts', () => {
  const facts = { runs: 45, overs: '4.3', runRate: 10.38 };
  assert.equal(checkGrounded('They are 45 in 4.3 overs at 10.38', facts).ok, true);
  assert.deepEqual(checkGrounded('They are 46 in 4.3 overs', facts).unknown, ['46']);
  assert.equal(checkGrounded('Over 7 was huge', facts, 'what happened in over 7?').ok, true, 'numbers from the question are allowed');
});

test('keyword moderation catches obfuscated abuse and allows banter', () => {
  assert.equal(keywordCheck('what a shot!!').allowed, true);
  assert.equal(keywordCheck('that bowling is terrible today').allowed, true);
  assert.equal(keywordCheck('you are an idiot').allowed, false);
  assert.equal(keywordCheck('f.u.c.k this').allowed, false);
  assert.equal(keywordCheck('1d10t umpire').allowed, false);
  assert.equal(keywordCheck('chutiya hai').allowed, false);
  assert.equal(keywordCheck('i will kill you').allowed, false);
});

test('AI moderation can block what keywords miss, and fails open to keywords', async () => {
  const strict = createModerator(fakeLlm('{"allowed": false, "reason": "harassment"}'));
  assert.deepEqual(await strict.check('nobody likes you, leave'), { allowed: false, reason: 'harassment', source: 'ai' });
  const broken = createModerator(fakeLlm('not json'));
  assert.equal((await broken.check('great over')).allowed, true);
  const off = createModerator({ complete: async () => null });
  assert.equal((await off.check('idiot')).allowed, false);
});

test('rule-based answers read the top scorer straight from the data', () => {
  const balls = gameBalls(40);
  const facts = buildFacts(match, balls);
  const answer = answerFromRules('who is the top scorer?', facts);
  const top = facts.topScorers[0];
  assert.ok(answer.includes(top.player));
  assert.ok(answer.includes(String(top.runs)));
  assert.equal(checkGrounded(answer, facts).ok, true);
  assert.equal(answerFromRules('what is the capital of france', facts), null);
});

test('every rule-based answer is grounded in the facts', () => {
  const facts = buildFacts(match, gameBalls(90, 9));
  const questions = [
    'what is the score?', 'run rate?', 'how many sixes?', 'how many fours', 'extras?', 'who is batting',
    'who is bowling', 'last wicket?', 'most wickets?', 'how many wickets', 'what do they need?', 'most expensive over',
  ];
  for (const q of questions) {
    const a = answerFromRules(q, facts);
    assert.ok(a, `answered: ${q}`);
    if (a !== REFUSAL) assert.equal(checkGrounded(a, facts, q).ok, true, `grounded: ${q} -> ${a}`);
  }
});

test('commentary falls back to a template when the LLM invents a number', async () => {
  const [ball] = gameBalls(1);
  const enriched = { ...ball, score: { ...ball.score, overs: '0.1' } };
  const invented = await generateCommentary(fakeLlm('Brilliant! That is his 99th boundary this season.'), enriched);
  assert.equal(invented.source, 'template');
  assert.equal(invented.text, templateCommentary(enriched));
  const ok = await generateCommentary(fakeLlm(`${ball.batter} faces ${ball.bowler}, what a moment.`), enriched);
  assert.equal(ok.source, 'ai');
});

test('a live wicket line may not name a catcher the data does not know', async () => {
  const out = { ...gameBalls(1)[0], batRuns: 0, extraType: null, isWicket: true, wicketKind: 'caught', score: { runs: 11, wickets: 3, overs: '2.4' } };
  out.dismissed = out.batter;
  const wrong = await generateCommentary(fakeLlm(`${out.batter} is caught by ${out.bowler}!`), out);
  assert.equal(wrong.source, 'template');
  const right = await generateCommentary(fakeLlm(`In the air and gone! ${out.bowler} removes ${out.batter}.`), out);
  assert.equal(right.source, 'ai');
  assert.match(right.text, / 11\/3\.$/, 'the score is added from the ball');
  const maths = await generateCommentary(fakeLlm(`${out.bowler} strikes, needing 42 off 2.4 overs`), out);
  assert.equal(maths.source, 'template');
});

test('innings summary has a headline and exactly 3 highlights', () => {
  const balls = gameBalls(400, 2);
  const firstInnings = balls.filter((b) => b.innings === 1);
  const s = deterministicSummary(firstInnings);
  assert.ok(s.headline.includes(s.battingTeam));
  assert.equal(s.highlights.length, 3);
});
