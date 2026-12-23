/**
 * Simulator runner: drives the always-live demo match.
 *
 * Each tick is ONE database transaction:
 *   lock match row (FOR UPDATE) -> next seq -> engine.nextDelivery ->
 *   insert ball -> save engine state -> score predictions if the over ended
 *
 * Only after COMMIT is the ball published to fans. A fan can therefore never
 * see a ball that a reconnecting fan could not replay from the database.
 * Slow work (AI commentary, innings summary, push) starts after publishing
 * and never delays the next ball.
 *
 * Exactly one instance should run the simulator (RUN_SIMULATOR=true). Even if
 * two did, the row lock and PRIMARY KEY (match_id, seq) prevent duplicate
 * or out-of-order seqs.
 */
import { initialState, nextDelivery } from './engine.js';
import { endsInnings } from '../../../shared/cricket.js';
import { log } from '../logger.js';

const MAX_PAUSE_MS = 120_000; // a paused demo resumes itself: the match must stay live

export function createSimulator({ db, matchId, config, balls, predictions, bus, commentator, summarizer, push }) {
  let intervalMs = config.ballIntervalMs;
  let timer = null;
  let running = false;
  let pausedUntil = 0;
  let ticking = null;

  async function bowl() {
    const { ball, overResult } = await db.tx(async (q) => {
      const { rows } = await q.query(`SELECT sim_state, overs_per_innings FROM matches WHERE id = $1 FOR UPDATE`, [matchId]);
      const state = rows[0].sim_state ?? initialState(rows[0].overs_per_innings);
      const seqRes = await q.query(`SELECT COALESCE(MAX(seq), 0)::int AS seq FROM balls WHERE match_id = $1`, [matchId]);

      const { delivery, state: next } = nextDelivery(state);
      const inserted = await balls.insert(q, matchId, seqRes.rows[0].seq + 1, delivery);
      await q.query(`UPDATE matches SET sim_state = $2 WHERE id = $1`, [matchId, JSON.stringify(next)]);

      let result = null;
      if (inserted.event) {
        result = await predictions.scoreOver(q, matchId, inserted.innings, inserted.over);
        if (endsInnings(inserted)) await predictions.voidUnbowled(q, matchId, inserted.innings);
      }
      return { ball: inserted, overResult: result };
    });

    await bus.publish(matchId, ball); // fan-out first

    commentator.enqueue(ball);
    if (overResult) {
      const leaderboard = await predictions.leaderboard(matchId);
      await bus.publish(matchId, { type: 'over_result', matchId, ...overResult, leaderboard });
    }
    if (endsInnings(ball)) summarizer.generate(matchId, ball.innings);
    if (ball.isWicket) push.notifyWicket(ball).catch((err) => log.warn('wicket push failed', { err: err.message }));
    return ball;
  }

  async function tick() {
    timer = null;
    if (!running) return;
    const started = Date.now();
    if (Date.now() >= pausedUntil) {
      pausedUntil = 0;
      ticking = bowl().catch((err) => log.error('simulator tick failed', { err: err.message }));
      await ticking;
      ticking = null;
    }
    if (running) timer = setTimeout(tick, Math.max(0, intervalMs - (Date.now() - started)));
  }

  return {
    start() {
      if (running) return;
      running = true;
      log.info('simulator started', { matchId, intervalMs });
      timer = setTimeout(tick, 500);
    },

    async stop() {
      running = false;
      if (timer) clearTimeout(timer);
      timer = null;
      if (ticking) await ticking;
    },

    /** Admin controls. */
    async control({ action, intervalMs: ms }) {
      switch (action) {
        case 'pause':
          pausedUntil = Date.now() + MAX_PAUSE_MS;
          break;
        case 'resume':
          pausedUntil = 0;
          break;
        case 'step':
          await bowl();
          break;
        case 'speed':
          intervalMs = Math.min(3000, Math.max(300, ms));
          break;
        default:
          break;
      }
      return this.status();
    },

    status() {
      return {
        matchId,
        running,
        paused: pausedUntil > Date.now(),
        resumesAt: pausedUntil > Date.now() ? new Date(pausedUntil).toISOString() : null,
        intervalMs,
      };
    },

    bowl,
  };
}
